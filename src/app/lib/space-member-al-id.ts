/**
 * Die öffentliche Kennung im Haus — jedes Mitglied trägt seine AL-ID selbst in
 * den Roster ein.
 *
 * Aras (1088h): „Geräte-ID wurde aus AL-ID geändert, dem sollte keiner sehen."
 * In der Oberfläche steht überall die AL-ID; die Geräte-ID bleibt die interne
 * technische Identität (MLS-Leaves, Sender-Keys, Roster-Schlüssel) und ist
 * nirgends mehr sichtbar. Damit die Mitgliederliste eines Hauses das kann,
 * muss die AL-ID erst dorthin kommen — sie stand vorher gar nicht im Roster.
 *
 * WARUM P2P UND NICHT ÜBER DEN SERVER: Ein Aufruf „welche AL-ID hat diese
 * Geräte-ID?" verriete dem Server, wer sich für wen interessiert, und baute
 * genau die Beziehung auf, die er nicht haben darf (S2). Die AL-ID reist darum
 * im verschlüsselten Haus-Sync mit wie der Rest des Mitglieds-Eintrags. Der
 * Server sieht nur den opaken Umschlag.
 *
 * DER WEG ist derselbe wie beim Lebenszeichen (`space-member-seen.ts`) und
 * beim Weck-Wunsch (`space-wake.ts`), aus denselben Gründen:
 *
 * 1. **Kein eigener Voll-Sync.** Die Kennung bumpt die Space-Version NICHT und
 *    löst keinen `space-version-probe` aus.
 * 2. **Nur an den Gründer.** Eine kleine Nachricht an EINEN Empfänger. Der
 *    Gründer redistribuiert sie beiläufig: sein 6h-Heartbeat trägt den Roster
 *    samt aller Kennungen an alle Mitglieder.
 * 3. **Nur bei Änderung.** Anders als das Lebenszeichen braucht die Kennung
 *    keinen Takt — sie ändert sich fast nie. Gesendet wird genau dann, wenn der
 *    eigene Roster-Eintrag eine ANDERE (oder gar keine) Kennung trägt als
 *    `loadAlId()`. Nach dem ersten Öffnen eines Hauses also nie wieder, bis die
 *    AL-ID selbst wechselt (Wunsch-ID, Zwangstausch).
 *
 * VERTRAUEN: nicht signiert, wie {@link SpaceMember.displayName},
 * `lastSeen` und `wake`. Die AL-ID ist eine ANZEIGE, kein Recht — nichts wird
 * über sie autorisiert, jede Entscheidung im Haus hängt weiter an der
 * Geräte-ID. Drei Riegel begrenzen die Fälschung: der Empfang nimmt nur die
 * Kennung des libsignal-authentifizierten Absenders an (ein Mitglied kann also
 * nur seine eigene setzen), der Stempel wird gegen die Zukunft gekappt, und das
 * eigene Gerät liest seine Kennung nie aus dem Roster, sondern aus
 * `loadAlId()` — ein abweichender Eintrag wird beim nächsten Öffnen des Hauses
 * richtiggestellt.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { ownAlIdAs } from '@/app/lib/app-helpers';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { adoptRosterAlIdsIntoContacts } from '@/app/lib/space-roster-contact-al-id';
import { houseRoles, houseRolesAct, houseText as T } from '@/app/lib/core/house-core';

// 4010e: the rules run on the core (`core/src/cards/house/member_records.rs`,
// card 6 6.141 part 3e) — the stamp, the receive gate with the double check,
// the roll-back. What stays here is what only the web has: this device's id in
// the house and its AL-ID, the send to the founder, the change event and the
// contacts' adoption after it.

// ── Transport-Nutzlast (reist über den Haus-Sync-Envelope) ───────────────────
//
// `kind: 'space-member-al-id'` diskriminiert sie vom Voll-Sync und den anderen
// Domänen (`space-member-seen`, `space-room-rights`, `cloud-folder-key`, …).
// `space_id` ist die Klartext-Routing-Hilfe für den Server, alles andere liegt
// im verschlüsselten Teil.

export interface SpaceMemberAlIdMessage {
  kind: 'space-member-al-id';
  space_id: string;
  /**
   * Wessen Kennung. Der Empfänger nimmt sie NUR an, wenn das die
   * libsignal-authentifizierte Absender-ID des Envelopes ist — sonst könnte
   * jedes Mitglied jedem anderen eine fremde Kennung anhängen.
   */
  device_id: string;
  /** Die öffentliche AL-ID des Absenders. */
  al_id: string;
  /** ISO-Zeitstempel — LWW-Anker (`SpaceMember.alIdAt`). */
  al_id_at: string;
}

/** True, wenn ein entschlüsselter Sync-Payload eine Kennungs-Meldung ist. */
export function isSpaceMemberAlIdMessage(payload: unknown): payload is SpaceMemberAlIdMessage {
  return houseRoles('isSpaceMemberAlIdMessage', { payload: T(payload) });
}

/** What a writing op of the core answers. */
interface Written<R> {
  ret?: R;
  changed: boolean;
  adopt?: Array<{ deviceId: string; alId: string }>;
}

