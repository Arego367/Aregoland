/**
 * Weck-Rufe aus einem Haus — wer wird bei GESCHLOSSENER App geweckt (Deckblatt 880).
 *
 * DAS PROBLEM. Der Haus-Modus („Alle / Nur Erwähnungen / Stumm", Card 2.4.24)
 * konnte bis hierher nur die Meldungen der LAUFENDEN App gaten. Am gesperrten
 * Handy zeigt die Meldung die native Hülle, während die Web-Schicht gar nicht
 * läuft — dort ist nichts mehr zu filtern. Und filtern ließe sich auch nichts:
 * der Weck-Ruf ist inhaltsfrei, er trägt kein `spaceId` (der Server darf das
 * Haus nie erfahren, S2). Folge: „Alle" weckte nie bei normalem Chat (der
 * Schalter war insoweit tot), und „Stumm" hielt am gesperrten Handy nicht — eine
 * @Erwähnung aus einem stummen Haus weckte trotzdem.
 *
 * DIE LÖSUNG. Wenn der EMPFÄNGER nicht mehr filtern kann, muss der ABSENDER
 * schon gar nicht erst wecken. Dafür veröffentlicht jedes Mitglied seinen
 * Weck-Wunsch für dieses eine Haus im Roster (`SpaceMember.wake`, siehe dort für
 * das Vertrauensmodell), und der Absender liest ihn, bevor er weckt. Kein
 * zusätzliches Server-Wissen: der Wunsch reist E2E im Haus-Sync, der Weck-Ruf
 * selbst bleibt inhaltsfrei wie bisher.
 *
 * DREI REGELN, die hier zusammenlaufen:
 *
 *  1. **Klasse schlägt Wunsch.** `important` (@Erwähnung, News/Ankündigung,
 *     Moderator-Ereignisse) weckt jeden außer „Stumm"; `chat` (die normale
 *     Nachricht) weckt nur, wer ausdrücklich „Alle" gewählt hat. Standard bleibt
 *     „Nur Erwähnungen" (Aras 873o) — wer nichts gewählt hat, wird von Chat
 *     nicht geweckt.
 *  2. **Wichtiges zuerst.** Reicht der Deckel nicht für alle, gehen die
 *     `important`-Empfänger zuerst raus. Eine @Erwähnung ist persönlich, eine
 *     Chat-Nachricht ist es nicht.
 *  3. **Der Deckel wandert.** Bei mehr Empfängern als Plätzen rückt der
 *     Startpunkt jedes Mal weiter (Zeiger je Haus). Sonst hielte „Alle" für die
 *     immer gleichen drei Mitglieder am Listen-Anfang und für alle anderen nie.
 *
 * Die Mengen-Grenzen selbst stehen woanders und bleiben: der Deckel hier
 * ({@link SPACE_WAKEUP_CAP}) und das Server-Limit von 5 Weck-Rufen/Minute pro
 * Absender, gegen das `push-wakeup.ts` das Haus-Kontingent deckelt, damit ein
 * Haus-Fan-Out nie die 1:1-Nachricht desselben Nutzers verdrängt.
 */

import { getSigningKey, loadIdentity } from '@/app/auth/identity';
import { sendWakeup } from '@/app/lib/signal/push-wakeup';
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
  type SpaceWakePref, memberHasDevice } from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { isSpaceDead } from '@/app/lib/space-death';
import { writeLocal, localKey } from "@/app/lib/local-store";

/**
 * Wie viele Mitglieder ein einzelnes Haus-Ereignis höchstens weckt.
 *
 * Das Server-Limit ist 5 Weck-Rufe/Minute pro ABSENDER — geteilt mit allen
 * anderen Weck-Rufen desselben Geräts (1:1-Nachricht, Kontakt, Termin …). Darum
 * liegt der Deckel bei 3 und nicht bei 5: sonst verbraucht ein einziger
 * Haus-Beitrag das ganze Minuten-Budget. Den harten Vorrang der 1:1-Nachricht
 * setzt zusätzlich `push-wakeup.ts` durch; dieser Deckel hält den Fan-Out schon
 * an der Quelle klein.
 *
 * Wer nicht mehr in den Deckel passt, erfährt es beim nächsten Öffnen des
 * Hauses — bekannte Grenze, bewusst nicht „gelöst". Durch den wandernden
 * Startpunkt trifft sie aber nicht immer dieselben.
 */
