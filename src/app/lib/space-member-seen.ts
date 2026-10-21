/**
 * Lebenszeichen im Haus — „zuletzt hier".
 *
 * Aras' Entscheidung (Deckblatt 903): Die Frage ist NICHT „lebt das Konto
 * noch" (das bräuchte den Server und verriete ihm, wer in welchem Haus ist),
 * sondern „ist der hier aktiv". Die zweite beantwortet das Haus allein, P2P.
 *
 * Jedes Mitglied stempelt beim ÖFFNEN eines Hauses seinen eigenen Eintrag
 * (`SpaceMember.lastSeen`) und schickt den Stempel dem Gründer. Der Gründer
 * sieht in der Mitglieder-Liste „zuletzt hier: vor 8 Monaten" und entscheidet
 * selbst, was er damit macht. Der Server kommt nicht vor: der Stempel reist
 * E2E-verschlossen über denselben Haus-Sync-Envelope wie alles andere, der
 * Server sieht nur den opaken Umschlag und speichert ihn nicht (379a — kein
 * Inbox-Puffer, nur Live-Zustellung).
 *
 * DREI Sachen, die den Verkehr klein halten (Fan-Out-Grenzen, Card 6.23):
 *
 * 1. **Kein eigener Voll-Sync.** Das Lebenszeichen bumpt die Space-Version
 *    NICHT und löst keinen `space-version-probe` aus. Ein 300er-Haus würde
 *    sich sonst dauernd selbst zufunken (jedes Mitglied an jedes = N²).
 * 2. **Nur an den Gründer.** Eine kleine Nachricht an EINEN Empfänger statt an
 *    alle. Der Gründer redistribuiert sie beiläufig: sein eigener 6h-Heartbeat
 *    (`founderLastSeen`, Card 6.26) geht ohnehin an alle Mitglieder und trägt
 *    den Roster samt aller `lastSeen` mit. Verkehr also 2N statt N² pro Takt.
 * 3. **Takt 6h**, derselbe wie der Gründer-Heartbeat. Wer sein Haus zehnmal am
 *    Tag öffnet, schickt trotzdem höchstens alle 6 Stunden ein Lebenszeichen.
 *
 * Zusätzlich reist `lastSeen` in JEDEM Roster mit (`buildSyncPayload`) — es
 * fährt also in den Syncs mit, die ohnehin fahren. Die Nachricht hier ist der
 * garantierte Weg, das Mitreisen die kostenlose Zugabe.
 *
 * Der Stempel ist selbst gesetzt und nicht signiert — man kann sich „aktiv"
 * schummeln. Bewusst nicht dagegen gebaut: die einzige Folge wäre, dass ein
 * Gründer einen nicht aufräumt. Die gefährliche Gegenrichtung (jemanden
 * fälschlich als verwaist hinstellen) ist ausgeschlossen — der Merge ist
 * monoton, ein älterer Stempel gewinnt nie, und Zukunfts-Stempel werden
 * gekappt (`clampMemberStamps`).
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';

import { sendSpaceSync } from '@/app/lib/spaces-api';
import { memberHasDevice, SPACES_KEY, type Space, type SpaceMember } from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { writeLocal } from "@/app/lib/local-store";
import { isFounderSender } from "@/app/lib/founder-acting";

/**
 * Takt des Lebenszeichens. Gleich dem Gründer-Heartbeat (Card 6.26): wer sein
 * Haus mehrfach am Tag öffnet, stempelt trotzdem nur alle 6h neu. Die Anzeige
 * ist auf Wochen/Monate gemünzt, feiner muss sie nicht sein.
 */
export const MEMBER_SEEN_REFRESH_MS = 6 * 60 * 60 * 1000;

/** Toleranz für Uhren-Versatz beim Kappen eines Zukunfts-Stempels. Spiegelt
 * `CLOCK_SKEW_TOLERANCE_MS` in `spaces-domain.ts`. */
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

