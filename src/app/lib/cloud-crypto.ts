/**
 * Aregoland — Wolke-E2E-Krypto (Aufgabe 1222c, Card 10.x Phase 1)
 *
 * Pro-Datei-AES-GCM-256-Schlüssel, gewrappt mit dem nutzer-eigenen Cloud-
 * Master-Key. Der Master-Key lebt in localStorage unter dem Pfad
 * `aregoland.cloud.masterKey.v1.<deviceId>` — einmal random generiert,
 * danach stabil. Phase 2 wird ihn über die linked-devices-Sync verteilen;
 * Phase 1 hat ihn nur auf dem aktuellen Gerät.
 *
 * libsignal wird hier bewusst NICHT wiederverwendet: das Signal-Protokoll
 * ist Session- und Ratchet-basiert für 1:1- und Gruppen-Chats. Datei-
 * Verschlüsselung hat andere Anforderungen (kein Forward-Secrecy nötig pro
 * Datei, dafür random access). Per-File-Key + Master-Key-Wrap ist das
 * Standard-Pattern für Cloud-E2E (Cryptomator, AWS KMS, GCP CMK).
 *
 * Blob-Layout (Magic `WCv1`):
 *   0..3     "WCv1"                  Magic
 *   4..15    IV1   (12 Byte)          IV für AES-GCM-Wrap des File-Keys
 *   16..17   wrappedLen (uint16 BE)   Länge des gewrappten File-Keys
 *   18..N    wrapped (= 48 Byte)      Gewrappter File-Key (32 Byte + 16 Tag)
 *   N..N+11  IV2   (12 Byte)          IV für AES-GCM-Inhalt
 *   N+12..   ciphertext + 16 Tag      Verschlüsselter Datei-Inhalt
 *
 * Der Magic-Header schützt vor zwei Verwechslungs-Fällen: (a) versehentliches
 * Hochladen von Klartext (Header fehlt → Download-Verifizierung schlägt fehl)
 * und (b) Format-Upgrades — `WCv2` würde ein neues Layout signalisieren ohne
 * Server-Schema-Migration.
 */

import { getEudiHash } from '@/app/auth/identity';

const KEY_ALGO = { name: 'AES-GCM', length: 256 } as const;
const MAGIC = new Uint8Array([0x57, 0x43, 0x76, 0x31]); // "WCv1"
const BACKUP_MAGIC = new Uint8Array([0x42, 0x4b, 0x76, 0x31]); // "BKv1" (486a Cloud-Abgleich)
const IV_BYTES = 12;
const WRAPPED_LEN_BYTES = 2;
const HEADER_LEN = MAGIC.length + IV_BYTES + WRAPPED_LEN_BYTES;

function masterKeyStorageKey(deviceId: string): string {
  return `aregoland.cloud.masterKey.v1.${deviceId}`;
}

function b64Encode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function b64Decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function loadMasterKey(deviceId: string): Promise<CryptoKey> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  const path = masterKeyStorageKey(deviceId);
  const existing = localStorage.getItem(path);
  if (existing) {
    const raw = b64Decode(existing);
    return crypto.subtle.importKey('raw', raw as BufferSource, KEY_ALGO, false, ['wrapKey', 'unwrapKey', 'encrypt', 'decrypt']);
  }
  const raw = crypto.getRandomValues(new Uint8Array(32));
  localStorage.setItem(path, b64Encode(raw));
  return crypto.subtle.importKey('raw', raw, KEY_ALGO, false, ['wrapKey', 'unwrapKey', 'encrypt', 'decrypt']);
}

