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
 * **1586: Sitzt schon ein Verwalter, kommt ein zweiter Weg dazu.** Dann genügen
 * die zwei Unterschriften nicht mehr — der VORHANDENE Verwalter muss zustimmen,
 * sonst entsteht kein zweiter Platz (`/child-link`, dort steht der Riss, den das
 * schließt). Dieses Gerät fragt ihn beim Scannen (`consentGuardians`, Schritt 2
 * schickt die Frage bei jedem Anlauf mit), seine unterschriebene Antwort kommt
 * hierher zurück (`child-link-consent.ts`), und ab da reist sie mit der Bitte
 * zum neuen Verwalter. Kommt keine Antwort, entsteht nichts und die Bitte sagt,
 * auf wen sie wartet (**P14**, **P16**).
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
import { readLocalList, writeLocalList, localKey } from "@/app/lib/local-store";
import { revokeUnusedGuardianAnchor } from "@/app/lib/guardian-anchors";
import { getVerwalter } from "@/app/auth/identity";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

const KEY = localKey("aregoland_child_link_pending", {
  stays: "transport",
  why: "Unterschriebene, noch unbestätigte Verwalter-Bitte, die dieses Kind-Gerät bis zur Antwort wiederholt.",
});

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
  /**
   * 1586: Die Verwalter, die diesem Konto SCHON gehören — sie müssen dem zweiten
   * Platz zustimmen, sonst entsteht keiner (`/child-link`). Leer/fehlend heißt:
   * beim Scannen saß niemand auf dem Konto, es braucht keine Zustimmung.
   *
   * Je Verwalter eine EIGENE Unterschrift: seine Kennung steckt im
   * unterschriebenen String, eine geteilte trüge also nur beim ersten. Der Server
   * entscheidet ohnehin noch einmal selbst (**S17**) — diese Liste sagt nur, WEN
   * dieses Gerät fragt und wessen Kennung es anzeigt (**P14**).
   */
  consentRequests?: ChildLinkConsentRequest[];
  /** Die eingetroffene, geprüfte Zustimmung. Fehlt sie, ist NICHTS verknüpft (**P16**). */
  consent?: ChildLinkConsent;
  /** Ein vorhandener Verwalter hat die Zustimmung verweigert (seine Kennung). */
  consentDeclinedBy?: string;
  /**
   * 2943 D14f: the request expired and the anchor set at scan time was released
   * (Unix-ms) — done once; a new signature (`requestGuardianLink`) sets a new
   * anchor and a new entry.
   */
  anchorReleasedAt?: number;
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
  // 3906b: built by the core's account card (part `childLink`, start module).
  const text = (v: string) => JSON.stringify(v);
  return JSON.parse(queryCard<string>(CoreCard.Account, {
    childLink: { q: "signed", childId: text(childId), parentId: text(parentId), timestamp: text(timestamp), ticket: text(ticket) },
  })) as string;
}

/**
 * 1586 — Der String, mit dem ein VORHANDENER Verwalter einem ZWEITEN zustimmt.
 *
 * Zeichengleich mit `childLinkConsentSignedData` in `signaling-server/server.js`.
 * Drei Seiten bilden ihn: der vorhandene Verwalter beim Unterschreiben
 * (`grantChildLinkConsent`), das Kind beim Prüfen der eingetroffenen Zustimmung
 * und der Server bei `/child-link`.
 *
 * Vier Felder binden sie an GENAU diese eine Bitte — Kind, WEM zugestimmt wird,
 * der Zeitstempel der Kind-Bitte (damit stirbt sie mit ihr) und der eigene
 * Zeitstempel. Ohne `newParentId` trüge dieselbe Unterschrift für jeden
 * beliebigen Zweiten.
 */
export function childLinkConsentSignedData(
  guardianId: string,
  childId: string,
  newParentId: string,
  childTimestamp: string,
  consentTimestamp: string,
): string {
  return guardianId + "child_link_consent" + childId + newParentId + childTimestamp + consentTimestamp;
}

/**
 * 1586 — Womit das KIND seinen vorhandenen Verwalter um die Zustimmung bittet.
 *
 * Der Relay ist blind, in einen Inbox-Raum kann jeder schreiben: ohne diese
 * Unterschrift könnte jeder Fremde einem Verwalter „dein Kind will einen zweiten
 * Verwalter" vorlegen und ihn zu einer Zustimmung verleiten, die es nie gab.
 * Unterschrieben wird beim Scannen, im selben Moment wie die Bitte selbst —
 * nachträglich ginge es bei schlüssel-gebundenen Konten nicht ohne
 * Fingerabdruck-Abfrage aus dem Nichts.
 *
 * Kein eigener Zeitstempel: `childTimestamp` ist der der Bitte, und die lebt
 * ohnehin nur {@link CHILD_LINK_REQUEST_TTL_MS}. Eine zweite Uhr wäre nur eine
 * weitere Art, wie eine gültige Bitte stirbt (1357).
 */
export function childLinkConsentRequestSignedData(
  childId: string,
  guardianId: string,
  newParentId: string,
  childTimestamp: string,
): string {
  return childId + "child_link_consent_request" + guardianId + newParentId + childTimestamp;
}

/**
 * 1586 — Die unterschriebene Zustimmung eines vorhandenen Verwalters, so wie sie
 * über den Relay reist und an `/child-link` mitgeht.
 */
export interface ChildLinkConsentRequest {
  /** Der vorhandene Verwalter, der gefragt wird. */
  guardianId: string;
  /** Unterschrift des Kindes über {@link childLinkConsentRequestSignedData}. */
  signature: string;
}

