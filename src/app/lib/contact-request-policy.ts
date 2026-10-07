/** Schutzschalter „Kontakt-Anfragen von Unbekannten" (Aufgabe 343c).
 *
 * Pro Nutzer eine Einstellung, ob eingehende Kontakt-Anfragen (343a) von Leuten
 * ohne vorherigen QR-/Kurzcode-Scan angenommen werden:
 *   - `allow` → Anfragen kommen durch.
 *   - `block` (Default ab 12, 2943bv) → /contact-request weist die Anfrage server-seitig mit 403
 *     `requests_disabled` ab. Der Absender erfährt davon NICHTS mehr: seit der
 *     Stealth-Linie (454cz) wird der 403 im UI nicht ausgewertet, der Absender
 *     sieht nur die neutrale Eigen-Aktions-Bestätigung „Kontaktanfrage gesendet"
 *     (kein „nimmt keine Anfragen an"-Leak — die Einstellung des Empfängers
 *     bleibt verborgen).
 *
 * Anders als das clientseitige „Nachrichten von Unbekannten"-Setting (4.12)
 * lebt dieses Flag server-seitig — die Durchsetzung passiert beim SENDEN (der
 * Empfänger ist evtl. offline). localStorage spiegelt nur den zuletzt bekannten
 * Wert für die sofortige Toggle-Anzeige; Quelle der Wahrheit ist der Server.
 *
 * Auf Kind-Konten greift der 4.9-Hardlock / die FSK-Treppe (343d) — das Setting
 * wird dort nicht angezeigt und spielt keine Rolle.
 */

import { proofHeaders } from "@/app/lib/proof-headers";
import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { writeLocal, readLocal, dropLocal, localKey } from "@/app/lib/local-store";
import { isChildSelfDetermined } from "@/app/lib/child-lock";

/**
 * **Der Schalter reist zwischen den eigenen Geräten (1685).** Der Server hält ihn
 * je GERÄTE-Kennung (`user_auth.accept_unknown_requests`), und eine Anfrage geht
 * an eine Geräte-Kennung — wer auf dem Handy „blocken" wählte, war über das
 * Tablet weiter anfragbar, das auf der offenen Voreinstellung stand. Der Topf
 * `setting_contact_request_policy` (`settings-sync.ts`) trägt die Wahl zu jedem
 * eigenen Gerät, und jedes schiebt sie an SEINE Server-Zeile
 * ({@link pushContactRequestPolicyToServer}).
 */
const KEY = localKey("aregoland_contact_request_policy", { travels: "pot", pot: "setting_contact_request_policy" });

export const CONTACT_REQUEST_POLICY_CHANGED_EVENT = "aregoland-contact-request-policy-changed";

