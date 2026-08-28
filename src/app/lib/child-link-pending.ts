/**
 * Die wartende Verwalter-Bitte auf dem Kind-Gerät (Aufgabe 1353d).
 *
 * Bis 1353d trug ein Scan des Verwalter-Codes die Verknüpfung sofort ein: das
 * Kind rief `POST /child-link`, der Server prüfte NUR die Unterschrift des
 * Kindes, und der Verwalter erfuhr es hinterher per Benachrichtigung. Der Code
 * trägt aber bloß die Geräte-Kennung des Verwalters, und die ist kein Geheimnis
 * — jeder Kontakt hat sie liegen (`Contact.deviceId`). Wer sie kannte, hängte
 * sich als Kind an einen Fremden, und dieser Fremde stand danach als Verwalter
 * über diesem Konto, ohne je zugestimmt zu haben.
 *
 * Jetzt entsteht beim Scannen nur eine **Bitte**, die hier liegen bleibt:
 *
 *  1. Das Kind unterschreibt `<childId>child_link<parentId><ts>.<einmal-teil>` —
 *     denselben String, den `/child-link` prüft — und legt ihn hier ab. Der
 *     Einmal-Teil kommt aus dem gescannten Code (1357) und steckt IM
 *     unterschriebenen String, nicht als loses Feld daneben: sonst tauschte ihn
 *     der Relay unterwegs aus und die Unterschrift deckte ihn nicht.
 *  2. {@link flushChildLinkRequests} schickt ihn über den blinden Inbox-Relay
 *     (`inbox:<parentId>`) an die Geräte des Verwalters. Der Server reicht ihn
 *     nur durch und hält NICHTS vor (**S2**) — eine wartende Anfrage in seiner
 *     Datenbank wäre Server-Wissen. Erreicht der Versuch niemanden, bleibt die
 *     Bitte hier liegen und geht beim nächsten Mal erneut raus.
 *  3. Bestätigt der Verwalter, ruft SEIN Gerät `/child-link` mit beiden
 *     Unterschriften. Der Server meldet `child_linked` zurück; erst dann wird das
 *     Konto lokal zum Kind-Konto (`use-child-actions.ts`), und dieser Eintrag
 *     fällt weg.
 *  4. Lehnt er ab, kommt `child_link_declined` (vom Verwalter unterschrieben) —
 *     der Eintrag bleibt mit `declined` stehen, damit der Mensch den Grund sieht
 *     statt endlos zu warten (**P14**).
 *
 * **Unterschrieben wird genau einmal, beim Scannen.** Ein Nach-Unterschreiben im
 * Hintergrund ginge bei schlüssel-gebundenen Konten (WebAuthn / Android-Keystore)
 * nicht ohne Fingerabdruck-Abfrage aus dem Nichts. Darum gilt die Bitte nur
 * {@link CHILD_LINK_REQUEST_TTL_MS} lang; danach unterschreibt das Kind auf
 * Knopfdruck neu — eine bewusste Handlung, bei der die Abfrage in Ordnung ist.
 *
 * Rein lokal, pro Gerät (localStorage). `localStorage.clear()` beim
 * Konto-Zurücksetzen räumt den Speicher mit.
 */

import { relayToInbox } from "@/app/lib/inbox-relay";
import { readLocalList, writeLocalList } from "@/app/lib/local-store";

const KEY = "aregoland_child_link_pending";

/**
 * Wie lange eine unterschriebene Bitte gilt — Spiegelbild von
 * `CHILD_LINK_REQUEST_TTL_MS` in `signaling-server/server.js`. Der Server ist die
 * verbindliche Stelle; hier steht derselbe Wert nur, damit die App eine
 * abgelaufene Bitte anzeigen kann, statt sie ins Leere zu senden.
 */
export const CHILD_LINK_REQUEST_TTL_MS = 24 * 60 * 60 * 1000;

export interface PendingChildLink {
  /** Geräte-ID des Verwalters, dessen Code gescannt/getippt wurde. */
  parentId: string;
  /** Eigene Geräte-ID im Moment des Unterschreibens. */
  childId: string;
  /** Eigener öffentlicher Schlüssel — reist mit, der Verwalter prüft ihn gegen die ID. */
  publicKeyJwk: JsonWebKey;
  /** Unterschrift über `<childId>child_link<parentId><timestamp>.<ticket>`. */
  signature: string;
  /** ISO-Zeitstempel, Teil des unterschriebenen Strings. */
  timestamp: string;
  /**
   * Der Einmal-Teil aus dem gescannten/getippten Verwalter-Code (1357). Reist
   * mit und steckt im unterschriebenen String; der Verwalter löst ihn auf
   * seinem Gerät ein (`child-link-tickets.ts`), der Server prüft mit ihm nur
   * die Unterschrift und legt ihn nirgends ab (**S2**).
   */
  ticket: string;
  /** Der Verwalter hat abgelehnt (Unix-ms). Der Eintrag bleibt sichtbar stehen. */
  declinedAt?: number;
}

/**
 * Der String, den das Kind unterschreibt — die EINE Stelle, an der er entsteht.
 *
 * Drei Seiten müssen sich hier einig sein: das Kind beim Unterschreiben
 * (`requestGuardianLink`), der Verwalter beim Prüfen der eingetroffenen Bitte
 * (`acceptIncomingChildLinkRequest`) und der Server bei `/child-link`. Die
 * Server-Fassung steht in `signaling-server/server.js` (`childLinkSignedData`)
 * und muss zeichengleich bleiben; wer hier etwas ändert, ändert sie mit.
 *
 * 1357: Der Einmal-Teil hängt hinten dran, durch einen Punkt vom ISO-Zeitstempel
 * getrennt. Hinten, weil der Zeitstempel fester Länge ist und mit `Z` endet —
 * so bleibt die Zerlegung eindeutig und die drei vorderen Felder stehen
 * unverändert dort, wo sie seit jeher stehen.
 */
