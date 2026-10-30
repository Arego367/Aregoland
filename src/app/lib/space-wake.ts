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
import type { SpaceMember, SpaceWakePref } from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { isSpaceDead } from '@/app/lib/space-death';
import { localKey } from "@/app/lib/local-store";
import { houseLine, houseLineAct, houseText, type HouseSyncRules } from '@/app/lib/core/house-core';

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

// 4008a: the pointer, the selection and the roster writes are the core's
// (`core/src/cards/house/line/wake.rs`); the record stays declared here.
const WAKE_CURSOR_KEY = localKey("aregoland_space_wake_cursor", {
  stays: "transport",
  why: "Wandernder Startpunkt des Weckruf-Deckels dieses Geräts.",
});
// The store door's declaration of the record the core reads and writes.
void WAKE_CURSOR_KEY;

/** What only the web answers the wake rules: this device's id in a house. */
const WAKE_RULES: HouseSyncRules = {
  myDeviceId: (spaceId: string) => hausIdentity(spaceId)?.deviceId ?? null,
};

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
  return JSON.parse(houseLine<string>("selectSpaceWakeTargets", {
    space: houseText(space), selfDeviceId: houseText(selfDeviceId), targets: houseText(targets),
    cursor: houseText(cursor), cap: houseText(cap),
  })) as SpaceWakeSelection;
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
  // Plan only what the running minute still carries. The quota in
  // `push-wakeup.ts` keeps the hard word — it counts what really went out and
  // sees the other houses of this device too — but whoever plans past it moves
  // the pointer over people nobody woke (1296). The core moves the pointer on
  // by as many PEOPLE as were served (devices are not counted).
  const devices = JSON.parse(houseLineAct<string>("wakeSpaceMembers", {
    space: houseText(space), selfDeviceId: houseText(identity.deviceId), targets: houseText(targets),
    cap: houseText(freeSpaceWakeSlots()),
  })) as string[];
  for (const target of devices) {
    void sendWakeup(identity.deviceId, key, target, identity.publicKeyJwk, 'space');
  }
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
  // Only `kind` crosses into the core, not a whole house payload.
  const view = payload && typeof payload === 'object' ? { kind: (payload as { kind?: unknown }).kind } : payload;
  return houseLine<boolean>("isSpaceWakePrefMessage", { payload: houseText(view) });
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
// 4008a: the number is the core's `DIRECT_FANOUT_MAX` (`line/wake.rs`).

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
  sendWakePref(houseLineAct<WakePrefOut | null>("publishSpaceWakePref", { spaceId: houseText(spaceId), wake: houseText(wake) }, WAKE_RULES));
}

/** What the core wrote into the own roster entry, and to whom it goes now. */
interface WakePrefOut {
  message: string;
  targets: string;
}

/** The roster changed — tell the screens, and the members it reaches directly. */
function sendWakePref(out: WakePrefOut | null): void {
  if (!out) return;
  notifySpacesChanged();
  const message = JSON.parse(out.message) as SpaceWakePrefMessage;
  for (const target of JSON.parse(out.targets) as string[]) {
    sendSpaceSync(target, message).catch(() => { /* offline — der Roster holt es nach */ });
  }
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
  sendWakePref(houseLineAct<WakePrefOut | null>("reassertSpaceWakePref", { spaceId: houseText(spaceId), localPref: houseText(localPref) }, WAKE_RULES));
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
  if (houseLineAct<boolean>("applyIncomingWakePref", { payload: houseText(payload), senderDeviceId: houseText(senderDeviceId) }, WAKE_RULES)) {
    notifySpacesChanged();
  }
}

/** Nur für Tests: den wandernden Startpunkt zurücksetzen. */
export function resetSpaceWakeCursorForTests(): void {
  houseLineAct("resetSpaceWakeCursorForTests", {});
}