// ── Transport-Nutzlast (reist über den Haus-Sync-Envelope) ───────────────────
//
// `kind: 'space-member-seen'` diskriminiert sie vom Voll-Sync und den anderen
// Domänen (`space-room-rights`, `cloud-folder-key`, `space-cloud-index`, …).
// `space_id` ist die Klartext-Routing-Hilfe für den Server, alles andere liegt
// im verschlüsselten Teil.

export interface SpaceMemberSeenMessage {
  kind: 'space-member-seen';
  space_id: string;
  /**
   * Wessen Lebenszeichen. Der Empfänger nimmt es NUR an, wenn das die
   * libsignal-authentifizierte Absender-ID des Envelopes ist — sonst könnte
   * jedes Mitglied jedes andere „am Leben halten".
   */
  device_id: string;
  /** ISO-Zeitstempel des Öffnens. */
  last_seen: string;
}

/** True, wenn ein entschlüsselter Sync-Payload ein Lebenszeichen ist. */
export function isSpaceMemberSeenMessage(payload: unknown): payload is SpaceMemberSeenMessage {
  return !!payload && typeof payload === 'object'
    && (payload as { kind?: unknown }).kind === 'space-member-seen';
}

// ── Helfer ───────────────────────────────────────────────────────────────────

/** Roh-Stand aus dem Speicher — bewusst NICHT `loadSpaces()`: dessen
 * Normalisierung (z.B. `joinedAt` aus `createdAt` auffüllen) würde beim
 * Zurückschreiben Bestandsdaten materialisieren, die wir hier gar nicht
 * anfassen. Gleiche Haltung wie der Gründer-Heartbeat in `SpacesScreen.tsx`. */
function readRawSpaces(): Space[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
    return Array.isArray(raw) ? raw as Space[] : [];
  } catch { return []; }
}

function writeRawSpaces(spaces: Space[]): void {
  writeLocal(SPACES_KEY, JSON.stringify(spaces));
  notifySpacesChanged();
}

function stampMs(iso: string | undefined): number {
  return iso ? (Date.parse(iso) || 0) : 0;
}

/**
 * Wie viele Tage ist das Lebenszeichen eines Mitglieds her? `null` = es liegt
 * gar keines vor (Bestands-Mitglied, das das Haus seit der Einführung nicht
 * geöffnet hat, oder ein Gerät, dessen Stempel uns noch nicht erreicht hat).
 *
 * `null` heißt AUSDRÜCKLICH NICHT „inaktiv" — es heißt „wir wissen es nicht".
 * Wer daraus eine Aufräum-Liste baut, muss den Unterschied halten.
 */
export function daysSinceLastSeen(
  member: Pick<SpaceMember, 'lastSeen'>,
  nowMs: number = Date.now(),
): number | null {
  const ts = stampMs(member.lastSeen);
  if (!ts) return null;
  return Math.max(0, Math.floor((nowMs - ts) / (24 * 60 * 60 * 1000)));
}

/** Zukunfts-Stempel auf „jetzt" kappen — ein Ewigkeits-Stempel wäre bei einem
 * monotonen Merge nie wieder einzuholen und hielte das Mitglied für immer
 * „aktiv". */
function clampFuture(iso: string, nowMs: number): string {
  const t = Date.parse(iso) || 0;
  return t > nowMs + CLOCK_SKEW_TOLERANCE_MS ? new Date(nowMs).toISOString() : iso;
}

/**
 * Setzt `lastSeen` für genau ein Mitglied MONOTON (nur vorwärts) und schreibt
 * zurück. Gibt `true`, wenn sich etwas geändert hat.
 *
 * Rührt sonst NICHTS am Haus an — kein `versionMeta`-Inkrement, kein Probe,
 * kein Broadcast. Der Stempel ist eine Randnotiz am Roster, keine Haus-Änderung.
 */
