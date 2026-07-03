/**
 * Aregoland — Wolke-E2E-Krypto (Aufgabe 1222c, Card 10.x Phase 1)
 *
 * Pro-Datei-AES-GCM-256-Schlüssel, gewrappt mit dem nutzer-eigenen Cloud-
 * Master-Key. Der Master-Key lebt als NICHT-extrahierbarer CryptoKey in
 * IndexedDB (`aregoland-cloud-master-key`) — einmal random generiert, danach
 * stabil, per Gerät. Skripte (auch XSS) können ihn benutzen, aber seine
 * Rohbytes nicht auslesen. Alt-Bestände aus dem früheren localStorage-Pfad
 * `aregoland.cloud.masterKey.v1.<deviceId>` werden beim ersten Zugriff
 * importiert und dort gelöscht (660j-Härtung).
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
import { ensureAccountSecret } from '@/app/auth/account-secret';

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

const MASTER_KEY_USAGES: KeyUsage[] = ['wrapKey', 'unwrapKey', 'encrypt', 'decrypt'];

// ── 660j: Master-Key-Ablage in IndexedDB (non-extractable) ────────────────────
// Früher lagen die Rohbytes Base64 im localStorage — bei Gerätezugriff/XSS
// direkt auslesbar. Jetzt liegt der Key als non-extractable CryptoKey in
// IndexedDB: benutzen ja, Rohbytes exportieren nein. Der Key ist per-Gerät
// und wird nirgends gesynct oder exportiert, non-extractable kostet nichts.
const MK_DB_NAME = 'aregoland-cloud-master-key';
const MK_DB_VERSION = 1;
const MK_STORE = 'keys';

function openMasterKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(MK_DB_NAME, MK_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(MK_STORE)) db.createObjectStore(MK_STORE);
    };
    req.onsuccess = () => {
      // Wird die DB gelöscht (Konto-Reset), Connection sofort freigeben —
      // sonst blockiert deleteDatabase, bis die Seite entladen wird.
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
  });
}

function idbGetMasterKey(db: IDBDatabase, deviceId: string): Promise<CryptoKey | null> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(MK_STORE, 'readonly').objectStore(MK_STORE).get(deviceId);
    req.onsuccess = () => resolve((req.result as CryptoKey | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

/** Legt `candidate` ab, außer es liegt schon ein Key — dann gewinnt der
 *  vorhandene (get→put in EINER readwrite-Transaktion, damit zwei parallele
 *  Erst-Zugriffe nie mit verschiedenen Master-Keys wrappen). */
function idbPutMasterKeyIfAbsent(db: IDBDatabase, deviceId: string, candidate: CryptoKey): Promise<CryptoKey> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MK_STORE, 'readwrite');
    const store = tx.objectStore(MK_STORE);
    let winner = candidate;
    const getReq = store.get(deviceId);
    getReq.onsuccess = () => {
      if (getReq.result) winner = getReq.result as CryptoKey;
      else store.put(candidate, deviceId);
    };
    tx.oncomplete = () => resolve(winner);
    tx.onerror = () => reject(tx.error);
  });
}

const masterKeyPromises = new Map<string, Promise<CryptoKey>>();

async function loadMasterKey(deviceId: string): Promise<CryptoKey> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  const cached = masterKeyPromises.get(deviceId);
  if (cached) return cached;
  const promise = (async () => {
    if (typeof indexedDB === 'undefined') throw new Error('cloud_crypto_indexeddb_unavailable');
    const db = await openMasterKeyDb();
    try {
      const legacyPath = masterKeyStorageKey(deviceId);
      const legacy = localStorage.getItem(legacyPath);
      const existing = await idbGetMasterKey(db, deviceId);
      if (existing) {
        // Nachräumung: liegt trotz IDB-Key noch ein Legacy-Rest im localStorage
        // (Crash zwischen Migration und removeItem), jetzt entfernen.
        if (legacy) localStorage.removeItem(legacyPath);
        return existing;
      }
      // Migration: Alt-Bestand aus localStorage non-extractable importieren;
      // sonst frischen non-extractable Key erzeugen.
      const candidate = legacy
        ? await crypto.subtle.importKey('raw', b64Decode(legacy) as BufferSource, KEY_ALGO, false, MASTER_KEY_USAGES)
        : await crypto.subtle.generateKey(KEY_ALGO, false, MASTER_KEY_USAGES);
      const winner = await idbPutMasterKeyIfAbsent(db, deviceId, candidate);
      // Erst löschen, wenn der Key sicher in IndexedDB liegt.
      if (legacy) localStorage.removeItem(legacyPath);
      return winner;
    } finally {
      // Connection nicht offen halten — der CryptoKey lebt im Promise-Cache,
      // und eine dauerhaft offene Connection würde deleteDatabase blockieren.
      db.close();
    }
  })();
  // Fehlschlag nicht dauerhaft cachen — nächster Aufruf versucht es erneut.
  promise.catch(() => masterKeyPromises.delete(deviceId));
  masterKeyPromises.set(deviceId, promise);
  return promise;
}

/**
 * Vernichtet den Cloud-Master-Key dieses Geräts vollständig (Konto-Reset /
 * „Lokal löschen"). Explizit und awaited, weil die generischen Wipe-Pfade
 * über `indexedDB.databases()` gehen — das ist nicht auf allen Plattformen
 * verfügbar und wird teils nicht abgewartet. Räumt auch Legacy-Reste im
 * localStorage mit ab. Best-effort: wirft nie.
 */
