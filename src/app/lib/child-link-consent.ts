/**
 * Die Zustimmung des VORHANDENEN Verwalters zu einem zweiten (Aufgabe 1586).
 *
 * **Der Riss, den das schließt** (gemessen in 1586c gegen `origin/main`): Bis
 * hierher brauchte ein zweiter Verwalter-Platz nur zwei Unterschriften — die des
 * Kindes und die des Neuen. Beide bekommt, wer das entsperrte Kind-Handy einen
 * Moment in der Hand hat; bei Software-Schlüssel-Konten unterschreibt es dabei
 * still, ohne Fingerabdruck. Ein Fremder saß danach als zweiter Verwalter auf
 * dem Konto, der echte Elternteil wurde nicht gefragt, erfuhr es nicht, und
 * unter Altersfreigabe 12 bekam ihn niemand mehr weg.
 *
 * **Der Weg, den Aras entschieden hat** (1586d/e): nicht zumachen, sondern
 * zustimmen lassen. Zumachen nähme dem echten zweiten Elternteil den Einstieg
 * und hülfe dem Kind nicht, das den Fremden schon draufhat (**P5**).
 *
 * Drei Geräte, zwei Nachrichten:
 *
 *  1. Das Kind bittet beim Scannen: `child_link_consent_request` an den
 *     vorhandenen Verwalter, unterschrieben mit
 *     {@link childLinkConsentRequestSignedData}. Der Relay ist blind — ohne
 *     diese Unterschrift könnte jeder Fremde einem Verwalter eine erfundene
 *     Bitte vorlegen.
 *  2. Der vorhandene Verwalter sieht sie im Familien-Tab und entscheidet.
 *     Zustimmung: `child_link_consent`, unterschrieben mit
 *     {@link childLinkConsentSignedData}, zurück an das Kind. Ablehnung:
 *     `child_link_consent_declined` — ein stummes Verwerfen ließe das Kind
 *     endlos warten (**P14**).
 *  3. Das Kind hängt die geprüfte Zustimmung an seine wartende Bitte; von da an
 *     reist sie zum neuen Verwalter mit, der sie unverändert an `/child-link`
 *     weiterreicht. **Der Server prüft sie noch einmal selbst** (**S17**) — was
 *     hier steht, ist Höflichkeit und Anzeige, nicht der Riegel.
 *
 * **Warum die Antwort über das KIND läuft und nicht direkt zum Neuen.** Der
 * Relay puffert nichts (**S2**), eine einzelne Zustellung kann also verlorengehen.
 * Der Wiederhol-Takt liegt auf dem Kind-Gerät (`flushChildLinkRequests`) — legt
 * man die Zustimmung dorthin, deckt derselbe Takt beides ab. Eine Antwort direkt
 * an den Neuen hätte keine zweite Chance.
 *
 * **Warum eine beantwortete Frage hier liegen bleibt.** Genau weil das Kind
 * weiterfragt, bis es die Antwort hat, würde eine schon beantwortete Frage sonst
 * wieder und wieder auf dem Blatt des Verwalters erscheinen. Der Merker
 * ({@link ConsentDecision}) beantwortet die Wiederholung aus dem Gedächtnis:
 * dieselbe Unterschrift geht noch einmal raus, angezeigt wird nichts.
 *
 * Rein lokal, pro Gerät (localStorage) — wie die beiden Bitten-Speicher
 * (`child-link-pending.ts` auf dem Kind-Gerät, `child-link-requests.ts` auf dem
 * des neuen Verwalters).
 */

import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import { relayToInbox } from "@/app/lib/inbox-relay";
import {
  CHILD_LINK_REQUEST_TTL_MS,
  attachChildLinkConsent,
  childLinkConsentRequestSignedData,
  childLinkConsentSignedData,
  flushChildLinkRequests,
  markChildLinkConsentDeclined,
  type ChildLinkConsent,
} from "@/app/lib/child-link-pending";
import { isMyChild } from "@/app/lib/guardian-children";
import { rememberCoGuardianConsent } from "@/app/lib/co-guardian-consents";
import { dropLocal, writeLocal, localKey } from "@/app/lib/local-store";

const KEY = localKey("aregoland_child_link_consent_requests", {
  travels: "sender",
  how: "Die Zustimmungs-Bitte kommt vom Kind-Gerät über die Inbox an jedes Verwalter-Gerät.",
});

/** Womit der vorhandene Verwalter eine Ablehnung unterschreibt. */
function childLinkConsentDeclineSignedData(
  guardianId: string,
  childId: string,
  newParentId: string,
  childTimestamp: string,
  declineTimestamp: string,
): string {
  return guardianId + "child_link_consent_declined" + childId + newParentId + childTimestamp + declineTimestamp;
}