function applyLastSeen(spaceId: string, deviceId: string, lastSeenIso: string): boolean {
  const nowMs = Date.now();
  const clamped = clampFuture(lastSeenIso, nowMs);
  if (!Date.parse(clamped)) return false;
  const spaces = readRawSpaces();
  const idx = spaces.findIndex(s => s?.id === spaceId);
  if (idx < 0) return false;
  const members: SpaceMember[] = spaces[idx].members ?? [];
  const mIdx = members.findIndex(m => m?.deviceId === deviceId);
  // Kein Eintrag = kein Mitglied. Ein Lebenszeichen legt NIE ein Mitglied an —
  // sonst könnte ein Fremder mit bekannter Haus-ID sich in den Roster schreiben.
  if (mIdx < 0) return false;
  if (stampMs(members[mIdx].lastSeen) >= stampMs(clamped)) return false;
  const nextMembers = members.slice();
  nextMembers[mIdx] = { ...nextMembers[mIdx], lastSeen: clamped };
  const next = spaces.slice();
  next[idx] = { ...next[idx], members: nextMembers };
  writeRawSpaces(next);
  return true;
}

// ── Senden: beim Öffnen eines Hauses ─────────────────────────────────────────

/** Was ein Öffnen ausgelöst hat. Nur für Tests und Diagnose — die Aufrufstelle
 * in `SpacesScreen.tsx` ignoriert den Rückgabewert. `announcedTo` ist der
 * EINZIGE Empfänger (der Gründer) bzw. `null`, wenn nichts rausging. */
export interface MarkVisitedResult {
  stamped: boolean;
  announcedTo: string | null;
  /**
   * 2945: resolves to `true` once the founder's copy is posted, `false` when
   * the send failed (and the local stamp was rolled back). Absent when nothing
   * was sent.
   */
  sent?: Promise<boolean>;
}

/**
 * 2945: Rolls the own stamp back after a failed send — only while the roster
 * entry still carries exactly that stamp. Without it the fresh local stamp
 * held the next attempt back for a whole {@link MEMBER_SEEN_REFRESH_MS},
 * although the founder never got it; now the next opening sends again.
 */
function rollBackLastSeen(spaceId: string, memberId: string, stamp: string, prev: string | undefined): void {
  const spaces = readRawSpaces();
  const idx = spaces.findIndex(s => s?.id === spaceId);
  if (idx < 0) return;
  const members: SpaceMember[] = spaces[idx].members ?? [];
  const mIdx = members.findIndex(m => m?.deviceId === memberId);
  if (mIdx < 0 || members[mIdx].lastSeen !== stamp) return;
  const { lastSeen: _drop, ...rest } = members[mIdx];
  void _drop;
  const nextMembers = members.slice();
  nextMembers[mIdx] = (prev ? { ...rest, lastSeen: prev } : rest) as SpaceMember;
  const next = spaces.slice();
  next[idx] = { ...next[idx], members: nextMembers };
  writeRawSpaces(next);
}

/**
 * „Ich war jetzt hier." Wird beim Öffnen eines Hauses gerufen.
 *
 * Stempelt den eigenen Roster-Eintrag (höchstens alle {@link
 * MEMBER_SEEN_REFRESH_MS}) und schickt den Stempel dem Gründer. Bin ich selbst
 * der Gründer, entfällt das Senden — mein Stempel reist mit meinem ohnehin
 * fahrenden Heartbeat-Sync an alle.
 *
 * Fehlgeschlagenes Senden (Gründer nicht erreichbar, keine Sitzung) nimmt den
 * lokalen Stempel wieder zurück (2945), damit das nächste Öffnen es erneut
 * versucht, statt einen ganzen Takt lang zu glauben, es sei angekommen.
 */
