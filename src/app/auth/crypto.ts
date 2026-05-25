// WebCrypto-basierte Schlüsselgenerierung für Passwordless Auth
// Kein Passwort wird auf dem Server gespeichert — die Identität liegt beim Nutzer.
//
// Sub e Phase 2 (1074a): Optionaler WebAuthn-Pfad. signData verzweigt intern auf
// Software-JWK oder Hardware-Authenticator (ECDSA P-256, COSE alg -7). Die
// WebAuthn-Signatur trägt zusätzlich authenticatorData + clientDataJSON, damit
// der Server beide Pfade über einen gemeinsamen Verifizierer prüfen kann.
//
// Aufgabe 1074b: Dritter Pfad — Android-Native-Keystore. Auf der nativen Hülle
// liegt der private Schlüssel im AndroidKeyStore (StrongBox/TEE), die Signatur
// kommt als raw IEEE-P1363 zurück und ist drop-in-kompatibel zum Software-Pfad.

import {
  hasNativeHardwareKeyApi,
  nativeGenerateHardwareKey,
  nativeSignWithHardwareKey,
  type HardwareSecurityLevel,
} from "@/app/lib/native/bridge";

const KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGNATURE_PREFIX_WEBAUTHN = "WA1:";

function getRpId(): string {
  if (typeof window !== "undefined" && window.location?.hostname) {
    return window.location.hostname;
  }
  return "aregoland.de";
}

export type SigningKey =
  | { keyType?: "jwk"; privateKeyJwk: JsonWebKey }
  | { keyType: "webauthn"; credentialId: string }
  | { keyType: "android-keystore"; keystoreAlias: string };

export async function generateIdentityKeyPair(): Promise<CryptoKeyPair> {
  if (!crypto?.subtle) {
    throw new Error(
      "WebCrypto nicht verfügbar. Die App benötigt HTTPS (kein HTTP)."
    );
  }
  return crypto.subtle.generateKey(KEY_ALGO, true, ["sign", "verify"]);
}

/** Leitet die Arego-ID aus dem öffentlichen Schlüssel ab (SHA-256 Hash → "AC-XXXX-XXXX") */
export async function deriveAregolandId(publicKey: CryptoKey): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const toHex = (bytes: Uint8Array) =>
    Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
      .join("");
  return `AC-${toHex(hash.slice(0, 2))}-${toHex(hash.slice(2, 6))}`;
}

/** Leitet die Arego-ID direkt aus einem ECDSA-P-256 JWK ab (Convenience-Wrapper). */
export async function deriveAregolandIdFromJwk(publicKeyJwk: JsonWebKey): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", publicKeyJwk, KEY_ALGO, true, ["verify"]);
  return deriveAregolandId(key);
}

export async function exportKeyPairAsJWK(
  keyPair: CryptoKeyPair
): Promise<{ publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }> {
  const [publicKeyJwk, privateKeyJwk] = await Promise.all([
    crypto.subtle.exportKey("jwk", keyPair.publicKey),
    crypto.subtle.exportKey("jwk", keyPair.privateKey),
  ]);
  return { publicKeyJwk, privateKeyJwk };
}

export async function importKeyPairFromJWK(
  publicKeyJwk: JsonWebKey,
  privateKeyJwk: JsonWebKey
): Promise<CryptoKeyPair> {
  const [publicKey, privateKey] = await Promise.all([
    crypto.subtle.importKey("jwk", publicKeyJwk, KEY_ALGO, true, ["verify"]),
    crypto.subtle.importKey("jwk", privateKeyJwk, KEY_ALGO, true, ["sign"]),
  ]);
  return { publicKey, privateKey };
}

/**
 * Signiert einen String. Verzweigt intern auf Software-JWK oder WebAuthn —
 * die Caller arbeiten weiter mit dem öffentlichen `signData`-API.
 *
 *  - keyType 'jwk' (Default): rohe ECDSA-Signatur, Base64. Server verifiziert
 *    direkt mit dem hinterlegten public_key_jwk.
 *  - keyType 'webauthn': triggert `navigator.credentials.get()`, liefert
 *    `WA1:<Base64URL(JSON({s,a,c}))>` — der Server entpackt und verifiziert
 *    die WebAuthn-Signatur (authenticatorData || sha256(clientDataJSON)).
 */
export async function signData(key: SigningKey, data: string): Promise<string> {
  if (key.keyType === "webauthn") {
    return signWithWebAuthn(key.credentialId, data);
  }
  if (key.keyType === "android-keystore") {
    return signWithAndroidKeystore(key.keystoreAlias, data);
  }
  return signWithJwk(key.privateKeyJwk, data);
}

async function signWithJwk(privateKeyJwk: JsonWebKey, data: string): Promise<string> {
  const privateKey = await crypto.subtle.importKey("jwk", privateKeyJwk, KEY_ALGO, false, ["sign"]);
  const encoded = new TextEncoder().encode(data);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, encoded);
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

