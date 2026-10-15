/**
 * Wake-up calls out of a house — who is woken with the app CLOSED (cover 880).
 *
 * THE PROBLEM. The house mode („Alle / Nur Erwähnungen / Stumm", Card 2.4.24)
 * could until here only gate the notices of the RUNNING app. On a locked phone
 * the native shell builds the notice while the web layer does not run at all —
 * there is nothing left to filter there. And there would be nothing to filter
 * on either: the wake-up call is content-free, it carries no `spaceId` (the
 * server must never learn the house, S2). Consequence: „Alle" never woke on
 * normal chat (the switch was dead that far), and „Stumm" did not hold on the
 * locked phone — an @mention out of a muted house woke it anyway.
 *
 * THE SOLUTION. If the RECIPIENT can no longer filter, the SENDER must not wake
 * in the first place. For that every member publishes their wake-up preference
 * for this one house in the roster (`SpaceMember.wake`, see there for the trust
 * model), and the sender reads it before waking. No extra server knowledge: the
 * preference travels E2E in the house sync, the wake-up call itself stays
 * content-free as before.
 *
 * FOUR RULES that run together here:
 *
 *  1. **Class beats preference.** `important` (@mention, news/announcement,
 *     moderator events) wakes everybody except „Stumm"; `chat` (the ordinary
 *     message) only wakes whoever expressly chose „Alle". The default stays
 *     „Nur Erwähnungen" (Aras 873o) — whoever chose nothing is not woken by chat.
 *  2. **Important first.** If the cap does not reach everybody, the `important`
 *     recipients go out first. An @mention is personal, a chat message is not.
 *  3. **The cap roams.** With more recipients than slots the starting point
 *     moves on every time (pointer per house). Otherwise „Alle" would hold for
 *     the same members at the head of the list and never for anyone else.
 *  4. **1296: the call reaches the PERSON, not a device.** Since 1221b a house
 *     lies on all of a member's own devices; the wake-up call went on going to
 *     the device ID in the roster. Lay the phone next to a switched-off PC and
 *     with the app closed nothing rang at all. Now a selected member is fanned
 *     out over their proven device list (`memberDeviceIds`) — the same set the
 *     house sync, the sender keys and the channel ACL already address.
 *
 * WHAT THE FAN-OUT COSTS, and where the cap therefore sits now. The server
 * allows 5 wake-up calls per minute and sender across all kinds; `push-wakeup.ts`
 * keeps {@link SPACE_WAKE_BUDGET} = 2 of them for the house so a house fan-out
 * never displaces the same user's 1:1 message. That budget counts SENDS, and
 * with several devices per person a member is no longer one send. A second cap
 * counted in members would therefore promise what the budget does not carry —
 * so the budget IS the cap of an event (1296), read fresh before the selection.
 * Within it the devices are handed out BREADTH-FIRST across the people: first
 * one device each, only then their second one. Depth-first, a person with three
 * devices would eat the whole event and nobody else in the house would be woken.
 *
 * The honest limit (S7): with two sends a minute a person is reached on ONE of
 * their devices per event, not on all of them. Which one is decided by the same
 * roaming pointer that already decides who comes next — over several events
 * every device of theirs takes the first slot once.
 *
 * NO NEW SERVER KNOWLEDGE (S2/S11). The server receives the same independent,
 * content-free calls as before, one per device, without a grouping mark. It
 * already sees exactly this for a 1:1 message: `DELIVERY_RULES.message` resolves
 * ONE person into their sibling devices (`anchor-fanout`) and, when the line
 * does not stand, wakes every one of them uncapped (`capPerSend: null`). What a
 * house call reveals is therefore no more than that — measured, not assumed.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { getSigningKey } from '@/app/auth/identity';
import { SPACE_WAKE_BUDGET, freeSpaceWakeSlots, sendWakeup } from '@/app/lib/signal/push-wakeup';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import {
  DEFAULT_SPACE_WAKE_PREF,
  SPACES_KEY,
  mayWake,
  memberWakePref,
  normalizeSpaceWakePref,
  type Space,
  type SpaceMember,
  type SpaceWakeClass,
  type SpaceWakePref, memberDeviceIds, memberHasDevice, narrowMemberDevices } from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { isSpaceDead } from '@/app/lib/space-death';
import { writeLocal, localKey } from "@/app/lib/local-store";

// There used to be a second cap here, `SPACE_WAKEUP_CAP` = 3 recipients per
// event (1296 removed it). It counted the thing, not what the cap protects
// against: the server limit of 5 wake-up calls per minute and sender, of which
// `SPACE_WAKE_BUDGET` = 2 are the house's. Three planned against two carried
// meant the third was turned away at the door as `Haus-Kontingent` while the
// pointer had already moved past that member — so every round skipped somebody
// silently. And counted in members it would have broken outright as soon as one
// member costs several sends (their devices). The one number is the budget now;
// the cap of an event is what it still carries (**A22**).

// Die Regel selbst (`mayWake`) und der Standard bei fehlender Angabe
// (`memberWakePref`) stehen im Datenmodell, `spaces-domain.ts` — dieselbe Regel
// entscheidet dort auch über die Meldung der laufenden App. Hier kommt nur dazu,
// WER daraufhin tatsächlich einen Weck-Ruf bekommt.

// ── Wandernder Startpunkt des Deckels ────────────────────────────────────────

const WAKE_CURSOR_KEY = localKey("aregoland_space_wake_cursor", {
  stays: "transport",
  why: "Wandernder Startpunkt des Weckruf-Deckels dieses Geräts.",
});

function readCursors(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(WAKE_CURSOR_KEY) ?? '{}');
    return raw && typeof raw === 'object' ? raw as Record<string, number> : {};
  } catch {
    return {};
  }
}

function writeCursor(spaceId: string, value: number): void {
  try {
    const all = readCursors();
    // Nicht unbegrenzt wachsen lassen: der Zeiger ist reine Fairness-Kosmetik,
    // ein verlorener Wert kostet nichts als eine Runde am alten Startpunkt.
    all[spaceId] = value % 1_000_000;
    writeLocal(WAKE_CURSOR_KEY, JSON.stringify(all));
  } catch {
    /* Kein Speicher — dann eben ohne Wandern. */
  }
}

