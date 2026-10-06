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

import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { CHILD_LINK_REQUEST_TTL_MS, childLinkSignedData, type ChildLinkConsent } from "@/app/lib/child-link-pending";
import { readConsentFields, verifyChildLinkConsent } from "@/app/lib/child-link-consent";
import { claimChildLinkTicket } from "@/app/lib/child-link-tickets";
import { dropLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { isMyChild } from "@/app/lib/guardian-children";

const KEY = localKey("aregoland_child_link_requests", {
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
const confirmedThisSession = new Set<string>();
const confirmedKey = (childId: string, timestamp: string) => `${childId}|${timestamp}`;

function emitChanged(): void {
  window.dispatchEvent(new CustomEvent("aregoland-child-link-requests-changed"));
}

function readAll(): IncomingChildLinkRequest[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Ablegen — `false` heisst, die Liste liegt NICHT so da (1409m).
 *
 * Das `try` von frueher ist weg: `writeLocal` wirft seit 1445 nicht mehr, es
 * MELDET. Ein Fangnetz um etwas, das nicht wirft, liest sich wie ein Schutz und
 * ist keiner.
 */
function writeAll(items: IncomingChildLinkRequest[]): boolean {
  const written = items.length ? writeLocal(KEY, JSON.stringify(items)) : (dropLocal(KEY), true);
  emitChanged();
  return written;
}

function isExpired(entry: { timestamp: string }): boolean {
  const age = Date.now() - new Date(entry.timestamp).getTime();
  return !Number.isFinite(age) || age > CHILD_LINK_REQUEST_TTL_MS;
}

/**
 * Alle offenen Bitten. Abgelaufene werden hier still aussortiert (und beim
 * nächsten Schreiben entfernt): Eine Unterschrift, die der Server nicht mehr
 * annimmt, dem Verwalter als Knopf hinzustellen wäre ein Knopf ins Leere. Das
 * Kind sieht auf SEINER Seite, dass seine Bitte verfallen ist.
 */
export function loadIncomingChildLinkRequests(): IncomingChildLinkRequest[] {
  const all = readAll();
  const live = all.filter((e) => !isExpired(e));
  if (live.length !== all.length) writeAll(live);
  return live;
}

export function removeIncomingChildLinkRequest(childId: string): void {
  const before = readAll();
  const after = before.filter((e) => e.childId !== childId);
  if (after.length !== before.length) writeAll(after);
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
  const parentId = typeof msg.parent_id === "string" ? msg.parent_id : "";
  const signature = typeof msg.signature === "string" ? msg.signature : "";
  const timestamp = typeof msg.timestamp === "string" ? msg.timestamp : "";
  const ticket = typeof msg.link_ticket === "string" ? msg.link_ticket : "";
  const jwk = msg.child_public_key_jwk as JsonWebKey | undefined;
  if (!childId || !parentId || !signature || !timestamp || !ticket || !jwk || typeof jwk !== "object") return false;
  // An MICH gerichtet? Der Raum `inbox:<id>` gehört zwar mir, aber der Relay
  // prüft das nicht — also selbst nachsehen.
  if (parentId !== myDeviceId) return false;
  // Sich selbst zum Verwalter zu machen ist nichts (spiegelt `self_link` am Server).
  if (childId === myDeviceId) return false;
  if (isExpired({ timestamp })) return false;
  // Already linked to me: nothing left to confirm (a late copy of the request
  // that was just confirmed, or one the child repeats before it hears of it).
  if (confirmedThisSession.has(confirmedKey(childId, timestamp)) || isMyChild(childId)) return false;
  if (!await isKeySelfCertifying(childId, jwk)) return false;
  if (!await verifyAnyIdentitySignature(jwk, signature, childLinkSignedData(childId, parentId, timestamp, ticket))) return false;
  // ── 1357: der Einmal-Teil, und zwar ZULETZT ────────────────────────────────
  //
  // Erst hier, weil das Einlösen verbraucht. Stünde es vor der Signatur-Prüfung,
  // könnte ein Fremder mit einem abfotografierten Code und einem beliebigen
  // Rahmen den Platz des echten Kindes verbrennen: der Teil wäre weg, bevor
  // auffällt, dass nichts daran echt war.
  //
  // Was der Teil abwehrt: Die Kennung des Verwalters ist kein Geheimnis (jeder
  // Kontakt hat sie liegen), sein Inbox-Raum steht damit jedem offen. Bis 1357
  // konnte darum jeder dem Verwalter beliebig oft „möchte dein Kind werden"
  // vorlegen — der Schutz hing allein daran, dass niemand unachtsam bestätigt.
  // Jetzt kommt nur durch, wer den Code wirklich vor sich hatte, und nur einmal
  // (**S12**).
  if (!claimChildLinkTicket(ticket, childId)) return false;

  // 1586: Bringt die Bitte eine Zustimmung mit, wird sie geprüft und mitgeführt.
  // Prallt sie ab, fällt NUR sie weg — die Bitte selbst bleibt gültig, sie
  // scheitert dann eben am Server, und das Kind liefert die Zustimmung nach.
  const consent = await verifyChildLinkConsent(childId, parentId, timestamp, readConsentFields(msg)) ?? undefined;

  const entry: IncomingChildLinkRequest = {
    childId, parentId, childPublicKeyJwk: jwk, signature, timestamp, ticket, receivedAt: Date.now(), consent,
  };
  // Mehrfach zugestellte Bitten desselben Kindes fassen wir zusammen — der Sender
  // wiederholt absichtlich, bis sie ankommt (die jüngste gewinnt). Darum lässt
  // `claimChildLinkTicket` dasselbe Kind mit demselben Teil erneut durch.
  // Nicht abgelegt ⇒ nicht angenommen (1409m). Sonst meldet dieses Geraet die
  // Bitte als eingegangen, und sie steht auf keinem Blatt des Verwalters. Das
  // Kind wiederholt sie im Minutentakt, und derselbe Teil laesst dasselbe Kind
  // absichtlich erneut durch (`claimChildLinkTicket`) — der naechste Anlauf
  // kommt also an, sobald wieder Platz ist (**P16**).
  if (!writeAll([...readAll().filter((e) => e.childId !== childId), entry])) return false;
  return true;
}

export interface ChildLinkConfirmResult {
  ok: boolean;
  /** HTTP-Status der `/child-link`-Antwort (0 bei Netzwerkfehler). */
  status: number;
  /** Server-Fehlercode für `childLinkErrorMessage`; `'network'` bei Verbindungsfehler. */
  errorCode: string;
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
      identity.deviceId + "child_link_confirm" + req.childId + req.timestamp + guardianTs,
    );
    resp = await fetch("/child-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        child_id: req.childId,
        parent_id: identity.deviceId,
        child_public_key_jwk: req.childPublicKeyJwk,
        signature: req.signature,
        timestamp: req.timestamp,
        // 1357: Der Einmal-Teil steckt im String, den das Kind unterschrieben
        // hat — ohne ihn kann der Server die Unterschrift nicht nachrechnen. Er
        // reist also mit, damit der Server prüfen kann; abgelegt wird er dort
        // nicht (**S2**). Eingelöst war er schon beim Empfang, hier auf diesem
        // Gerät.
        link_ticket: req.ticket,
        guardian_signature: guardianSig,
        guardian_timestamp: guardianTs,
        guardian_public_key_jwk: identity.publicKeyJwk,
        // 1586: Die Zustimmung des vorhandenen Verwalters reist unverändert
        // durch — dieses Gerät hat sie nur getragen, geprüft wird sie am Server.
        ...(req.consent ? {
          existing_guardian_id: req.consent.guardianId,
          existing_guardian_public_key_jwk: req.consent.publicKeyJwk,
          existing_guardian_signature: req.consent.signature,
          existing_guardian_timestamp: req.consent.timestamp,
        } : {}),
      }),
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
    if (
      errorCode === 'link_request_spent' || errorCode === 'timestamp_expired'
      || errorCode === 'child_is_adult' || errorCode === 'link_ticket_required'
      || errorCode === 'account_deleted'
    ) {
      removeIncomingChildLinkRequest(req.childId);
    }
    return { ok: false, status: resp.status, errorCode };
  }
  confirmedThisSession.add(confirmedKey(req.childId, req.timestamp));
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
      identity.deviceId + "child_link_declined" + req.childId + timestamp,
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
  const parentId = typeof msg.parent_id === "string" ? msg.parent_id : "";
  const childId = typeof msg.child_id === "string" ? msg.child_id : "";
  const signature = typeof msg.signature === "string" ? msg.signature : "";
  const timestamp = typeof msg.timestamp === "string" ? msg.timestamp : "";
  const jwk = msg.guardian_public_key_jwk as JsonWebKey | undefined;
  if (!parentId || !signature || !timestamp || !jwk || typeof jwk !== "object") return null;
  if (childId !== myDeviceId) return null;
  if (isExpired({ timestamp })) return null;
  if (!await isKeySelfCertifying(parentId, jwk)) return null;
  if (!await verifyAnyIdentitySignature(jwk, signature, parentId + "child_link_declined" + childId + timestamp)) return null;
  return parentId;
}