/**
 * Verifiziert eine ECDSA-P-256-Signatur (Base64, raw IEEE-P1363) gegen einen
 * Public-Key-JWK. Pendant zu `signWithJwk` für Cluster 1175a (Sender-Authentizität
 * von Raum-Channel-Nachrichten).
 *
 * WA1-präfixierte WebAuthn-Signaturen werden hier abgelehnt: WebAuthn-Identitäten
 * können nicht ohne User-Verification-Touch pro Nachricht signieren — Chat-Pfad
 * lässt diese deshalb unsigniert (legacy-Behandlung im Caller).
 */
export async function verifyData(
  publicKeyJwk: JsonWebKey,
  signature: string,
  data: string,
): Promise<boolean> {
  if (!crypto?.subtle) return false;
  if (signature.startsWith(SIGNATURE_PREFIX_WEBAUTHN)) return false;
  try {
    const publicKey = await crypto.subtle.importKey(
      "jwk", publicKeyJwk, KEY_ALGO, false, ["verify"],
    );
    const sig = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
    const encoded = new TextEncoder().encode(data);
    return crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, publicKey, sig, encoded,
    );
  } catch {
    return false;
  }
}

// ── 1175c: AES-GCM-256 Sender Keys für Raum-Channel-E2E ──────────────────────
//
// Symmetrischer Group-Encryption-Layer. Jedes Raum-Mitglied erzeugt einen
// 256-Bit-Sender-Key pro Channel (auf dem Hauptgerät), verteilt ihn über die
// bestehende 1:1-libsignal-Session an alle anderen Mitglieder, und verschlüsselt
// damit jede neue Channel-Nachricht mit AES-GCM-256. Empfänger entschlüsseln
// mit dem zuvor erhaltenen Sender-Key des Absenders.
//
// Krypto-Primitive: nur Web Crypto API. Keine eigene AES-/ECDH-Implementierung.

const SENDER_KEY_ALGO = { name: 'AES-GCM', length: 256 } as const;
const SENDER_KEY_IV_BYTES = 12; // 96 Bit — NIST-empfohlen für AES-GCM
const SENDER_KEY_BYTES = 32;    // 256 Bit Key-Material

/** Generiert einen frischen AES-GCM-256-Sender-Key (32 zufällige Bytes, Base64). */
export function generateSenderKeyBase64(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SENDER_KEY_BYTES));
  return bytesToBase64(bytes);
}

async function importSenderKey(keyBase64: string): Promise<CryptoKey> {
  const raw = base64ToBytes(keyBase64);
  if (raw.length !== SENDER_KEY_BYTES) throw new Error('sender_key_invalid_length');
  return crypto.subtle.importKey('raw', raw as BufferSource, SENDER_KEY_ALGO, false, ['encrypt', 'decrypt']);
}

/**
 * Verschlüsselt Klartext mit einem Sender-Key. Liefert `{iv, ct}` als
 * Base64-Strings — beide gehen über den Gossip-Layer in den `enc`-Wrapper der
 * SpaceChatMessage. Jede Verschlüsselung erzeugt einen frischen 96-Bit-IV
 * (NIST-konformes Random-IV-Pattern; nie wiederverwenden).
 */
export async function encryptWithSenderKey(
  keyBase64: string,
  plaintext: string,
): Promise<{ iv: string; ct: string }> {
  const key = await importSenderKey(keyBase64);
  const iv = crypto.getRandomValues(new Uint8Array(SENDER_KEY_IV_BYTES));
  const encoded = new TextEncoder().encode(plaintext);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  return { iv: bytesToBase64(iv), ct: bytesToBase64(new Uint8Array(ct)) };
}

/**
 * Entschlüsselt einen `{iv, ct}`-Wrapper mit dem passenden Sender-Key. Wirft
 * bei falschem Key oder Tampering (AES-GCM-Auth-Tag-Check schlägt fehl).
 */
export async function decryptWithSenderKey(
  keyBase64: string,
  iv: string,
  ct: string,
): Promise<string> {
  const key = await importSenderKey(keyBase64);
  const ivBytes = base64ToBytes(iv);
  const ctBytes = base64ToBytes(ct);
  const buf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBytes as BufferSource },
    key,
    ctBytes as BufferSource,
  );
  return new TextDecoder().decode(buf);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ── WebAuthn-Pfad (Sub e Phase 2 / 1074a) ────────────────────────────────────

export function isWebAuthnAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    !!navigator.credentials?.create
  );
}

/**
 * Legt eine neue ECDSA-P-256-Hardware-Credential an (Touch ID / Windows Hello /
 * YubiKey). Gibt credentialId, public-Key-JWK (zur Aregoland-ID-Ableitung) und
 * den rohen attestationObject (Base64URL) zur Server-Persistenz zurück.
 */
