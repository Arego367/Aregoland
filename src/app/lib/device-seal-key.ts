/**
 * Siegel-Schlüssel eines Geräts (876y) — der Weg, wie ein Gerät mit
 * HARDWARE-Identität einen verschlossenen Umschlag überhaupt öffnen kann.
 *
 * **Das Problem.** Die Geräte-Kopplung (Tür C, `device-pairing.ts`) schickt den
 * Konto-Anker E2E-verschlüsselt an das neue Gerät: Der Sender macht ECDH gegen
 * dessen öffentlichen Schlüssel, der Empfänger entschlüsselt mit seinem privaten.
 * Auf der Android-Hülle liegt der Identitäts-Schlüssel aber im **Android
 * Keystore** (`keyType: 'android-keystore'`, jede frische Installation — die
 * Hülle meldet `hardwareKeystore: true`). Ein Keystore-Schlüssel verlässt die
 * Hardware nie: es gibt kein `privateKeyJwk`, und die WebView-WebCrypto kann mit
 * ihm kein ECDH rechnen (ein nativer Schlüssel-Einigungs-Weg existiert nicht).
 * `decodeReceivedAccountAnchor` brach darum mit `device_pairing_no_software_key`
 * ab — das neue Gerät koppelte sich nie und schickte auch keine Quittung, und
 * das scannende Gerät zeigte nach 20 s „beide Geräte müssen online sein"
 * (Aras' Befund, Deckblatt 876). Betroffen war JEDE Kopplung auf ein
 * Android-Hüllen-Gerät, nicht nur der Verwalter-Weg.
 *
 * **Die Lösung.** Ein Gerät ohne verwendbaren Software-Schlüssel legt sich
 * zusätzlich ein reines **Siegel-Schlüsselpaar** an (ECDH P-256, Software). Es
 * dient AUSSCHLIESSLICH zum Öffnen zugestellter Umschläge:
 *
 * * **Es unterschreibt nichts.** Identität, Eigentümer-Nachweis und jede Signatur
 *   bleiben beim Hardware-Schlüssel — der Sicherheits-Kern wird NICHT aufgeweicht.
 *   Die Geräte-ID bleibt der Fingerabdruck des Identitäts-Schlüssels, die
 *   Selbst-Zertifizierung im QR prüft weiter genau den.
 * * **Es verlässt das Gerät nie** — kein Geräte-Abgleich, keine Cloud, kein
 *   Server. Nur der ÖFFENTLICHE Teil reist mit, im Koppel-Code des Geräts und
 *   (2952) in der Siegel-Beglaubigung ({@link ensureSealCert}).
 * * **Nur wo nötig.** Ein Gerät mit Software-Identität legt gar keinen an und
 *   sendet den unveränderten zweiteiligen Koppel-Code — dort ändert sich nichts,
 *   also kann dort auch nichts kaputtgehen.
 *
 * Was ein Angreifer damit gewinnen könnte: Wer den privaten Siegel-Schlüssel
 * eines Geräts stiehlt, kann an dieses Gerät gerichtete Umschläge öffnen. Er
 * müsste dafür den lokalen Speicher des Geräts haben — dann läge auf einem
 * Software-Konto ohnehin der ganze Identitäts-Schlüssel offen. Für das
 * Hardware-Konto bleibt der Unterschied echt: Unterschreiben (und damit die
 * Identität übernehmen) kann er weiterhin NICHT.
 *
 * **Die Beglaubigung (2952).** Der Koppel-Code trägt den Siegel-Schlüssel über
 * einen Weg, dem beide Seiten trauen (der Bildschirm). Alle anderen Absender —
 * Verwalter-Weiterleitung, Kind-Stand, Haus-Beitritt, Wolken-Namen — kennen nur
 * den Identitäts-Schlüssel und siegelten bisher darauf: auf einem Keystore-Gerät
 * blieb das zu. Darum unterschreibt der Identitäts-Schlüssel EINMAL den
 * Siegel-Schlüssel samt Geräte-Kennung ({@link SealCert}). Die Beglaubigung
 * reist offen mit (Geräte-Liste, Anwesenheit); der Empfänger prüft sie
 * ({@link verifySealCert}) und siegelt von da an auf den Siegel-Schlüssel
 * (`getSealingKey` in `learned-identity-keys.ts`, angewendet in
 * `encryptForRecipient`). Ein Server, der eine fremde Beglaubigung unterschiebt,
 * scheitert an der Unterschrift: nur der Identitäts-Schlüssel, dessen
 * Fingerabdruck die Kennung IST, kann sie leisten. Der Keystore-Schlüssel
 * unterschreibt ohne Abfrage (`setUserAuthenticationRequired(false)`), die
 * Beglaubigung entsteht also still beim Start. Ein Passkey-Konto verlangte dafür
 * einen Touch und bekommt sie nur mit `allowTouch`.
 *
 * EISERNE REGEL: Eigenbau über die Plattform-WebCrypto, dieselben Primitive wie
 * die Geräte-Identität — keine Fremd-Abhängigkeit. Nichts davon liegt am Server.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
import type { UserIdentity } from "@/app/auth/identity";
const SEAL_KEY_STORAGE = localKey("aregoland_device_seal_key", {
  stays: "secret",
  why: "Privater Siegel-Schlüssel dieses Geräts; nur der öffentliche Teil reist im Koppel-Code.",
});

interface DeviceSealKeyRecord {
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
  /** 2952: die Beglaubigung durch den Identitäts-Schlüssel, sobald sie steht. */
  cert?: SealCert;
}