export function childLinkSignedData(
  childId: string,
  parentId: string,
  timestamp: string,
  ticket: string,
): string {
  return childId + "child_link" + parentId + timestamp + "." + ticket;
}

function emitChanged(): void {
  window.dispatchEvent(new CustomEvent("aregoland-child-link-pending-changed"));
}

function readAll(): PendingChildLink[] {
  return readLocalList<PendingChildLink>(KEY);
}

/**
 * 1445: `false` = die Bitte liegt nicht dauerhaft da. Sie bleibt trotzdem
 * sichtbar und wird weiter zugestellt — das Nachhol-Brett (`local-store.ts`)
 * hält den abgelehnten Stand diese Sitzung über, `readAll` liest ihn.
 */
function writeAll(items: PendingChildLink[]): boolean {
  const ok = writeLocalList(KEY, items);
  emitChanged();
  return ok;
}

/** Ist die Unterschrift zu alt, um sie noch einzureichen? */
export function isChildLinkExpired(entry: PendingChildLink): boolean {
  const age = Date.now() - new Date(entry.timestamp).getTime();
  return !Number.isFinite(age) || age > CHILD_LINK_REQUEST_TTL_MS;
}

/**
 * Alle wartenden Bitten. Abgelaufene bleiben BEWUSST in der Liste: der Mensch
 * soll sehen, dass seine Bitte verfallen ist, statt sie stumm verschwinden zu
 * sehen (**P14**). Weg ist sie erst, wenn er sie abbricht oder neu unterschreibt.
 */
export function loadPendingChildLinks(): PendingChildLink[] {
  return readAll();
}

/**
 * Legt eine frisch unterschriebene Bitte ab (ersetzt eine ältere an denselben
 * Verwalter). `false` = nicht dauerhaft abgelegt (1445).
 */
export function savePendingChildLink(entry: PendingChildLink): boolean {
  return writeAll([...readAll().filter((e) => e.parentId !== entry.parentId), entry]);
}

/**
 * 1353j: Am Konto wurde eine Verknüpfung gelöst — damit ist JEDE wartende Bitte
 * verbraucht, auch eine an einen anderen Verwalter. Der Server sieht das genauso
 * (`isChildLinkRequestSpent`, dort steht die Begründung); ohne diesen Satz stünde
 * auf dem Kind-Gerät weiter „warte auf Bestätigung" für etwas, das nie mehr
 * kommen kann (**P14**). Wer es noch will, scannt neu.
 */
export function clearAllPendingChildLinks(): void {
  if (readAll().length) writeAll([]);
}

export function clearPendingChildLink(parentId: string): void {
  const before = readAll();
  const after = before.filter((e) => e.parentId !== parentId);
  if (after.length !== before.length) writeAll(after);
}

/** Der Verwalter hat abgelehnt — Eintrag stehen lassen, aber sichtbar markieren. */
export function markPendingChildLinkDeclined(parentId: string): void {
  const items = readAll();
  const hit = items.find((e) => e.parentId === parentId);
  if (!hit || hit.declinedAt) return;
  hit.declinedAt = Date.now();
  writeAll(items);
}

/**
 * Einen Versuch machen, alle offenen Bitten zuzustellen.
 *
 * Weg: der gemeinsame Inbox-Relay (`relayToInbox` → `inbox:<parentId>`, ein paar
 * Wiederholungen über ~9 s). Der Server reicht nur durch und puffert nichts
 * (**S2**) — klappt es nicht, bleibt die Bitte liegen und der nächste Aufruf
 * versucht es erneut.
 */
export function flushChildLinkRequests(): void {
  for (const entry of openEntries()) sendOne(entry);
}

function openEntries(): PendingChildLink[] {
  return readAll().filter((e) => !e.declinedAt && !isChildLinkExpired(e));
}

function sendOne(entry: PendingChildLink): void {
  relayToInbox(entry.parentId, {
    type: "child_link_request",
    parent_id: entry.parentId,
    child_id: entry.childId,
    child_public_key_jwk: entry.publicKeyJwk,
    signature: entry.signature,
    timestamp: entry.timestamp,
    link_ticket: entry.ticket,
  });
}

let flusherStarted = false;
let flushTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Hängt den Zustell-Versuch an die Gelegenheiten, bei denen er lohnt: App-Start,
 * Netz wieder da, App wieder im Vordergrund — und solange etwas wartet, alle 60 s
 * noch einmal (der Verwalter kann jederzeit online kommen, und niemand meldet uns
 * das). Der Takt läuft nur, wenn wirklich etwas offen ist.
 */
export function startChildLinkRequestFlusher(): void {
  if (flusherStarted) return;
  flusherStarted = true;
  const tick = () => {
    const open = openEntries();
    if (!open.length) {
      if (flushTimer) { clearInterval(flushTimer); flushTimer = null; }
      return;
    }
    if (!flushTimer) flushTimer = setInterval(tick, 60_000);
    for (const entry of open) sendOne(entry);
  };
  tick();
  window.addEventListener("online", tick);
  window.addEventListener("aregoland-child-link-pending-changed", tick);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") tick();
  });
}
