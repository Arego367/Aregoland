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
 * Seit 4351c reist die Bitte zu den eigenen Geräten (siehe unten); jedes von
 * ihnen schickt sie unverändert. `localStorage.clear()` beim
 * Konto-Zurücksetzen räumt den Speicher mit.
 */

import { relayToInbox } from "@/app/lib/inbox-relay";
import { localKey } from "@/app/lib/local-store";
import { revokeUnusedGuardianAnchor } from "@/app/lib/guardian-anchors";
import { getVerwalter } from "@/app/auth/identity";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";

// 4351c: the signed requests travel to the own devices (pot
// `child_link_pending`, {@link initChildLinkSync}) — any device of the account
// sends a waiting request verbatim while the one that signed it is off.
export const CHILD_LINK_PENDING_KEY = localKey("aregoland_child_link_pending", { travels: "pot", pot: "child_link_pending" });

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
  return queryCard<string>(CoreCard.Account, { childConsent: { q: "consentData", guardian: String(guardianId), child: String(childId), newParent: String(newParentId), childTs: String(childTimestamp), ts: String(consentTimestamp) } });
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
  return queryCard<string>(CoreCard.Account, { childConsent: { q: "requestData", child: String(childId), guardian: String(guardianId), newParent: String(newParentId), childTs: String(childTimestamp) } });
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

// 3900ae: the store, its expiry, the frames to resend, the anchors due, a
// consent or a decline attached are the core's (card 2, part `childLinkPending`).
// The relay, revoking an anchor and the guardians list stay here.
type SaveAnswer = { saved?: boolean; stored?: boolean; text?: string | null } | null;
function pendingAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { childLinkPending: question });
}
function pendingAct<T>(action: Record<string, unknown>): T {
  const out = actCard<T>(CoreCard.Account, { childLinkPending: action });
  mirrorLinks();
  return out;
}

// ── 4351c: the requests on the own devices ─────────────────────────────────
//
// A request is signed ONCE, at the scan, by the device that scanned (its id,
// its key, the ticket inside the signed string). The guardian checks that
// signature against the key the request carries (self-certifying), never the
// transport — so a sister device sends it verbatim (`frames`, the same relay
// frames) and the guardian sees exactly the request that was scanned. Its
// answers (consent, decline) come to the signing device's inbox; that device
// writes them into its entry and the change travels on. Each request is one
// pot entry, its id the guardian and the signed moment — so the end of one
// request never removes a newer one for the same guardian on a sister.

const POT_LINK = definePot<PendingChildLink>("child_link_pending");
const mirroredLinks = new Map<string, string>();
let linkPotWired = false;
let adoptingLink = false;

/** The pot id of one request. */
export function childLinkPotId(e: Pick<PendingChildLink, "parentId" | "timestamp">): string {
  return `${e.parentId}/${e.timestamp}`;
}

/** The last real change of a request — its signing, a consent, a decline, the anchor's release. */
function linkChangedAt(e: PendingChildLink): number {
  const ms = (v: unknown) => (typeof v === "string" ? Date.parse(v) : typeof v === "number" ? v : NaN);
  return Math.max(0, ...[ms(e?.timestamp), ms(e?.consent?.timestamp), ms(e?.declinedAt), ms(e?.anchorReleasedAt)].filter((n) => Number.isFinite(n)));
}

function travellingLinks(): PendingChildLink[] {
  try {
    return loadPendingChildLinks().filter((e) => !!e && typeof e.parentId === "string" && typeof e.timestamp === "string");
  } catch {
    return [];
  }
}

function mirrorLinks(): void {
  if (!linkPotWired) return;
  const now = new Map(travellingLinks().map((e) => [childLinkPotId(e), e]));
  for (const [id, e] of now) {
    const text = JSON.stringify(e);
    if (mirroredLinks.get(id) === text) continue;
    mirroredLinks.set(id, text);
    if (!adoptingLink) syncUpsert(POT_LINK, e);
  }
  for (const id of [...mirroredLinks.keys()]) {
    if (now.has(id)) continue;
    mirroredLinks.delete(id);
    if (!adoptingLink) syncRemove(POT_LINK, id);
  }
}