/**
 * Turns the list so that it starts at the stored pointer. For that the order
 * must be STABLE (sorted by device ID) — the roster order changes with every
 * merge, and then the pointer would point somewhere else each time and the
 * roaming would be chance instead of taking turns.
 *
 * Used twice and on purpose with the same pointer: over the PEOPLE (who comes
 * next) and within one person over their DEVICES (which of them gets the one
 * slot this event). Both are the same fairness question one floor apart.
 */
function rotate(ids: readonly string[], cursor: number): string[] {
  if (ids.length <= 1) return [...ids];
  const sorted = [...ids].sort();
  const start = ((cursor % sorted.length) + sorted.length) % sorted.length;
  return [...sorted.slice(start), ...sorted.slice(0, start)];
}

// ── Wecken ───────────────────────────────────────────────────────────────────

/**
 * Minimal view of the house — the selection needs no more.
 *
 * `memberDevices` and `removedMembers` are what makes a member a person: the
 * account-signed device proof (1221b) says under which IDs they are reachable,
 * and a removal note takes a device out of it again (`narrowMemberDevices` —
 * the one rule, called here, not written out a second time).
 */
export interface WakeSpaceView {
  id: string;
  members?: readonly Pick<SpaceMember, 'deviceId' | 'wake' | 'memberDevices'>[];
  removedMembers?: readonly { deviceId: string }[];
}

