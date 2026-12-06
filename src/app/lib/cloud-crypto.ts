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
 *
 * 2949 — Blob-Layout `WCv2` (alles Neue; `WCv1` bleibt lesbar):
 *   "WCv2" | IV1 | lenD (uint16) | wrappedD | IV3 | lenA (uint16) | wrappedA | IV2 | ciphertext+Tag
 * Der File-Key ist ZWEIMAL gewrappt: (D) mit dem Master-Key DIESES Geräts wie
 * bisher, (A) mit einem aus dem KONTO-GEHEIMNIS abgeleiteten Schlüssel (HKDF,
 * eigenes Salt). WCv1 kannte nur (D) — der Master-Key ist je Gerät zufällig und
 * reist nirgends hin, während die Datei-Einträge zwischen den eigenen Geräten
 * synchronisiert werden: auf jedem anderen eigenen Gerät war eine WCv1-Datei
 * unlesbar (Audit 2949 H7). (A) öffnet sie auf jedem eigenen Gerät, das das
 * Geheimnis hat; nach einer Rotation (Geräte-Entfernung) auch mit dem Vorgänger
 * während der Lese-Gnadenfrist. Danach öffnet eine VOR der Rotation hochgeladene
 * Datei nur noch das hochladende Gerät über (D) — das entfernte Gerät kann mit
 * dem alten Geheimnis nur, was es ohnehin schon sehen konnte.
 * Der Inhalt ist mit dem ganzen Kopf als AAD versiegelt (alles vor dem
 * Ciphertext): Version und beide Wraps sind damit gedeckt, ein umgebauter Kopf
 * scheitert am Tag. Das bindet den Blob NICHT an seinen Datei-Eintrag — dafür
 * müssten Hoch- und Herunterladen eine Datei-Kennung mitgeben (Bericht 2949).
 */

import { getEudiHash } from '@/app/auth/identity';
import { ensureAccountSecret, getPrevAccountSecret } from '@/app/auth/account-secret';
import { appStorageDelete, appStorageGet, appStorageList, appStoragePut, isAppStorageAvailable } from '@/app/lib/native/app-storage';
import { cardsWasm, cardsWasmNow } from '@/app/lib/core/app-core';

const KEY_ALGO = { name: 'AES-GCM', length: 256 } as const;
const MAGIC = new Uint8Array([0x57, 0x43, 0x76, 0x31]); // "WCv1"
const MAGIC_V2 = new Uint8Array([0x57, 0x43, 0x76, 0x32]); // "WCv2" (2949)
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

/** 2949: Retired v2 keys of this device, newest first (read fallback only). */
function idbGetRetiredMasterKeys(db: IDBDatabase, deviceId: string): Promise<CryptoKey[]> {
  const prefix = deviceId + MK_V2_RETIRED_INFIX;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MK_STORE, 'readonly');
    const store = tx.objectStore(MK_STORE);
    const keysReq = store.getAllKeys();
    const valsReq = store.getAll();
    tx.oncomplete = () => {
      const keys = (keysReq.result ?? []) as IDBValidKey[];
      const vals = (valsReq.result ?? []) as CryptoKey[];
      const out: Array<{ name: string; key: CryptoKey }> = [];
      keys.forEach((k, i) => { if (typeof k === 'string' && k.startsWith(prefix)) out.push({ name: k, key: vals[i] }); });
      out.sort((a, b) => Number(b.name.slice(prefix.length)) - Number(a.name.slice(prefix.length)));
      resolve(out.map((o) => o.key));
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('cloud_crypto_idb_aborted'));
  });
}

/**
 * 2949: Make `fresh` the current v2 key and keep the previous one as a retired
 * read fallback — in ONE transaction, so a crash never leaves the device without
 * the key that opens what it uploaded so far.
 */
