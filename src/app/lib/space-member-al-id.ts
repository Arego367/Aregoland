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
import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { getIdentity } from '@/app/lib/identities/registry';
import { loadAlId, normalizeAlId } from '@/app/auth/identity';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { SPACES_KEY, memberHasDevice, type Space, type SpaceMember } from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { adoptRosterAlIdsIntoContacts } from '@/app/lib/space-roster-contact-al-id';
import { writeLocal } from "@/app/lib/local-store";
import { isFounderSender } from "@/app/lib/founder-acting";

/** Toleranz für Uhren-Versatz beim Kappen eines Zukunfts-Stempels. Spiegelt
 * `CLOCK_SKEW_TOLERANCE_MS` in `spaces-domain.ts`. */
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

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
  return !!payload && typeof payload === 'object'
    && (payload as { kind?: unknown }).kind === 'space-member-al-id';
}

// ── Helfer ───────────────────────────────────────────────────────────────────

/** Roh-Stand aus dem Speicher — bewusst NICHT `loadSpaces()`: dessen
 * Normalisierung würde beim Zurückschreiben Bestandsdaten materialisieren, die
 * wir hier gar nicht anfassen. Gleiche Haltung wie `space-member-seen.ts`. */
function readRawSpaces(): Space[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
    return Array.isArray(raw) ? raw as Space[] : [];
  } catch { return []; }
}

function stampMs(iso: string | undefined): number {
  return iso ? (Date.parse(iso) || 0) : 0;
}

/** Zukunfts-Stempel auf „jetzt" kappen — sonst wäre ein Ewigkeits-Stempel im
 * LWW nie wieder einzuholen und die gefälschte Kennung bliebe für immer stehen. */
function clampFuture(iso: string, nowMs: number): string {
  const t = Date.parse(iso) || 0;
  return t > nowMs + CLOCK_SKEW_TOLERANCE_MS ? new Date(nowMs).toISOString() : iso;
}

// 2945: Die Form-Prüfung ist die ZENTRALE (`normalizeAlId` in
// auth/identity.ts: NFC, nur Buchstaben/Ziffern/Bindestrich, kurz). Die
// frühere eigene Kopie hier prüfte nur die Länge — ein Mitglied konnte so
// Steuer- und Bidi-Zeichen, Leerzeichen oder Doppelgänger-Zeichen als „seine"
// Kennung in den Roster schreiben, und die AL-ID ist die einzige Kennung, die
// die Mitgliederliste zeigt.

/**
 * 2945: Trägt schon ein ANDERES Mitglied diese Kennung? AL-IDs vergibt der
 * Server eindeutig — eine zweite gleiche im Roster ist ein Doppelgänger, der
 * sich in der Liste für jemand anderen ausgibt. Groß-/Kleinschreibung zählt
 * dabei nicht (in der Liste sähen beide gleich aus). Dasselbe Mitglied auf
 * einem weiteren Gerät (Geräte-Beweis) ist kein anderes.
 */
function alIdTakenByOther(members: readonly SpaceMember[], deviceId: string, alId: string): boolean {
  const wanted = alId.toLowerCase();
  const self = members.find(m => m?.deviceId === deviceId);
  return members.some(m => !!m
    && m.deviceId !== deviceId
    && typeof m.alId === 'string'
    && m.alId.normalize('NFC').trim().toLowerCase() === wanted
    && !memberHasDevice(m, deviceId)
    && !(self && memberHasDevice(self, m.deviceId)));
}

/**
 * Setzt `alId`/`alIdAt` für genau ein Mitglied per LWW (nur ein jüngerer
 * Stempel gewinnt) und schreibt zurück. Gibt `true`, wenn sich etwas geändert
 * hat.
 *
 * Rührt sonst NICHTS am Haus an — kein `versionMeta`-Inkrement, kein Probe,
 * kein Broadcast. Die Kennung ist eine Randnotiz am Roster, keine Haus-Änderung.
 */