/** Die Empfänger eines Haus-Ereignisses, nach Klasse getrennt. */
export interface SpaceWakeTargets {
  important?: readonly (string | undefined | null)[];
  chat?: readonly (string | undefined | null)[];
}

/** What one house event wakes — the devices it calls, and how many PEOPLE that is. */
export interface SpaceWakeSelection {
  /** The devices the wake-up call goes to, in the order it goes. */
  devices: string[];
  /**
   * How many people are reached with it — by that much the pointer moves on.
   *
   * Counted in people and not in sends, because the pointer walks the MEMBERS:
   * it decides who comes next event, and a person who cost two sends must not
   * push two positions forward.
   */
  people: number;
}

/**
 * WHOM does this event wake? The whole selection rule, without sending — a pure
 * function, so it can be checked without network and without keys.
 *
 * Order and cap:
 *  1. Resolve every named ID to its MEMBER (`memberHasDevice` — a caller may
 *     well name a sibling device, e.g. an @mention of someone writing from
 *     their PC). An ID that belongs to no member stays a member of its own with
 *     the default preference; that is the founder a joiner wakes, who is not in
 *     any roster we hold.
 *  2. Filter by wake-up preference (`mayWake`), drop my own PERSON (not just
 *     the device in my hand) and duplicates.
 *  3. `important` before `chat` — if the cap does not reach, the personal one
 *     goes out first.
 *  4. Within a class start at the stored pointer, so that over several events
 *     everybody has their turn.
 *  5. Hand the slots out BREADTH-FIRST over the people: one device each first,
 *     only then the second one. Depth-first, a person with three devices would
 *     eat the whole event.
 *  6. Cut at `cap` — by default the whole {@link SPACE_WAKE_BUDGET}; the sender
 *     passes what the running minute still carries.
 */
export function selectSpaceWakeTargets(
  space: WakeSpaceView,
  selfDeviceId: string,
  targets: SpaceWakeTargets,
  cursor: number,
  cap: number = SPACE_WAKE_BUDGET,
): SpaceWakeSelection {
  if (cap <= 0) return { devices: [], people: 0 };
  // A removed device stays out — including as the sibling of a member whose
  // proof still names it. The roster narrows it at the merge already; measured
  // here a second time because a wake-up call is the one place where a stale
  // proof would ring on a device that is out of the house (fail-closed).
  const removed = new Set(
    (space.removedMembers ?? []).map(r => r?.deviceId).filter((id): id is string => !!id),
  );
  const members = (space.members ?? [])
    .filter(m => !!m?.deviceId)
    .map(m => narrowMemberDevices(m, removed));
  // Device → member, built once. A 300-member house has every member as a chat
  // target, and a lookup that walks the roster per name would be that number
  // squared on a telephone. The precedence is the one from `findSpaceMember`:
  // the member ID always beats a sibling claim of somebody else.
  const byDevice = new Map<string, (typeof members)[number]>();
  for (const m of members) byDevice.set(m.deviceId, m);
  for (const m of members) {
    for (const id of memberDeviceIds(m)) if (!byDevice.has(id)) byDevice.set(id, m);
  }
  const memberFor = (id: string) => byDevice.get(id);
  const me = memberFor(selfDeviceId);

  /** One recipient: their member ID and every device they are reachable under. */
  interface WakePerson { anchor: string; devices: string[] }

  const allowed = (
    ids: readonly (string | undefined | null)[] | undefined,
    cls: SpaceWakeClass,
  ): WakePerson[] => {
    const out = new Map<string, WakePerson>();
    for (const id of ids ?? []) {
      if (!id || removed.has(id)) continue;
      const member = memberFor(id);
      // Nobody wakes themselves — and that is the person, not one device of
      // theirs: writing from the PC must not ring my own phone out of the house.
      if (member ? member.deviceId === me?.deviceId : id === selfDeviceId) continue;
      if (!mayWake(member ? memberWakePref(member) : DEFAULT_SPACE_WAKE_PREF, cls)) continue;
      const anchor = member?.deviceId ?? id;
      if (out.has(anchor)) continue;
      out.set(anchor, { anchor, devices: member ? memberDeviceIds(member) : [id] });
    }
    return [...out.values()];
  };

  /** Start the class at the stored pointer — stable order, see {@link rotate}. */
  const roam = (people: WakePerson[]): WakePerson[] => {
    const byAnchor = new Map(people.map(p => [p.anchor, p] as const));
    return rotate([...byAnchor.keys()], cursor).map(a => byAnchor.get(a)!);
  };
  const order: WakePerson[] = [];
  const queued = new Set<string>();
  for (const person of [
    ...roam(allowed(targets.important, 'important')),
    ...roam(allowed(targets.chat, 'chat')),
  ]) {
    if (queued.has(person.anchor)) continue;
    queued.add(person.anchor);
    order.push(person);
  }

  // Breadth-first: round 0 gives every person one device, round 1 their second.
  // Which device that is rotates with the same pointer — otherwise the call
  // would always land on the member ID, and a switched-off PC would go on
  // swallowing every event (the 1296 finding).
  const devices: string[] = [];
  const sent = new Set<string>();
  const reached = new Set<string>();
  const rounds = order.reduce((max, p) => Math.max(max, p.devices.length), 0);
  for (let round = 0; round < rounds && devices.length < cap; round++) {
    for (const person of order) {
      if (devices.length >= cap) break;
      const id = rotate(person.devices, cursor)[round];
      if (!id || sent.has(id)) continue;
      sent.add(id);
      devices.push(id);
      reached.add(person.anchor);
    }
  }
  return { devices, people: reached.size };
}