/**
 * Eine Bitte um Zustimmung, wie sie auf dem Gerät des VORHANDENEN Verwalters
 * liegt.
 */
export interface IncomingConsentRequest {
  /** Kind, dessen Konto es betrifft (eines meiner Kinder — sonst zeige ich nichts). */
  childId: string;
  /** Wer zweiter Verwalter werden will. */
  newParentId: string;
  /** Zeitstempel der Kind-Bitte — bindet die Zustimmung an genau diese eine. */
  childTimestamp: string;
  /** Öffentlicher Schlüssel des Kindes — geprüft: sein Fingerabdruck IST `childId`. */
  childPublicKeyJwk: JsonWebKey;
  /** Empfangs-Zeitpunkt (Unix-ms), nur für die Anzeige. */
  receivedAt: number;
  /**
   * Schon entschieden? Dann steht die Frage nicht mehr auf dem Blatt, und eine
   * wiederholte Bitte wird aus diesem Merker beantwortet statt neu gezeigt.
   */
  decision?: ConsentDecision;
}

/** Die einmal getroffene Entscheidung, mitsamt ihrer Unterschrift. */
export interface ConsentDecision {
  granted: boolean;
  /** Die eigene Geräte-Kennung im Moment des Unterschreibens. */
  guardianId: string;
  publicKeyJwk: JsonWebKey;
  signature: string;
  timestamp: string;
}

function emitChanged(): void {
  window.dispatchEvent(new CustomEvent("aregoland-child-link-consent-changed"));
}

