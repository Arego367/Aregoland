/**
 * Wartende Kind-Bitten auf dem VERWALTER-Gerät (Aufgabe 1353d).
 *
 * Gegenstück zu `child-link-pending.ts`. Ein Kind, das den Verwalter-Code
 * gescannt oder getippt hat, schickt seine unterschriebene Bitte über den
 * blinden Inbox-Relay hierher; sie landet in diesem Speicher und erscheint im
 * Familien-Tab. Erst wenn der Mensch sie bestätigt, ruft SEIN Gerät
 * `POST /child-link` — mit der Unterschrift des Kindes UND seiner eigenen. Vorher
 * gibt es keinen Eintrag in `user_auth` und keine FSK-Änderung.
 *
 * **Der Relay ist blind, also wird hier geprüft.** In einen Inbox-Raum kann jeder
 * schreiben. Bevor eine Bitte überhaupt angezeigt wird, rechnet
 * {@link acceptIncomingChildLinkRequest} nach: Sie ist an MICH gerichtet, der
 * mitgeschickte Schlüssel ergibt genau die behauptete Kind-ID
 * (`isKeySelfCertifying`), die Unterschrift passt dazu, und der Zeitstempel liegt
 * im gültigen Fenster. Sonst fliegt sie stumm weg — sonst könnte jeder Fremde
 * dem Verwalter beliebige Kennungen als „Kind" vorlegen.
 *
 * **Seit 1357 kommt der Einmal-Teil dazu.** Die genannten Prüfungen belegen alle
 * nur, dass die Bitte echt ist — nicht, dass sie erwünscht war. Die Kennung des
 * Verwalters ist kein Geheimnis, also stand sein Inbox-Raum jedem offen, der sie
 * kannte; unbegrenzt oft. Der Einmal-Teil (`child-link-tickets.ts`) schließt das:
 * Er entsteht, wenn der Verwalter „Kind hinzufügen" öffnet, steht nur in dem
 * Code, den er zeigt, und trägt genau eine Bitte. Wer ihn nicht hat, kommt hier
 * gar nicht erst an (**S12**).
 *
 * **Der Server hält nichts vor** (**S2**): Wartet die Bitte, liegt sie auf den
 * beiden Geräten, nicht in seiner Datenbank.
 *
 * Rein lokal, pro Gerät (localStorage) — wie die Verwalter-Inbox der
 * Fremd-Anfragen (`parent-inbox.ts`).
 */

