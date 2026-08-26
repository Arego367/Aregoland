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
import { CHILD_LINK_REQUEST_TTL_MS } from "@/app/lib/child-link-pending";

const KEY = "aregoland_child_link_requests";

export interface IncomingChildLinkRequest {
  /** Geräte-ID des Kindes, das sich verknüpfen möchte. */
  childId: string;
  /** Die eigene Verwalter-Geräte-ID, an die die Bitte gerichtet ist. */
  parentId: string;
  /** Öffentlicher Schlüssel des Kindes — geprüft: sein Fingerabdruck IST `childId`. */
  childPublicKeyJwk: JsonWebKey;
  /** Unterschrift des Kindes über `<childId>child_link<parentId><timestamp>`. */
  signature: string;
  /** ISO-Zeitstempel aus dem unterschriebenen String. */
  timestamp: string;
  /** Empfangs-Zeitpunkt (Unix-ms) — nur für die Anzeige. */
  receivedAt: number;
}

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

function writeAll(items: IncomingChildLinkRequest[]): void {
  try {
    if (items.length) localStorage.setItem(KEY, JSON.stringify(items));
    else localStorage.removeItem(KEY);
  } catch { /* Speicher voll / nicht verfügbar */ }
  emitChanged();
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
 */
export async function acceptIncomingChildLinkRequest(
  myDeviceId: string,
  msg: Record<string, unknown>,
): Promise<boolean> {
  const childId = typeof msg.child_id === "string" ? msg.child_id : "";
  const parentId = typeof msg.parent_id === "string" ? msg.parent_id : "";
  const signature = typeof msg.signature === "string" ? msg.signature : "";
  const timestamp = typeof msg.timestamp === "string" ? msg.timestamp : "";
  const jwk = msg.child_public_key_jwk as JsonWebKey | undefined;
  if (!childId || !parentId || !signature || !timestamp || !jwk || typeof jwk !== "object") return false;
  // An MICH gerichtet? Der Raum `inbox:<id>` gehört zwar mir, aber der Relay
  // prüft das nicht — also selbst nachsehen.
  if (parentId !== myDeviceId) return false;
  // Sich selbst zum Verwalter zu machen ist nichts (spiegelt `self_link` am Server).
  if (childId === myDeviceId) return false;
  if (isExpired({ timestamp })) return false;
  if (!await isKeySelfCertifying(childId, jwk)) return false;
  if (!await verifyAnyIdentitySignature(jwk, signature, childId + "child_link" + parentId + timestamp)) return false;

  const entry: IncomingChildLinkRequest = {
    childId, parentId, childPublicKeyJwk: jwk, signature, timestamp, receivedAt: Date.now(),
  };
  // Mehrfach zugestellte Bitten desselben Kindes fassen wir zusammen — der Sender
  // wiederholt absichtlich, bis sie ankommt (die jüngste gewinnt).
  writeAll([...readAll().filter((e) => e.childId !== childId), entry]);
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
        guardian_signature: guardianSig,
        guardian_timestamp: guardianTs,
        guardian_public_key_jwk: identity.publicKeyJwk,
      }),
    });
  } catch {
    return { ok: false, status: 0, errorCode: "network" };
  }
  if (!resp.ok) {
    let errorCode = "";
    try { errorCode = ((await resp.json()) as { error?: string })?.error ?? ""; } catch { /* kein JSON-Body */ }
    // 1353j: Diese drei Absagen sind endgültig — die Bitte kann nie mehr tragen
    // (verbraucht, weil die Verknüpfung zwischendurch gelöst wurde; abgelaufen;
    // oder das Konto ist ein bestätigtes Erwachsenen-Konto). Sie stehen zu lassen
    // hieße, dem Menschen einen Knopf hinzustellen, der immer scheitert (**P14**);
    // was zu tun ist, sagt die Meldung. Alles andere (Netz, Server weg) bleibt
    // liegen und darf noch einmal versucht werden.
    if (errorCode === 'link_request_spent' || errorCode === 'timestamp_expired' || errorCode === 'child_is_adult') {
      removeIncomingChildLinkRequest(req.childId);
    }
    return { ok: false, status: resp.status, errorCode };
  }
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
