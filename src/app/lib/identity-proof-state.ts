/**
 * „Dieses Gerät ist beim Anmelden nicht ausgewiesen" (Aufgabe 1247, S6/P14).
 *
 * Der WS-Handshake trägt eine Verbindung nur dann in die Zustell-Tabelle des
 * Servers ein, wenn sie die genannte Aregoland-ID mit einer Signatur bewiesen
 * hat (`onlineUsers`, Riegel im `auth`-Zweig von `signaling-server/server.js`).
 * Vorher genügte die bloße Behauptung — und damit las jeder mit, der eine
 * fremde ID kannte. Der Riegel schließt das (S17), hat aber eine Kehrseite:
 * eine Sitzung ohne Nachweis bekommt nichts mehr zugestellt.
 *
 * Ohne Nachweis anzumelden ist ein VORGESEHENER Fall — die Inbox-Verbindung tut
 * es absichtlich, wenn das Signieren scheitert (abgebrochener Fingerabdruck-/
 * Gesichts-Touch bei einem Passkey- oder Keystore-Konto), damit die App nicht
 * ganz stehenbleibt. Was dabei aber ausfällt, darf nicht still ausfallen (P14):
 * der Mensch wartet sonst auf Nachrichten, die nie kommen, und sieht keinen
 * Grund und keinen Weg zurück. Darum hält dieses Modul den Zustand und die App
 * zeigt ihn stehend an (`ProofMissingBanner`).
 *
 * **Nicht geraten, sondern gelesen.** Der Zustand kommt aus `auth_ok.proven`,
 * also vom Server. Der Client könnte ihn auch daraus ableiten, dass er selbst
 * keine Signatur bauen konnte — das wäre aber blind für den zweiten Fall: eine
 * Signatur, die das Gerät geschickt hat und die der Server verwirft (Uhr-Versatz
 * über ±5 min, kaputter Schlüssel). Dann hielte sich die App für in Ordnung und
 * schwiege, obwohl nichts ankommt. Maßgeblich ist, wer zustellt.
 *
 * **Nur im Arbeitsspeicher.** Der Zustand gehört zur laufenden Verbindung, nicht
 * zum Konto: nach einem Neustart, bei dem der Nachweis gelingt, ist er weg. Ein
 * gespeicherter Wert würde einen längst behobenen Zustand weiter anzeigen.
 */

/** Feuert, wenn der Hinweis erscheint oder verschwindet. */
export const IDENTITY_PROOF_EVENT = "aregoland-identity-proof-changed";

/**
 * Bitte um einen neuen Anlauf — vom Knopf im Hinweis ausgelöst, von der
 * Inbox-Verbindung gehört (sie wirft den zwischengespeicherten Nachweis weg und
 * baut die Verbindung neu auf, wodurch die Bestätigung erneut abgefragt wird).
 * Ein Ereignis statt eines direkten Aufrufs, weil die Verbindung in einem Hook
 * lebt und keine aufrufbare Oberfläche nach außen hat — dasselbe Muster wie
 * `aregoland-open-device-settings`.
 */
export const IDENTITY_REPROVE_EVENT = "aregoland-identity-reprove";

let proofMissing = false;

function notifyChanged(): void {
  try { window.dispatchEvent(new Event(IDENTITY_PROOF_EVENT)); } catch { /* SSR/Tests */ }
}

/**
 * Das Ergebnis eines Handshakes verbuchen — `msg.proven` aus dem `auth_ok`.
 *
 * Nur die Inbox-Verbindung meldet hierher. Der Haus-Helfer (`space-helper.ts`)
 * meldet sich planmäßig ohne Nachweis an und hat gar keine Inbox; sein
 * `auth_ok` darf den Hinweis nicht auslösen. Dasselbe gilt für die
 * Anruf-Verbindung (`space-call-manager.ts`), die ihren eigenen Nachweis-Weg hat.
 */
export function noteAuthProven(proven: boolean): void {
  const next = !proven;
  if (next === proofMissing) return;
  proofMissing = next;
  notifyChanged();
}

/** Läuft die Inbox-Verbindung gerade ohne Nachweis — kommt also nichts an? */
export function isIdentityProofMissing(): boolean {
  return proofMissing;
}

/**
 * Zurücksetzen beim Abmelden/Identitätswechsel. Ohne das bliebe der Hinweis des
 * alten Kontos stehen, bis das neue seinen ersten Handshake gemacht hat.
 */
export function resetIdentityProofState(): void {
  if (!proofMissing) return;
  proofMissing = false;
  notifyChanged();
}

/** Neuen Anlauf anstoßen (Knopf im Hinweis). */
export function requestIdentityReproof(): void {
  try { window.dispatchEvent(new Event(IDENTITY_REPROVE_EVENT)); } catch { /* SSR/Tests */ }
}
