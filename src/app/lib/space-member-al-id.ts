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

import { loadAlId, loadIdentity } from '@/app/auth/identity';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { SPACES_KEY, type Space, type SpaceMember } from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { adoptRosterAlIdsIntoContacts } from '@/app/lib/space-roster-contact-al-id';
import { writeLocal } from "@/app/lib/local-store";

/** Toleranz für Uhren-Versatz beim Kappen eines Zukunfts-Stempels. Spiegelt
 * `CLOCK_SKEW_TOLERANCE_MS` in `spaces-domain.ts`. */
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

/** Deckel wie in `spaces-domain.ts` (`MAX_AL_ID_LENGTH`) — eine AL-ID ist kurz;
 * alles Längere ist keine und hat im Roster nichts verloren. */
const MAX_AL_ID_LENGTH = 64;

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

/** Form-Prüfung einer eingehenden/eigenen Kennung. Leere und überlange raus. */
function normalizeAlId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_AL_ID_LENGTH) return null;
  return trimmed;
}

/**
 * Setzt `alId`/`alIdAt` für genau ein Mitglied per LWW (nur ein jüngerer
 * Stempel gewinnt) und schreibt zurück. Gibt `true`, wenn sich etwas geändert
 * hat.
 *
 * Rührt sonst NICHTS am Haus an — kein `versionMeta`-Inkrement, kein Probe,
 * kein Broadcast. Die Kennung ist eine Randnotiz am Roster, keine Haus-Änderung.
 */
function applyAlId(spaceId: string, deviceId: string, alId: string, alIdAtIso: string): boolean {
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
 * Fehlgeschlagenes Senden (Gründer offline, kein Server-Puffer) wird NICHT
 * nachgehalten: der lokale Stempel steht, der Roster trägt ihn beim nächsten
 * Sync von selbst mit, und das nächste Öffnen versucht es ohnehin erneut,
 * solange der Gründer die Kennung noch nicht kennt.
 */
export function publishSpaceAlId(spaceId: string): PublishAlIdResult {
  const nothing: PublishAlIdResult = { stamped: false, announcedTo: null };
  if (!spaceId) return nothing;
  const myId = loadIdentity()?.deviceId;
  if (!myId) return nothing;
  // Konto war noch nie online → noch keine AL-ID vergeben. Dann gibt es nichts
  // zu melden; das nächste Öffnen nach der Vergabe holt es nach.
  const myAlId = normalizeAlId(loadAlId());
  if (!myAlId) return nothing;

  const spaces = readRawSpaces();
  const space = spaces.find(s => s?.id === spaceId);
  if (!space) return nothing;
  const me = (space.members ?? []).find(m => m?.deviceId === myId);
  if (!me) return nothing;
  // Steht schon richtig drin → kein Verkehr.
  if (me.alId === myAlId && me.alIdAt) return nothing;

  const alIdAt = new Date().toISOString();
  if (!applyAlId(spaceId, myId, myAlId, alIdAt)) return nothing;

  const founderId = space.founderId;
  if (!founderId || founderId === myId) return { stamped: true, announcedTo: null };
  const message: SpaceMemberAlIdMessage = {
    kind: 'space-member-al-id',
    space_id: spaceId,
    device_id: myId,
    al_id: myAlId,
    al_id_at: alIdAt,
  };
  sendSpaceSync(founderId, message).catch(() => { /* offline — nächstes Öffnen */ });
  return { stamped: true, announcedTo: founderId };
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
  const myId = loadIdentity()?.deviceId;
  if (myId && senderDeviceId === myId) return;
  if (!applyAlId(payload.space_id, senderDeviceId, alId, payload.al_id_at)) return;
  // 1246: Ist der Absender zugleich ein Kontakt, wandert die Kennung von hier in
  // seinen Kontakt-Eintrag. Diese Meldung geht nur an den GRÜNDER — der lernt
  // sie also aus erster Hand (authentifizierter Absender = Betroffener), lange
  // bevor sie über seinen Heartbeat-Roster bei den anderen ankommt.
  adoptRosterAlIdsIntoContacts([{ deviceId: senderDeviceId, alId }]);
}
