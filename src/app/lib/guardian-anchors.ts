/**
 * Verwalter-Anker (Aufgabe 834) — die Geräte-IDs, die DIESES Kind-Gerät beim
 * Koppeln OUT-OF-BAND als Verwalter bezeugt hat (QR gescannt oder Code getippt).
 *
 * Warum das der richtige Anker ist: Eine Verwalter-ID IST der Fingerabdruck des
 * Verwalter-Identitäts-Schlüssels (`crypto.ts` `deriveDeviceId`, 96-Bit-SHA-256)
 * — der Server kann sie nicht erfinden, und das Kind bekommt sie beim Koppeln
 * unmittelbar in die Hand. Dieser bezeugte Anker ist die Wahrheitsquelle dafür,
 * WER Verwalter sein darf.
 *
 * Wirkung: Das server-autoritative Nachziehen der Verwalter-Liste
 * (`auth_ok.guardians` / `child_linked`, `use-inbox-listener` / `use-child-actions`)
 * darf die Liste weiterhin REPARIEREN — aber nur mit IDs, die hier stehen. Eine
 * ID, die dieses Konto nie gescannt hat, wird verworfen. So wird der Server von
 * der Autoritäts-Quelle zum Boten (eiserne Regel „Server speichert/entscheidet
 * nichts"). Ein bösartiger Server kann sich damit nicht mehr in den freien
 * Zweit-Verwalter-Platz eines Kindes eintragen.
 *
 * Der Anker-Satz reist über den bestehenden Geräte-Abgleich (`device-sync` /
 * `sync-engine`, {@link initGuardianAnchorSync}) P2P zu den eigenen weiteren
 * Geräten — server-blind, mit Lösch-Notizen (kein Wiederaufleben). Ein Zweitgerät
 * hat den QR nie gescannt und lernt den Anker so vom Erstgerät; solange es ihn
 * noch nicht hat, übernimmt es (wie jedes Gerät) keine nicht-verankerte
 * Verwalter-ID vom Server.
 */

import { registerJsonArrayPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { writeLocal } from "@/app/lib/local-store";
import {
  GUARDIAN_ANCHORS_KEY, loadAnchors, getGuardianAnchorIds, isGuardianAnchored,
  type GuardianAnchor,
} from "@/app/lib/guardian-anchors-read";

// Die LESE-Seite liegt in `guardian-anchors-read.ts` — importlos, damit
// `auth/identity.ts` den Anker fragen kann, ohne den Zyklus identity ↔
// sync-engine ↔ identity zu schließen (1628). Hier weitergereicht, damit jeder
// bestehende Importeur unverändert `@/app/lib/guardian-anchors` nutzen kann;
// gelesen wird trotzdem an genau EINER Stelle.
export { getGuardianAnchorIds, isGuardianAnchored };

/** localStorage-Schlüssel des bezeugten Anker-Satzes (JSON-Array). */
const STORAGE_KEY = GUARDIAN_ANCHORS_KEY;
/** Topf-Name am gemeinsamen Daten-Verteiler (Geräte-Abgleich). */
const POT_GUARDIAN_ANCHOR = definePot<GuardianAnchor>("guardian_anchor");
/** App-weites Signal: der bezeugte Anker-Satz hat sich geändert. */
export const GUARDIAN_ANCHORS_CHANGED_EVENT = "aregoland-guardian-anchors-changed";

/** Ablegen — `false` heisst, der Anker-Satz liegt NICHT so da (1409m). */
function saveAnchors(list: GuardianAnchor[]): boolean {
  return writeLocal(STORAGE_KEY, JSON.stringify(list));
}

function notifyChanged(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(GUARDIAN_ANCHORS_CHANGED_EVENT)); } catch { /* SSR/Test */ }
}

/**
 * Einen out-of-band bezeugten Verwalter verankern — beim QR-Scan / bei der
 * Code-Eingabe der Kind→Verwalter-Kopplung ({@link requestGuardianLink},
 * `QRCodeScreen`). Idempotent. Der Anker wird an die eigenen weiteren Geräte
 * angekündigt (P2P, server-blind); der Sync-Aufruf ist ein No-op, solange der
 * Topf noch nicht registriert ist ({@link initGuardianAnchorSync}, 834c).
 */
export function addGuardianAnchor(guardianId: string): boolean {
  if (!guardianId) return false;
  const list = loadAnchors();
  if (list.some((a) => a.id === guardianId)) return true; // schon bezeugt
  const entry: GuardianAnchor = { id: guardianId, updatedAt: new Date().toISOString() };
  list.push(entry);
  // Erst ablegen, dann ankuendigen und melden (1409m). Ein nicht abgelegter Anker
  // schaltet nichts frei — `isGuardianAnchored` liest denselben Satz, und der
  // liest seit 1409z wieder roh, damit genau das stimmt. Angekuendigt haette
  // dieses Geraet sonst einen Anker, den es selbst nicht hat. Die sichere Seite
  // ist hier das Nein: ein fehlender Anker sperrt, er entsperrt nicht.
  if (!saveAnchors(list)) return false;
  syncUpsert(POT_GUARDIAN_ANCHOR, entry);
  notifyChanged();
  return true;
}