/**
 * 2952: „Der Identitäts-Schlüssel von Gerät X steht für diesen Siegel-Schlüssel."
 * Öffentlich; reist opak mit und wird beim Empfänger geprüft ({@link verifySealCert}).
 */
export interface SealCert {
  /** Öffentlicher Siegel-Schlüssel (ECDH P-256). */
  jwk: JsonWebKey;
  /** Ausstellungs-Zeitpunkt (ms) — der neuere gewinnt beim Empfänger. */
  at: number;
  /** Signatur des Identitäts-Schlüssels über {@link sealCertPayload}. */
  sig: string;
}

/** Domänen-Trenner — mit keiner anderen Identitäts-Signatur verwechselbar. */
const SEAL_CERT_DOMAIN = "aregoland-seal-key:v1|";

/** Kanonische Form eines öffentlichen P-256-Schlüssels (feste Felder, feste Reihenfolge). */
export function canonicalSealJwk(jwk: JsonWebKey | null | undefined): string {
  if (!jwk) return "";
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

function sealCertPayload(deviceId: string, jwk: JsonWebKey, at: number): string {
  return `${SEAL_CERT_DOMAIN}${deviceId}|${canonicalSealJwk(jwk)}|${at}`;
}

function loadSealKey(): DeviceSealKeyRecord | null {
  try {
    const raw = localStorage.getItem(SEAL_KEY_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.publicKeyJwk || !parsed?.privateKeyJwk) return null;
    return parsed as DeviceSealKeyRecord;
  } catch {
    return null;
  }
}

/**
 * Legt den Siegel-Schlüssel an, falls noch keiner da ist, und gibt ihn zurück.
 * Idempotent — ein einmal angelegter Schlüssel wird NIE ersetzt: sonst könnte das
 * Gerät einen bereits unterwegs befindlichen Umschlag nicht mehr öffnen.
 */
export async function ensureDeviceSealKey(): Promise<DeviceSealKeyRecord> {
  const existing = loadSealKey();
  if (existing) return existing;
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"],
  );
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const record: DeviceSealKeyRecord = {
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
  };
  writeLocal(SEAL_KEY_STORAGE, JSON.stringify(record));
  return record;
}

/**
 * 2952: Der Schlüssel, mit dem DIESES Gerät einen an es gesiegelten Umschlag
 * öffnet — der Software-Identitäts-Schlüssel, oder auf einem Hardware-Konto der
 * Siegel-Schlüssel. Null, wenn keiner da ist (dann bleibt der Umschlag zu).
 */
