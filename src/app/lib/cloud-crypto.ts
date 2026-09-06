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
import { appStorageDelete, appStorageGet, appStorageList, appStoragePut, isAppStorageAvailable } from '@/app/lib/native/app-storage';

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

// ── Wiederherstellbarer Master-Key (v2) — Speicher-Umbau ──────────────────────
//
// Der frühere v1-Master-Key wurde non-extractable ERZEUGT (660j) und ist damit
// prinzipbedingt nicht sicherbar: räumt das System den Browser-Speicher (oder
// wechselt je der Origin), sind alle WCv1-Dateien dieses Geräts dauerhaft
// unlesbar. Die Datei-Header in der Cloud umzubetten (Per-File-Keys neu
// wrappen) hieße, JEDE Datei komplett neu hochzuladen — der wrapped Key steckt
// im Blob selbst. Stattdessen wird der Master-Key selbst wiederherstellbar:
//
//   * v2-Schlüssel entstehen aus 32 Rohbytes; BENUTZT wird weiterhin nur ein
//     non-extractable Import davon (660j-Linie bleibt für die Nutzung).
//   * Die Rohbytes liegen — AES-GCM-verschlossen unter einem aus dem
//     KONTO-GEHEIMNIS abgeleiteten Wrap-Schlüssel (eigenes HKDF-Salt, Muster
//     486a-Backup-Key) — als Kopie in der app-privaten Datei-Ablage
//     (`ck/master-<deviceId>`; nur in der Hülle, Browser unverändert).
//   * Fehlt der IDB-Key (Räumung), stellt die Kopie ihn wieder her.
//
// Vertrauens-Einordnung (bewusst): Die Kopie hängt am Konto-Geheimnis — auf
// demselben Niveau wie der 486a-Backup-Schlüssel, der bereits die kompletten
// Sicherungs-Snapshots schützt. Wer Konto-Geheimnis UND native Ablage lesen
// kann, kann die Rohbytes rekonstruieren — derselbe Angreifer liest heute
// schon die ganze Cloud-Sicherung.
//
// Bestands-Geräte: ihr v1-Key ist non-extractable und KANN nicht kopiert
// werden. Beim ersten Zugriff wird ROTIERT: Neues verschlüsselt mit v2, v1
// bleibt reiner Lese-Fallback (decryptDownload probiert beide). Vor der
// Rotation Hochgeladenes bleibt lesbar wie bisher, ist aber (wie heute) nach
// einer Räumung nicht wiederherstellbar — erst ab der Rotation Hochgeladenes
// ist gedeckt. Wechselt das Konto-Geheimnis (Kopplung in anderes Konto), ist
// die alte Kopie nicht mehr öffenbar — dann greift sie schlicht nicht.
const HKDF_SALT_MASTER_WRAP = 'aregoland-cloud-masterkey-wrap';
const MK_V2_SUFFIX = '::v2';

function masterCopyFile(deviceId: string): string {
  return `ck/master-${deviceId}`;
}

async function loadMasterWrapKey(): Promise<CryptoKey> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  const secret = ensureAccountSecret();
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveBits']);
  const keyBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_MASTER_WRAP), info: enc.encode(HKDF_INFO) },
    baseKey, 256,
  );
  return crypto.subtle.importKey('raw', keyBits, KEY_ALGO, false, ['encrypt', 'decrypt']);
}

/** Rohbytes als verschlossene Kopie in die native Ablage legen (Hülle; Browser No-Op). */
async function writeMasterCopy(deviceId: string, raw: Uint8Array): Promise<void> {
  if (!isAppStorageAvailable()) return;
  try {
    const wrapKey = await loadMasterWrapKey();
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, raw as BufferSource));
    const out = new Uint8Array(IV_BYTES + ct.length);
    out.set(iv, 0);
    out.set(ct, IV_BYTES);
    await appStoragePut(masterCopyFile(deviceId), out);
  } catch {
    // Die Kopie ist Zusatzschutz — ihr Scheitern darf die Wolke nie blockieren.
  }
}