function idbRotateMasterKey(db: IDBDatabase, deviceId: string, fresh: CryptoKey): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MK_STORE, 'readwrite');
    const store = tx.objectStore(MK_STORE);
    const getReq = store.get(deviceId + MK_V2_SUFFIX);
    getReq.onsuccess = () => {
      if (getReq.result) store.put(getReq.result, `${deviceId}${MK_V2_RETIRED_INFIX}${Date.now()}`);
      store.put(fresh, deviceId + MK_V2_SUFFIX);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('cloud_crypto_idb_aborted'));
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
//
// 2949 — DIE KOPIE MUSS DEN AKTUELLEN SCHLÜSSEL AUCH WIRKLICH DECKEN. Bis 2949
// wurde sie genau einmal geschrieben (beim Erzeugen) und ihr Scheitern still
// geschluckt. Zwei Wege machten sie danach unbemerkt wertlos: (a) das Schreiben
// scheiterte, (b) das Konto-Geheimnis wechselte — JEDE Geräte-Entfernung rotiert
// es, danach öffnet sich die Kopie nicht mehr. Jetzt prüft jede Sitzung (und jeder
// Geheimnis-Wechsel) einmal nach ({@link ensureMasterCopyCovers}):
//   * öffnet sie mit dem aktuellen Geheimnis und passt zum Schlüssel → gut;
//   * öffnet sie nur mit dem Vorgänger (Gnadenfrist) → mit dem aktuellen neu
//     verschließen;
//   * fehlt sie / öffnet sie gar nicht / gehört sie zu einem anderen Schlüssel →
//     der Schlüssel ist nicht mehr wiederherstellbar. Dann wird ROTIERT: ein
//     frischer v2-Schlüssel, dessen Kopie ZUERST geschrieben und zurückgelesen
//     wird; erst dann wird er aktuell, der bisherige bleibt Lese-Fallback.
//     Gedeckt ist damit alles ab jetzt; was davor hochging, bleibt so lesbar
//     (und so ungedeckt) wie bisher.
//   * ein LESEFEHLER der Ablage ist kein Befund — dann bleibt alles, wie es ist.
const HKDF_SALT_MASTER_WRAP = 'aregoland-cloud-masterkey-wrap';
const MK_V2_SUFFIX = '::v2';
/** 2949: Retired v2 keys live under `<deviceId>::v2r::<ms>` (read fallback). */
const MK_V2_RETIRED_INFIX = '::v2r::';

function masterCopyFile(deviceId: string): string {
  return `ck/master-${deviceId}`;
}

async function loadMasterWrapKey(secret: string = ensureAccountSecret()): Promise<CryptoKey> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveBits']);
  const keyBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_MASTER_WRAP), info: enc.encode(HKDF_INFO) },
    baseKey, 256,
  );
  return crypto.subtle.importKey('raw', keyBits, KEY_ALGO, false, ['encrypt', 'decrypt']);
}

/**
 * Rohbytes als verschlossene Kopie in die native Ablage legen (Hülle; Browser
 * No-Op). 2949: `true` nur, wenn die Kopie danach auch wieder lesbar dasteht —
 * gebraucht wird sie erst nach einer Räumung, und dann ist es zu spät, das zu
 * merken. Wirft nie: die Kopie darf die Wolke nie blockieren.
 */
async function writeMasterCopy(deviceId: string, raw: Uint8Array): Promise<boolean> {
  if (!isAppStorageAvailable()) return false;
  try {
    const wrapKey = await loadMasterWrapKey();
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, raw as BufferSource));
    const out = new Uint8Array(IV_BYTES + ct.length);
    out.set(iv, 0);
    out.set(ct, IV_BYTES);
    await appStoragePut(masterCopyFile(deviceId), out);
    const back = await readMasterCopy(deviceId);
    if (back.state === 'ok' && sameBytes(back.raw, raw)) return true;
  } catch { /* fällt unten durch */ }
  console.warn('[cloud-crypto] master key recovery copy could not be written');
  return false;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

type MasterCopyRead =
  | { state: 'ok'; raw: Uint8Array; withPrev: boolean }
  | { state: 'missing' }
  | { state: 'unopenable' }
  | { state: 'error' };

/**
 * Kopie öffnen. 2949: Die Antwort unterscheidet „liegt nicht da / öffnet nicht"
 * (ein Befund, der eine Rotation rechtfertigt) von „Ablage gerade nicht lesbar"
 * (kein Befund). Mit dem aktuellen Geheimnis zuerst, dann — Gnadenfrist nach einer
 * Rotation — mit dem vorigen.
 */