// ── 486a: Cloud-Geräteabgleich — geräte-übergreifender Backup-Schlüssel ───────
//
// Anders als der Per-Gerät-Master-Key oben wird DIESER Schlüssel auf JEDEM
// verknüpften Gerät aus dem EUDI-Hash abgeleitet (HKDF, eigenes Salt) — er ist
// damit auf allen eigenen Geräten identisch, OHNE je in die Cloud, zum Anbieter
// oder zu uns zu gelangen. Nur damit können sich die eigenen Geräte über die
// Cloud-Sicherung gegenseitig lesen (der Per-Gerät-Master-Key kann das nicht).
// Reichweite: ausschließlich die eigenen Geräte; ein Kontakt hat den EUDI-Hash
// nicht. Dieselbe HKDF-Linie wie der P2P-Geräteabgleich (`device-sync.ts`),
// nur mit eigenem Salt, damit Sync-Key und Backup-Key getrennt bleiben.
const HKDF_INFO = 'v1';
const HKDF_SALT_BACKUP = 'aregoland-cloud-backup-key';
const NAME_PREFIX_BK1 = 'enc:bk1:';

let backupKeyPromise: Promise<CryptoKey> | null = null;
let backupKeyEudi: string | null = null;

export function isCloudBackupKeyAvailable(): boolean {
  return !!getEudiHash();
}

async function loadBackupKey(): Promise<CryptoKey> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  const eudi = getEudiHash();
  if (!eudi) throw new Error('cloud_backup_no_eudi');
  // Cache invalidieren, falls sich der EUDI-Hash gewechselt hat (Profilwechsel).
  if (backupKeyPromise && backupKeyEudi === eudi) return backupKeyPromise;
  backupKeyEudi = eudi;
  backupKeyPromise = (async () => {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(eudi), 'HKDF', false, ['deriveBits']);
    const keyBits = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_BACKUP), info: enc.encode(HKDF_INFO) },
      baseKey, 256,
    );
    return crypto.subtle.importKey('raw', keyBits, KEY_ALGO, false, ['encrypt', 'decrypt']);
  })();
  return backupKeyPromise;
}

/**
 * 486a: Verschlüsselt einen Backup-Payload (z.B. ein Domänen-Snapshot als JSON)
 * mit dem geräte-übergreifenden Backup-Schlüssel. Layout: Magic `BKv1` (4) ||
 * IV (12) || ciphertext+GCM-Tag. Kein Per-Datei-Key-Wrap — ein einziger
 * abgeleiteter Schlüssel genügt, weil alle eigenen Geräte denselben kennen.
 */
export async function encryptBackupBlob(plaintext: ArrayBuffer): Promise<Blob> {
  const key = await loadBackupKey();
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  const cipher = new Uint8Array(cipherBuf);
  const out = new Uint8Array(BACKUP_MAGIC.length + IV_BYTES + cipher.length);
  out.set(BACKUP_MAGIC, 0);
  out.set(iv, BACKUP_MAGIC.length);
  out.set(cipher, BACKUP_MAGIC.length + IV_BYTES);
  return new Blob([out], { type: 'application/octet-stream' });
}

export async function decryptBackupBlob(blob: Blob): Promise<ArrayBuffer> {
  const key = await loadBackupKey();
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (buf.length < BACKUP_MAGIC.length + IV_BYTES + 16) throw new Error('cloud_backup_blob_too_small');
  for (let i = 0; i < BACKUP_MAGIC.length; i++) {
    if (buf[i] !== BACKUP_MAGIC[i]) throw new Error('cloud_backup_bad_magic');
  }
  const iv = buf.slice(BACKUP_MAGIC.length, BACKUP_MAGIC.length + IV_BYTES);
  const cipher = buf.slice(BACKUP_MAGIC.length + IV_BYTES);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
}

/**
 * 486a: Datei-/Ordner-Namen im Backup-Bereich mit dem geräte-übergreifenden
 * Backup-Schlüssel verschlüsseln (Präfix `enc:bk1:`). Anders als `enc:wn1:`
 * (Per-Gerät) kann JEDES eigene Gerät diese Namen lesen — so sieht der Nutzer
 * auf allen Geräten dieselbe sichtbare Ordner-/Datei-Struktur, während der
 * Anbieter weiterhin nur Ciphertext sieht.
 */
export function isBackupName(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(NAME_PREFIX_BK1);
}