function readAll(): IncomingConsentRequest[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** `false` = die Liste liegt NICHT so da (1409m). */
function writeAll(items: IncomingConsentRequest[]): boolean {
  const written = items.length ? writeLocal(KEY, JSON.stringify(items)) : (dropLocal(KEY), true);
  emitChanged();
  return written;
}

function isExpired(childTimestamp: string): boolean {
  const age = Date.now() - new Date(childTimestamp).getTime();
  return !Number.isFinite(age) || age > CHILD_LINK_REQUEST_TTL_MS;
}

function sameRequest(a: IncomingConsentRequest, childId: string, newParentId: string, childTimestamp: string): boolean {
  return a.childId === childId && a.newParentId === newParentId && a.childTimestamp === childTimestamp;
}

/**
 * Die offenen Fragen an mich. Abgelaufene und schon entschiedene stehen nicht
 * darin: eine Frage, die der Server ohnehin nicht mehr annimmt, als Knopf
 * hinzustellen wäre ein Knopf ins Leere.
 */
export function loadIncomingConsentRequests(): IncomingConsentRequest[] {
  const all = readAll();
  const live = all.filter((e) => !isExpired(e.childTimestamp));
  if (live.length !== all.length) writeAll(live);
  return live.filter((e) => !e.decision);
}

/**
 * Eine über den Relay eingetroffene Bitte prüfen und ablegen. `false` = verworfen
 * (fail-closed), der Aufrufer zeigt dann nichts an.
 *
 * **Verworfen heißt stumm** — dieselbe Regel wie beim Empfangs-Gate der Kind-Bitte
 * (`acceptIncomingChildLinkRequest`): keine Anzeige, keine Antwort. Sonst wäre
 * dieses Gate ein Auskunfts-Schalter darüber, wessen Kind wer ist.
 *
 * Gefragt wird nur für ein Kind, dessen Verwalter ich wirklich bin (`isMyChild`,
 * gefüllt aus `linked_children` beim `auth_ok`/`/whoami`). Die Unterschrift des
 * Kindes belegt, dass es gefragt hat — nicht, dass es meins ist.
 */
export async function acceptIncomingConsentRequest(
  myDeviceId: string,
  msg: Record<string, unknown>,
): Promise<boolean> {
  const guardianId = typeof msg.guardian_id === "string" ? msg.guardian_id : "";
  const childId = typeof msg.child_id === "string" ? msg.child_id : "";
  const newParentId = typeof msg.parent_id === "string" ? msg.parent_id : "";
  const childTimestamp = typeof msg.child_timestamp === "string" ? msg.child_timestamp : "";
  const signature = typeof msg.signature === "string" ? msg.signature : "";
  const jwk = msg.child_public_key_jwk as JsonWebKey | undefined;
  if (!guardianId || !childId || !newParentId || !childTimestamp || !signature || !jwk || typeof jwk !== "object") return false;
  // An MICH gerichtet? Der Raum `inbox:<id>` gehört mir, aber der Relay prüft das nicht.
  if (guardianId !== myDeviceId) return false;
  // Nur für ein Kind, dessen Verwalter ich bin. Ohne diese Zeile könnte mir jedes
  // beliebige Konto eine Zustimmungs-Frage vorlegen.
  if (!isMyChild(childId)) return false;
  // Sich selbst zuzustimmen ist nichts (der Server spiegelt das, `existing_guardian_is_self`).
  if (newParentId === myDeviceId || newParentId === childId) return false;
  if (isExpired(childTimestamp)) return false;
  if (!await isKeySelfCertifying(childId, jwk)) return false;
  if (!await verifyAnyIdentitySignature(
    jwk, signature, childLinkConsentRequestSignedData(childId, guardianId, newParentId, childTimestamp)
  )) return false;

  // Schon entschieden? Dann die Antwort aus dem Gedächtnis wiederholen und NICHTS
  // anzeigen — das Kind fragt absichtlich weiter, bis die Antwort ankommt.
  const items = readAll().filter((e) => !isExpired(e.childTimestamp));
  const known = items.find((e) => sameRequest(e, childId, newParentId, childTimestamp));
  if (known?.decision) {
    relayDecision(known, known.decision);
    return true;
  }
  if (known) return true; // liegt schon auf dem Blatt
  const entry: IncomingConsentRequest = {
    childId, newParentId, childTimestamp, childPublicKeyJwk: jwk, receivedAt: Date.now(),
  };
  // Nicht abgelegt ⇒ nicht angenommen (1409m): sonst meldete dieses Gerät die
  // Frage als eingegangen, und sie stünde auf keinem Blatt. Das Kind wiederholt
  // sie ohnehin (**P16**).
  return writeAll([...items, entry]);
}

function relayDecision(req: IncomingConsentRequest, decision: ConsentDecision): void {
  relayToInbox(req.childId, {
    type: decision.granted ? "child_link_consent" : "child_link_consent_declined",
    child_id: req.childId,
    parent_id: req.newParentId,
    child_timestamp: req.childTimestamp,
    guardian_id: decision.guardianId,
    guardian_public_key_jwk: decision.publicKeyJwk,
    signature: decision.signature,
    timestamp: decision.timestamp,
  });
}

async function decide(
  identity: UserIdentity,
  req: IncomingConsentRequest,
  granted: boolean,
): Promise<boolean> {
  const timestamp = new Date().toISOString();
  const data = granted
    ? childLinkConsentSignedData(identity.deviceId, req.childId, req.newParentId, req.childTimestamp, timestamp)
    : childLinkConsentDeclineSignedData(identity.deviceId, req.childId, req.newParentId, req.childTimestamp, timestamp);
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), data);
  } catch {
    // Ohne Unterschrift ist nichts entschieden — der Eintrag bleibt offen stehen,
    // damit der Mensch es noch einmal versuchen kann (**P16**).
    return false;
  }
  const decision: ConsentDecision = {
    granted, guardianId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, signature, timestamp,
  };
  const items = readAll();
  const hit = items.find((e) => sameRequest(e, req.childId, req.newParentId, req.childTimestamp));
  if (hit) { hit.decision = decision; writeAll(items); }
  // 1752: Ein Ja bleibt als Zeugnis über den Mit-Verwalter liegen — die Frage
  // selbst läuft ab. Daran hängt, ob dieses Gerät ihn beim Ersetzen eines
  // Kind-Handys weiterreichen darf (`guardian-witness.ts`).
  if (granted) rememberCoGuardianConsent(req.childId, req.newParentId);
  relayDecision(req, decision);
  return true;
}

/** Zustimmen — der zweite Platz darf entstehen. */
export function grantChildLinkConsent(identity: UserIdentity, req: IncomingConsentRequest): Promise<boolean> {
  return decide(identity, req, true);
}

/** Ablehnen — es entsteht kein zweiter Platz, und das Kind erfährt es (**P14**). */
export function declineChildLinkConsent(identity: UserIdentity, req: IncomingConsentRequest): Promise<boolean> {
  return decide(identity, req, false);
}

/**
 * Aus einer Relay-Nachricht die Zustimmungs-Felder lesen und PRÜFEN — dieselbe
 * Rechnung, die der Server bei `/child-link` noch einmal fährt. `null` =
 * verworfen.
 *
 * Zwei Seiten rufen das: das Kind, wenn die Antwort eintrifft, und der neue
 * Verwalter, wenn die Bitte sie mitbringt. Der Neue kann dabei NICHT prüfen, ob
 * der Unterzeichner wirklich Verwalter des Kindes ist — das weiß nur der Server,
 * und dort liegt der Riegel (**S17**). Was er prüft, ist die Unterschrift.
 */
