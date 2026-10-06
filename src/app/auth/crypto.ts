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
    // 2942: a stable code, not a sentence — the boot screen (BootProblemScreen)
    // tells "no secure context" (plain-http host) apart from other failures.
    // WebCrypto exists only in a secure context (HTTPS or localhost).
    throw new Error("no_secure_context");
  }
  return crypto.subtle.generateKey(KEY_ALGO, true, ["sign", "verify"]);
}

/**
 * Aufgabe 329a: Breite der Geräte-ID in Bytes des SHA-256-Fingerabdrucks.
 * 12 Bytes = 96 Bit (24 Hex-Zeichen) — die Geburtstags-Schwelle liegt damit bei
 * ~2,8·10¹⁴ IDs, eine zufällige Kollision ist praktisch ausgeschlossen. Bisher
 * 6 Bytes (48 Bit). Bestehende kurze 6-Byte-IDs bleiben gültig: ihre Hex-Zeichen
 * sind das Präfix derselben Hash-Bytes, der selbst-zertifizierende Server-Pfad
 * akzeptiert beide Breiten (siehe server.js `deviceIdSelfCertifies`). Neue Geräte
 * bekommen die volle 12-Byte-ID.
 */
const DEVICE_ID_BYTES = 12;

/**
 * Aufgabe 376: Formatiert die ersten `DEVICE_ID_BYTES` eines SHA-256-Hashes als
 * Geräte-ID — reines Kleinbuchstaben-Hex ohne Präfix und ohne Trenner
 * (z.B. `1a2b3c4d5e6f7a8b9c0d1e2f` bei 12 Bytes). Die Geräte-ID ist eine rein
 * interne Routing-/Verschlüsselungs-Adresse und wird dem Nutzer nicht mehr als
 * „seine ID" gezeigt (das ist die AL-ID); das frühere `AC-`-Präfix entfällt.
 * Bestands-IDs im alten `AC-…`-Format bleiben gültig (siehe `isDeviceId` und die
 * normalisierende Selbst-Zertifizierung auf dem Server).
 */
function formatDeviceId(hash: Uint8Array): string {
  return Array.from(hash.slice(0, DEVICE_ID_BYTES))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Aufgabe 376: Erkennt einen Geräte-ID-Fingerabdruck — sowohl das neue reine
 * Hex-Format (12 oder 24 Hex-Zeichen, 48-/96-Bit) als auch das frühere
 * `AC-`-Gruppen-Format. Genutzt überall, wo bisher `startsWith('AC-')` einen
 * „echten" kryptografischen Kontakt von anderem Text (Gruppen, Platzhalter)
 * unterschied.
 */
export function isDeviceId(value: string): boolean {
  const v = (value ?? "").trim();
  if (/^[0-9a-fA-F]{12}$/.test(v) || /^[0-9a-fA-F]{24}$/.test(v)) return true;
  return /^AC-[0-9A-Fa-f]{2,4}(-[0-9A-Fa-f]{2,4})+$/.test(v);
}

/** Leitet die Geräte-ID aus dem öffentlichen Schlüssel ab (96-Bit-SHA-256-Fingerabdruck) */
export async function deriveDeviceId(publicKey: CryptoKey): Promise<string> {
  const raw = await crypto.subtle.exportKey("raw", publicKey);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  return formatDeviceId(hash);
}

/** Leitet die Arego-ID direkt aus einem ECDSA-P-256 JWK ab (Convenience-Wrapper). */
export async function deriveDeviceIdFromJwk(publicKeyJwk: JsonWebKey): Promise<string> {
  const key = await crypto.subtle.importKey("jwk", publicKeyJwk, KEY_ALGO, true, ["verify"]);
  return deriveDeviceId(key);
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

/**
 * Verifiziert eine `signData`-Signatur in JEDEM der drei Identitäts-Formate
 * (Software-JWK, Android-Keystore = raw IEEE-P1363, WebAuthn = `WA1:`-Hülle)
 * gegen einen Public-Key-JWK. Spiegelbild des Server-Verifizierers
 * `verifyEcdsaSignatureWithJwk` (signaling-server/server.js).
 *
 * Anders als `verifyData` akzeptiert dies bewusst auch WebAuthn-Signaturen —
 * nötig für Aufgabe 297: das Kind-Gerät prüft die Verwalter-Freigabe eines
 * Kontakts (`child_contact_approved`), und der Verwalter kann mit einem
 * Hardware-Schlüssel (WebAuthn) signiert haben. Würde WA1 hier abgelehnt,
 * fielen Freigaben solcher Verwalter durch.
 */
export async function verifyAnyIdentitySignature(
  publicKeyJwk: JsonWebKey,
  signature: string,
  data: string,
): Promise<boolean> {
  if (!crypto?.subtle || typeof signature !== "string") return false;
  try {
    const publicKey = await crypto.subtle.importKey(
      "jwk", publicKeyJwk, KEY_ALGO, false, ["verify"],
    );
    if (signature.startsWith(SIGNATURE_PREFIX_WEBAUTHN)) {
      return verifyWebAuthnAssertion(publicKey, signature.slice(SIGNATURE_PREFIX_WEBAUTHN.length), data);
    }
    const sig = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
    const encoded = new TextEncoder().encode(data);
    return crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, publicKey, sig as BufferSource, encoded,
    );
  } catch {
    return false;
  }
}

/**
 * Verifiziert eine WebAuthn-Assertion-Hülle (`WA1:`-Body) gegen einen bereits
 * importierten Public-Key. Portierung von `verifyWebAuthnAssertion` aus
 * signaling-server/server.js: die `challenge` aus clientDataJSON MUSS
 * SHA-256(data) sein (Replay-/Bind-Schutz), und die DER-Signatur wird über
 * `authenticatorData || sha256(clientDataJSON)` geprüft.
 */
async function verifyWebAuthnAssertion(
  publicKey: CryptoKey,
  payloadB64Url: string,
  data: string,
): Promise<boolean> {
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBuffer(payloadB64Url)));
    if (!payload || typeof payload.s !== "string" || typeof payload.a !== "string" || typeof payload.c !== "string") {
      return false;
    }
    const sigDer = base64UrlToBuffer(payload.s);
    const authData = base64UrlToBuffer(payload.a);
    const clientDataJSON = base64UrlToBuffer(payload.c);

    const clientData = JSON.parse(new TextDecoder().decode(clientDataJSON));
    if (clientData.type !== "webauthn.get") return false;
    const expectedChallenge = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data)),
    );
    const challengeBytes = base64UrlToBuffer(clientData.challenge);
    if (!buffersEqual(challengeBytes, expectedChallenge)) return false;
    // 2955 (E): origin, rpIdHash and the UP flag (see `webAuthnRpChecksPass`).
    if (!(await webAuthnRpChecksPass(authData, clientData))) return false;

    const cdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", clientDataJSON as BufferSource));
    const signed = new Uint8Array(authData.length + cdHash.length);
    signed.set(authData, 0);
    signed.set(cdHash, authData.length);
    const sigRaw = derToRawSignatureP256(sigDer);
    if (!sigRaw) return false;
    return crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, publicKey, sigRaw as BufferSource, signed as BufferSource,
    );
  } catch {
    return false;
  }
}