export async function encryptBackupName(name: string): Promise<string> {
  const key = await loadBackupKey();
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ctBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, new TextEncoder().encode(name) as BufferSource,
  );
  const ct = new Uint8Array(ctBuf);
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return NAME_PREFIX_BK1 + b64Encode(out);
}

async function decryptBackupName(stored: string): Promise<string> {
  const key = await loadBackupKey();
  const raw = b64Decode(stored.slice(NAME_PREFIX_BK1.length));
  if (raw.length < IV_BYTES + 16) throw new Error('cloud_backup_blob_too_small');
  const iv = raw.slice(0, IV_BYTES);
  const ct = raw.slice(IV_BYTES);
  const ptBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new TextDecoder().decode(ptBuf);
}

/**
 * Lädt ein File komplett in den Speicher, verschlüsselt, und gibt einen
 * Blob zurück, der direkt auf die signierte S3-URL ge-PUT-tet werden kann.
 *
 * Phase 1 streamt nicht (alles in RAM). Für 4K-Videos > 1 GB wird Phase 4
 * einen Chunk-Streaming-Modus ergänzen.
 */
export async function encryptForUpload(deviceId: string, plaintext: ArrayBuffer): Promise<Blob> {
  const masterKey = await loadMasterKey(deviceId);

  const fileKey = await crypto.subtle.generateKey(KEY_ALGO, true, ['encrypt', 'decrypt']);
  const iv1 = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const iv2 = crypto.getRandomValues(new Uint8Array(IV_BYTES));

  const wrappedBuf = await crypto.subtle.wrapKey('raw', fileKey, masterKey, { name: 'AES-GCM', iv: iv1 });
  const wrapped = new Uint8Array(wrappedBuf);
  if (wrapped.length > 0xffff) throw new Error('cloud_crypto_wrapped_key_too_large');

  const ciphertextBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv2 }, fileKey, plaintext);
  const ciphertext = new Uint8Array(ciphertextBuf);

  const out = new Uint8Array(HEADER_LEN + wrapped.length + IV_BYTES + ciphertext.length);
  let offset = 0;
  out.set(MAGIC, offset); offset += MAGIC.length;
  out.set(iv1, offset); offset += IV_BYTES;
  out[offset] = (wrapped.length >> 8) & 0xff;
  out[offset + 1] = wrapped.length & 0xff;
  offset += WRAPPED_LEN_BYTES;
  out.set(wrapped, offset); offset += wrapped.length;
  out.set(iv2, offset); offset += IV_BYTES;
  out.set(ciphertext, offset);

  return new Blob([out], { type: 'application/octet-stream' });
}

export async function decryptDownload(deviceId: string, blob: Blob): Promise<ArrayBuffer> {
  const masterKey = await loadMasterKey(deviceId);
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (buf.length < HEADER_LEN + IV_BYTES + 16) throw new Error('cloud_crypto_blob_too_small');
  for (let i = 0; i < MAGIC.length; i++) {
    if (buf[i] !== MAGIC[i]) throw new Error('cloud_crypto_bad_magic');
  }
  let offset = MAGIC.length;
  const iv1 = buf.slice(offset, offset + IV_BYTES); offset += IV_BYTES;
  const wrappedLen = (buf[offset] << 8) | buf[offset + 1]; offset += WRAPPED_LEN_BYTES;
  if (offset + wrappedLen + IV_BYTES + 16 > buf.length) throw new Error('cloud_crypto_bad_header');
  const wrapped = buf.slice(offset, offset + wrappedLen); offset += wrappedLen;
  const iv2 = buf.slice(offset, offset + IV_BYTES); offset += IV_BYTES;
  const ciphertext = buf.slice(offset);

  const fileKey = await crypto.subtle.unwrapKey(
    'raw', wrapped, masterKey, { name: 'AES-GCM', iv: iv1 },
    KEY_ALGO, false, ['encrypt', 'decrypt'],
  );
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv2 }, fileKey, ciphertext);
}