export async function verifyChildLinkConsent(
  childId: string,
  newParentId: string,
  childTimestamp: string,
  consent: ChildLinkConsent | null,
): Promise<ChildLinkConsent | null> {
  if (!consent) return null;
  const { guardianId, publicKeyJwk, signature, timestamp } = consent;
  if (!guardianId || !signature || !timestamp || !publicKeyJwk || typeof publicKeyJwk !== "object") return null;
  if (guardianId === newParentId || guardianId === childId) return null;
  if (isExpired(childTimestamp)) return null;
  if (!await isKeySelfCertifying(guardianId, publicKeyJwk)) return null;
  const data = childLinkConsentSignedData(guardianId, childId, newParentId, childTimestamp, timestamp);
  if (!await verifyAnyIdentitySignature(publicKeyJwk, signature, data)) return null;
  return consent;
}

/** Die vier Zustimmungs-Felder aus einer Relay-/Bitten-Nachricht herausziehen. */
export function readConsentFields(msg: Record<string, unknown>): ChildLinkConsent | null {
  const guardianId = typeof msg.existing_guardian_id === "string" ? msg.existing_guardian_id : "";
  const signature = typeof msg.existing_guardian_signature === "string" ? msg.existing_guardian_signature : "";
  const timestamp = typeof msg.existing_guardian_timestamp === "string" ? msg.existing_guardian_timestamp : "";
  const publicKeyJwk = msg.existing_guardian_public_key_jwk as JsonWebKey | undefined;
  if (!guardianId || !signature || !timestamp || !publicKeyJwk || typeof publicKeyJwk !== "object") return null;
  return { guardianId, publicKeyJwk, signature, timestamp };
}

/**
 * Auf dem KIND-Gerät: eine eingetroffene Zustimmung prüfen und an die wartende
 * Bitte hängen. Danach geht die Bitte sofort noch einmal raus — der neue
 * Verwalter soll nicht bis zum nächsten Minuten-Takt warten.
 */
export async function applyIncomingChildLinkConsent(
  myDeviceId: string,
  msg: Record<string, unknown>,
): Promise<boolean> {
  const childId = typeof msg.child_id === "string" ? msg.child_id : "";
  const newParentId = typeof msg.parent_id === "string" ? msg.parent_id : "";
  const childTimestamp = typeof msg.child_timestamp === "string" ? msg.child_timestamp : "";
  if (childId !== myDeviceId || !newParentId || !childTimestamp) return false;
  const consent = await verifyChildLinkConsent(childId, newParentId, childTimestamp, {
    guardianId: typeof msg.guardian_id === "string" ? msg.guardian_id : "",
    publicKeyJwk: msg.guardian_public_key_jwk as JsonWebKey,
    signature: typeof msg.signature === "string" ? msg.signature : "",
    timestamp: typeof msg.timestamp === "string" ? msg.timestamp : "",
  });
  if (!consent) return false;
  if (!attachChildLinkConsent(newParentId, consent, childTimestamp)) return false; // 2943 D7: asked guardian + own request
  flushChildLinkRequests();
  return true;
}

/**
 * Auf dem KIND-Gerät: eine eingetroffene Ablehnung prüfen und sichtbar machen.
 * Auch hier gilt die Unterschrift, nicht der Absender-Rahmen.
 */
export async function applyIncomingChildLinkConsentDecline(
  myDeviceId: string,
  msg: Record<string, unknown>,
): Promise<boolean> {
  const childId = typeof msg.child_id === "string" ? msg.child_id : "";
  const newParentId = typeof msg.parent_id === "string" ? msg.parent_id : "";
  const childTimestamp = typeof msg.child_timestamp === "string" ? msg.child_timestamp : "";
  const guardianId = typeof msg.guardian_id === "string" ? msg.guardian_id : "";
  const signature = typeof msg.signature === "string" ? msg.signature : "";
  const timestamp = typeof msg.timestamp === "string" ? msg.timestamp : "";
  const jwk = msg.guardian_public_key_jwk as JsonWebKey | undefined;
  if (childId !== myDeviceId || !newParentId || !childTimestamp || !guardianId || !signature || !timestamp) return false;
  if (!jwk || typeof jwk !== "object") return false;
  if (isExpired(childTimestamp)) return false;
  if (!await isKeySelfCertifying(guardianId, jwk)) return false;
  const data = childLinkConsentDeclineSignedData(guardianId, childId, newParentId, childTimestamp, timestamp);
  if (!await verifyAnyIdentitySignature(jwk, signature, data)) return false;
  markChildLinkConsentDeclined(newParentId, guardianId, childTimestamp); // 2943 D7
  return true;
}