export const SPACE_WAKEUP_CAP = 3;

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
 * Dreht die Liste so, dass sie beim gespeicherten Zeiger beginnt. Die Reihenfolge
 * muss dafür STABIL sein (nach Geräte-ID sortiert) — die Roster-Reihenfolge
 * ändert sich mit jedem Merge, dann zeigte der Zeiger jedes Mal woandershin und
 * das Wandern wäre Zufall statt Reihum.
 */
function rotate(ids: readonly string[], cursor: number): string[] {
  if (ids.length <= 1) return [...ids];
  const sorted = [...ids].sort();
  const start = ((cursor % sorted.length) + sorted.length) % sorted.length;
  return [...sorted.slice(start), ...sorted.slice(0, start)];
}

// ── Wecken ───────────────────────────────────────────────────────────────────

/** Minimal-Sicht auf das Haus — mehr braucht die Auswahl nicht. */
export interface WakeSpaceView {
  id: string;
  members?: readonly Pick<SpaceMember, 'deviceId' | 'wake'>[];
}

/** Die Empfänger eines Haus-Ereignisses, nach Klasse getrennt. */
export interface SpaceWakeTargets {
  important?: readonly (string | undefined | null)[];
  chat?: readonly (string | undefined | null)[];
}

/**
 * WEN weckt dieses Ereignis? Die ganze Auswahl-Regel, ohne zu senden — reine
 * Funktion, damit sie sich ohne Netz und Schlüssel prüfen lässt.
 *
 * Reihenfolge und Deckel:
 *  1. Nach Weck-Wunsch filtern (`mayWake`), sich selbst und Doppelte raus.
 *  2. `important` vor `chat` — reicht der Deckel nicht, geht das Persönliche
 *     zuerst raus.
 *  3. Innerhalb einer Klasse beim gespeicherten Zeiger beginnen, damit über
 *     mehrere Ereignisse hinweg jeder mal drankommt.
 *  4. Auf {@link SPACE_WAKEUP_CAP} kürzen.
 */
export function selectSpaceWakeTargets(
  space: WakeSpaceView,
  selfDeviceId: string,
  targets: SpaceWakeTargets,
  cursor: number,
): string[] {
  const prefById = new Map<string, SpaceWakePref>();
  for (const m of space.members ?? []) {
    if (m?.deviceId) prefById.set(m.deviceId, memberWakePref(m));
  }
  const allowed = (ids: readonly (string | undefined | null)[] | undefined, cls: SpaceWakeClass): string[] => {
    const out = new Set<string>();
    for (const id of ids ?? []) {
      if (!id || id === selfDeviceId) continue;
      if (!mayWake(prefById.get(id) ?? DEFAULT_SPACE_WAKE_PREF, cls)) continue;
      out.add(id);
    }
    return [...out];
  };
  const ordered = [
    ...rotate(allowed(targets.important, 'important'), cursor),
    ...rotate(allowed(targets.chat, 'chat'), cursor),
  ];
  const picked: string[] = [];
  const seen = new Set<string>();
  for (const target of ordered) {
    if (seen.has(target)) continue;
    seen.add(target);
    picked.push(target);
    if (picked.length >= SPACE_WAKEUP_CAP) break;
  }
  return picked;
}

/**
 * Die Empfänger EINES Haus-Ereignisses wecken — inhaltsfrei (`kind: 'space'` →
 * „Neues aus dem Haus"), gefiltert nach ihrem Weck-Wunsch, gedeckelt und mit
 * wanderndem Startpunkt.
 *
 * Beide Klassen gehören in EINEN Aufruf: zwei Aufrufe hätten jeder ihren eigenen
 * Deckel und würden zusammen doppelt so viele Weck-Rufe erzeugen, wie das
 * Minuten-Budget verträgt.
 *
 * Best-effort — Fehler werden geschluckt, die Sache selbst reist ohnehin ihren
 * eigenen Weg (Haus-Sync/Gossip); der Weck-Ruf sorgt nur dafür, dass jemand
 * hinschaut.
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
  const picked = selectSpaceWakeTargets(space, identity.deviceId, targets, cursor);
  for (const target of picked) {
    void sendWakeup(identity.deviceId, key, target, identity.publicKeyJwk, 'space');
  }
  // Um so viele Plätze weiterrücken, wie diesmal vergeben wurden — beim nächsten
  // Ereignis kommen die Nächsten dran.
  if (picked.length > 0) writeCursor(space.id, cursor + picked.length);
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
  const myId = loadIdentity()?.deviceId;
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
  const myId = loadIdentity()?.deviceId;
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
  const myId = loadIdentity()?.deviceId;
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