async function readMasterCopy(deviceId: string): Promise<MasterCopyRead> {
  if (!isAppStorageAvailable()) return { state: 'error' };
  let data: Uint8Array | null;
  try {
    data = await appStorageGet(masterCopyFile(deviceId));
  } catch {
    return { state: 'error' };
  }
  if (!data || data.length === 0) return { state: 'missing' };
  if (data.length < IV_BYTES + 32 + 16) return { state: 'unopenable' };
  const iv = data.subarray(0, IV_BYTES) as BufferSource;
  const ct = data.subarray(IV_BYTES) as BufferSource;
  const prev = getPrevAccountSecret();
  const secrets: Array<{ secret: string; withPrev: boolean }> = [{ secret: ensureAccountSecret(), withPrev: false }];
  if (prev) secrets.push({ secret: prev, withPrev: true });
  for (const { secret, withPrev } of secrets) {
    try {
      const wrapKey = await loadMasterWrapKey(secret);
      const raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrapKey, ct));
      if (raw.length === 32) return { state: 'ok', raw, withPrev };
    } catch { /* nächstes Geheimnis */ }
  }
  return { state: 'unopenable' };
}

/** Öffnen beide Schlüssel dasselbe? (Beide nicht extrahierbar — darum per Probe.) */
async function keysMatch(a: CryptoKey, b: CryptoKey): Promise<boolean> {
  try {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const probe = crypto.getRandomValues(new Uint8Array(16));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, a, probe as BufferSource);
    const back = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, b, ct));
    return sameBytes(back, probe);
  } catch {
    return false;
  }
}

/** Je Gerät: unter welchem Geheimnis die Deckung zuletzt geprüft wurde (Sitzung). */
const masterCopyCheckedFor = new Map<string, Promise<void>>();

/**
 * 2949: Deckt die Kopie den aktuellen Schlüssel? Einmal je Sitzung und je
 * Konto-Geheimnis; Wege siehe Abschnitts-Kopf. Wirft nie.
 */
function ensureMasterCopyCovers(deviceId: string, current: CryptoKey): Promise<void> {
  if (!isAppStorageAvailable()) return Promise.resolve();
  let secret: string;
  try { secret = ensureAccountSecret(); } catch { return Promise.resolve(); }
  const memo = `${deviceId}|${secret}`;
  const running = masterCopyCheckedFor.get(memo);
  if (running) return running;
  const run = (async () => {
    const copy = await readMasterCopy(deviceId);
    if (copy.state === 'error') { masterCopyCheckedFor.delete(memo); return; }
    if (copy.state === 'ok' && await keysMatch(current, await importMasterRaw(copy.raw))) {
      if (copy.withPrev) await writeMasterCopy(deviceId, copy.raw);
      return;
    }
    // Ungedeckt: rotieren — Kopie zuerst, erst dann wird der Schlüssel aktuell.
    const raw = crypto.getRandomValues(new Uint8Array(32));
    if (!(await writeMasterCopy(deviceId, raw))) {
      // Ablage nimmt nichts an: nichts ändern, nächste Sitzung erneut.
      masterCopyCheckedFor.delete(memo);
      return;
    }
    const fresh = await importMasterRaw(raw);
    const db = await openMasterKeyDb();
    try {
      await idbRotateMasterKey(db, deviceId, fresh);
    } finally {
      db.close();
    }
    masterKeyPromises.delete(deviceId);
  })().catch(() => { masterCopyCheckedFor.delete(memo); });
  masterCopyCheckedFor.set(memo, run);
  return run;
}

function importMasterRaw(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw as BufferSource, KEY_ALGO, false, MASTER_KEY_USAGES);
}

interface MasterKeySet {
  /** Verschlüsselt Neues; entschlüsselt alles seit der v2-Umstellung. */
  current: CryptoKey;
  /**
   * Reine Lese-Fallbacks, in dieser Reihenfolge versucht: ausgemusterte
   * v2-Schlüssel (2949, neueste zuerst), dann Alt-v1 (non-extractable).
   */
  fallbacks: CryptoKey[];
}