/** 4351c: a request a sister device holds. `true` = this device's copy changed. */
export function adoptSiblingChildLink(entry: PendingChildLink): boolean {
  if (!entry || typeof entry.parentId !== "string" || !entry.parentId || typeof entry.timestamp !== "string" || !entry.timestamp) return false;
  const local = travellingLinks().find((e) => e.parentId === entry.parentId);
  if (local) {
    if (Date.parse(local.timestamp) > Date.parse(entry.timestamp)) return false; // a newer request stands
    if (local.timestamp === entry.timestamp && linkChangedAt(local) >= linkChangedAt(entry)) return false; // knows as much or more
  }
  adoptingLink = true;
  try {
    return savePendingChildLink(entry);
  } finally {
    adoptingLink = false;
  }
}

/** 4351c: a sister device ended this request (linked, cleared). */
export function forgetSiblingChildLink(potId: string): boolean {
  const local = travellingLinks().find((e) => childLinkPotId(e) === potId);
  if (!local) return false;
  adoptingLink = true;
  try {
    clearPendingChildLink(local.parentId);
    return !travellingLinks().some((e) => childLinkPotId(e) === potId);
  } finally {
    adoptingLink = false;
  }
}

/** 4351c: the requests' pot at the device sync. Idempotent; called once at app start. */
export function initChildLinkSync(): void {
  if (linkPotWired) return;
  linkPotWired = true;
  for (const e of travellingLinks()) mirroredLinks.set(childLinkPotId(e), JSON.stringify(e));
  registerSyncPot<PendingChildLink>({
    pot: POT_LINK,
    idOf: (e) => (e && typeof e.parentId === "string" && typeof e.timestamp === "string" ? childLinkPotId(e) : ""),
    updatedAtOf: (e) => {
      const at = linkChangedAt(e);
      return at > 0 ? new Date(at).toISOString() : "";
    },
    readState: () => travellingLinks(),
    applyUpsert: (e) => adoptSiblingChildLink(e),
    applyRemove: (id) => forgetSiblingChildLink(id),
  });
}
/** After a write: the event, and whether it landed in the store (`writeLocalList`). */
function written(r: SaveAnswer): boolean {
  if (!r?.saved) return true;
  emitChanged();
  return r.stored === true;
}


/**
 * 1445: `false` = die Bitte liegt nicht dauerhaft da. Sie bleibt trotzdem
 * sichtbar und wird weiter zugestellt — das Nachhol-Brett (`local-store.ts`)
 * hält den abgelehnten Stand diese Sitzung über, `readAll` liest ihn.
 */

/** Ist die Unterschrift zu alt, um sie noch einzureichen? */
export function isChildLinkExpired(entry: PendingChildLink): boolean {
  return pendingAsk<boolean>({ q: "expired", entry: JSON.stringify(entry ?? null), ttl: CHILD_LINK_REQUEST_TTL_MS });
}

/**
 * Alle wartenden Bitten. Abgelaufene bleiben BEWUSST in der Liste: der Mensch
 * soll sehen, dass seine Bitte verfallen ist, statt sie stumm verschwinden zu
 * sehen (**P14**). Weg ist sie erst, wenn er sie abbricht oder neu unterschreibt.
 */
export function loadPendingChildLinks(): PendingChildLink[] {
  return JSON.parse(pendingAsk<string>({ q: "pending" })) as PendingChildLink[];
}

/**
 * Legt eine frisch unterschriebene Bitte ab (ersetzt eine ältere an denselben
 * Verwalter). `false` = nicht dauerhaft abgelegt (1445).
 */
export function savePendingChildLink(entry: PendingChildLink): boolean {
  return written(pendingAct<SaveAnswer>({ op: "save", entry: JSON.stringify(entry) }));
}