function applyAlId(
  spaceId: string,
  deviceId: string,
  alId: string,
  alIdAtIso: string,
  opts: { refuseDuplicate?: boolean } = {},
): boolean {
  const nowMs = Date.now();
  const clamped = clampFuture(alIdAtIso, nowMs);
  if (!Date.parse(clamped)) return false;
  const spaces = readRawSpaces();
  const idx = spaces.findIndex(s => s?.id === spaceId);
  if (idx < 0) return false;
  const members: SpaceMember[] = spaces[idx].members ?? [];
  const mIdx = members.findIndex(m => m?.deviceId === deviceId);
  // Kein Eintrag = kein Mitglied. Eine Kennungs-Meldung legt NIE ein Mitglied
  // an — sonst schriebe sich ein Fremder mit bekannter Haus-ID in den Roster.
  if (mIdx < 0) return false;
  const current = members[mIdx];
  if (opts.refuseDuplicate && alIdTakenByOther(members, deviceId, alId)) return false;
  if (current.alId === alId && stampMs(current.alIdAt) >= stampMs(clamped)) return false;
  if (stampMs(current.alIdAt) > stampMs(clamped)) return false;
  const nextMembers = members.slice();
  nextMembers[mIdx] = { ...current, alId, alIdAt: clamped };
  const next = spaces.slice();
  next[idx] = { ...next[idx], members: nextMembers };
  if (!writeLocal(SPACES_KEY, JSON.stringify(next))) return false; // 1445: nicht abgelegt = nicht übernommen
  notifySpacesChanged();
  return true;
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
 * 2945: Rolls the own stamp back after a failed announcement — but only while
 * the roster entry still carries exactly that stamp (a newer write wins).
 *
 * Why: „steht schon richtig drin" was the only test for „the founder knows
 * it". A send that failed (founder unreachable, no session yet) left the stamp
 * standing, and every later opening read it as done — the founder never
 * learned the AL-ID and could not pass it on. Without the stamp, the next
 * opening sees a difference and announces again.
 */
function rollBackAlIdStamp(
  spaceId: string,
  deviceId: string,
  stamp: string,
  prev: { alId?: string; alIdAt?: string },
): void {
  const spaces = readRawSpaces();
  const idx = spaces.findIndex(s => s?.id === spaceId);
  if (idx < 0) return;
  const members: SpaceMember[] = spaces[idx].members ?? [];
  const mIdx = members.findIndex(m => m?.deviceId === deviceId);
  if (mIdx < 0 || members[mIdx].alIdAt !== stamp) return;
  const { alId: _a, alIdAt: _b, ...rest } = members[mIdx];
  void _a; void _b;
  const nextMembers = members.slice();
  nextMembers[mIdx] = {
    ...rest,
    ...(prev.alId ? { alId: prev.alId } : {}),
    ...(prev.alIdAt ? { alIdAt: prev.alIdAt } : {}),
  } as SpaceMember;
  const next = spaces.slice();
  next[idx] = { ...next[idx], members: nextMembers };
  if (writeLocal(SPACES_KEY, JSON.stringify(next))) notifySpacesChanged();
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
  const nothing: PublishAlIdResult = { stamped: false, announcedTo: null };
  if (!spaceId) return nothing;
  const myId = hausIdentity(spaceId)?.deviceId;
  if (!myId) return nothing;
  // Konto war noch nie online → noch keine AL-ID vergeben. Dann gibt es nichts
  // zu melden; das nächste Öffnen nach der Vergabe holt es nach.
  // 3301 (U1c): in a profile's Haus the PROFILE's AL-ID — `loadAlId()` is the
  // page's, and in the profile's roster entry it told every member who the
  // profile is.
  const further = furtherIdentityOfDevice(myId);
  const myAlId = normalizeAlId(further ? getIdentity(further)?.alId ?? null : loadAlId());
  if (!myAlId) return nothing;

  const spaces = readRawSpaces();
  const space = spaces.find(s => s?.id === spaceId);
  if (!space) return nothing;
  const me = (space.members ?? []).find(m => m?.deviceId === myId);
  if (!me) return nothing;
  // Steht schon richtig drin → kein Verkehr.
  if (me.alId === myAlId && me.alIdAt) return nothing;

  const alIdAt = new Date().toISOString();
  const prev = { alId: me.alId, alIdAt: me.alIdAt };
  if (!applyAlId(spaceId, myId, myAlId, alIdAt)) return nothing;

  const founderId = space.founderId;
  // 3510ab: any founder device only stamps (sendSpaceSync fans out to the founder's siblings, 1221).
  if (!founderId || isFounderSender(space, myId)) return { stamped: true, announcedTo: null };
  const message: SpaceMemberAlIdMessage = {
    kind: 'space-member-al-id',
    space_id: spaceId,
    device_id: myId,
    al_id: myAlId,
    al_id_at: alIdAt,
  };
  const sent = sendSpaceSync(founderId, message)
    .then(res => res.ok === true)
    .catch(() => false)
    .then((ok) => {
      if (!ok) rollBackAlIdStamp(spaceId, myId, alIdAt, prev);
      return ok;
    });
  return { stamped: true, announcedTo: founderId, sent };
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
  if (!senderDeviceId) return;
  if (typeof payload.device_id !== 'string' || payload.device_id !== senderDeviceId) return;
  if (typeof payload.space_id !== 'string' || !payload.space_id) return;
  if (typeof payload.al_id_at !== 'string' || !Date.parse(payload.al_id_at)) return;
  const alId = normalizeAlId(payload.al_id);
  if (!alId) return;
  const myId = hausIdentity(payload.space_id)?.deviceId;
  if (myId && senderDeviceId === myId) return;
  if (!applyAlId(payload.space_id, senderDeviceId, alId, payload.al_id_at, { refuseDuplicate: true })) return;
  // 1246: Ist der Absender zugleich ein Kontakt, wandert die Kennung von hier in
  // seinen Kontakt-Eintrag. Diese Meldung geht nur an den GRÜNDER — der lernt
  // sie also aus erster Hand (authentifizierter Absender = Betroffener), lange
  // bevor sie über seinen Heartbeat-Roster bei den anderen ankommt.
  adoptRosterAlIdsIntoContacts([{ deviceId: senderDeviceId, alId }], { authenticatedSender: senderDeviceId });
}
