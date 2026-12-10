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
 *
 * Since 3835k (card 10) the formats are the core's (`core/src/formats/
 * nest.rs`, through the cards module's byte face `wasm_cloud.rs`): the
 * material, the nonces, where a wire body splits and what may be opened; the
 * control messages are sealed there too. The bulk AES-GCM of pieces and mesh
 * chunks stays WebCrypto's on those parameters (CEO 3835w: the core's
 * software AES is ~30× slower in WebAssembly). `cloud-nest-bulk.json` holds
 * the two paths byte-identical. The key is held as its 32 raw bytes (it was a
 * non-extractable CryptoKey): it comes from the account secret, which this
 * device already holds in the clear, so nothing new is exposed. Every
 * function waits for the cards module (they are async).
 */

import { cardsWasm } from "@/app/lib/core/app-core";

export interface NestByteMaterial {
  channelId: string;
  /** AES-256-GCM key, 32 raw bytes — handed only to the core. */
  key: Uint8Array;
  /** base64url — Bearer-Token fürs Nest-Speicher-Gerät (Konto-Nachweis). */
  authToken: string;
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
  const m = JSON.parse((await cardsWasm()).nest_material(eudiHash, accountSecret)) as { channelId: string; key: string; authToken: string };
  return { channelId: m.channelId, key: base64ToBytes(m.key), authToken: m.authToken };
}

/**
 * 4307g: what a Nest gets of the account — the byte key and the token, never
 * the account secret (card 10.64: whoever hosts a Nest must not derive the
 * keys its content is sealed with). The pairing anchor and the rotation
 * hand-over v2 carry them as `nest_key` (base64 of the 32 key bytes) and
 * `nest_auth` (the token text); `materialFromWire` in
 * `daemon/nest/nest-byte-crypto.js` reads them.
 */
export async function nestMaterialWire(eudiHash: string, accountSecret: string): Promise<{ nest_key: string; nest_auth: string }> {
  const m = await deriveNestByteMaterial(eudiHash, accountSecret);
  return { nest_key: bytesToBase64(m.key), nest_auth: m.authToken };
}

/** The WebCrypto key of a material's raw key (the bulk seals), made once. */
const aesKeys = new WeakMap<Uint8Array, Promise<CryptoKey>>();
function aesKey(key: Uint8Array): Promise<CryptoKey> {
  let k = aesKeys.get(key);
  if (!k) {
    k = crypto.subtle.importKey("raw", key as BufferSource, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    aesKeys.set(key, k);
  }
  return k;
}

/** SHA-256-Fingerabdruck (hex) eines Byte-Inhalts — der Dopplungs-/Lösch-Schlüssel (WebCrypto, bulk). */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i++) hex += view[i].toString(16).padStart(2, "0");
  return hex;
}

/** Verschlüsselt einen UTF-8-String (Steuer-Nachricht, klein — im Kern) → `{ iv, ct }` (base64). */
export async function encryptString(key: Uint8Array, plaintext: string): Promise<{ iv: string; ct: string }> {
  return JSON.parse((await cardsWasm()).nest_seal_bytes(key, new TextEncoder().encode(plaintext))) as { iv: string; ct: string };
}

/** Entschlüsselt `{ iv, ct }` → UTF-8-String, oder `null` bei Fehler. */
export async function decryptString(key: Uint8Array, ivB64: string, ctB64: string): Promise<string | null> {
  if (typeof ivB64 !== "string" || typeof ctB64 !== "string") return null;
  const plain = (await cardsWasm()).nest_open_bytes(key, ivB64, ctB64);
  return plain === undefined ? null : new TextDecoder().decode(plain);
}

/** Verschlüsselt rohe Bytes (ein Mesh-Stück) → base64-`{ iv, ct }`: Nonce vom Kern, AES-GCM von WebCrypto. */
export async function encryptBytes(key: Uint8Array, bytes: Uint8Array): Promise<{ iv: string; ct: string }> {
  const iv = (await cardsWasm()).nest_iv();
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, await aesKey(key), bytes as BufferSource);
  return { iv: bytesToBase64(iv), ct: bytesToBase64(new Uint8Array(cipher)) };
}

/** Entschlüsselt base64-`{ iv, ct }` → rohe Bytes, oder `null` (was der Kern nicht öffnet, öffnet auch dieser Weg nicht). */
export async function decryptBytes(key: Uint8Array, ivB64: string, ctB64: string): Promise<Uint8Array | null> {
  try {
    const iv = base64ToBytes(ivB64);
    const ct = base64ToBytes(ctB64);
    if (!(await cardsWasm()).nest_sealed_ok(iv.length, ct.length)) return null;
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, await aesKey(key), ct as BufferSource);
    return new Uint8Array(plain);
  } catch {
    return null;
  }
}

/** 6116ba: what {@link sealPiece} adds to a body — iv (12) and tag (16). */
export const PIECE_SEAL_BYTES = 28;

/** Ein Stück, ein Kopf oder ein ganzer Körper, wie er zum Nest geht: iv ‖ Chiffrat ‖ Tag. */
export async function sealPiece(key: Uint8Array, plain: Uint8Array): Promise<Uint8Array> {
  const iv = (await cardsWasm()).nest_iv();
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, await aesKey(key), plain as BufferSource);
  const out = new Uint8Array(iv.length + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), iv.length);
  return out;
}

/** Öffnet ein Stück vom Draht; `null`, wenn der Kern es nicht öffnen ließe oder es sich nicht öffnet. */
export async function openPiece(key: Uint8Array, wire: Uint8Array): Promise<Uint8Array | null> {
  const at = (await cardsWasm()).nest_piece_split(wire.length);
  if (at < 0) return null;
  try {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: wire.subarray(0, at) as BufferSource }, await aesKey(key), wire.subarray(at) as BufferSource,
    ));
  } catch {
    return null;
  }
}

export { bytesToBase64, base64ToBytes };