/**
 * 1586 — Die unterschriebene Zustimmung eines vorhandenen Verwalters, so wie sie
 * über den Relay reist und an `/child-link` mitgeht.
 */
export interface ChildLinkConsent {
  /** Geräte-Kennung des zustimmenden (vorhandenen) Verwalters. */
  guardianId: string;
  /** Sein öffentlicher Schlüssel — sein Fingerabdruck IST `guardianId`. */
  publicKeyJwk: JsonWebKey;
  /** Unterschrift über {@link childLinkConsentSignedData}. */
  signature: string;
  /** ISO-Zeitstempel der Zustimmung (Teil des unterschriebenen Strings). */
  timestamp: string;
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

/**
 * 2943 D14f: the anchor `requestGuardianLink` set at SCAN time stays only as
 * long as the request can still become a link. An expired request never will
 * (the signature is too old to file), so its anchor is released here — the
 * same rule as for a declined or cancelled request
 * (`revokeUnusedGuardianAnchor`): never for an id that is a guardian of this
 * account. The entry itself stays visible (P14) and is marked, so the release
 * runs once. Returns how many anchors were released.
 */
export function releaseExpiredChildLinkAnchors(): number {
  const items = readAll();
  const due = items.filter((e) => !e.anchorReleasedAt && isChildLinkExpired(e));
  if (!due.length) return 0;
  const guardians = getVerwalter();
  let released = 0;
  for (const e of due) {
    if (revokeUnusedGuardianAnchor(e.parentId, guardians.includes(e.parentId))) released++;
    e.anchorReleasedAt = Date.now();
  }
  writeAll(items);
  return released;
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
    // 1586: Liegt die Zustimmung des vorhandenen Verwalters schon vor, reist sie
    // mit — der neue Verwalter reicht sie unverändert an `/child-link` weiter.
    // Fehlt sie, geht die Bitte trotzdem raus: der Server sagt dann, was fehlt,
    // und dieselbe Bitte trägt, sobald die Zustimmung nachkommt.
    ...(entry.consent ? {
      existing_guardian_id: entry.consent.guardianId,
      existing_guardian_public_key_jwk: entry.consent.publicKeyJwk,
      existing_guardian_signature: entry.consent.signature,
      existing_guardian_timestamp: entry.consent.timestamp,
    } : {}),
  });
  // 1586: Solange die Zustimmung fehlt, fragen wir sie bei JEDEM Anlauf erneut an.
  // Der Weg ist derselbe blinde Relay wie oben (**S2**), also kann eine einzelne
  // Zustellung verlorengehen; die Wiederholung ist der ganze Schutz dagegen. Der
  // gefragte Verwalter antwortet auf eine schon beantwortete Frage aus seinem
  // Gedächtnis (`child-link-consent.ts`), zeigt sie also nicht zweimal an.
  if (entry.consent || entry.consentDeclinedBy) return;
  for (const ask of entry.consentRequests ?? []) {
    relayToInbox(ask.guardianId, {
      type: "child_link_consent_request",
      guardian_id: ask.guardianId,
      child_id: entry.childId,
      parent_id: entry.parentId,
      child_timestamp: entry.timestamp,
      child_public_key_jwk: entry.publicKeyJwk,
      signature: ask.signature,
    });
  }
}

/**
 * 2943 D7: Is this answer about THIS waiting request? Only a guardian this
 * device actually asked (`consentRequests`) can answer, and only for the
 * request it signed (`child_timestamp` == the request's own timestamp). A valid
 * signature from anybody else — anyone can sign for his own id — kills nothing.
 * `childTimestamp` undefined = caller has no timestamp; then only membership.
 */
function isAnswerForThisRequest(entry: PendingChildLink, guardianId: string, childTimestamp?: string): boolean {
  if (!(entry.consentRequests ?? []).some((r) => r.guardianId === guardianId)) return false;
  if (childTimestamp !== undefined && childTimestamp !== entry.timestamp) return false;
  return true;
}

/**
 * 1586: Die geprüfte Zustimmung an der wartenden Bitte ablegen. Beim nächsten
 * Zustell-Versuch reist sie mit; einen eigenen Anlauf stößt das Ereignis unten
 * ohnehin an. Liefert `false`, wenn keine passende Bitte (mehr) da ist.
 */
export function attachChildLinkConsent(parentId: string, consent: ChildLinkConsent, childTimestamp?: string): boolean {
  const items = readAll();
  const hit = items.find((e) => e.parentId === parentId);
  if (!hit || hit.consent) return false;
  if (!isAnswerForThisRequest(hit, consent.guardianId, childTimestamp)) return false;
  hit.consent = consent;
  hit.consentDeclinedBy = undefined;
  writeAll(items);
  return true;
}

/**
 * 1586: Ein vorhandener Verwalter hat die Zustimmung verweigert. Der Eintrag
 * bleibt stehen und trägt den Grund — ein stummes Verschwinden ließe das Kind
 * raten, warum nichts passiert (**P14**).
 */
export function markChildLinkConsentDeclined(parentId: string, guardianId: string, childTimestamp?: string): void {
  const items = readAll();
  const hit = items.find((e) => e.parentId === parentId);
  if (!hit || hit.consent || hit.consentDeclinedBy) return;
  if (!isAnswerForThisRequest(hit, guardianId, childTimestamp)) return;
  hit.consentDeclinedBy = guardianId;
  writeAll(items);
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
    releaseExpiredChildLinkAnchors();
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