/**
 * Wake the recipients of ONE house event — content-free (`kind: 'space'` →
 * „Neues aus dem Haus"), filtered by their wake-up preference, capped and with
 * a roaming starting point.
 *
 * Both classes belong in ONE call: two calls would each have their own cap and
 * together produce twice as many wake-up calls as the minute budget bears.
 *
 * Best-effort — errors are swallowed, the thing itself travels its own way
 * anyway (house sync/gossip); the wake-up call only makes somebody look.
 */
export function wakeSpaceMembers(
  identity: { deviceId: string; publicKeyJwk: JsonWebKey } | null,
  space: WakeSpaceView | null | undefined,
  targets: SpaceWakeTargets,
): void {
  if (!identity?.deviceId || !space?.id) return;
  // 1097: Ein totes Haus weckt niemanden mehr. Der Weck-Ruf läuft NICHT über
  // `sendSpaceSync` (er geht inhaltsfrei über den Push-Weg) und braucht darum
  // seine eigene Sperre.
  if (isSpaceDead(space.id)) return;
  let key: ReturnType<typeof getSigningKey>;
  try {
    key = getSigningKey(identity as Parameters<typeof getSigningKey>[0]);
  } catch {
    return; // ohne Signier-Schlüssel kein Weck-Ruf (best-effort)
  }
  const cursor = readCursors()[space.id] ?? 0;
  // Plan only what the running minute still carries. The quota in
  // `push-wakeup.ts` keeps the hard word — it counts what really went out and
  // sees the other houses of this device too — but whoever plans past it moves
  // the pointer over people nobody woke (1296).
  const picked = selectSpaceWakeTargets(
    space, identity.deviceId, targets, cursor, freeSpaceWakeSlots(),
  );
  for (const target of picked.devices) {
    void sendWakeup(identity.deviceId, key, target, identity.publicKeyJwk, 'space');
  }
  // Move on by as many PEOPLE as were served this time — the next event brings
  // the next ones. Devices are not counted: a person with two of them must not
  // push the queue two positions forward.
  if (picked.people > 0) writeCursor(space.id, cursor + picked.people);
}

// ── Den eigenen Wunsch veröffentlichen ───────────────────────────────────────

