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
import type { SpaceMember } from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { houseRoles, houseRolesAct, houseText as T } from '@/app/lib/core/house-core';

// 4010e: the rules run on the core (`core/src/cards/house/member_records.rs`,
// card 6 6.141 part 3e) — the beat, the monotone stamp with its future cap,
// the receive gate with the device proof, the roll-back. This device's id in
// the house, the send and the change event stay here.

/**
 * Takt des Lebenszeichens. Gleich dem Gründer-Heartbeat (Card 6.26): wer sein
 * Haus mehrfach am Tag öffnet, stempelt trotzdem nur alle 6h neu. Die Anzeige
 * ist auf Wochen/Monate gemünzt, feiner muss sie nicht sein.
 */
export const MEMBER_SEEN_REFRESH_MS = 6 * 60 * 60 * 1000;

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
  return houseRoles('isSpaceMemberSeenMessage', { payload: T(payload) });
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
  return houseRoles('daysSinceLastSeen', { member: T(member), nowMs: T(nowMs) });
}

interface Written<R> {
  ret?: R;
  changed: boolean;
}

interface Stamped {
  stamped: boolean;
  announcedTo: string | null;
  message?: SpaceMemberSeenMessage;
  prev?: { deviceId: string; stamp: string; prev?: string };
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
 * „Ich war jetzt hier." Wird beim Öffnen eines Hauses gerufen.
 *
 * Stempelt den eigenen Roster-Eintrag (höchstens alle {@link
 * MEMBER_SEEN_REFRESH_MS}) und schickt den Stempel dem Gründer. Bin ich selbst
 * der Gründer, entfällt das Senden — mein Stempel reist mit meinem ohnehin
 * fahrenden Heartbeat-Sync an alle. 1221: der Stempel gilt der PERSON — er
 * steht am Roster-Eintrag meines Mitglieds, auch wenn ich das Haus auf meinem
 * Zweitgerät öffne, und reist unter der Mitglieds-ID.
 *
 * Fehlgeschlagenes Senden (Gründer nicht erreichbar, keine Sitzung) nimmt den
 * lokalen Stempel wieder zurück (2945), damit das nächste Öffnen es erneut
 * versucht, statt einen ganzen Takt lang zu glauben, es sei angekommen.
 */
export function markSpaceVisited(spaceId: string): MarkVisitedResult {
  const myId = spaceId ? hausIdentity(spaceId)?.deviceId : undefined;
  const w = houseRolesAct<Written<Stamped>>('markSpaceVisited', { spaceId: T(spaceId), me: T(myId) });
  if (w.changed) notifySpacesChanged();
  const r = w.ret!;
  if (!r.message || !r.announcedTo || !r.prev) return { stamped: r.stamped, announcedTo: r.announcedTo };
  const { deviceId, stamp, prev } = r.prev;
  const sent = sendSpaceSync(r.announcedTo, r.message)
    .then(res => res.ok === true)
    .catch(() => false)
    .then((ok) => {
      if (!ok && houseRolesAct<Written<never>>('rollBackSeen', { spaceId: T(spaceId), deviceId: T(deviceId), stamp: T(stamp), prev: T(prev) }).changed) notifySpacesChanged();
      return ok;
    });
  return { stamped: true, announcedTo: r.announcedTo, sent };
}

// ── Empfangen ────────────────────────────────────────────────────────────────

/**
 * Eingehendes Lebenszeichen übernehmen.
 *
 * `senderDeviceId` ist die libsignal-AUTHENTIFIZIERTE Absender-ID des
 * Envelopes (entschlüsselt nur mit passender 1:1-Session → nicht fälschbar) —
 * ein Mitglied darf nur sein EIGENES Lebenszeichen setzen, von jedem seiner
 * Geräte (1221: Maßstab ist der Geräte-Beweis im LOKALEN Roster, S17). Ohne
 * diese Prüfung könnte jeder jeden künstlich am Leben halten und damit die
 * Aufräum-Ansicht des Gründers wertlos machen.
 *
 * Löst KEINEN Weiter-Sync aus. Der Wert reist beiläufig mit dem nächsten Sync
 * des Gründers an die anderen Mitglieder (Roster in `buildSyncPayload`).
 */
export function applyIncomingMemberSeen(payload: SpaceMemberSeenMessage, senderDeviceId: string): void {
  if (houseRolesAct<Written<never>>('applyIncomingMemberSeen', { payload: T(payload), senderDeviceId: T(senderDeviceId) }).changed) notifySpacesChanged();
}