export async function createWebAuthnCredential(opts: {
  userName: string;
  displayName: string;
  /** Optional: vorgegebene userHandle-Bytes (sonst zufällig). */
  userId?: Uint8Array;
}): Promise<{
  credentialId: string;
  publicKeyJwk: JsonWebKey;
  attestationObject: string;
}> {
  if (!isWebAuthnAvailable()) throw new Error("webauthn_unavailable");
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = opts.userId ?? crypto.getRandomValues(new Uint8Array(16));
  const publicKey: PublicKeyCredentialCreationOptions = {
    challenge,
    rp: { name: "Aregoland", id: getRpId() },
    user: { id: userId as BufferSource, name: opts.userName, displayName: opts.displayName },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    authenticatorSelection: {
      userVerification: "preferred",
      residentKey: "preferred",
    },
    attestation: "direct",
    timeout: 60_000,
  };
  const cred = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  if (!cred) throw new Error("webauthn_cancelled");
  const response = cred.response as AuthenticatorAttestationResponse;
  const publicKeyJwk = await extractPublicKeyJwk(response);
  return {
    credentialId: bufferToBase64Url(cred.rawId),
    publicKeyJwk,
    attestationObject: bufferToBase64Url(response.attestationObject),
  };
}

async function signWithWebAuthn(credentialId: string, data: string): Promise<string> {
  if (!isWebAuthnAvailable()) throw new Error("webauthn_unavailable");
  // Server verifiziert: clientData.challenge === SHA-256(data). Damit kann der
  // Server jede signierte Operation in dasselbe Schema wie den Software-Pfad
  // einbetten, ohne pro Endpoint einen serverseitigen Challenge-Roundtrip zu
  // brauchen.
  const challenge = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data))
  );
  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge,
    rpId: getRpId(),
    allowCredentials: [{ type: "public-key", id: base64UrlToBuffer(credentialId) as BufferSource }],
    userVerification: "preferred",
    timeout: 60_000,
  };
  const cred = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  if (!cred) throw new Error("webauthn_cancelled");
  const r = cred.response as AuthenticatorAssertionResponse;
  const payload = {
    s: bufferToBase64Url(r.signature),
    a: bufferToBase64Url(r.authenticatorData),
    c: bufferToBase64Url(r.clientDataJSON),
  };
  return SIGNATURE_PREFIX_WEBAUTHN + bufferToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
}

// ── Android-Keystore-Pfad (Aufgabe 1074b) ────────────────────────────────────

export function isAndroidKeystoreAvailable(): boolean {
  return hasNativeHardwareKeyApi();
}

export interface AndroidKeystoreCredential {
  keystoreAlias: string;
  publicKeyJwk: JsonWebKey;
  attestation: string | null;
  securityLevel: HardwareSecurityLevel;
}

/**
 * Legt einen ECDSA-P-256-Schlüssel im AndroidKeyStore an. Der private Schlüssel
 * verlässt die sichere Hardware niemals; der Caller bekommt den Public-Key als
 * JWK (für die Aregoland-ID-Ableitung) plus den Alias zurück.
 *
 * Der `attestationChallenge` ist heute Client-seitig zufällig — Sub-c führt
 * eine Server-Challenge ein, sobald die Voll-Chain-Verifikation kommt.
 */
export async function createAndroidKeystoreCredential(): Promise<AndroidKeystoreCredential> {
  if (!isAndroidKeystoreAvailable()) throw new Error("android_keystore_unavailable");
  const alias = `aregoland-identity-${randomHex(16)}`;
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const result = nativeGenerateHardwareKey(alias, challenge);
  return {
    keystoreAlias: alias,
    publicKeyJwk: result.publicKeyJwk,
    attestation: result.attestation,
    securityLevel: result.securityLevel,
  };
}

async function signWithAndroidKeystore(alias: string, data: string): Promise<string> {
  return nativeSignWithHardwareKey(alias, new TextEncoder().encode(data));
}

function randomHex(byteCount: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  let hex = "";
  for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0");
  return hex;
}

async function extractPublicKeyJwk(response: AuthenticatorAttestationResponse): Promise<JsonWebKey> {
  // WebAuthn Level 2: response.getPublicKey() → SubjectPublicKeyInfo
  const r = response as AuthenticatorAttestationResponse & { getPublicKey?: () => ArrayBuffer | null };
  if (typeof r.getPublicKey === "function") {
    const spki = r.getPublicKey();
    if (spki) {
      const key = await crypto.subtle.importKey("spki", spki, KEY_ALGO, true, ["verify"]);
      return crypto.subtle.exportKey("jwk", key);
    }
  }
  throw new Error("webauthn_no_public_key_api");
}

// ── Base64URL-Helfer (für WebAuthn-Bytes) ────────────────────────────────────

function bufferToBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBuffer(b64url: string): Uint8Array {
  const pad = (4 - (b64url.length % 4)) % 4;
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(pad);
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