export function getOpeningKey(identity: Pick<UserIdentity, "privateKeyJwk"> | null | undefined): JsonWebKey | null {
  if (!identity) return null;
  return identity.privateKeyJwk ?? getDeviceSealPrivateKey();
}

/** 2952: Die eigene Beglaubigung, falls sie schon steht (synchron, signiert nichts). */
export function getOwnSealCert(): SealCert | null {
  const record = loadSealKey();
  if (!record?.cert) return null;
  return canonicalSealJwk(record.cert.jwk) === canonicalSealJwk(record.publicKeyJwk) ? record.cert : null;
}

/**
 * 2952: Legt Siegel-Schlüssel und Beglaubigung an, falls dieses Gerät sie braucht.
 * Ein Software-Konto (`privateKeyJwk` vorhanden) braucht keine und bekommt keine.
 * Liefert die Beglaubigung, oder null (Software-Konto, Passkey ohne Touch,
 * Signieren gescheitert — etwa am gesperrten Telefon; der nächste Start holt es nach).
 */
export async function ensureSealCert(opts?: { allowTouch?: boolean }): Promise<SealCert | null> {
  const { loadIdentity, getSigningKey } = await import("@/app/auth/identity");
  const identity = loadIdentity();
  if (!identity?.deviceId || identity.privateKeyJwk) return null;
  const existing = getOwnSealCert();
  if (existing) return existing;
  if (identity.keyType === "webauthn" && !opts?.allowTouch) return null;
  try {
    const record = await ensureDeviceSealKey();
    const at = Date.now();
    const { signData } = await import("@/app/auth/crypto");
    const sig = await signData(getSigningKey(identity), sealCertPayload(identity.deviceId, record.publicKeyJwk, at));
    const cert: SealCert = { jwk: JSON.parse(canonicalSealJwk(record.publicKeyJwk)) as JsonWebKey, at, sig };
    writeLocal(SEAL_KEY_STORAGE, JSON.stringify({ ...record, cert }));
    return cert;
  } catch {
    return null;
  }
}

/**
 * 2952: Prüft eine fremde Beglaubigung: die Kennung muss der Fingerabdruck von
 * `identityJwk` sein, und dieser Schlüssel muss genau diesen Siegel-Schlüssel für
 * genau diese Kennung unterschrieben haben. Liefert den geprüften Siegel-Schlüssel
 * (kanonisch) oder null.
 */
export async function verifySealCert(
  deviceId: string,
  identityJwk: JsonWebKey | null | undefined,
  cert: unknown,
): Promise<{ jwk: JsonWebKey; at: number } | null> {
  if (!deviceId || !identityJwk || !cert || typeof cert !== "object") return null;
  const c = cert as Partial<SealCert>;
  if (!c.jwk || typeof c.jwk !== "object" || typeof c.sig !== "string" || typeof c.at !== "number" || !Number.isFinite(c.at)) return null;
  const jwk = c.jwk as JsonWebKey;
  if (jwk.kty !== "EC" || jwk.crv !== "P-256" || typeof jwk.x !== "string" || typeof jwk.y !== "string") return null;
  try {
    const { isKeySelfCertifying } = await import("@/app/lib/learned-identity-keys");
    if (!(await isKeySelfCertifying(deviceId, identityJwk))) return null;
    const { verifyAnyIdentitySignature } = await import("@/app/auth/crypto");
    if (!(await verifyAnyIdentitySignature(identityJwk, c.sig, sealCertPayload(deviceId, jwk, c.at)))) return null;
    return { jwk: JSON.parse(canonicalSealJwk(jwk)) as JsonWebKey, at: c.at };
  } catch {
    return null;
  }
}

/** Privater Siegel-Schlüssel dieses Geräts, oder null wenn keiner angelegt ist. */
export function getDeviceSealPrivateKey(): JsonWebKey | null {
  return loadSealKey()?.privateKeyJwk ?? null;
}

/** Öffentlicher Siegel-Schlüssel dieses Geräts, oder null wenn keiner angelegt ist. */
export function getDeviceSealPublicKey(): JsonWebKey | null {
  return loadSealKey()?.publicKeyJwk ?? null;
}
