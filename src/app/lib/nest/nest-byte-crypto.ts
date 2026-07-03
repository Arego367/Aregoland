/**
 * Nest-Byte-Transport — Krypto-Material (Aufgabe 577h, Schicht 1).
 *
 * Der Byte-Transport (große Datei-Bytes Fotos/Videos/Dokumente, rein P2P) braucht
 * EIGENES Krypto-Material, getrennt vom Geräte-Sync (`device-sync.ts`):
 *  - `channelId` — leitet die Paar-Raum-IDs der zweiten Mesh-Instanz ab (eigener
 *    HKDF-Info, damit die Räume sich NICHT mit den Geräte-Sync-Räumen überlappen).
 *  - `key` — AES-GCM-256 zum E2E-Verschlüsseln der Byte-Stücke + Steuer-Nachrichten.
 *  - `authToken` — ein Bearer-Geheimnis, mit dem ein eigenes Gerät sich beim
 *    immer-an Nest-Speicher-Gerät (Daemon, 577c) als KONTO-Gerät ausweist. Der
 *    Daemon hält dasselbe Konto-Geheimnis (aus der Nest-Kopplung) und rechnet
 *    denselben Token nach (`daemon/nest/nest-byte-crypto.js`).
 *
 * 662: Zwei getrennte HKDF-Eingänge (wie `device-sync.ts` deriveSyncMaterial).
 * Die `channelId` (reiner Treffpunkt, server-sichtbar beim Signaling) kommt aus dem
 * eudi_hash — so finden sich die Geräte eines Kontos. `key` und `authToken` kommen
 * AUSSCHLIESSLICH aus dem Konto-Geheimnis (`account-secret.ts`), das der Server nie
 * sieht — der eudi_hash ist der öffentliche Server-Anker und taugt nicht als
 * Schlüssel-Seed (der Server könnte sonst Schlüssel + Bearer-Token nachrechnen).
 * Ans Nest-Speicher-Gerät kommt das Geheimnis über den E2E-Kopplungs-Anker
 * (`nest-pairing.ts`); Bestands-Nester ohne Geheimnis müssen einmal neu gekoppelt
 * werden.
 */

const HKDF_SALT_CHANNEL = "aregoland-nest-byte-channel";
const HKDF_SALT_KEY = "aregoland-nest-byte-key";
const HKDF_SALT_AUTH = "aregoland-nest-byte-auth";
const HKDF_INFO = "v1";

export interface NestByteMaterial {
  channelId: string;
  key: CryptoKey;
  /** base64url — Bearer-Token fürs Nest-Speicher-Gerät (Konto-Nachweis). */
  authToken: string;
}

function base64UrlNoPad(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Leitet das Byte-Transport-Material ab: channelId (Treffpunkt) aus dem eudi_hash,
 * AES-GCM-Schlüssel + Daemon-Auth-Token aus dem Konto-Geheimnis (662).
 */
export async function deriveNestByteMaterial(eudiHash: string, accountSecret: string): Promise<NestByteMaterial> {
  const enc = new TextEncoder();
  const channelBase = await crypto.subtle.importKey(
    "raw", enc.encode(eudiHash), "HKDF", false, ["deriveBits"],
  );
  const channelBits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(HKDF_SALT_CHANNEL), info: enc.encode(HKDF_INFO) },
    channelBase, 256,
  );
  const secretBase = await crypto.subtle.importKey(
    "raw", enc.encode(accountSecret), "HKDF", false, ["deriveBits"],
  );
  const keyBits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(HKDF_SALT_KEY), info: enc.encode(HKDF_INFO) },
    secretBase, 256,
  );
  const authBits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(HKDF_SALT_AUTH), info: enc.encode(HKDF_INFO) },
    secretBase, 256,
  );
  const channelId = base64UrlNoPad(new Uint8Array(channelBits)).slice(0, 32);
  const key = await crypto.subtle.importKey("raw", keyBits, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  const authToken = base64UrlNoPad(new Uint8Array(authBits));
  return { channelId, key, authToken };
}

/** SHA-256-Fingerabdruck (hex) eines Byte-Inhalts — der Dopplungs-/Lösch-Schlüssel. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i++) hex += view[i].toString(16).padStart(2, "0");
  return hex;
}

/** Verschlüsselt einen UTF-8-String (Steuer-Nachricht) → `{ iv, ct }` (base64). */
export async function encryptString(key: CryptoKey, plaintext: string): Promise<{ iv: string; ct: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext),
  );
  return { iv: bytesToBase64(iv), ct: bytesToBase64(new Uint8Array(cipher)) };
}

/** Entschlüsselt `{ iv, ct }` → UTF-8-String, oder `null` bei Fehler. */
export async function decryptString(key: CryptoKey, ivB64: string, ctB64: string): Promise<string | null> {
  try {
    const iv = base64ToBytes(ivB64);
    const ct = base64ToBytes(ctB64);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, ct as BufferSource);
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** Verschlüsselt rohe Bytes (ein Datei-Stück oder eine ganze Datei) → base64-`{ iv, ct }`. */
export async function encryptBytes(key: CryptoKey, bytes: Uint8Array): Promise<{ iv: string; ct: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes as BufferSource);
  return { iv: bytesToBase64(iv), ct: bytesToBase64(new Uint8Array(cipher)) };
}

/** Entschlüsselt base64-`{ iv, ct }` → rohe Bytes, oder `null` bei Fehler. */
export async function decryptBytes(key: CryptoKey, ivB64: string, ctB64: string): Promise<Uint8Array | null> {
  try {
    const iv = base64ToBytes(ivB64);
    const ct = base64ToBytes(ctB64);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, ct as BufferSource);
    return new Uint8Array(plain);
  } catch {
    return null;
  }
}

export { bytesToBase64, base64ToBytes };