const masterKeyPromises = new Map<string, Promise<MasterKeySet>>();

async function loadMasterKeys(deviceId: string): Promise<MasterKeySet> {
  if (!crypto?.subtle) throw new Error('cloud_crypto_subtle_unavailable');
  const cached = masterKeyPromises.get(deviceId);
  if (cached) {
    // 2949: auch hier — nach einem Geheimnis-Wechsel mitten in der Sitzung muss
    // die Deckung neu geprüft werden (je Geheimnis gemerkt, sonst ein Map-Treffer).
    cached.then((keys) => { void ensureMasterCopyCovers(deviceId, keys.current); }, () => undefined);
    return cached;
  }
  const promise = (async (): Promise<MasterKeySet> => {
    if (typeof indexedDB === 'undefined') throw new Error('cloud_crypto_indexeddb_unavailable');
    const db = await openMasterKeyDb();
    try {
      const legacyPath = masterKeyStorageKey(deviceId);
      const legacyLs = localStorage.getItem(legacyPath);
      const v2 = await idbGetMasterKey(db, deviceId + MK_V2_SUFFIX);
      const v1 = await idbGetMasterKey(db, deviceId);
      const retired = await idbGetRetiredMasterKeys(db, deviceId);
      const fallbacks = v1 ? [...retired, v1] : retired;
      if (v2) {
        if (legacyLs) localStorage.removeItem(legacyPath);
        return { current: v2, fallbacks };
      }

      // Rohbytes beschaffen — Reihenfolge: (1) Alt-Bestand aus localStorage
      // (prä-660j, Rohbytes vorhanden), (2) verschlossene Kopie aus der
      // nativen Ablage (Rückholung nach Räumung), (3) frisch würfeln — auch
      // auf Bestands-Geräten mit non-extractable v1 (DAS ist die Rotation:
      // v1 lässt sich nicht kopieren, also verschlüsselt Neues ab jetzt v2).
      let raw = legacyLs ? b64Decode(legacyLs) : null;
      if (!raw || raw.length !== 32) {
        const copy = await readMasterCopy(deviceId);
        raw = copy.state === 'ok' ? copy.raw : null;
      }
      if (!raw) raw = crypto.getRandomValues(new Uint8Array(32));

      const candidate = await importMasterRaw(raw);
      const winner = await idbPutMasterKeyIfAbsent(db, deviceId + MK_V2_SUFFIX, candidate);
      // Nur der Gewinner legt SEINE Rohbytes als Kopie ab — der Verlierer
      // eines Tab-Rennens kennt die Bytes des Gewinners nicht (Objekt-Identität
      // entscheidet; der Gewinner-Tab schreibt seine eigene Kopie).
      // 2949: Scheitert das, fängt es die Deckungs-Prüfung der nächsten Sitzung
      // auf ({@link ensureMasterCopyCovers}) — dann wird rotiert.
      if (winner === candidate) await writeMasterCopy(deviceId, raw);
      // Erst löschen, wenn der Key sicher in IndexedDB liegt.
      if (legacyLs) localStorage.removeItem(legacyPath);
      return { current: winner, fallbacks };
    } finally {
      // Connection nicht offen halten — der CryptoKey lebt im Promise-Cache,
      // und eine dauerhaft offene Connection würde deleteDatabase blockieren.
      db.close();
    }
  })();
  // Fehlschlag nicht dauerhaft cachen — nächster Aufruf versucht es erneut.
  promise.catch(() => masterKeyPromises.delete(deviceId));
  masterKeyPromises.set(deviceId, promise);
  // 2949: Deckung im Hintergrund prüfen — blockiert die Wolke nie. Rotiert sie,
  // räumt sie den Cache, und der nächste Aufruf lädt den neuen Schlüssel.
  promise.then((keys) => { void ensureMasterCopyCovers(deviceId, keys.current); }, () => undefined);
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
  masterCopyCheckedFor.clear();
  fileWrapKeys.clear();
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
 * Verschlüsselt eine Datei für den Upload im Stück-Format `WCv3` (3835d,
 * card 10 10.37): Kopf, Nonces und Aufteilung sind die des Kerns
 * (`core/src/formats/cloud_v3.rs`), das AES-GCM jedes Stücks macht WebCrypto
 * (CEO 3835w). Das Ergebnis ist ein Blob aus Kopf und Stücken, der direkt auf
 * die signierte URL ge-PUT-tet werden kann.
 */
export async function encryptForUpload(deviceId: string, plaintext: ArrayBuffer): Promise<Blob> {
  const core = await cardsWasm();
  const masterKey = (await loadMasterKeys(deviceId)).current;
  const accountKey = await loadFileWrapKey(ensureAccountSecret());

  const fileKey = await crypto.subtle.generateKey(KEY_ALGO, true, ['encrypt', 'decrypt']);
  const iv1 = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const iv3 = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const prefix = crypto.getRandomValues(new Uint8Array(7));

  const wrappedD = new Uint8Array(await crypto.subtle.wrapKey('raw', fileKey, masterKey, { name: 'AES-GCM', iv: iv1 }));
  const wrappedA = new Uint8Array(await crypto.subtle.wrapKey('raw', fileKey, accountKey, { name: 'AES-GCM', iv: iv3 }));
  // Kopf — zugleich die AAD jedes Stücks.
  const head = new Uint8Array(core.cloud_file_v3_head(iv1, wrappedD, iv3, wrappedA, prefix));
  const chunk = core.cloud_file_v3_chunk();
  const bytes = new Uint8Array(plaintext);
  const count = Math.max(1, Math.ceil(bytes.length / chunk));
  const parts: BlobPart[] = [head];
  for (let i = 0; i < count; i++) {
    const nonce = new Uint8Array(core.cloud_file_v3_nonce(prefix, i, i === count - 1));
    const piece = bytes.subarray(i * chunk, Math.min(bytes.length, (i + 1) * chunk));
    parts.push(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: head }, fileKey, piece)));
  }
  return new Blob(parts, { type: 'application/octet-stream' });
}

