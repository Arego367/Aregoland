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

import { registerJsonArrayPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { readLocal, writeLocal } from "@/app/lib/local-store";

/** localStorage-Schlüssel des bezeugten Anker-Satzes (JSON-Array). */
const STORAGE_KEY = "aregoland_guardian_anchors";
/** Topf-Name am gemeinsamen Daten-Verteiler (Geräte-Abgleich). */
const POT_GUARDIAN_ANCHOR = definePot<GuardianAnchor>("guardian_anchor");
/** App-weites Signal: der bezeugte Anker-Satz hat sich geändert. */
export const GUARDIAN_ANCHORS_CHANGED_EVENT = "aregoland-guardian-anchors-changed";

/** Ein bezeugter Verwalter-Anker: die gescannte/getippte Verwalter-Geräte-ID. */
export interface GuardianAnchor {
  /** Die out-of-band bezeugte Verwalter-Geräte-ID (Fingerabdruck des Schlüssels). */
  id: string;
  /** Zeitpunkt des Bezeugens (ISO) — trägt Last-Write-Wins/Lösch-Notiz im Sync. */
  updatedAt: string;
}

/**
 * Den Anker-Satz lesen — **bewusst OHNE Nachhol-Brett** (1409z).
 *
 * Der Anker-Satz ist eine ERLAUBNIS, keine Warteschlange: an ihm haengt, wer
 * ueberhaupt lokal zum Verwalter werden darf ({@link isGuardianAnchored}). Ein
 * Satz, den der Speicher nicht angenommen hat, darf darum nichts freischalten —
 * dieselbe Begruendung wie bei `loadFsk()` in `auth/fsk.ts` (**P16**, **R1**).
 *
 * **1409n hatte das falsch herum.** Dort wurde diese Stelle auf `readLocal`
 * gezogen, weil die Datei einen Topf am Verteiler hat — und damit galt ein
 * Verwalter, den das Geraet nie abgelegt hat, fuer diese Sitzung als bezeugt
 * (gemessen in 1409z: `addGuardianAnchor` meldete ehrlich `false`, waehrend
 * `isGuardianAnchored` fuer dieselbe ID `true` sagte). Die Trennlinie laeuft
 * nicht zwischen „hat einen Topf" und „hat keinen", sondern zwischen ERLAUBNIS
 * und WARTESCHLANGE.
 */
function loadAnchors(): GuardianAnchor[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr)
      ? arr.filter((a): a is GuardianAnchor => !!a && typeof a.id === "string")
      : [];
  } catch {
    return [];
  }
}

/** Ablegen — `false` heisst, der Anker-Satz liegt NICHT so da (1409m). */
function saveAnchors(list: GuardianAnchor[]): boolean {
  return writeLocal(STORAGE_KEY, JSON.stringify(list));
}

function notifyChanged(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(GUARDIAN_ANCHORS_CHANGED_EVENT)); } catch { /* SSR/Test */ }
}

/** Alle bezeugten Verwalter-IDs dieses Geräts (samt geräte-synchron gelernten). */
export function getGuardianAnchorIds(): string[] {
  return loadAnchors().map((a) => a.id);
}

/**
 * Ist `guardianId` ein bezeugter Anker? Die EINE Prüfung, an der das
 * server-autoritative Verwalter-Nachziehen hängt: nur eine hier bekannte ID darf
 * überhaupt lokal zum Verwalter werden.
 */
export function isGuardianAnchored(guardianId: string): boolean {
  if (!guardianId) return false;
  return loadAnchors().some((a) => a.id === guardianId);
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