/** Änderungs-Stempel des Schalters; zeigt zugleich, ob dieses Gerät schon abgeglichen hat. */
export const CONTACT_REQUEST_POLICY_SYNC_AT_KEY = localKey("aregoland_app_setting_at_contact_request_policy", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/**
 * Die Wahl liegt hier, ist aber noch nicht bei der Server-Zeile DIESES Geräts
 * angekommen. Solange der Merker steht, gilt der lokale Stand und wird erneut
 * geschickt — ohne ihn holte {@link fetchContactRequestPolicy} den alten
 * Server-Stand zurück und verteilte ihn als neue Wahl an alle Geräte.
 */
const PUSH_PENDING_KEY = localKey("aregoland_contact_request_policy_push_pending", {
  stays: "transport",
  why: "Die Wahl ist noch nicht bei der Server-Zeile dieses Geräts angekommen und wird erneut geschickt.",
});

export type ContactRequestPolicy = "allow" | "block";

/** Der Schalter, wie er hier liegt — `null`: auf diesem Gerät nie gesetzt. */
export function readContactRequestPolicySetting(): ContactRequestPolicy | null {
  const raw = readLocal(KEY);
  return raw === "block" ? "block" : raw === "allow" ? "allow" : null;
}

/**
 * 2943bv (Aras): strangers are off unless the person switched them on — for
 * everybody from level 12, adults included; calls already were. Below 12 the
 * switches are not the child's: a stranger's request and message go to the
 * guardian, and that way starts at this device and at the server's intake —
 * an „off" here would drop them before the guardian sees them (2943cg, 2952ko).
 * The server applies the same rule to its row (`acceptsUnknownRequests`).
 */
export function defaultStrangerPolicy(): ContactRequestPolicy {
  return isChildSelfDetermined() ? "block" : "allow";
}

const STRANGER_DEFAULT_MIGRATED_KEY = localKey("aregoland_contact_request_default_off_v1", {
  stays: "marker",
  why: "Einmal-Merker: der alte, vom Server gespiegelte Vorgabe-Wert „allow“ ist auf diesem Gerät abgeräumt (2943bv).",
});

/**
 * 2943bv, once per device: before, „allow" was the server's default, and
 * {@link fetchContactRequestPolicy} mirrored it into this travelling key —
 * a stored „allow" is that mirror, not a choice (one could only choose „off"
 * then). Left standing it would reach a sibling through the pot, be pushed to
 * that device's server row and count there as the owner's choice. A pending
 * push is a real choice on its way and stays.
 */
export function dropMirroredRequestDefaultOnce(): void {
  if (readLocal(STRANGER_DEFAULT_MIGRATED_KEY)) return;
  if (readContactRequestPolicySetting() === "allow" && !readLocal(PUSH_PENDING_KEY)) dropLocal(KEY);
  writeLocal(STRANGER_DEFAULT_MIGRATED_KEY, "1");
}

export function loadContactRequestPolicy(): ContactRequestPolicy {
  return readContactRequestPolicySetting() ?? defaultStrangerPolicy();
}

function setLocal(p: ContactRequestPolicy): void {
  try {
    writeLocal(KEY, p);
    window.dispatchEvent(new Event(CONTACT_REQUEST_POLICY_CHANGED_EVENT));
  } catch {
    /* SSR / privater Modus */
  }
}

/**
 * Empfangsseite des Topfes. Beim ERSTEN Abgleich dieses Geräts (noch kein
 * Stempel) gewinnt die Sperre: stand sie auf einem der beiden Geräte, bleibt sie
 * stehen — die zwei Stände lagen bis hierher je Gerät, und keiner ist „neuer".
 * Danach gilt der zuletzt gesetzte Wert.
 */
export function internalApplyContactRequestPolicy(value: unknown): void {
  if (value !== "allow" && value !== "block") return;
  const everSynced = !!readLocal(CONTACT_REQUEST_POLICY_SYNC_AT_KEY);
  const local = readContactRequestPolicySetting();
  const next: ContactRequestPolicy = everSynced ? value : (local === "block" ? "block" : value);
  if (next !== local) setLocal(next);
}

async function postPolicy(p: ContactRequestPolicy, id: UserIdentity): Promise<boolean> {
  try {
    const accept = p === "allow";
    const timestamp = Date.now();
    const canonical = `contact-request-policy|${id.deviceId}|${accept ? 1 : 0}|${timestamp}`;
    const signature = await signData(getSigningKey(id), canonical);
    const res = await fetch("/contact-request-policy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: id.deviceId,
        accept,
        signature,
        timestamp,
        publicKeyJwk: id.publicKeyJwk ?? null,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Den Stand dieses Geräts an SEINE Server-Zeile schieben — nach einer
 * Fern-Änderung und beim Start, falls ein früherer Versuch hängen blieb. Geht
 * es nicht durch, bleibt der Merker stehen und der nächste Anlass versucht es
 * wieder (**P16**: was nicht angekommen ist, gilt nicht als geschehen).
 */
export async function pushContactRequestPolicyToServer(identity?: UserIdentity | null): Promise<boolean> {
  const id = identity ?? loadIdentity();
  const p = readContactRequestPolicySetting();
  if (!id || !p) return false;
  const ok = await postPolicy(p, id);
  if (ok) dropLocal(PUSH_PENDING_KEY);
  else writeLocal(PUSH_PENDING_KEY, "1");
  return ok;
}

/** Beim Start: hängt ein Versuch, noch einmal schicken. */
export async function retryPendingContactRequestPolicyPush(): Promise<void> {
  if (!readLocal(PUSH_PENDING_KEY)) return;
  await pushContactRequestPolicyToServer();
}

/** Setzt das Setting lokal sofort (für die UI) und schiebt es signiert an den
 *  Server (Quelle der Wahrheit für die Durchsetzung beim Senden). Liefert
 *  `false`, wenn der Server-Push fehlschlug — der lokale Wert ist trotzdem
 *  gesetzt, der Aufrufer kann einen Hinweis zeigen. */
export async function setContactRequestPolicy(
  p: ContactRequestPolicy,
  identity?: UserIdentity | null,
): Promise<boolean> {
  setLocal(p);
  const id = identity ?? loadIdentity();
  if (!id) return false;
  const ok = await postPolicy(p, id);
  if (ok) dropLocal(PUSH_PENDING_KEY);
  return ok;
}

/** Holt das server-seitige Setting (Quelle der Wahrheit) und spiegelt es lokal.
 *  Null bei Fehler — die UI behält dann den lokalen Wert. */
export async function fetchContactRequestPolicy(
  identity?: UserIdentity | null,
): Promise<ContactRequestPolicy | null> {
  const id = identity ?? loadIdentity();
  if (!id) return null;
  try {
    const timestamp = Date.now();
    const canonical = `contact-request-policy|${id.deviceId}|${timestamp}`;
    const signature = await signData(getSigningKey(id), canonical);
    // 2955cq: the proof in headers, not in the address.
    const res = await fetch(`/contact-request-policy/${encodeURIComponent(id.deviceId)}`, {
      headers: proofHeaders({ signature, timestamp, publicKeyJwk: id.publicKeyJwk }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const p: ContactRequestPolicy = data.accept === false ? "block" : "allow";
    // Seit der Schalter reist (1685), ist der Server-Stand dieses Geräts nicht
    // mehr automatisch der neueste. Zwei Fälle, in denen der LOKALE Stand gilt und
    // an den Server geht, statt vom Server überschrieben zu werden:
    //  * ein Versuch, ihn zu schicken, hängt noch — sonst holte diese Zeile den
    //    alten Stand zurück und verteilte ihn als neue Wahl an alle Geräte;
    //  * lokal steht die Sperre, am Server nicht — im Zweifel bleibt der sichere
    //    Zustand stehen, nicht der freiere (**P16**).
    const local = readContactRequestPolicySetting();
    if (local && local !== p && (readLocal(PUSH_PENDING_KEY) || local === "block")) {
      await pushContactRequestPolicyToServer(id);
      return local;
    }
    if (p !== local) setLocal(p);
    return p;
  } catch {
    return null;
  }
}