import { getSigningKey, loadIdentity, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { relayToInbox } from "@/app/lib/inbox-relay";
import type { ChildLinkConsent } from "@/app/lib/child-link-pending";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { nameRoundLeft, openLinkWho, ownLinkWho, sealLinkWho } from "@/app/lib/child-link-name";
import { getOwnSealCert } from "@/app/lib/device-seal-key";
import { learnSealCert } from "@/app/lib/learned-identity-keys";
import { isMyChild } from "@/app/lib/guardian-children";

export const CHILD_LINK_REQUESTS_KEY = localKey("aregoland_child_link_requests", {
  travels: "sender",
  how: "Das Kind schickt seine Bitte über die Inbox; jedes Verwalter-Gerät empfängt und speichert sie selbst.",
});

export interface IncomingChildLinkRequest {
  /** Geräte-ID des Kindes, das sich verknüpfen möchte. */
  childId: string;
  /** Die eigene Verwalter-Geräte-ID, an die die Bitte gerichtet ist. */
  parentId: string;
  /** Öffentlicher Schlüssel des Kindes — geprüft: sein Fingerabdruck IST `childId`. */
  childPublicKeyJwk: JsonWebKey;
  /** Unterschrift des Kindes über `<childId>child_link<parentId><timestamp>.<ticket>`. */
  signature: string;
  /** ISO-Zeitstempel aus dem unterschriebenen String. */
  timestamp: string;
  /**
   * Der Einmal-Teil aus dem Code, den dieses Gerät gezeigt hat (1357). Beim
   * Empfang eingelöst; reist danach an `/child-link` mit, weil er im
   * unterschriebenen String steckt und der Server sonst die Unterschrift des
   * Kindes nicht nachrechnen kann.
   */
  ticket: string;
  /** Empfangs-Zeitpunkt (Unix-ms) — nur für die Anzeige. */
  receivedAt: number;
  /**
   * 7105: what the child said of itself in the sealed part — its own word, read
   * through `resolveKnownContactRequestName`. Missing until its device knows my
   * key ({@link askWhoAsks}); empty when it keeps the name back.
   */
  childName?: string;
  childAlId?: string;
  /**
   * 1586: Die Zustimmung des VORHANDENEN Verwalters, falls das Kind schon einen
   * hat. Sie reist mit der Bitte und wird unverändert an `/child-link`
   * weitergereicht. Fehlt sie, weist der Server ab
   * (`existing_guardian_consent_required`) — und das ist kein endgültiges Nein:
   * dieselbe Bitte trägt, sobald das Kind die Zustimmung nachliefert.
   *
   * Dieses Gerät kann NICHT prüfen, ob der Unterzeichner wirklich Verwalter des
   * Kindes ist (das weiß nur der Server, **S17**); geprüft wird die Unterschrift.
   */
  consent?: ChildLinkConsent;
}

/**
 * Requests this device has confirmed in this session, by child and stamp. The
 * child repeats its request every minute until it hears it is linked
 * (`child-link-pending.ts`), and the same ticket lets the same child through
 * again on purpose — so a copy that was already in flight landed on the
 * guardian's page AFTER „Bestätigen" and asked to confirm a link that stood
 * (2958fw). Kept in memory only: after a restart `isMyChild` answers the same
 * question from the server's list.
 */
// 3900ae: the store, every check of a request (the ticket claimed and the
// existing guardian's yes checked inside), the confirmed-this-run memory, the
// strings and which answers drop a request are the core's (card 2, part
// `childLinkPending`). The call to `/child-link`, signing, the relay and
// „one of my children" stay here.
type SaveAnswer = { saved?: boolean; stored?: boolean; text?: string | null } | null;
function requestsAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { childLinkPending: question });
}
function requestsAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { childLinkPending: action });
}
/** After a write: the event, and whether it landed in the store (`writeLocal`). */
function written(r: SaveAnswer): boolean {
  if (!r?.saved) return true;
  emitChanged();
  return r.stored === true;
}

function emitChanged(): void {
  window.dispatchEvent(new CustomEvent("aregoland-child-link-requests-changed"));
}


/**
 * Ablegen — `false` heisst, die Liste liegt NICHT so da (1409m).
 *
 * Das `try` von frueher ist weg: `writeLocal` wirft seit 1445 nicht mehr, es
 * MELDET. Ein Fangnetz um etwas, das nicht wirft, liest sich wie ein Schutz und
 * ist keiner.
 */


/**
 * Alle offenen Bitten. Abgelaufene werden hier still aussortiert (und beim
 * nächsten Schreiben entfernt): Eine Unterschrift, die der Server nicht mehr
 * annimmt, dem Verwalter als Knopf hinzustellen wäre ein Knopf ins Leere. Das
 * Kind sieht auf SEINER Seite, dass seine Bitte verfallen ist.
 */
export function loadIncomingChildLinkRequests(): IncomingChildLinkRequest[] {
  const out = requestsAct<{ live: string; saved: SaveAnswer }>({ op: "loadRequests" });
  written(out.saved);
  return JSON.parse(out.live) as IncomingChildLinkRequest[];
}

export function removeIncomingChildLinkRequest(childId: string): void {
  written(requestsAct<SaveAnswer>({ op: "removeRequest", child: String(childId) }));
}

/**
 * Eine über den Relay eingetroffene Bitte prüfen und ablegen. Liefert `false`,
 * wenn sie verworfen wurde (fail-closed) — der Aufrufer zeigt dann nichts an.
 *
 * **Verworfen heißt stumm.** Keine Anzeige, keine Absage, keine Antwort
 * irgendeiner Art. Wer hier abprallt, darf nicht erfahren, WARUM — sonst wäre
 * das Gate ein Auskunfts-Schalter darüber, ob hinter einer geratenen Kennung
 * gerade ein „Kind hinzufügen"-Blatt offen steht. Die Absage
 * (`declineChildLinkRequest`) gibt es nur, wenn der Mensch sie drückt.
 */