/**
 * 2943 D14: The anchor is set at SCAN time (`requestGuardianLink`), before the
 * guardian confirmed anything. When that link never comes about — the guardian
 * declined (signature-verified `child_link_declined`) or the child cancelled
 * its own waiting request — the anchor would otherwise stay for good and let a
 * later server answer pull that id in as guardian without any link. Removed
 * here, but ONLY by those two local/verified events and only while the id is
 * not a guardian of this account (`isGuardian` from the caller's
 * `getVerwalter()`): an established guardian keeps its anchor (see below).
 */
export function revokeUnusedGuardianAnchor(guardianId: string, isGuardian: boolean): boolean {
  if (!guardianId || isGuardian) return false;
  const list = loadAnchors();
  const rest = list.filter((a) => a.id !== guardianId);
  if (rest.length === list.length) return false;
  if (!saveAnchors(rest)) return false;
  syncRemove(POT_GUARDIAN_ANCHOR, guardianId);
  notifyChanged();
  return true;
}

// Bewusst KEIN server-getriebenes Entfernen: Der Anker-Satz ist WACHSTUMS-ONLY.
// Genau wie der Server keine Verwalter-ID HINZUFÜGEN darf (das ist der ganze
// Zweck), darf eine unauthentifizierte Server-Nachricht (`child_unlinked`,
// `child_detached`, ein transientes `is_child=false`) einen bezeugten Anker auch
// nicht ENTFERNEN — sonst könnte ein bösartiger/flackernder Server ein Kind über
// eine gefälschte Lösch-Meldung dauerhaft ent-sperren. Ob ein Verwalter GILT,
// steuert weiter die (vom Server gepflegte) Verwalter-Liste; der Anker sagt nur
// „diese ID wurde einmal out-of-band bezeugt" und bleibt bestehen. Ein echtes
// Lösen wirkt dadurch, dass der Server die ID nicht mehr in `auth_ok.guardians`
// meldet — nicht dadurch, dass der Anker verschwindet. Residuum (bewusst): ein
// bösartiger Server kann einen FRÜHEREN, einmal bezeugten Verwalter wieder melden
// (nie aber einen fremden, nie bezeugten) — deutlich harmloser als ein Kind still
// zu ent-sperren.
//
// „NIE ABER EINEN FREMDEN, NIE BEZEUGTEN" — was dieser Satz deckt und was nicht.
// Er galt bis 1628 nicht: `applyRecoverState` (`auth/identity.ts`) schrieb die
// Verwalter-Liste roh aus der `/recover`-Antwort, ohne hier zu fragen. Er ist
// seitdem wieder wahr, und die Zusage bleibt bewusst eng gefasst:
//  • Sie handelt von der Verwalter-LISTE dieses Geräts. Jeder Schreiber dorthin
//    fragt jetzt den Anker (`applyRecoverState`, `use-inbox-listener` `auth_ok`,
//    `use-child-actions` `child_linked`); `setKindStatus` selbst prüft weiterhin
//    nichts — der Riegel sitzt in jedem Aufrufer, und wer einen neuen anlegt,
//    baut ihn mit ein.
//  • Sie handelt vom SERVER als Absender und vom Weg über `auth_ok`/`/recover`.
//    Sie sagt NICHT zu, dass der Anker-Satz selbst unantastbar wäre. Zwei
//    Türen daneben, beide gemessen, damit der nächste Leser sie nicht breiter
//    liest, als sie ist (**S7**):
//     – Wolken-Rückspiel: war offen (Tester 1628d), ist mit 1629a zu — die
//       Erlaubnis-Liste in `cloud-backup-engine.ts` nimmt nur an, was dieses
//       Gerät selbst sichert, und dieser Satz steht in keiner Quelle.
//       Nachgemessen: in beiden Paket-Arten verweigert. `aregoland_identity`
//       bleibt über das `account`-Paket schreibbar, ein Angreifer setzt
//       `guardians` dort also weiter DIREKT — an jedem Aufrufer-Riegel vorbei.
//     – Ersatzgerät-Weg (`child-account-anchor.ts` → `device-pairing.ts` →
//       `OnboardingScreen` „device"): das frische Handy bildet seinen Anker-Satz
//       aus den Verwalter-IDs im Umschlag des Verwalters. Die kamen roh vom
//       Server, der damit beide Seiten der Schnittmenge füllte (gemessen, Tester
//       1628m). Seit 1752 zu: in den Umschlag kommen nur `WitnessedGuardianIds`
//       (`guardian-witness.ts`) — Server-Liste geschnitten mit dem, was das
//       Verwalter-Gerät selbst kennt. Das neue Handy selbst prüft weiter nichts;
//       der Riegel sitzt beim Absender.

/**
 * 834c: Den Anker-Satz am gemeinsamen Daten-Verteiler registrieren, damit er über
 * den bestehenden Geräte-Abgleich (`device-sync`) P2P zu den eigenen weiteren
 * Geräten reist (Resurrection-Schutz + Last-Write-Wins zentral in `sync-engine`).
 * Idempotent; einmal beim App-Start aufgerufen.
 */
export function initGuardianAnchorSync(): void {
  registerJsonArrayPot<GuardianAnchor>({
    pot: POT_GUARDIAN_ANCHOR,
    storageKey: STORAGE_KEY,
    changeEvents: [GUARDIAN_ANCHORS_CHANGED_EVENT],
  });
}