/**
 * Öffnet eine Datei im Stück-Format `WCv3` als Strom — Stück für Stück, nie
 * die ganze Datei im Speicher (3835d). Wo jedes Stück liegt, welche Nonce es
 * hat und ob es das letzte ist, sagt der Kern; jedes Stück öffnet WebCrypto.
 * Ein vertauschtes, fehlendes, abgeschnittenes oder verändertes Stück bricht
 * den Strom mit einem Fehler ab.
 */
export async function openCloudFileStream(deviceId: string, blob: Blob): Promise<ReadableStream<Uint8Array>> {
  const core = await cardsWasm();
  const v3 = await openV3(core, deviceId, blob);
  let index = 0;
  return new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      if (index >= v3.chunks) {
        ctrl.close();
        return;
      }
      const at = JSON.parse(core.cloud_file_v3_chunk_at(blob.size, v3.headLen, v3.chunk, v3.prefix, index)) as { start: number; end: number; nonce: string };
      const sealed = new Uint8Array(await blob.slice(at.start, at.end).arrayBuffer());
      try {
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64Decode(at.nonce) as BufferSource, additionalData: v3.head }, v3.key, sealed);
        ctrl.enqueue(new Uint8Array(plain));
        index++;
      } catch {
        ctrl.error(new Error('cloud_crypto_chunk'));
      }
    },
  });
}

type CardsWasm = Awaited<ReturnType<typeof cardsWasm>>;