/** Nachricht „mein Weck-Wunsch für dieses Haus" — reist im Haus-Sync-Envelope. */
export interface SpaceWakePrefMessage {
  kind: 'space-wake-pref';
  /** Klartext-Routing-Hilfe für den Server (wie bei allen Haus-Sync-Nachrichten). */
  space_id: string;
  /**
   * Wessen Wunsch. Wird NUR angenommen, wenn das die libsignal-authentifizierte
   * Absender-ID des Envelopes ist — sonst könnte jedes Mitglied jedes andere
   * stummstellen.
   */
  device_id: string;
  wake: SpaceWakePref;
  /** LWW-Stempel (ISO). */
  wake_at: string;
}

/** True, wenn ein entschlüsselter Sync-Payload ein Weck-Wunsch ist. */
export function isSpaceWakePrefMessage(payload: unknown): payload is SpaceWakePrefMessage {
  return !!payload && typeof payload === 'object'
    && (payload as { kind?: unknown }).kind === 'space-wake-pref';
}

/** Roh-Stand aus dem Speicher — bewusst NICHT `loadSpaces()`, dessen
 * Normalisierung würde beim Zurückschreiben Bestandsdaten materialisieren, die
 * wir hier gar nicht anfassen (gleiche Haltung wie `space-member-seen.ts`). */
function readRawSpaces(): Space[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
    return Array.isArray(raw) ? raw as Space[] : [];
  } catch { return []; }
}

/**
 * Setzt `wake`/`wakeAt` an genau einem Mitglieds-Eintrag und schreibt zurück.
 * Rührt sonst nichts am Haus an — kein Versions-Inkrement, keine Probe: der
 * Wunsch ist eine Randnotiz am Roster, keine Haus-Änderung. Ein 300er-Haus soll
 * sich nicht selbst zufunken, weil jemand seine Meldungen umstellt.
 */
function applyWakePref(spaceId: string, deviceId: string, wake: SpaceWakePref, wakeAt: string): boolean {
  const spaces = readRawSpaces();
  const idx = spaces.findIndex(s => s?.id === spaceId);
  if (idx < 0) return false;
  const members: SpaceMember[] = spaces[idx].members ?? [];
  const mIdx = members.findIndex(m => m?.deviceId === deviceId);
  // Kein Eintrag = kein Mitglied. Ein Weck-Wunsch legt NIE ein Mitglied an —
  // sonst schriebe sich ein Fremder mit bekannter Haus-ID in den Roster.
  if (mIdx < 0) return false;
  const cur = members[mIdx];
  const curStamp = cur.wakeAt ? (Date.parse(cur.wakeAt) || 0) : 0;
  // Nur vorwärts. Ein gleicher Wert mit frischerem Stempel geht bewusst DURCH:
  // ein ausdrückliches Umstellen soll auch dann erneut hinausgehen, wenn hier
  // schon derselbe Wert steht — sonst erführe ein Mitglied, das beim letzten Mal
  // offline war, es nie über den direkten Weg.
  if (curStamp >= (Date.parse(wakeAt) || 0)) return false;
  const nextMembers = members.slice();
  nextMembers[mIdx] = { ...cur, wake, wakeAt };
  const next = spaces.slice();
  next[idx] = { ...next[idx], members: nextMembers };
  // 1445: `false` heißt, der neue Stand liegt nirgends — dann darf diese Stelle
  // auch kein „übernommen" melden, sonst geht ein Weckruf hinaus, den dieses
  // Gerät selbst nicht kennt.
  if (!writeLocal(SPACES_KEY, JSON.stringify(next))) return false;
  notifySpacesChanged();
  return true;
}