export async function acceptIncomingChildLinkRequest(
  myDeviceId: string,
  msg: Record<string, unknown>,
): Promise<boolean> {
  const childId = typeof msg.child_id === "string" ? msg.child_id : "";
  const who = await openLinkWho(String(myDeviceId ?? ""), msg?.sealed);
  const out = requestsAct<{ accepted: boolean; named?: boolean } & NonNullable<SaveAnswer>>({
    op: "acceptRequest", message: JSON.stringify(msg ?? {}), me: String(myDeviceId ?? ""), myChild: childId ? isMyChild(childId) : false,
    ...(who ? { name: who.displayName, alId: who.alId ?? "" } : {}),
  });
  if (!out.accepted) return false;
  if (!out.named || msg.ask_back === true) void askWhoAsks(msg);
  return written(out);
}

/**
 * 7105: a request that passed the gate names nobody — the child's device does
 * not know my key yet (the code holds my id only). Asked once per copy that
 * arrives: the child repeats its request, so a lost question is asked again.
 * Also when the child itself still needs MY name (`ask_back`): it has to tell
 * the guardian it already has who the second one is. At most a few times per
 * request ({@link nameRoundLeft}), and not for a name this device has no key to
 * open.
 */
async function askWhoAsks(msg: Record<string, unknown>): Promise<void> {
  const identity = loadIdentity();
  if (!identity?.deviceId) return;
  const childId = String(msg.child_id);
  // A key that opens no seal, and none certified that does: the child could
  // only seal to the first, so its answer would stay shut here.
  if (msg.ask_back !== true && !identity.privateKeyJwk && !getOwnSealCert()) return;
  if (!nameRoundLeft("ask", childId, identity.deviceId, String(msg.timestamp))) return;
  const childKey = msg.child_public_key_jwk as JsonWebKey;
  if (msg.seal_cert) await learnSealCert(childId, childKey, msg.seal_cert).catch(() => false);
  const sealed = await sealLinkWho(childId, ownLinkWho(identity), childKey);
  const sealCert = getOwnSealCert();
  relayToInbox(childId, {
    type: "child_link_name_ask",
    parent_id: identity.deviceId,
    child_id: childId,
    timestamp: msg.timestamp,
    guardian_public_key_jwk: identity.publicKeyJwk,
    ...(sealCert ? { seal_cert: sealCert } : {}),
    ...(sealed ? { sealed } : {}),
  }, undefined, { once: true });
}

export interface ChildLinkConfirmResult {
  ok: boolean;
  /** HTTP-Status der `/child-link`-Antwort (0 bei Netzwerkfehler). */
  status: number;
  /** Server-Fehlercode für `childLinkErrorMessage`; `'network'` bei Verbindungsfehler. */
  errorCode: string;
}

/**
 * The body of `POST /child-link`: the child's request, the guardian's yes and
 * — when it carries one — the existing guardian's consent.
 */
export function childLinkConfirmBody(me: string, key: JsonWebKey, req: IncomingChildLinkRequest, guardianSig: string, guardianTs: string): string {
  // 4456as: built by the core (card 2, part `childLinkPending`). 1357: the
  // ticket travels because it is inside the child's signed string; 1586: the
  // existing guardian's consent travels unchanged, the server checks it.
  return requestsAsk<string>({
    q: "confirmBody", request: JSON.stringify(req ?? null), me: String(me), signature: String(guardianSig), timestamp: String(guardianTs), ...(key === undefined ? {} : { key: JSON.stringify(key) }),
  });
}

/**
 * Bestätigen: die Bitte des Kindes zusammen mit der EIGENEN Unterschrift beim
 * Server einreichen. Der unterschriebene String trägt den Zeitstempel der Bitte
 * mit — die Bestätigung gilt damit für genau diese eine Anfrage und lässt sich
 * nicht auf eine andere ummünzen.
 */