/**
 * Größe nach der Verschlüsselung schätzen. Der Server speichert nur die
 * verschlüsselte Größe — die UI zeigt die Klartext-Größe an den Upload-
 * Anzeigen, sonst sieht sie für den Nutzer komisch aus.
 */
export function plaintextSizeFromEncrypted(encryptedSize: number): number {
  return Math.max(0, encryptedSize - HEADER_LEN - 48 /* wrappedKey */ - IV_BYTES - 16 /* gcm tag */);
}

/**
 * 366e — Datei-/Ordner-Namen-Verschlüsselung (Grundsatz „Server sieht nur
 * Ciphertext"). Anders als der Datei-Inhalt brauchen Namen keinen Per-Item-
 * Key: sie werden klein und direkt mit dem Cloud-Master-Key (AES-GCM-256)
 * verschlüsselt. Ergebnis ist ein selbst-beschreibendes String-Feld mit
 * Präfix `enc:wn1:` (analog zur `enc:v1:`-Konvention der Provider-Configs),
 * sodass Alt-Klartext-Namen ohne Präfix beim Lesen weiter erkannt werden.
 *
 * Format: `<prefix>` + base64( IV(12) || ciphertext+GCM-Tag ).
 *
 * 366o — derselbe Mechanismus trägt jetzt auch die Lesezeichen-Adresse
 * (`external_url`), nur mit eigenem Präfix `enc:wu1:`. Der Server sieht damit
 * weder Datei-Namen noch die externe Adresse im Klartext.
 */
const NAME_PREFIX_WN1 = 'enc:wn1:';
const URL_PREFIX_WU1 = 'enc:wu1:';

async function encryptWithMaster(deviceId: string, prefix: string, plain: string): Promise<string> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  const masterKey = await loadMasterKey(deviceId);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ptBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, masterKey, new TextEncoder().encode(plain) as BufferSource,
  );
  const ct = new Uint8Array(ptBuf);
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return prefix + b64Encode(out);
}

async function decryptWithMaster(deviceId: string, prefix: string, stored: string): Promise<string> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  const masterKey = await loadMasterKey(deviceId);
  const raw = b64Decode(stored.slice(prefix.length));
  if (raw.length < IV_BYTES + 16) throw new Error('cloud_crypto_blob_too_small');
  const iv = raw.slice(0, IV_BYTES);
  const ct = raw.slice(IV_BYTES);
  const ptBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, masterKey, ct);
  return new TextDecoder().decode(ptBuf);
}

export function isEncryptedCloudName(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(NAME_PREFIX_WN1);
}

export function encryptCloudName(deviceId: string, name: string): Promise<string> {
  return encryptWithMaster(deviceId, NAME_PREFIX_WN1, name);
}

export async function decryptCloudName(deviceId: string, stored: string): Promise<string> {
  // 486a: Backup-Bereich-Namen (`enc:bk1:`) mit dem geräte-übergreifenden
  // Schlüssel lesen — funktioniert auf jedem eigenen Gerät, unabhängig vom
  // Per-Gerät-Master-Key.
  if (isBackupName(stored)) return decryptBackupName(stored);
  if (!isEncryptedCloudName(stored)) return stored; // Alt-Klartext ohne Präfix
  return decryptWithMaster(deviceId, NAME_PREFIX_WN1, stored);
}

// 366o — Lesezeichen-Adresse (`external_url`). Gleicher Master-Key, eigener
// Präfix. Alt-Lesezeichen ohne Präfix bleiben Klartext-lesbar.
export function isEncryptedCloudUrl(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(URL_PREFIX_WU1);
}

export function encryptCloudUrl(deviceId: string, url: string): Promise<string> {
  return encryptWithMaster(deviceId, URL_PREFIX_WU1, url);
}

export async function decryptCloudUrl(deviceId: string, stored: string): Promise<string> {
  if (!isEncryptedCloudUrl(stored)) return stored; // Alt-Klartext ohne Präfix
  return decryptWithMaster(deviceId, URL_PREFIX_WU1, stored);
}