/**
 * 2955 (E): the app's own origins — mirror of `WEBAUTHN_ALLOWED_ORIGINS` in
 * signaling-server/server.js. The RP id is the page's hostname (`getRpId`), so
 * an assertion counts only if its clientData origin is one of these and its
 * rpIdHash is SHA-256 of that origin's hostname.
 */
const WEBAUTHN_ALLOWED_ORIGINS = new Set<string>([
  ...["aregoland.eu", "aregoland.de", "aregoland.com"].flatMap((d) =>
    ["", "www.", "app.", "dev."].map((p) => `https://${p}${d}`)),
  "https://tauri.localhost", "http://tauri.localhost", "tauri://localhost",
  "aregoland://app.localhost",
]);

function webAuthnOriginHost(origin: unknown): string | null {
  if (typeof origin !== "string" || origin.length > 200) return null;
  let u: URL;
  try { u = new URL(origin); } catch { return null; }
  // Development: any port on localhost, http or https.
  if ((u.protocol === "http:" || u.protocol === "https:") && u.hostname === "localhost") return "localhost";
  if (WEBAUTHN_ALLOWED_ORIGINS.has(origin)) return u.hostname || null;
  return null;
}

/**
 * The RP checks beside the signature: origin among the app's, rpIdHash =
 * SHA-256(its hostname), user-present flag set, no cross-origin frame. Sign
 * count is not checked — nothing stores a counter, platform passkeys report 0.
 */
async function webAuthnRpChecksPass(
  authData: Uint8Array,
  clientData: { origin?: unknown; crossOrigin?: unknown },
): Promise<boolean> {
  if (authData.length < 37) return false;
  if (clientData?.crossOrigin === true) return false;
  const host = webAuthnOriginHost(clientData?.origin);
  if (!host) return false;
  if ((authData[32] & 0x01) === 0) return false; // user present
  const expected = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(host)),
  );
  return buffersEqual(authData.subarray(0, 32), expected);
}

function buffersEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** DER → IEEE P1363 (raw 64 Bytes r||s) für ECDSA P-256. Spiegelbild Server. */
function derToRawSignatureP256(der: Uint8Array): Uint8Array | null {
  if (der[0] !== 0x30) return null;
  let offset = 2;
  if (der[1] & 0x80) offset = 2 + (der[1] & 0x7f);
  if (der[offset] !== 0x02) return null;
  const rLen = der[offset + 1];
  const rStart = offset + 2;
  let r = der.slice(rStart, rStart + rLen);
  if (r[0] === 0x00 && r.length > 32) r = r.slice(r.length - 32);
  offset = rStart + rLen;
  if (der[offset] !== 0x02) return null;
  const sLen = der[offset + 1];
  const sStart = offset + 2;
  let s = der.slice(sStart, sStart + sLen);
  if (s[0] === 0x00 && s.length > 32) s = s.slice(s.length - 32);
  if (r.length > 32 || s.length > 32) return null;
  const out = new Uint8Array(64);
  out.set(r, 32 - r.length);
  out.set(s, 64 - s.length);
  return out;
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
    /**
     * KEINE Attestierung anfordern (1011m, Aras-Entscheidung).
     *
     * Zwei Dinge werden hier oft verwechselt. Das eine ist, dass der private
     * Schlüssel im Sicherheits-Chip liegt und ihn nie verlässt — das ist der
     * ganze Gewinn, und `"none"` ändert daran NICHTS. Das andere ist das
     * Prüf-Zeugnis nach außen („Attestierung"), mit dem das Gerät einem Dritten
     * beweist, dass der Schlüssel echt in Hardware liegt.
     *
     * Das Zeugnis hat einen Preis, den der Nutzer nicht bezahlt sieht: Für ein
     * TPM-Zeugnis holt sich Windows die nötige Bescheinigung beim Hersteller,
     * und das Zeugnis hängt an einer geräte-eindeutigen Kennung. Genau gegen
     * diese Bauart richtet sich die Kritik von Datenschützern seit Jahren
     * (Trusted Computing, zuletzt „Web Environment Integrity") — sie schützt
     * nicht den Nutzer vor Angreifern, sondern einen Dritten vor dem Nutzer.
     *
     * Und wir zahlen den Preis für nichts: Unser Server hat die WebAuthn-
     * Attestierung nie wirklich verifiziert (nur eine Format-Plausibilität, die
     * jeder Client erfüllt — siehe `validateAttestationFormat` in server.js).
     * `"direct"` kaufte also kein Stück Sicherheit ein.
     *
     * Der Android-Pfad bleibt unberührt: dort wird die Kette wirklich gegen den
     * Google-Root geprüft, und die Prüfung macht UNSER Server — vom Gerät des
     * Nutzers geht dafür nichts zusätzlich hinaus. Damit gilt überall dieselbe
     * Regel: fürs Zeugnis verlässt nichts zusätzlich das Gerät.
     */
    attestation: "none",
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
  /** Volle X.509-Attestation-Kette (Leaf → … → Google-Root), base64url-DER. */
  attestationChain: string[] | null;
  securityLevel: HardwareSecurityLevel;
  /** Bound to an unlocked phone? `undefined` when the shell does not report it. */
  unlockedDeviceRequired?: boolean;
}

/**
 * Holt eine kurzlebige, einmal verwendbare Challenge-Nonce vom Server (589e).
 * Sie wird bei der Schlüssel-Erzeugung in die Attestation eingebacken; der Server
 * verbraucht sie bei der Voll-Chain-Verifikation → Replay-Schutz. Fällt der Server
 * aus, wird auf eine lokale Zufalls-Challenge zurückgegriffen: der Schlüssel
 * entsteht trotzdem (das Gerät bleibt nutzbar), die Attestation gilt dann aber
 * serverseitig als nicht verifiziert (unbekannte Challenge).
 */
async function fetchAttestationChallenge(): Promise<Uint8Array> {
  try {
    // 2942: bounded — on a hanging network the first start would otherwise wait
    // forever; the local fallback challenge below takes over after 10 s.
    const resp = await fetch('/attestation/challenge', { method: 'POST', signal: AbortSignal.timeout(10_000) });
    if (resp.ok) {
      const data = await resp.json();
      if (typeof data?.challenge === 'string' && data.challenge.length > 0) {
        return base64UrlToBuffer(data.challenge);
      }
    }
  } catch {
    // Netzfehler → lokale Fallback-Challenge unten.
  }
  return crypto.getRandomValues(new Uint8Array(32));
}

/**
 * Legt einen ECDSA-P-256-Schlüssel im AndroidKeyStore an. Der private Schlüssel
 * verlässt die sichere Hardware niemals; der Caller bekommt den Public-Key als
 * JWK (für die Aregoland-ID-Ableitung) plus den Alias zurück.
 *
 * 589e: Vor der Schlüssel-Erzeugung wird eine Server-Challenge geholt und in die
 * Attestation eingebacken; zurück kommt die VOLLE Cert-Kette für die
 * serverseitige Voll-Chain-Verifikation gegen den Google-Root.
 */
export async function createAndroidKeystoreCredential(): Promise<AndroidKeystoreCredential> {
  if (!isAndroidKeystoreAvailable()) throw new Error("android_keystore_unavailable");
  const alias = `aregoland-identity-${randomHex(16)}`;
  const challenge = await fetchAttestationChallenge();
  const result = await nativeGenerateHardwareKey(alias, challenge);
  return {
    keystoreAlias: alias,
    publicKeyJwk: result.publicKeyJwk,
    attestationChain: result.attestationChain,
    securityLevel: result.securityLevel,
    unlockedDeviceRequired: result.unlockedDeviceRequired,
  };
}

async function signWithAndroidKeystore(alias: string, data: string): Promise<string> {
  return await nativeSignWithHardwareKey(alias, new TextEncoder().encode(data));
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