/**
 * Wie viele Mitglieder der Wunsch beim Umstellen DIREKT erreicht.
 *
 * Direkt an mehrere statt nur an den Gründer (anders als das Lebenszeichen,
 * 6.81): der Gründer verteilt erst mit seinem 6-Stunden-Takt weiter, und ein
 * „Stumm", das sechs Stunden lang noch piept, ist keins. Jedes Mitglied ist ein
 * möglicher Absender und braucht den Wunsch selbst.
 *
 * Aber nicht an ALLE: `POST /space-sync` ist auf 600 Anfragen/Minute je Absender
 * gedeckelt — ein Schul-Haus mit 500 Mitgliedern risse das mit EINEM Klick und
 * bremste danach die echten Syncs desselben Geräts aus. 50 ist reichlich unter
 * der Grenze und deckt jedes Haus, in dem wirklich alle miteinander reden.
 */
const WAKE_PREF_DIRECT_FANOUT_MAX = 50;

/**
 * Den eigenen Weck-Wunsch für ein Haus setzen und den anderen Mitgliedern
 * mitteilen.
 *
 * Wer über den Deckel fällt, zieht den Wunsch beiläufig über den Roster des
 * nächsten Haus-Syncs nach (`buildSyncPayload`) — er geht also niemandem
 * verloren, er kommt bei den Übrigen nur später an. Zuerst bedient werden die
 * ZULETZT AKTIVEN (`lastSeen`, 6.81): wer gerade im Haus schreibt, ist der, von
 * dem als Nächstes ein Weck-Ruf käme. Der Gründer ist immer dabei — über ihn
 * läuft die Weiterverteilung an alle anderen.
 */
export function publishSpaceWakePref(spaceId: string, wake: SpaceWakePref): void {
  if (!spaceId) return;
  const myId = hausIdentity(spaceId)?.deviceId;
  if (!myId) return;
  // 1221: Der Wunsch gehört der PERSON. Stelle ich am PC „stumm", muss er in den
  // Roster-Eintrag MEINES Mitglieds — sonst schriebe mein Zweitgerät an einen
  // Eintrag, den es gar nicht gibt, und der Schalter bliebe dort wirkungslos.
  const space = readRawSpaces().find(s => s?.id === spaceId);
  const memberId = (space?.members ?? []).find(m => m && memberHasDevice(m, myId))?.deviceId ?? myId;
  const wakeAt = new Date().toISOString();
  if (!applyWakePref(spaceId, memberId, wake, wakeAt)) return;

  const message: SpaceWakePrefMessage = {
    kind: 'space-wake-pref',
    space_id: spaceId,
    device_id: memberId,
    wake,
    wake_at: wakeAt,
  };
  for (const target of directFanoutTargets(space, memberId)) {
    sendSpaceSync(target, message).catch(() => { /* offline — der Roster holt es nach */ });
  }
}

/** Die Empfänger der Sofort-Mitteilung: Gründer zuerst, dann die zuletzt
 * Aktiven, gedeckelt auf {@link WAKE_PREF_DIRECT_FANOUT_MAX}. */
function directFanoutTargets(space: Space | undefined, myId: string): string[] {
  const members = (space?.members ?? []).filter(m => m?.deviceId && m.deviceId !== myId);
  const stamp = (m: SpaceMember) => (m.lastSeen ? (Date.parse(m.lastSeen) || 0) : 0);
  const byActivity = [...members].sort((a, b) => stamp(b) - stamp(a));
  const picked: string[] = [];
  const founderId = space?.founderId;
  if (founderId && founderId !== myId && members.some(m => memberHasDevice(m, founderId))) {
    picked.push(founderId);
  }
  for (const m of byActivity) {
    if (picked.length >= WAKE_PREF_DIRECT_FANOUT_MAX) break;
    if (!picked.includes(m.deviceId)) picked.push(m.deviceId);
  }
  return picked;
}