export async function confirmChildLinkRequest(
  identity: UserIdentity,
  req: IncomingChildLinkRequest,
): Promise<ChildLinkConfirmResult> {
  let resp: Response;
  try {
    const guardianTs = new Date().toISOString();
    const guardianSig = await signData(
      getSigningKey(identity),
      requestsAsk<string>({ q: "confirmData", guardian: String(identity.deviceId), child: String(req.childId), timestamp: String(req.timestamp), guardianTs }),
    );
    resp = await fetch("/child-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: childLinkConfirmBody(identity.deviceId, identity.publicKeyJwk, req, guardianSig, guardianTs),
    });
  } catch {
    return { ok: false, status: 0, errorCode: "network" };
  }
  if (!resp.ok) {
    let errorCode = "";
    try { errorCode = ((await resp.json()) as { error?: string })?.error ?? ""; } catch { /* kein JSON-Body */ }
    // 1353j: Diese Absagen sind endgültig — die Bitte kann nie mehr tragen
    // (verbraucht, weil die Verknüpfung zwischendurch gelöst wurde; abgelaufen;
    // oder das Konto ist ein bestätigtes Erwachsenen-Konto). Sie stehen zu lassen
    // hieße, dem Menschen einen Knopf hinzustellen, der immer scheitert (**P14**);
    // was zu tun ist, sagt die Meldung. Alles andere (Netz, Server weg) bleibt
    // liegen und darf noch einmal versucht werden.
    //
    // 1357i: `link_ticket_required` gehört dazu — eine Bitte aus der Zeit vor dem
    // Einmal-Teil (1357) trägt keinen und bekommt auch keinen mehr; unterschrieben
    // hat das Kind einmal, beim Scannen. Sie blieb bis zu 24 h als scheiternder
    // Knopf stehen.
    //
    // 1406: `account_deleted` ebenso — das Kind hat sein Konto gelöscht, die
    // Kennung der Bitte kommt nie zurück.
    if (requestsAsk<boolean>({ q: "dropsRequest", code: String(errorCode) })) {
      removeIncomingChildLinkRequest(req.childId);
    }
    return { ok: false, status: resp.status, errorCode };
  }
  requestsAct({ op: "confirmed", child: String(req.childId), timestamp: String(req.timestamp) });
  removeIncomingChildLinkRequest(req.childId);
  return { ok: true, status: resp.status, errorCode: "" };
}

/**
 * Ablehnen: die Bitte lokal wegräumen und dem Kind Bescheid sagen. Ein stummes
 * Verwerfen ließe es endlos warten (**P14**) — es hat schließlich selbst gefragt.
 *
 * Die Absage ist unterschrieben, damit das wartende Kind sie nicht von einem
 * dahergelaufenen Rahmen im eigenen Inbox-Raum unterscheiden muss.
 */
export async function declineChildLinkRequest(
  identity: UserIdentity,
  req: IncomingChildLinkRequest,
): Promise<void> {
  removeIncomingChildLinkRequest(req.childId);
  let signature: string;
  const timestamp = new Date().toISOString();
  try {
    signature = await signData(
      getSigningKey(identity),
      requestsAsk<string>({ q: "declineData", guardian: String(identity.deviceId), child: String(req.childId), timestamp }),
    );
  } catch {
    return; // ohne Unterschrift nicht absagen — das Kind würde sie ohnehin verwerfen
  }
  relayToInbox(req.childId, {
    type: "child_link_declined",
    parent_id: identity.deviceId,
    child_id: req.childId,
    guardian_public_key_jwk: identity.publicKeyJwk,
    signature,
    timestamp,
  });
}

/**
 * Eine über den Relay eingetroffene Absage prüfen. Liefert die Verwalter-ID,
 * wenn sie echt ist — sonst `null` (fail-closed).
 */
export async function verifyChildLinkDecline(
  myDeviceId: string,
  msg: Record<string, unknown>,
): Promise<string | null> {
  return requestsAsk<string | null>({ q: "verifyDecline", message: msg ?? {}, me: String(myDeviceId ?? "") });
}