/** Kopf lesen, Aufteilung prüfen, Datei-Schlüssel auspacken (Geräte-Wrap, sonst Konto-Wrap). */
async function openV3(core: CardsWasm, deviceId: string, blob: Blob): Promise<{
  head: Uint8Array<ArrayBuffer>; headLen: number; chunk: number; prefix: Uint8Array; chunks: number; plain: number; key: CryptoKey;
}> {
  let want = 256;
  let parsed: { more?: number; headLen: number; iv1: string; wrapD: string; iv3: string; wrapA: string; prefix: string; chunk: number };
  for (;;) {
    const first = new Uint8Array(await blob.slice(0, Math.min(want, blob.size)).arrayBuffer());
    try {
      parsed = JSON.parse(core.cloud_file_v3_parse(first));
    } catch {
      throw new Error('cloud_crypto_bad_header');
    }
    if (parsed.more === undefined) break;
    if (parsed.more > blob.size || parsed.more <= first.length) throw new Error('cloud_crypto_bad_header');
    want = parsed.more;
  }
  let layout: { chunks: number; plain: number };
  try {
    layout = JSON.parse(core.cloud_file_v3_layout(blob.size, parsed.headLen, parsed.chunk));
  } catch {
    throw new Error('cloud_crypto_bad_header');
  }
  const head = new Uint8Array(await blob.slice(0, parsed.headLen).arrayBuffer());
  const unwrapWith = (wrapKey: CryptoKey, wrapped: string, iv: string) => crypto.subtle.unwrapKey(
    'raw', b64Decode(wrapped) as BufferSource, wrapKey, { name: 'AES-GCM', iv: b64Decode(iv) as BufferSource },
    KEY_ALGO, false, ['decrypt'],
  );
  let key: CryptoKey;
  try {
    key = await withMasterKeys(await loadMasterKeys(deviceId), (m) => unwrapWith(m, parsed.wrapD, parsed.iv1));
  } catch (err) {
    // Hochgeladen auf einem anderen eigenen Gerät: der Konto-Wrap — aktuelles Geheimnis, dann der Vorgänger.
    const secrets = [ensureAccountSecret(), getPrevAccountSecret()].filter((x): x is string => !!x);
    let found: CryptoKey | null = null;
    for (const secret of secrets) {
      try { found = await unwrapWith(await loadFileWrapKey(secret), parsed.wrapA, parsed.iv3); break; } catch { /* nächstes */ }
    }
    if (!found) throw err;
    key = found;
  }
  return { head, headLen: parsed.headLen, chunk: parsed.chunk, prefix: b64Decode(parsed.prefix), chunks: layout.chunks, plain: layout.plain, key };
}

/**
 * The `WCv2` writer as the app ran it until 3835d — kept ONLY for the
 * vectors (`cloud.json` holds the core reading the web's `WCv2`); the app
 * writes `WCv3` ({@link encryptForUpload}).
 */
export async function encryptForUploadWcv2ForVectors(deviceId: string, plaintext: ArrayBuffer): Promise<Blob> {
  const masterKey = (await loadMasterKeys(deviceId)).current;
  const accountKey = await loadFileWrapKey(ensureAccountSecret());

  const fileKey = await crypto.subtle.generateKey(KEY_ALGO, true, ['encrypt', 'decrypt']);
  const iv1 = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const iv3 = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const iv2 = crypto.getRandomValues(new Uint8Array(IV_BYTES));

  const wrappedD = new Uint8Array(await crypto.subtle.wrapKey('raw', fileKey, masterKey, { name: 'AES-GCM', iv: iv1 }));
  const wrappedA = new Uint8Array(await crypto.subtle.wrapKey('raw', fileKey, accountKey, { name: 'AES-GCM', iv: iv3 }));
  if (wrappedD.length > 0xffff || wrappedA.length > 0xffff) throw new Error('cloud_crypto_wrapped_key_too_large');

  // Kopf (alles vor dem Ciphertext) — zugleich die AAD des Inhalts.
  const head = new Uint8Array(
    MAGIC_V2.length + IV_BYTES + WRAPPED_LEN_BYTES + wrappedD.length
    + IV_BYTES + WRAPPED_LEN_BYTES + wrappedA.length + IV_BYTES,
  );
  let offset = 0;
  head.set(MAGIC_V2, offset); offset += MAGIC_V2.length;
  head.set(iv1, offset); offset += IV_BYTES;
  head[offset] = (wrappedD.length >> 8) & 0xff; head[offset + 1] = wrappedD.length & 0xff; offset += WRAPPED_LEN_BYTES;
  head.set(wrappedD, offset); offset += wrappedD.length;
  head.set(iv3, offset); offset += IV_BYTES;
  head[offset] = (wrappedA.length >> 8) & 0xff; head[offset + 1] = wrappedA.length & 0xff; offset += WRAPPED_LEN_BYTES;
  head.set(wrappedA, offset); offset += wrappedA.length;
  head.set(iv2, offset);

  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv2, additionalData: head }, fileKey, plaintext,
  ));
  return new Blob([head, ciphertext], { type: 'application/octet-stream' });
}