/** Kopie öffnen; `null` bei fehlend/beschädigt/anderem Konto-Geheimnis. */
async function readMasterCopy(deviceId: string): Promise<Uint8Array | null> {
  if (!isAppStorageAvailable()) return null;
  try {
    const data = await appStorageGet(masterCopyFile(deviceId));
    if (!data || data.length < IV_BYTES + 32 + 16) return null;
    const wrapKey = await loadMasterWrapKey();
    const iv = data.subarray(0, IV_BYTES) as BufferSource;
    const ct = data.subarray(IV_BYTES) as BufferSource;
    const raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrapKey, ct));
    return raw.length === 32 ? raw : null;
  } catch {
    return null;
  }
}

function importMasterRaw(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw as BufferSource, KEY_ALGO, false, MASTER_KEY_USAGES);
}

interface MasterKeySet {
  /** Verschlüsselt Neues; entschlüsselt alles seit der v2-Umstellung. */
  current: CryptoKey;
  /** Alt-v1 (non-extractable, unrotierbar) — reiner Lese-Fallback, sonst null. */
  legacy: CryptoKey | null;
}

const masterKeyPromises = new Map<string, Promise<MasterKeySet>>();

async function loadMasterKeys(deviceId: string): Promise<MasterKeySet> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  const cached = masterKeyPromises.get(deviceId);
  if (cached) return cached;
  const promise = (async (): Promise<MasterKeySet> => {
    if (typeof indexedDB === 'undefined') throw new Error('cloud_crypto_indexeddb_unavailable');
    const db = await openMasterKeyDb();
    try {
      const legacyPath = masterKeyStorageKey(deviceId);
      const legacyLs = localStorage.getItem(legacyPath);
      const v2 = await idbGetMasterKey(db, deviceId + MK_V2_SUFFIX);
      const v1 = await idbGetMasterKey(db, deviceId);
      if (v2) {
        if (legacyLs) localStorage.removeItem(legacyPath);
        return { current: v2, legacy: v1 };
      }

      // Rohbytes beschaffen — Reihenfolge: (1) Alt-Bestand aus localStorage
      // (prä-660j, Rohbytes vorhanden), (2) verschlossene Kopie aus der
      // nativen Ablage (Rückholung nach Räumung), (3) frisch würfeln — auch
      // auf Bestands-Geräten mit non-extractable v1 (DAS ist die Rotation:
      // v1 lässt sich nicht kopieren, also verschlüsselt Neues ab jetzt v2).
      let raw = legacyLs ? b64Decode(legacyLs) : null;
      if (!raw || raw.length !== 32) raw = await readMasterCopy(deviceId);
      if (!raw) raw = crypto.getRandomValues(new Uint8Array(32));

      const candidate = await importMasterRaw(raw);
      const winner = await idbPutMasterKeyIfAbsent(db, deviceId + MK_V2_SUFFIX, candidate);
      // Nur der Gewinner legt SEINE Rohbytes als Kopie ab — der Verlierer
      // eines Tab-Rennens kennt die Bytes des Gewinners nicht (Objekt-Identität
      // entscheidet; der Gewinner-Tab schreibt seine eigene Kopie).
      if (winner === candidate) await writeMasterCopy(deviceId, raw);
      // Erst löschen, wenn der Key sicher in IndexedDB liegt.
      if (legacyLs) localStorage.removeItem(legacyPath);
      return { current: winner, legacy: v1 };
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
  // Verschlossene Master-Key-Kopien in der nativen Ablage mitvernichten —
  // sonst stellte die v2-Rückholung den Schlüssel des gelöschten Kontos wieder
  // her. Browser/PWA: No-Op.
  if (isAppStorageAvailable()) {
    try {
      for (const file of await appStorageList('ck')) {
        try { await appStorageDelete(file); } catch { /* Einzel-Leiche */ }
      }
    } catch { /* best-effort */ }
  }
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

/**
 * Ende des 662-Übergangs (1629b). Der eudi_hash-Schlüssel unten ist aus dem
 * eudi_hash ableitbar, und den kennt der Server im Klartext (`user_auth.eudi_hash`)
 * — ebenso jedes einmal verknüpfte, später entfernte Gerät (`device-revocation.ts`
 * löscht bewusst nichts). Wer damit ein Paket verschlüsselt, konnte es bis hierher
 * jedem eigenen Gerät unterschieben; die Geheimnis-Ablösung nach dem Entfernen
 * (685) griff daran vorbei, weil sie nur das LESEN abschneidet.
 *
 * Der Übergang hatte keinen Ausgang: der Rückfall war unbedingt und lief seit 662.
 * Er trägt genau EINE ehrliche Sache — Bestands-Pakete, die VOR 662 hochgeladen und
 * seitdem nie neu geschrieben wurden. Dass ein Objekt vor 662 hochgeladen wurde,
 * sagt allein der Anbieter (`LastModified` aus dem Cloud-Listing); den Wert setzt
 * er beim Ablegen selbst, ein Schreiber kann ihn nicht in die Vergangenheit legen.
 * Genau daran hängt der Rückfall jetzt.
 *
 * 662 wurde am 03.07.2026 festgeschrieben (`a0411a54`, gemessen über
 * `git log -S loadLegacyEudiBackupKey`). Die Grenze liegt bewusst einen Monat
 * dahinter: ein zu weiter Rand kostet nichts (er reicht nur in die Vergangenheit,
 * die niemand mehr beschreiben kann), ein zu enger verlöre echte Alt-Pakete.
 */
const LEGACY_EUDI_CUTOFF_MS = Date.parse('2026-08-01T00:00:00.000Z');

/**
 * Darf für ein Objekt mit diesem ANBIETER-Zeitstempel noch der 662-Übergangs-
 * Schlüssel versucht werden? Nur der Zeitstempel aus dem Cloud-Listing taugt hier
 * — ein Zeitstempel aus einem Pfad oder aus einer P2P-Antwort ist vom Schreiber
 * gewählt und beantwortet die Frage nicht.
 */
export function isLegacyEudiWindow(providerLastModified: string | null | undefined): boolean {
  if (!providerLastModified) return false;
  const ms = Date.parse(providerLastModified);
  return Number.isFinite(ms) && ms < LEGACY_EUDI_CUTOFF_MS;
}

/**
 * `opts.allowLegacyEudiKey` öffnet den 662-Übergangs-Rückfall — NUR für Objekte,
 * die der Anbieter nachweislich vor der Grenze abgelegt hat (s.
 * {@link isLegacyEudiWindow}). Voreinstellung ist AUS: wer die Frage nicht
 * beantworten kann, bekommt den Rückfall nicht.
 */
export async function decryptBackupBlob(
  blob: Blob,
  opts: { allowLegacyEudiKey?: boolean } = {},
): Promise<ArrayBuffer> {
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
    // 662/1629b: REIN LESENDER Übergangs-Fallback, und nur noch innerhalb des
    // Übergangs-Fensters. Geschrieben wird NIE mit dem Legacy-Schlüssel.
    if (!opts.allowLegacyEudiKey) throw new Error('cloud_backup_decrypt_failed');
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
  const masterKey = (await loadMasterKeys(deviceId)).current;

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
  const keys = await loadMasterKeys(deviceId);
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

  // Erst der aktuelle (v2-)Schlüssel; Bestands-Blobs von vor der Rotation
  // öffnet der v1-Lese-Fallback. Ein falscher Schlüssel scheitert am GCM-Tag
  // des Key-Wraps — sauber unterscheidbar, kein stiller Datenmüll.
  const unwrapWith = async (masterKey: CryptoKey) => {
    const fileKey = await crypto.subtle.unwrapKey(
      'raw', wrapped, masterKey, { name: 'AES-GCM', iv: iv1 },
      KEY_ALGO, false, ['encrypt', 'decrypt'],
    );
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv2 }, fileKey, ciphertext);
  };
  try {
    return await unwrapWith(keys.current);
  } catch (err) {
    if (!keys.legacy) throw err;
    return unwrapWith(keys.legacy);
  }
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
  const masterKey = (await loadMasterKeys(deviceId)).current;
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
  const keys = await loadMasterKeys(deviceId);
  const raw = b64Decode(stored.slice(prefix.length));
  if (raw.length < IV_BYTES + 16) throw new Error('cloud_crypto_blob_too_small');
  const iv = raw.slice(0, IV_BYTES);
  const ct = raw.slice(IV_BYTES);
  // Wie decryptDownload: erst v2, Bestands-Namen von vor der Rotation öffnet v1.
  try {
    const ptBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, keys.current, ct);
    return new TextDecoder().decode(ptBuf);
  } catch (err) {
    if (!keys.legacy) throw err;
    const ptBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, keys.legacy, ct);
    return new TextDecoder().decode(ptBuf);
  }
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
