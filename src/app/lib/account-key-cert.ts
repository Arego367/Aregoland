/**
 * Konto-Schlüssel-Beglaubigung (Aufgabe 834, Weg (a), von Aras freigegeben) — das
 * gemeinsame Fundament für die Verwalter-Identitäts-Bindung (Geräte-Liste + Bridge).
 *
 * Problem: Der Konto-Schlüssel (`account-key.ts`, 635) signiert touch-frei (Software),
 * gehört aber NICHT zur Geräte-ID — sein Fingerabdruck ergibt die ID nicht. Er wird
 * bisher nur mitgeliefert und per Trust-on-first-use gelernt. Ein bösartiger Server
 * kann darum einen eigenen Konto-Schlüssel unter fremder Geräte-ID unterschieben.
 * Der Geräte-Schlüssel (Identität) hasht zwar self-zertifizierend zur Geräte-ID
 * (`isKeySelfCertifying`), verlangt auf Android/Passkey aber pro Signatur einen
 * Fingerabdruck-Touch — untauglich für den Alltag und für automatische Sendungen.
 *
 * Lösung (a): Das Gerät beglaubigt EINMAL — mit genau einem Touch an einem
 * Einrichtungs-Moment — seinen touch-freien Konto-Schlüssel mit dem echten
 * Geräte-Schlüssel. Ergebnis: ein kleines Zertifikat „Geräte-Schlüssel X beglaubigt
 * Konto-Schlüssel Y" (`ensureAccountKeyCert`), lokal gehalten und mit ausgehenden
 * Nachrichten mitgeschickt. Danach signiert der Konto-Schlüssel den Alltag touch-frei,
 * und der Empfänger prüft die KETTE ({@link verifyAccountKeyChain}):
 *   1. Absender-Geräte-ID hasht zum mitgeschickten Geräte-Schlüssel (self-zertifizierend,
 *      verankert über den Verwalter-Anker 834b bzw. das eigene Geräte-Verzeichnis),
 *   2. Geräte-Schlüssel beglaubigt den Konto-Schlüssel (dieses Zertifikat),
 *   3. Konto-Schlüssel signiert die Nutzlast.
 * Geht die Kette auf, ist die Nachricht echt vom beanspruchten Gerät — der Server
 * kann sie nicht fälschen (er hält weder den Geräte- noch den Konto-Privatschlüssel).
 *
 * KEIN dritter Schlüssel: beglaubigt wird GENAU der bestehende Konto-Schlüssel
 * ({@link account-key}). Gilt für Verwalter UND Kind (beide sind Fingerabdruck-Konten).
 */

import { loadIdentity, getSigningKey, requiresTouchToSign } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { getAccountPublicKeyJwk } from "@/app/lib/account-key";
import { isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import { ACCOUNT_DEVICES_UPDATED_EVENT, announceSelfDevice } from "@/app/lib/account-devices";
import { writeLocal } from "@/app/lib/local-store";

/** localStorage-Schlüssel des lokal gehaltenen Zertifikats. */
const STORAGE_KEY = "aregoland_account_key_cert";
/** Domänen-Trenner — die Zertifikats-Signatur darf mit keiner anderen Identitäts-
 *  Signatur verwechselbar sein (Cross-Protocol-Schutz). */
const CERT_DOMAIN = "aregoland-account-key-cert:v1:";

/** Lokal gehaltenes Zertifikat, gebunden an genau EINEN Konto-Schlüssel. */
interface StoredCert {
  /** Kanonischer öffentlicher Konto-Schlüssel, den dieses Zertifikat beglaubigt. */
  pub: string;
  /** Signatur des Geräte-Schlüssels über `CERT_DOMAIN + pub`. */
  sig: string;
}

/**
 * Kanonische Serialisierung eines öffentlichen ECDSA-P-256-Schlüssels — nur die
 * fachlichen Kurven-Felder, feste Reihenfolge. Sender (Zertifikat bauen) und
 * Empfänger (Kette prüfen) müssen DENSELBEN String bilden. Spiegelt
 * `canonicalPublicJwk` aus {@link account-key}.
 */
function canonicalAccountKeyPub(jwk: JsonWebKey | null | undefined): string {
  if (!jwk) return "";
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

/** Die zu signierende/prüfende Zertifikats-Nutzlast für einen Konto-Schlüssel. */
function certPayload(accountKeyJwk: JsonWebKey): string {
  return CERT_DOMAIN + canonicalAccountKeyPub(accountKeyJwk);
}

function loadStored(): StoredCert | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (parsed && typeof parsed.pub === "string" && typeof parsed.sig === "string") return parsed;
  } catch { /* defekt → null */ }
  return null;
}

function saveStored(cert: StoredCert): void {
  writeLocal(STORAGE_KEY, JSON.stringify(cert));
}