export async function decryptDownload(deviceId: string, blob: Blob): Promise<ArrayBuffer> {
  // 3835d: what the first bytes say is the core's — `WCv3` streams, a `WCv`
  // of a newer app is named as such (the screen asks for the update).
  const kind = (await cardsWasm()).cloud_file_kind(new Uint8Array(await blob.slice(0, 4).arrayBuffer()));
  if (kind === 'newer') throw new Error('cloud_crypto_newer_format');
  if (kind === 'v3') {
    const reader = (await openCloudFileStream(deviceId, blob)).getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out.buffer;
  }
  const keys = await loadMasterKeys(deviceId);
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (buf.length < HEADER_LEN + IV_BYTES + 16) throw new Error('cloud_crypto_blob_too_small');
  if (hasMagic(buf, MAGIC_V2)) return decryptV2(keys, buf);
  if (!hasMagic(buf, MAGIC)) throw new Error('cloud_crypto_bad_magic');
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
  return withMasterKeys(keys, unwrapWith);
}

function hasMagic(buf: Uint8Array, magic: Uint8Array): boolean {
  for (let i = 0; i < magic.length; i++) if (buf[i] !== magic[i]) return false;
  return true;
}

/** 2949: `WCv2` öffnen — erst über den Geräte-Wrap, sonst über den Konto-Wrap. */
async function decryptV2(keys: MasterKeySet, buf: Uint8Array): Promise<ArrayBuffer> {
  let offset = MAGIC_V2.length;
  const take = (n: number): Uint8Array<ArrayBuffer> => {
    if (offset + n > buf.length) throw new Error('cloud_crypto_bad_header');
    const out = buf.slice(offset, offset + n);
    offset += n;
    return out;
  };
  const iv1 = take(IV_BYTES);
  const lenD = take(WRAPPED_LEN_BYTES);
  const wrappedD = take((lenD[0] << 8) | lenD[1]);
  const iv3 = take(IV_BYTES);
  const lenA = take(WRAPPED_LEN_BYTES);
  const wrappedA = take((lenA[0] << 8) | lenA[1]);
  const iv2 = take(IV_BYTES);
  if (offset + 16 > buf.length) throw new Error('cloud_crypto_bad_header');
  const head = buf.slice(0, offset);
  const ciphertext = buf.slice(offset);

  const openWith = async (wrapKey: CryptoKey, wrapped: Uint8Array<ArrayBuffer>, iv: Uint8Array<ArrayBuffer>) => {
    const fileKey = await crypto.subtle.unwrapKey(
      'raw', wrapped, wrapKey, { name: 'AES-GCM', iv },
      KEY_ALGO, false, ['decrypt'],
    );
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv2, additionalData: head }, fileKey, ciphertext);
  };
  try {
    return await withMasterKeys(keys, (key) => openWith(key, wrappedD, iv1));
  } catch (err) {
    // Hochgeladen auf einem anderen eigenen Gerät (oder vor einem Master-Key-
    // Wechsel hier): der Konto-Wrap — aktuelles Geheimnis, dann der Vorgänger.
    const secrets = [ensureAccountSecret(), getPrevAccountSecret()].filter((x): x is string => !!x);
    for (const secret of secrets) {
      try { return await openWith(await loadFileWrapKey(secret), wrappedA, iv3); } catch { /* nächstes */ }
    }
    throw err;
  }
}

/**
 * 2949 (H7): Konto-weiter Wrap-Schlüssel für Datei-Keys (`WCv2`, Wrap A). Auf
 * jedem eigenen Gerät gleich, weil aus dem Konto-Geheimnis abgeleitet — eigenes
 * Salt, damit er vom Sicherungs-Schlüssel und dem Kopien-Wrap getrennt bleibt.
 * Je Geheimnis gemerkt (die Gnadenfrist braucht zwei gleichzeitig).
 */