/**
 * Beim Öffnen eines Hauses: weicht mein Roster-Eintrag von meiner tatsächlichen
 * Einstellung ab, wird er mit frischem Stempel richtiggestellt.
 *
 * Zwei Fälle, beide real: ein anderes eigenes Gerät hat den Modus umgestellt und
 * dieses hier hat es noch nicht veröffentlicht — oder ein Mitglied hat meinen
 * Eintrag im Roster gefälscht (der Wunsch ist nicht signiert, siehe
 * `SpaceMember.wake`). In beiden Fällen gewinnt, was auf DIESEM Gerät in den
 * Einstellungen steht.
 *
 * @param localPref Der wirksame Modus aus den lokalen Einstellungen.
 */
export function reassertSpaceWakePref(spaceId: string, localPref: SpaceWakePref): void {
  if (!spaceId) return;
  const myId = hausIdentity(spaceId)?.deviceId;
  if (!myId) return;
  const space = readRawSpaces().find(s => s?.id === spaceId);
  const me = (space?.members ?? []).find(m => m && memberHasDevice(m, myId));
  if (!me) return;
  // Nichts veröffentlicht und Standard gewollt → korrekt so, kein Verkehr.
  if (!me.wake && localPref === DEFAULT_SPACE_WAKE_PREF) return;
  if (memberWakePref(me) === localPref) return;
  publishSpaceWakePref(spaceId, localPref);
}

/**
 * Eingehenden Weck-Wunsch übernehmen.
 *
 * `senderDeviceId` ist die libsignal-AUTHENTIFIZIERTE Absender-ID des Envelopes
 * (entschlüsselt nur mit passender 1:1-Session → nicht fälschbar): ein Mitglied
 * darf nur seinen EIGENEN Wunsch setzen. Der Stempel wird gegen die Zukunft
 * gekappt, damit ein Ewigkeits-Stempel keine spätere Änderung dauerhaft
 * aussperrt (dieselbe Kappung wie im Roster-Merge).
 *
 * Löst KEINEN Weiter-Sync aus — der Wert reist beiläufig im nächsten Roster mit.
 */
export function applyIncomingWakePref(payload: SpaceWakePrefMessage, senderDeviceId: string): void {
  if (!senderDeviceId) return;
  if (typeof payload.device_id !== 'string' || !payload.device_id) return;
  if (typeof payload.space_id !== 'string' || !payload.space_id) return;
  if (typeof payload.wake_at !== 'string' || !Date.parse(payload.wake_at)) return;
  // 1221: Weiterhin nur der EIGENE Wunsch — aber von jedem Gerät des Mitglieds.
  // Maßstab ist der geprüfte Geräte-Beweis im LOKALEN Roster, nicht die
  // Behauptung des Absenders (S17).
  if (payload.device_id !== senderDeviceId) {
    const claimSpace = readRawSpaces().find(s => s?.id === payload.space_id);
    const claimed = (claimSpace?.members ?? []).find(m => m?.deviceId === payload.device_id);
    if (!claimed || !memberHasDevice(claimed, senderDeviceId)) return;
  }
  const myId = hausIdentity(payload.space_id)?.deviceId;
  // Den EIGENEN Wunsch nie von außen setzen lassen. Er kann hier nur ankommen,
  // wenn ein Zweitgerät mit derselben Geräte-ID sendet (gibt es nicht) oder
  // jemand die Absender-Prüfung ausgehebelt hat — beides kein Grund, die
  // Einstellung dieses Geräts zu überschreiben.
  if (myId && senderDeviceId === myId) return;
  const nowMs = Date.now();
  const stamp = Date.parse(payload.wake_at);
  const clamped = stamp > nowMs + 5 * 60 * 1000 ? new Date(nowMs).toISOString() : payload.wake_at;
  applyWakePref(payload.space_id, payload.device_id, normalizeSpaceWakePref(payload.wake), clamped);
}

/** Nur für Tests: den wandernden Startpunkt zurücksetzen. */
export function resetSpaceWakeCursorForTests(): void {
  try { localStorage.removeItem(WAKE_CURSOR_KEY); } catch { /* egal */ }
}