/**
 * Die Beglaubigung des AKTUELLEN Konto-Schlüssels (synchron), oder null, wenn keine
 * gültige vorliegt. „Gültig" heißt: das gespeicherte Zertifikat beglaubigt genau den
 * jetzt aktiven Konto-Schlüssel — nach einer Konto-Schlüssel-Konvergenz (ältester
 * gewinnt, {@link account-key}) ist ein alt-gebundenes Zertifikat wertlos und zählt
 * als fehlend, bis es am nächsten Einrichtungs-Moment neu erstellt wird.
 */
export function getAccountKeyCertSig(): string | null {
  const stored = loadStored();
  if (!stored) return null;
  const current = getAccountPublicKeyJwk();
  if (!current) return null;
  return stored.pub === canonicalAccountKeyPub(current) ? stored.sig : null;
}

/**
 * Stellt sicher, dass der aktuelle Konto-Schlüssel beglaubigt ist. Liegt schon eine
 * gültige Beglaubigung vor, wird sie zurückgegeben (kein Touch). Sonst wird EINMAL
 * mit dem echten Geräte-Schlüssel signiert:
 *  - Software-Konto (`jwk`): touch-frei, jederzeit — auch aus dem Hintergrund.
 *  - Fingerabdruck-Konto (Keystore/Passkey): nur wenn `allowTouch` gesetzt ist (ein
 *    interaktiver Einrichtungs-Moment). Aus dem Hintergrund (`allowTouch` falsch)
 *    passiert NICHTS — die Nachricht geht dann ohne Beglaubigung, der Empfänger fällt
 *    auf den nicht-beglaubigten Weg zurück, bis der Touch nachgeholt ist.
 * Liefert die Signatur oder null (kein Schlüssel / kein Touch erlaubt / Signieren
 * fehlgeschlagen — z.B. Nutzer bricht den Fingerabdruck ab).
 */
export async function ensureAccountKeyCert(opts?: { allowTouch?: boolean }): Promise<string | null> {
  const existing = getAccountKeyCertSig();
  if (existing) return existing;
  const identity = loadIdentity();
  const accountKeyJwk = getAccountPublicKeyJwk();
  if (!identity || !accountKeyJwk) return null;
  // Fingerabdruck-Konto ohne Touch-Erlaubnis (Hintergrund) → nicht signieren.
  if (requiresTouchToSign(identity) && !opts?.allowTouch) return null;
  try {
    const sig = await signData(getSigningKey(identity), certPayload(accountKeyJwk));
    saveStored({ pub: canonicalAccountKeyPub(accountKeyJwk), sig });
    // ZUERST den eigenen Listen-Eintrag nachziehen, DANN neu teilen. Die
    // Reihenfolge ist der ganze Punkt: die Beglaubigung wird zwar hier abgelegt,
    // aber die ausgehende Liste liest sie nicht von hier, sondern aus dem
    // GESPEICHERTEN Konto-Geräte-Eintrag (`buildSelfDevice`, 1221k) — und der
    // wird sonst erst beim nächsten App-Start neu gebaut (`initAccountDevices`
    // → `ensureSelf`).
    //
    // Ohne diesen Aufruf war der Re-Share unten wirkungslos, und zwar lautlos:
    // `attestableDevices` verlangt eine Beglaubigung JE GERÄT, der eigene
    // Eintrag hatte noch keine, also stand der Absender nicht in der
    // beglaubigten Menge — und `buildMyDeviceRosterMessage` baut den
    // `rosterAttestation` nur, wenn er selbst darin steht. Gemessen (1562d, am
    // echten Sende- und Empfangsweg bis `gateIncomingShare`): Tipp erfolgreich,
    // Beglaubigung abgelegt, Hinweis verschwindet — und die Liste ging weiter
    // OHNE Beweis raus, beim gesperrten Kind (FSK 6) weiter `dropped`. Der
    // Mensch hätte ein „erledigt" gesehen, das keines war (**P16**).
    //
    // `announceSelfDevice` tut beides: es baut den eigenen Eintrag frisch (jetzt
    // mit Beglaubigung) und kündigt ihn den anderen EIGENEN Geräten an — die
    // brauchen ihn, weil auch sie ihn in ihrer Liste mitführen müssen, damit
    // dieses Gerät bei ihren Empfängern als bewiesen gilt. Es schreibt
    // ausschließlich den Eintrag DIESES Geräts (`loadIdentity`), nie einen
    // fremden.
    try { announceSelfDevice(); } catch { /* Liste nicht schreibbar → Re-Share unten greift beim nächsten Start */ }
    // Und dann die geteilten Geräte-Listen neu teilen — dieselbe Auslösung wie
    // beim Konto-Schlüssel-Wechsel ({@link account-key} `mergeAccountKey`).
    // Wichtig für Fingerabdruck-Konten: ihre Liste ging bis zu diesem Touch OHNE
    // Beglaubigung raus und wurde auf der Verwalter-Linie verworfen (834o) — der
    // Re-Share bringt sie jetzt MIT Beglaubigung durch, ohne auf den nächsten
    // Reconnect zu warten (deckt auch einen abgebrochenen Erst-Touch, der später
    // nachgeholt wird). Er steht hier zusätzlich, obwohl `announceSelfDevice`
    // dasselbe Ereignis über `notifyRosterChanged` feuert: das tut es nur, wenn
    // sich der Eintrag inhaltlich geändert hat. Doppelt gesendet wird dieselbe
    // Liste — folgenlos; gar nicht gesendet wäre der Ausfall von oben zurück.
    try { window.dispatchEvent(new Event(ACCOUNT_DEVICES_UPDATED_EVENT)); } catch { /* SSR/Test */ }
    return sig;
  } catch {
    return null; // Touch abgebrochen / Signieren fehlgeschlagen
  }
}