export async function wipeCloudMasterKey(): Promise<void> {
  masterKeyPromises.clear();
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith('aregoland.cloud.masterKey.v1.')) localStorage.removeItem(k);
    }
  } catch { /* best-effort */ }
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(MK_DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      // onblocked sollte dank onversionchange-close nicht eintreten; falls
      // doch, nicht ewig hängen — der Wipe-Aufrufer lädt ohnehin neu.
      req.onblocked = () => resolve();
    } catch { resolve(); }
  });
}

// ── 486a: Cloud-Geräteabgleich — geräte-übergreifender Backup-Schlüssel ───────
//
// Anders als der Per-Gerät-Master-Key oben wird DIESER Schlüssel auf JEDEM
// verknüpften Gerät aus dem KONTO-GEHEIMNIS abgeleitet (account-secret.ts;
// HKDF, eigenes Salt) — er ist damit auf allen eigenen Geräten identisch, OHNE
// je in die Cloud, zum Anbieter oder zu uns zu gelangen. Nur damit können sich
// die eigenen Geräte über die Cloud-Sicherung gegenseitig lesen (der Per-Gerät-
// Master-Key kann das nicht). Reichweite: ausschließlich die eigenen Geräte —
// das Geheimnis reist nur über die E2E-Geräte-Kopplung (device-pairing.ts).
// Dieselbe HKDF-Linie wie der P2P-Geräteabgleich (`device-sync.ts`), nur mit
// eigenem Salt, damit Sync-Key und Backup-Key getrennt bleiben.
//
// 662: Früher war der Eingang der eudi_hash — den kennt der Server aber im
// Klartext (/eudi/register, dauerhafter Konto-Anker) und hätte diesen Schlüssel
// jederzeit nachrechnen können (660-Audit). Der eudi_hash gate't hier nur noch
// die Verfügbarkeit (Sicherung setzt ein verankertes Konto voraus), fließt aber
// nicht mehr ins Schlüsselmaterial ein.
const HKDF_INFO = 'v1';
const HKDF_SALT_BACKUP = 'aregoland-cloud-backup-key';
const NAME_PREFIX_BK1 = 'enc:bk1:';

let backupKeyPromise: Promise<CryptoKey> | null = null;
let backupKeySecret: string | null = null;

export function isCloudBackupKeyAvailable(): boolean {
  return !!getEudiHash();
}

async function loadBackupKey(): Promise<CryptoKey> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  if (!getEudiHash()) throw new Error('cloud_backup_no_eudi');
  const secret = ensureAccountSecret();
  // Cache invalidieren, falls das Geheimnis wechselte (Profilwechsel / Kopplung).
  if (backupKeyPromise && backupKeySecret === secret) return backupKeyPromise;
  backupKeySecret = secret;
  backupKeyPromise = (async () => {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveBits']);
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
  try {
    return await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  } catch {
    // 662: REIN LESENDER Übergangs-Fallback. Bestands-Pakete in der Cloud wurden
    // noch mit dem alten eudi_hash-Schlüssel geschrieben; bis der nächste
    // Sicherungs-Lauf sie mit dem Konto-Geheimnis neu verschlüsselt hochlädt
    // (der Geheimnis-Wechsel verwirft den Upload-Zustand, account-secret.ts),
    // bleiben sie hierüber wiederherstellbar. Geschrieben wird NIE mit dem
    // Legacy-Schlüssel.
    const legacy = await loadLegacyEudiBackupKey();
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, legacy, cipher);
  }
}

/**
 * 486a: Datei-/Ordner-Namen im Backup-Bereich wurden früher mit dem
 * geräte-übergreifenden Backup-Schlüssel verschlüsselt (Präfix `enc:bk1:`).
 * Seit der Umstellung auf sichtbare Klartext-Pfade (2.6.10) werden KEINE
 * neuen `enc:bk1:`-Namen mehr erzeugt — die Encrypt-Seite (`encryptBackupName`)
 * ist entfernt (585y, toter Export). `isBackupName`/`decryptBackupName` bleiben
 * rein lesend für die Rückwärtskompatibilität mit alten `enc:bk1:`-Pfaden:
 * jedes eigene Gerät kann sie entschlüsseln, der Anbieter sieht nur Ciphertext.
 */
export function isBackupName(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(NAME_PREFIX_BK1);
}

/**
 * 662: REIN LESENDER Legacy-Schlüssel für Alt-`enc:bk1:`-Namen. Die stammen alle
 * aus der Zeit VOR dem Konto-Geheimnis und wurden mit dem damaligen, aus dem
 * eudi_hash abgeleiteten Schlüssel geschrieben — nur so bleiben sie lesbar.
 * Es wird NICHTS Neues damit verschlüsselt (die Encrypt-Seite ist seit 585y weg);
 * für neue Daten gilt ausschließlich das Konto-Geheimnis (loadBackupKey).
 */
async function loadLegacyEudiBackupKey(): Promise<CryptoKey> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  const eudi = getEudiHash();
  if (!eudi) throw new Error('cloud_backup_no_eudi');
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(eudi), 'HKDF', false, ['deriveBits']);
  const keyBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_BACKUP), info: enc.encode(HKDF_INFO) },
    baseKey, 256,
  );
  return crypto.subtle.importKey('raw', keyBits, KEY_ALGO, false, ['decrypt']);
}

async function decryptBackupName(stored: string): Promise<string> {
  const key = await loadLegacyEudiBackupKey();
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