/** The core's stamp: the answer, and when it names a message, what to roll back. */
interface Stamped {
  stamped: boolean;
  announcedTo: string | null;
  message?: SpaceMemberAlIdMessage;
  prev?: { stamp: string; prev: { alId?: string; alIdAt?: string } };
}

// ── Senden: beim Öffnen eines Hauses ─────────────────────────────────────────

/** Was das Öffnen ausgelöst hat. Nur für Tests und Diagnose — die Aufrufstelle
 * in `SpacesScreen.tsx` ignoriert den Rückgabewert. `announcedTo` ist der
 * EINZIGE Empfänger (der Gründer) bzw. `null`, wenn nichts rausging. */
export interface PublishAlIdResult {
  stamped: boolean;
  announcedTo: string | null;
  /**
   * 2945: resolves to `true` once the founder's copy is posted, `false` when
   * the send failed (and the local stamp was rolled back so the next opening
   * tries again). Absent when nothing was sent.
   */
  sent?: Promise<boolean>;
}

/**
 * „Das ist meine Kennung." Wird beim Öffnen eines Hauses gerufen.
 *
 * Tut nichts, solange der eigene Roster-Eintrag schon die richtige AL-ID
 * trägt — der Regelfall nach dem ersten Mal. Weicht sie ab (Bestands-Haus ohne
 * Kennung, oder die AL-ID hat gewechselt), wird der eigene Eintrag gestempelt
 * und die Meldung an den Gründer geschickt; der trägt sie über seinen ohnehin
 * fahrenden Heartbeat-Roster an alle Mitglieder weiter.
 *
 * Bin ich selbst der Gründer, entfällt das Senden — mein Eintrag reist mit
 * meinem eigenen Sync.
 *
 * Fehlgeschlagenes Senden (Gründer nicht erreichbar, keine Sitzung) nimmt den
 * lokalen Stempel wieder zurück (2945) — sonst läse das nächste Öffnen den
 * Eintrag als „steht schon richtig drin" und meldete nie wieder. So versucht
 * es das nächste Öffnen erneut.
 */
export function publishSpaceAlId(spaceId: string): PublishAlIdResult {
  const myId = spaceId ? hausIdentity(spaceId)?.deviceId : undefined;
  // 3301 (U1c): in a profile's Haus the PROFILE's AL-ID — `loadAlId()` is the
  // page's, and in the profile's roster entry it told every member who the
  // profile is.
  const w = houseRolesAct<Written<Stamped>>('publishSpaceAlId', { spaceId: T(spaceId), me: T(myId), alId: T(myId ? ownAlIdAs(myId) : null) });
  if (w.changed) notifySpacesChanged();
  const r = w.ret!;
  if (!r.message || !r.announcedTo || !r.prev || !myId) return { stamped: r.stamped, announcedTo: r.announcedTo };
  const { stamp, prev } = r.prev;
  const sent = sendSpaceSync(r.announcedTo, r.message)
    .then(res => res.ok === true)
    .catch(() => false)
    .then((ok) => {
      // 2945: not told — the stamp goes back (only while it still stands), so the next opening tries again.
      if (!ok && houseRolesAct<Written<never>>('rollBackAlId', { spaceId: T(spaceId), deviceId: T(myId), stamp: T(stamp), prev: T(prev) }).changed) notifySpacesChanged();
      return ok;
    });
  return { stamped: true, announcedTo: r.announcedTo, sent };
}

// ── Empfangen ────────────────────────────────────────────────────────────────

/**
 * Eingehende Kennung übernehmen.
 *
 * `senderDeviceId` ist die libsignal-AUTHENTIFIZIERTE Absender-ID des
 * Envelopes (entschlüsselt nur mit passender 1:1-Session → nicht fälschbar) —
 * ein Mitglied darf nur seine EIGENE Kennung setzen. Ohne diese Prüfung könnte
 * jeder jedem eine fremde AL-ID anhängen und sich so in der Mitgliederliste
 * für einen anderen ausgeben.
 *
 * Die EIGENE Kennung wird nie von außen gesetzt: sie kommt aus `loadAlId()`.
 *
 * Löst KEINEN Weiter-Sync aus. Der Wert reist beiläufig mit dem nächsten Sync
 * des Gründers an die anderen Mitglieder (Roster in `buildSyncPayload`).
 */
export function applyIncomingMemberAlId(payload: SpaceMemberAlIdMessage, senderDeviceId: string): void {
  const space = payload?.space_id;
  const myId = typeof space === 'string' && space ? hausIdentity(space)?.deviceId : undefined;
  const w = houseRolesAct<Written<never>>('applyIncomingMemberAlId', { payload: T(payload), senderDeviceId: T(senderDeviceId), me: T(myId) });
  if (w.changed) notifySpacesChanged();
  // 1246: Ist der Absender zugleich ein Kontakt, wandert die Kennung von hier in
  // seinen Kontakt-Eintrag. Diese Meldung geht nur an den GRÜNDER — der lernt
  // sie also aus erster Hand (authentifizierter Absender = Betroffener), lange
  // bevor sie über seinen Heartbeat-Roster bei den anderen ankommt.
  if (w.adopt) adoptRosterAlIdsIntoContacts(w.adopt, { authenticatedSender: senderDeviceId });
}