/**
 * DIE zentrale Empfänger-Prüfung, die 834o (Geräte-Liste) und 834p (Bridge) nutzen.
 * Validiert die dreigliedrige Kette Geräte-ID → Geräte-Schlüssel → Konto-Schlüssel →
 * Nutzlast. Der Aufrufer stellt sicher, dass `senderDeviceId` die VERTRAUTE
 * (verankerte) ID ist (Verwalter-Anker bzw. eigenes Geräte-Verzeichnis) — diese
 * Funktion prüft nur die Krypto, nicht WER vertraut werden darf.
 *
 *  - `identityPublicKeyJwk`: der mitgeschickte Geräte-/Identitäts-Schlüssel des Absenders.
 *  - `accountKeyJwk` / `accountKeyCert`: sein Konto-Schlüssel + dessen Beglaubigung.
 *  - `payload` / `accountSignature`: die vom Konto-Schlüssel signierten Nutzdaten.
 *
 * Liefert true nur, wenn ALLE drei Glieder aufgehen. Fehlt ein Feld oder ist eines
 * ungültig → false (kein Vertrauen, kein Rückfall in dieser Funktion).
 */
export async function verifyAccountKeyChain(params: {
  senderDeviceId: string;
  identityPublicKeyJwk: JsonWebKey | null | undefined;
  accountKeyJwk: JsonWebKey | null | undefined;
  accountKeyCert: string | null | undefined;
  payload: string;
  accountSignature: string | null | undefined;
}): Promise<boolean> {
  const { senderDeviceId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert, payload, accountSignature } = params;
  if (!accountSignature || !accountKeyJwk) return false;
  try {
    // 1.+2. Geräte-ID → Geräte-Schlüssel → Konto-Schlüssel.
    if (!(await verifyAccountKeyCertificate({
      deviceId: senderDeviceId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert,
    }))) return false;
    // 3. Der Konto-Schlüssel signiert die Nutzlast.
    if (!(await verifyAnyIdentitySignature(accountKeyJwk, accountSignature, payload))) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Die ersten ZWEI Glieder der Kette allein: Geräte-ID → Geräte-Schlüssel →
 * Konto-Schlüssel. Also die Frage „gehört dieses Gerät zum Konto mit DIESEM
 * Konto-Schlüssel?" — ohne dass es gerade etwas unterschrieben haben muss.
 *
 * Herausgezogen für 1221k: dort führt ein Mitglied die weiteren Geräte seines
 * Kontos auf, und jedes aufgeführte Gerät muss seine Zugehörigkeit selbst
 * belegen. Es kann nichts Frisches unterschreiben (es ist nicht dabei, wenn die
 * Liste entsteht) — aber es hat schon einmal mit seinem EIGENEN Geräte-Schlüssel
 * genau diesen Konto-Schlüssel beglaubigt, und das kann kein anderer für es tun.
 * Genau darum trägt der Beweis diese Beglaubigung je Gerät mit.
 *
 * Das Zertifikat ist bewusst NICHT an Zeit, Haus oder Zweck gebunden: es ist
 * eine dauerhaft wahre Aussage („mein Geräte-Schlüssel steht für diesen
 * Konto-Schlüssel"), und ein Wiedervorlegen ändert daran nichts. Dass ein
 * abgehängtes Gerät nicht mehr mitgeführt wird, entscheidet die Liste, die es
 * aufführt — nicht dieses Zertifikat.
 */
export async function verifyAccountKeyCertificate(params: {
  deviceId: string;
  identityPublicKeyJwk: JsonWebKey | null | undefined;
  accountKeyJwk: JsonWebKey | null | undefined;
  accountKeyCert: string | null | undefined;
}): Promise<boolean> {
  const { deviceId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert } = params;
  if (!deviceId || !identityPublicKeyJwk || !accountKeyJwk || !accountKeyCert) return false;
  try {
    if (!(await isKeySelfCertifying(deviceId, identityPublicKeyJwk))) return false;
    return await verifyAnyIdentitySignature(identityPublicKeyJwk, accountKeyCert, certPayload(accountKeyJwk));
  } catch {
    return false;
  }
}