const HKDF_SALT_FILE_WRAP = 'aregoland-cloud-file-wrap';
const fileWrapKeys = new Map<string, Promise<CryptoKey>>();

function loadFileWrapKey(secret: string): Promise<CryptoKey> {
  if (!crypto?.subtle) return Promise.reject(new Error('cloud_crypto_subtle_unavailable'));
  const cached = fileWrapKeys.get(secret);
  if (cached) return cached;
  const promise = (async () => {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveBits']);
    const keyBits = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(HKDF_SALT_FILE_WRAP), info: enc.encode('v1') },
      baseKey, 256,
    );
    return crypto.subtle.importKey('raw', keyBits, KEY_ALGO, false, ['wrapKey', 'unwrapKey']);
  })();
  promise.catch(() => fileWrapKeys.delete(secret));
  // Höchstens die zwei, die gelten können (aktuell + Vorgänger).
  if (fileWrapKeys.size >= 2) fileWrapKeys.clear();
  fileWrapKeys.set(secret, promise);
  return promise;
}

/**
 * Erst der aktuelle Schlüssel, dann die Lese-Fallbacks (ausgemusterte v2, Alt-v1).
 * Ein falscher Schlüssel scheitert am GCM-Tag — es wird nie still Müll geliefert.
 * Scheitern alle, gilt der Fehler des aktuellen.
 */
async function withMasterKeys<T>(keys: MasterKeySet, tryKey: (key: CryptoKey) => Promise<T>): Promise<T> {
  try {
    return await tryKey(keys.current);
  } catch (err) {
    for (const key of keys.fallbacks) {
      try { return await tryKey(key); } catch { /* nächster */ }
    }
    throw err;
  }
}

/**
 * Größe nach der Verschlüsselung schätzen. Der Server speichert nur die
 * verschlüsselte Größe — die UI zeigt die Klartext-Größe an den Upload-
 * Anzeigen, sonst sieht sie für den Nutzer komisch aus.
 */
export function plaintextSizeFromEncrypted(encryptedSize: number, uploadedAt?: number | string | null): number {
  const v1Overhead = HEADER_LEN + 48 /* wrappedKey */ + IV_BYTES + 16 /* gcm tag */;
  // 2949aa: WCv2 carries a second wrap (IV3 + length + 48 bytes). The size alone
  // does not tell the layout; the upload date does — everything since WCv2 is
  // WCv2. Unknown date → WCv1 (the older stock). Display only.
  const at = typeof uploadedAt === 'string' ? Date.parse(uploadedAt) : uploadedAt ?? NaN;
  // 3835d: since `WCv3` the core knows the chunked layout (one tag per 64 KiB).
  const core = cardsWasmNow();
  if (core && Number.isFinite(at) && (at as number) >= WCV3_SINCE_MS) return core.cloud_file_v3_plain_size(encryptedSize);
  const v2 = Number.isFinite(at) && (at as number) >= WCV2_SINCE_MS;
  return Math.max(0, encryptedSize - v1Overhead - (v2 ? IV_BYTES + WRAPPED_LEN_BYTES + 48 : 0));
}

/** First day `encryptForUpload` wrote WCv2 (2949 on dev, 2026-10-05). */
const WCV2_SINCE_MS = Date.UTC(2026, 9, 5);
/** First day `encryptForUpload` wrote WCv3 (3835d, 2026-10-25). */
const WCV3_SINCE_MS = Date.UTC(2026, 9, 25);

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
  // Wie decryptDownload: erst der aktuelle, dann die Lese-Fallbacks.
  const ptBuf = await withMasterKeys(keys, (key) => crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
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

export async function decryptCloudUrl(deviceId: string, stored: string): Promise<string> {
  if (!isEncryptedCloudUrl(stored)) return stored; // Alt-Klartext ohne Präfix
  return decryptWithMaster(deviceId, URL_PREFIX_WU1, stored);
}