/**
 * 1353j: Am Konto wurde eine Verknüpfung gelöst — damit ist JEDE wartende Bitte
 * verbraucht, auch eine an einen anderen Verwalter. Der Server sieht das genauso
 * (`isChildLinkRequestSpent`, dort steht die Begründung); ohne diesen Satz stünde
 * auf dem Kind-Gerät weiter „warte auf Bestätigung" für etwas, das nie mehr
 * kommen kann (**P14**). Wer es noch will, scannt neu.
 */
export function clearAllPendingChildLinks(): void {
  written(pendingAct<SaveAnswer>({ op: "clearAll" }));
}

export function clearPendingChildLink(parentId: string): void {
  written(pendingAct<SaveAnswer>({ op: "clear", parent: String(parentId) }));
}

/** Der Verwalter hat abgelehnt — Eintrag stehen lassen, aber sichtbar markieren. */
export function markPendingChildLinkDeclined(parentId: string): void {
  written(pendingAct<SaveAnswer>({ op: "markDeclined", parent: String(parentId) }));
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
  sendFrames();
}

/** TS `sendOne` over every open entry: the frames the core names, in order. */
function sendFrames(): number {
  const frames = JSON.parse(pendingAsk<string>({ q: "frames", ttl: CHILD_LINK_REQUEST_TTL_MS })) as { target: string; message: Record<string, unknown> }[];
  for (const f of frames) relayToInbox(f.target, f.message);
  return frames.length;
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
  const due = pendingAsk<string[]>({ q: "dueAnchors", ttl: CHILD_LINK_REQUEST_TTL_MS });
  if (!due.length) return 0;
  const guardians = getVerwalter();
  let released = 0;
  for (const parentId of due) {
    if (revokeUnusedGuardianAnchor(parentId, guardians.includes(parentId))) released++;
  }
  written(pendingAct<SaveAnswer>({ op: "anchorsReleased", ttl: CHILD_LINK_REQUEST_TTL_MS }));
  return released;
}



/**
 * 2943 D7: Is this answer about THIS waiting request? Only a guardian this
 * device actually asked (`consentRequests`) can answer, and only for the
 * request it signed (`child_timestamp` == the request's own timestamp). A valid
 * signature from anybody else — anyone can sign for his own id — kills nothing.
 * `childTimestamp` undefined = caller has no timestamp; then only membership.
 */

/**
 * 1586: Die geprüfte Zustimmung an der wartenden Bitte ablegen. Beim nächsten
 * Zustell-Versuch reist sie mit; einen eigenen Anlauf stößt das Ereignis unten
 * ohnehin an. Liefert `false`, wenn keine passende Bitte (mehr) da ist.
 */
export function attachChildLinkConsent(parentId: string, consent: ChildLinkConsent, childTimestamp?: string): boolean {
  const out = pendingAct<{ attached: boolean } & NonNullable<SaveAnswer>>({
    op: "attach", parent: String(parentId), consent: JSON.stringify(consent), ...(childTimestamp === undefined ? {} : { childTs: String(childTimestamp) }),
  });
  if (!out.attached) return false;
  written(out);
  return true;
}

/**
 * 1586: Ein vorhandener Verwalter hat die Zustimmung verweigert. Der Eintrag
 * bleibt stehen und trägt den Grund — ein stummes Verschwinden ließe das Kind
 * raten, warum nichts passiert (**P14**).
 */
export function markChildLinkConsentDeclined(parentId: string, guardianId: string, childTimestamp?: string): void {
  written(pendingAct<SaveAnswer>({
    op: "consentDeclined", parent: String(parentId), guardian: String(guardianId), ...(childTimestamp === undefined ? {} : { childTs: String(childTimestamp) }),
  }));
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
    const open = pendingAsk<string>({ q: "frames", ttl: CHILD_LINK_REQUEST_TTL_MS }) !== "[]";
    if (!open) {
      if (flushTimer) { clearInterval(flushTimer); flushTimer = null; }
      return;
    }
    if (!flushTimer) flushTimer = setInterval(tick, 60_000);
    sendFrames();
  };
  tick();
  window.addEventListener("online", tick);
  window.addEventListener("aregoland-child-link-pending-changed", tick);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") tick();
  });
}