export function markSpaceVisited(spaceId: string): MarkVisitedResult {
  const nothing: MarkVisitedResult = { stamped: false, announcedTo: null };
  if (!spaceId) return nothing;
  const myId = hausIdentity(spaceId)?.deviceId;
  if (!myId) return nothing;

  const spaces = readRawSpaces();
  const space = spaces.find(s => s?.id === spaceId);
  if (!space) return nothing;
  // 1221: „Ich war hier" gilt der PERSON. Öffne ich das Haus auf meinem
  // Zweitgerät, gehört der Stempel an den Roster-Eintrag meines MITGLIEDS —
  // sonst bliebe das Haus für alle anderen scheinbar unbesucht, obwohl ich
  // gerade drin war. Gesendet wird ebenfalls unter der Mitglieds-ID: der
  // Empfänger prüft `payload.device_id === senderDeviceId` und würde einen
  // Stempel unter meiner Geräte-ID keinem Mitglied zuordnen können.
  const me = (space.members ?? []).find(m => m && memberHasDevice(m, myId));
  if (!me) return nothing;
  const memberId = me.deviceId;

  const now = Date.now();
  // Takt: frisch genug → gar nichts tun (weder stempeln noch senden).
  if (now - stampMs(me.lastSeen) < MEMBER_SEEN_REFRESH_MS) return nothing;

  const lastSeen = new Date(now).toISOString();
  const prevSeen = me.lastSeen;
  if (!applyLastSeen(spaceId, memberId, lastSeen)) return nothing;

  const founderId = space.founderId;
  // 3510ab: any founder device only stamps (sendSpaceSync fans out to the founder's siblings, 1221).
  if (!founderId || isFounderSender(space, memberId)) return { stamped: true, announcedTo: null };
  const message: SpaceMemberSeenMessage = {
    kind: 'space-member-seen',
    space_id: spaceId,
    device_id: memberId,
    last_seen: lastSeen,
  };
  const sent = sendSpaceSync(founderId, message)
    .then(res => res.ok === true)
    .catch(() => false)
    .then((ok) => {
      if (!ok) rollBackLastSeen(spaceId, memberId, lastSeen, prevSeen);
      return ok;
    });
  return { stamped: true, announcedTo: founderId, sent };
}

// ── Empfangen ────────────────────────────────────────────────────────────────

/**
 * Eingehendes Lebenszeichen übernehmen.
 *
 * `senderDeviceId` ist die libsignal-AUTHENTIFIZIERTE Absender-ID des
 * Envelopes (entschlüsselt nur mit passender 1:1-Session → nicht fälschbar) —
 * ein Mitglied darf nur sein EIGENES Lebenszeichen setzen. Ohne diese Prüfung
 * könnte jeder jeden künstlich am Leben halten und damit die Aufräum-Ansicht
 * des Gründers wertlos machen.
 *
 * Löst KEINEN Weiter-Sync aus. Der Wert reist beiläufig mit dem nächsten Sync
 * des Gründers an die anderen Mitglieder (Roster in `buildSyncPayload`).
 */
export function applyIncomingMemberSeen(payload: SpaceMemberSeenMessage, senderDeviceId: string): void {
  if (!senderDeviceId) return;
  if (typeof payload.device_id !== 'string' || !payload.device_id) return;
  if (typeof payload.space_id !== 'string' || !payload.space_id) return;
  if (typeof payload.last_seen !== 'string' || !Date.parse(payload.last_seen)) return;
  // 1221: Ein Mitglied darf weiterhin nur SEIN EIGENES Lebenszeichen setzen —
  // aber von jedem seiner Geräte. Maßstab ist der geprüfte Geräte-Beweis im
  // LOKALEN Roster, nicht die Behauptung des Absenders (S17): der Absender ist
  // über die 1:1-Session authentifiziert, und nur wenn genau er in der
  // Geräte-Liste des beanspruchten Mitglieds steht, zählt der Stempel.
  if (payload.device_id !== senderDeviceId) {
    const space = readRawSpaces().find(s => s?.id === payload.space_id);
    const claimed = (space?.members ?? []).find(m => m?.deviceId === payload.device_id);
    if (!claimed || !memberHasDevice(claimed, senderDeviceId)) return;
  }
  applyLastSeen(payload.space_id, payload.device_id, payload.last_seen);
}
