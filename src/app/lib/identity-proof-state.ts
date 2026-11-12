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
 * Gesichts-Touch bei einem Passkey-Konto, ein Keystore-Konto auf gesperrtem
 * Handy), damit die App nicht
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

/**
 * Warum der Nachweis fehlt (2998). `touch`: das Gerät hat gar nicht
 * unterschrieben und braucht dafür ein Antippen — fast immer ein abgebrochener
 * Fingerabdruck/PIN, ein neuer Anlauf fragt erneut. `other`: es hat
 * unterschrieben und der Server hat abgelehnt, oder es braucht gar kein
 * Antippen (Software-Schlüssel) — dann bringt Bestätigen nichts, und der
 * Hinweis darf nicht dazu auffordern (P14). So stand es in 2998a: die Live-App
 * schickte einen Nachweis, den der Server nicht mehr nahm, und der Knopf
 * wiederholte still dasselbe.
 */
export type ProofMissingCause = "touch" | "other";

/*
 * 4455d: the state and its rules — a run counts as running at most 75 s, a
 * refusal stays visible at least 1.5 s, which answer notifies — run in the
 * core's account card (part `proofState`, start module, this run's memory,
 * `core/src/cards/account/proof_state.rs`). Here: the one timer and the events.
 */
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

interface ProofAnswer {
  notify: number;
  timer: "keep" | "clear" | { set: number; then: "finish" | "fail" };
}

let reproofTimer: ReturnType<typeof setTimeout> | null = null;

function proofAct(action: Record<string, unknown>): ProofAnswer & Record<string, unknown> {
  const out = actCard<ProofAnswer & Record<string, unknown>>(CoreCard.Account, { proofState: action });
  if (out.timer !== "keep") {
    if (reproofTimer) { clearTimeout(reproofTimer); reproofTimer = null; }
    if (typeof out.timer === "object") {
      const then = out.timer.then;
      reproofTimer = setTimeout(() => { reproofTimer = null; proofAct({ op: "timer", then, now: Date.now() }); }, out.timer.set);
    }
  }
  for (let i = 0; i < out.notify; i++) notifyChanged();
  return out;
}

function proofState(): { missing: boolean; cause: ProofMissingCause; running: boolean; failed: boolean } {
  return queryCard(CoreCard.Account, { proofState: { q: "state" } });
}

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
export function noteAuthProven(proven: boolean, missingCause: ProofMissingCause = "touch"): void {
  proofAct({ op: "note", proven, cause: missingCause, now: Date.now() });
}

/** Endete der letzte Anlauf aus „Jetzt ausweisen" ohne Nachweis? */
export function didIdentityReproofFail(): boolean {
  return proofState().failed;
}

/** Warum der Nachweis fehlt — nur sinnvoll, solange `isIdentityProofMissing()`. */
export function identityProofMissingCause(): ProofMissingCause {
  return proofState().cause;
}

/** Läuft gerade ein Anlauf aus „Jetzt ausweisen", der noch keine Antwort hat? */
export function isIdentityReproofRunning(): boolean {
  return proofState().running;
}

/** Läuft die Inbox-Verbindung gerade ohne Nachweis — kommt also nichts an? */
export function isIdentityProofMissing(): boolean {
  return proofState().missing;
}

/**
 * Zurücksetzen beim Abmelden/Identitätswechsel. Ohne das bliebe der Hinweis des
 * alten Kontos stehen, bis das neue seinen ersten Handshake gemacht hat.
 */
export function resetIdentityProofState(): void {
  proofAct({ op: "reset" });
}

/**
 * 3577: is a fresh login due because the app came to the front? Only while the
 * open line runs without a proof and no run from the notice is waiting for its
 * answer. A push wakes the WebView on the LOCKED phone for 45 s; the line it
 * opens there cannot sign (the Android key signs only unlocked, 3536e) and
 * logs in without a proof. Before 3577 nothing logged in again when the human
 * opened the app on that still open line — „Dieses Gerät ist nicht
 * ausgewiesen" stood after every such wake (Support #117) until the line
 * happened to drop. One login per foreground, never on a timer: a server that
 * refuses the proof meets no loop.
 */
export function proofRetryDueOnForeground(): boolean {
  return queryCard<boolean>(CoreCard.Account, { proofState: { q: "retryDue" } });
}

/**
 * 3644: the waits before the next login of a line that went WITHOUT our own
 * proof, by attempt; the last one repeats. The test iPhone's page, fresh after
 * a start and busy, got no nonce within its wait, logged in unproven — no
 * session token, nothing delivered — and in front nothing logged in again
 * until the line happened to drop, 10–25 min later.
 */
export const UNPROVEN_RELOGIN_DELAYS_MS = [5_000, 15_000, 60_000, 5 * 60_000] as const;

/**
 * 3644: when the line logs in again on a timer after an `auth_ok`, or null.
 * Only when the server reported no proof, this device sent none, and its key
 * signs without a touch — then a new login is silent. A touch key waits for
 * the human (notice, foreground: 3577); a proof the server refused is not
 * repeated on a timer, so a refusing server meets no loop.
 */
export function unprovenReloginDelay(a: { proven: boolean; sentProof: boolean; needsTouch: boolean; attempt: number }): number | null {
  return queryCard<number | null>(CoreCard.Account, {
    proofState: { q: "reloginDelay", proven: !!a.proven, sentProof: !!a.sentProof, needsTouch: !!a.needsTouch, attempt: a.attempt },
  });
}

/**
 * Neuen Anlauf anstoßen (Knopf im Hinweis). Der Anlauf gilt als laufend, bis
 * das nächste `auth_ok` ihn beendet (`noteAuthProven`) — der Knopf zeigt das,
 * statt nach dem Tippen unverändert dazustehen (2998).
 */
export function requestIdentityReproof(): void {
  const out = proofAct({ op: "request", now: Date.now() });
  if (!out.started) return;
  try { window.dispatchEvent(new Event(IDENTITY_REPROVE_EVENT)); } catch { /* SSR/Tests */ }
}
