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
import { signData } from "@/app/auth/crypto";
import { relayToInbox } from "@/app/lib/inbox-relay";
import {
  attachChildLinkConsent,
  childLinkConsentSignedData,
  flushChildLinkRequests,
  markChildLinkConsentDeclined,
  type ChildLinkConsent,
} from "@/app/lib/child-link-pending";
import { openLinkWho } from "@/app/lib/child-link-name";
import { isMyChild } from "@/app/lib/guardian-children";
import { rememberCoGuardianConsent } from "@/app/lib/co-guardian-consents";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

export const CHILD_LINK_CONSENT_REQUESTS_KEY = localKey("aregoland_child_link_consent_requests", {
  travels: "sender",
  how: "Die Zustimmungs-Bitte kommt vom Kind-Gerät über die Inbox an jedes Verwalter-Gerät.",
});

/** Womit der vorhandene Verwalter eine Ablehnung unterschreibt. */
// 3900c: the store, its expiry, every check of a request, a consent and a
// decline and the three signed strings are the core's (card 2, part
// `childConsent`). Signing, the relay, „one of my children" and the pending
// link (part 3b) stay here.
function consentAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { childConsent: question });
}
function consentAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { childConsent: action });
}
type SaveAnswer = { saved?: boolean; stored?: boolean; text?: string | null } | null;
/** After a write: the event, and whether it landed in the store (`writeLocal`). */
function written(r: SaveAnswer): boolean {
  if (!r?.saved) return true;
  emitChanged();
  return r.stored === true;
}

function childLinkConsentDeclineSignedData(
  guardianId: string,
  childId: string,
  newParentId: string,
  childTimestamp: string,
  declineTimestamp: string,
): string {
  return consentAsk<string>({ q: "declineData", guardian: String(guardianId), child: String(childId), newParent: String(newParentId), childTs: String(childTimestamp), ts: String(declineTimestamp) });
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
  /** 7105: the new guardian's own word about himself, handed on sealed by the child. */
  newParentName?: string;
  newParentAlId?: string;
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


/** `false` = die Liste liegt NICHT so da (1409m). */



/**
 * Die offenen Fragen an mich. Abgelaufene und schon entschiedene stehen nicht
 * darin: eine Frage, die der Server ohnehin nicht mehr annimmt, als Knopf
 * hinzustellen wäre ein Knopf ins Leere.
 */
export function loadIncomingConsentRequests(): IncomingConsentRequest[] {
  const out = consentAct<{ open: string; saved: SaveAnswer }>({ op: "load" });
  written(out.saved);
  return JSON.parse(out.open) as IncomingConsentRequest[];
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
  const childId = typeof msg.child_id === "string" ? msg.child_id : "";
  const who = await openLinkWho(String(myDeviceId ?? ""), msg?.sealed);
  const out = consentAct<{ verdict: string; request?: string } & NonNullable<SaveAnswer>>({
    op: "accept", message: JSON.stringify(msg ?? {}), me: String(myDeviceId ?? ""), myChild: childId ? isMyChild(childId) : false,
    ...(who ? { name: who.displayName, alId: who.alId ?? "" } : {}),
  });
  if (out.verdict === "refused") return false;
  if (out.verdict === "relay" && out.request) {
    const known = JSON.parse(out.request) as IncomingConsentRequest;
    if (known.decision) relayDecision(known, known.decision);
    return true;
  }
  if (out.verdict === "known") return true; // liegt schon auf dem Blatt
  return written(out);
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
  written(consentAct<SaveAnswer>({ op: "decide", child: String(req.childId), newParent: String(req.newParentId), childTs: String(req.childTimestamp), decision: JSON.stringify(decision) }));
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
  const ok = consentAsk<ChildLinkConsent | null>({
    q: "verifyConsent", child: String(childId), newParent: String(newParentId), childTs: String(childTimestamp), consent,
  });
  // The caller's own object back, as before 3900c: the core's copy would carry its keys sorted.
  return ok ? consent : null;
}

/** Die vier Zustimmungs-Felder aus einer Relay-/Bitten-Nachricht herausziehen. */
export function readConsentFields(msg: Record<string, unknown>): ChildLinkConsent | null {
  const ok = consentAsk<ChildLinkConsent | null>({ q: "readConsent", message: msg ?? {} });
  // The key object as it came, not the core's copy with its keys sorted.
  return ok ? { ...ok, publicKeyJwk: msg.existing_guardian_public_key_jwk as JsonWebKey } : null;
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
  const out = consentAsk<{ newParent: string; childTs: string; consent: ChildLinkConsent } | null>({
    q: "incomingConsent", message: msg ?? {}, me: String(myDeviceId ?? ""),
  });
  if (!out) return false;
  // The consent as the message carried it (its key in the order it came), as before 3900c.
  const consent: ChildLinkConsent = {
    guardianId: typeof msg.guardian_id === "string" ? msg.guardian_id : "",
    publicKeyJwk: msg.guardian_public_key_jwk as JsonWebKey,
    signature: typeof msg.signature === "string" ? msg.signature : "",
    timestamp: typeof msg.timestamp === "string" ? msg.timestamp : "",
  };
  if (!attachChildLinkConsent(out.newParent, consent, out.childTs)) return false; // 2943 D7: asked guardian + own request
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
  const out = consentAsk<{ newParent: string; guardian: string; childTs: string } | null>({
    q: "incomingDecline", message: msg ?? {}, me: String(myDeviceId ?? ""),
  });
  if (!out) return false;
  markChildLinkConsentDeclined(out.newParent, out.guardian, out.childTs); // 2943 D7
  return true;
}
