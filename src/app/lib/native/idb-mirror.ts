/**
 * IndexedDB-Spiegel in die app-private Datei-Ablage (Speicher-Umbau, dritter
 * Teil — Geschwister von storage-mirror.ts; Rückholung in storage-mirror-boot.ts).
 *
 * Gespiegelt werden GENAU die drei Krypto-Bestände, die bei einer Räumung des
 * Browser-Speichers unersetzlich wären und nirgends sonst gesichert sind:
 *
 *   * `aregoland-signal` — die registrationId der Identität (seit 3534g nur
 *     sie; bis dahin auch die Schlüssel und Sitzungen des Signal-Ports).
 *     Verlust: die neue registrationId macht ALLE MLS-Records unauffindbar
 *     (deren Schlüssel ist `${spaceId}::${registrationId}`).
 *   * `aregoland-olm` — Olm-Konto und -Sitzungen. Verlust: alle Sitzungen weg,
 *     Peers sehen einen Schlüsselwechsel.
 *   * `aregoland-mls-groups` — MLS-Gruppen-Zustand (Haus-Chat/-Wolke). Ohne
 *     lokalen State gibt es KEINE Selbstheilung (resyncFromGroupInfo liefert
 *     dann null, der Commit-Empfänger steigt aus).
 *   * `aregoland-mls-exporter-cache` — Exporter-Secrets je Epoche; Alt-Epochen
 *     lassen sich NIE wieder herleiten (nur die aktuelle heilt aus dem State).
 *
 * BEWUSST NICHT gespiegelt: `aregoland-cloud-master-key` (non-extractable
 * CryptoKey — Rohbytes sind per WebCrypto-Design nicht auslesbar; ein Datei-
 * Spiegel ist unmöglich und der Schlüssel ist absichtlich so gebaut); die
 * selbstheilenden Bestände (signal-meta, peer-bundles, folder-keys,
 * delegations — Rotation/Handshake/P2P-Catch-up bauen sie neu); die Medien-
 * Töpfe (chat-/diary-media laufen über die Cloud-Sicherung, nest-bytes über
 * die Halter-Replikation — GB-groß, kein Doppel-Speicher in App-Data); sowie
 * Caches/Kosmetik (cloud-file-cache, appearance, tile-images, SW-Spiegel).
 *
 * Alle Werte der gespiegelten DBs sind byte-fähig (ArrayBuffer/String/Number/JSON —
 * kein CryptoKey); ArrayBuffer/TypedArray werden fürs JSON getaggt
 * (`{__ab:…}`/`{__u8:…}`, base64). Je DB EINE Datei `idb/<db>.json` in der
 * Ablage (klein, KB–MB); Schreiben atomar über app-storage (.part → rename).
 *
 * Auslöser: die drei Module rufen nach jedem Schreiben {@link notifyIdbMirror}
 * (No-Op im Browser); dazu ein verzögerter Voll-Abzug beim Start (Erst-Lauf
 * füllt den Spiegel). Nach gescheiterter Boot-Rückholung
 * (`window.__aregolandIdbRestoreFailed`) bleibt der Spiegel die Sitzung stumm —
 * frisch erzeugte Ersatz-Schlüssel dürfen den alten, noch rettbaren
 * Spiegel-Stand nicht überschreiben. {@link clearIdbMirror} räumt beim
 * bewussten Konto-Wipe (wipeLocalAccount wartet darauf).
 */

import { appStorageDelete, appStorageList, appStoragePut, isAppStorageAvailable } from './app-storage';
// The page's own identity straight from the boot-light scope (5456): `identityFor()`
// without a place is exactly this, and the resolver asks the core, which this
// boot loader's graph (storage-mirror-boot.ts) must never load.
import { OLM_STORE_DB, SIGNAL_STORE_DB, SIGNAL_STORE_VERSION, activeSignalIdentityId, signalDbIdentity, signalDbName } from '@/app/lib/signal/identity-scope';
import { listIdentityKeyIds } from '@/app/lib/identities/keys';

/** Schema-Beschreibung einer gespiegelten DB — MUSS zum openDb() des
 *  Quell-Moduls passen (DB_NAME/DB_VERSION/Stores dort sind die Wahrheit). */
export interface MirroredDbSpec {
  db: string;
  version: number;
  stores: Array<{
    name: string;
    /** in-line Key (keyPath) oder out-of-line (undefined). */
    keyPath?: string;
    indexes?: Array<{ name: string; keyPath: string }>;
  }>;
  /** Store, dessen Leerstand „DB ist weg/geräumt" bedeutet (Rückholung). */
  primaryStore: string;
}

/** Die gespiegelten DBs — Rückhol-Seite (storage-mirror-boot.ts) nutzt
 *  DIESELBE Liste (Import), damit Schema nie auseinanderläuft. */
export const IDB_MIRROR_DBS: MirroredDbSpec[] = [
  // 3534g: version 2 — only the registration id (`signal-store.ts`); the
  // Signal port's stores are gone. A mirror file from before still restores:
  // its rows of the dropped stores are skipped, its old key pair is dropped
  // at the next load.
  {
    db: SIGNAL_STORE_DB,
    version: SIGNAL_STORE_VERSION,
    stores: [{ name: 'identity' }],
    primaryStore: 'identity',
  },
  // 3534d: the Olm state (`src/app/lib/olm/store.ts`) — a lost account is a
  // new identity for every contact. Its pickle key lies in
  // the `account` record, so a restored database opens on its own.
  {
    db: OLM_STORE_DB,
    version: 1,
    stores: [{ name: 'account' }, { name: 'sessions' }, { name: 'trusted' }],
    primaryStore: 'account',
  },
  {
    db: 'aregoland-mls-groups',
    version: 1,
    stores: [{ name: 'states', keyPath: 'key', indexes: [{ name: 'spaceId', keyPath: 'spaceId' }] }],
    primaryStore: 'states',
  },
  {
    db: 'aregoland-mls-exporter-cache',
    version: 1,
    stores: [{ name: 'epochSecrets', keyPath: 'key', indexes: [{ name: 'spaceId', keyPath: 'spaceId' }] }],
    primaryStore: 'epochSecrets',
  },
];

/**
 * 3277: a separated profile's Signal store is `aregoland-signal.<identityId>`
 * (`identity-scope.ts`) — the same schema as the main one, under its own name.
 * Mirrored like it: the spec for any name of that family.
 */
export function mirrorSpecFor(dbName: string): MirroredDbSpec | undefined {
  const fixed = IDB_MIRROR_DBS.find((s) => s.db === dbName);
  if (fixed) return fixed;
  // 3534d: a separated identity's Olm store is mirrored like its Signal store.
  for (const base of [SIGNAL_STORE_DB, OLM_STORE_DB]) {
    if (!signalDbIdentity(base, dbName)) continue;
    const spec = IDB_MIRROR_DBS.find((s) => s.db === base);
    return spec ? { ...spec, db: dbName } : undefined;
  }
  return undefined;
}

/**
 * The databases of THIS page: the fixed list plus the Signal store of every
 * further own identity on this device. 3301 (H5f): the one view runs every
 * identity at once — a profile's store is in use all the time, not only
 * while it is „active", so it is dumped and restored with the rest (before,
 * only the active identity's store was, and a switch reloaded the page).
 */
export function mirroredDbSpecs(): MirroredDbSpec[] {
  const ids = new Set(listIdentityKeyIds());
  const active = activeSignalIdentityId();
  if (active) ids.add(active);
  const own = [...ids]
    .flatMap((id) => [mirrorSpecFor(signalDbName(SIGNAL_STORE_DB, id)), mirrorSpecFor(signalDbName(OLM_STORE_DB, id))])
    .filter((spec): spec is MirroredDbSpec => !!spec);
  return own.length ? [...IDB_MIRROR_DBS, ...own] : IDB_MIRROR_DBS;
}

export const IDB_MIRROR_PREFIX = 'idb';
const DUMP_DEBOUNCE_MS = 2_000;
/**
 * 3784: one database is dumped at most this often. Every dump is the whole
 * database, sealed by the shell and handed back as one large IPC answer; a
 * busy chat dumped the Signal and MLS stores every few seconds, and the freund
 * PC's page parsed 63 M characters of such answers in five minutes. What
 * changes in between is dumped at the next turn — or at once when the page is
 * hidden or closes ({@link initIdbMirror}).
 */
export const DUMP_MIN_GAP_MS = 30_000;
const BOOT_FULL_DUMP_DELAY_MS = 10_000;

export function idbMirrorFile(dbName: string): string {
  return `${IDB_MIRROR_PREFIX}/${dbName}.json`;
}

// ── Wert-Kodierung (ArrayBuffer/TypedArray → JSON-fähig, verlustfrei) ─────────

function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function encodeIdbValue(v: unknown): unknown {
  if (v instanceof ArrayBuffer) return { __ab: bytesToB64(new Uint8Array(v)) };
  if (v instanceof Uint8Array) return { __u8: bytesToB64(v) };
  if (Array.isArray(v)) return v.map(encodeIdbValue);
  if (v !== null && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = encodeIdbValue(val);
    return out;
  }
  return v; // string/number/boolean/null — roh
}

function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** Gegenstück zu {@link encodeIdbValue} — für die Boot-Rückholung. */
export function decodeIdbValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decodeIdbValue);
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 1 && typeof o.__ab === 'string') return b64ToBytes(o.__ab).buffer;
    if (keys.length === 1 && typeof o.__u8 === 'string') return b64ToBytes(o.__u8);
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(o)) out[k] = decodeIdbValue(val);
    return out;
  }
  return v;
}

// ── Versiegeln (2949be, CEO 2949bf option A) ─────────────────────────────────
//
// The three files hold the Signal identity/sessions and the MLS state. Until
// 2949be they lay as plaintext in the app's private storage — whoever got the
// data folder (rooted phone, opened device) read the message keys. On a shell
// with a key store (Android: `MirrorSealKey.kt`, AndroidKeyStore AES-256-GCM)
// the file is now `{v:2, db, sealed}`; the start opens it before restoring
// (`storage-mirror-boot.ts`). A shell without one answers
// `mirror_seal_unavailable` (desktop, until its own step) or does not know the
// command (an older Android shell with this bundle). 3406: there NOTHING is
// written any more — a plaintext copy of the message keys in the data folder
// is exactly what the sealing is there to prevent — and a file left from
// before is removed at the next dump. The price, named in card 0 §0.13: on
// such a shell a cleared browser store cannot be restored from the mirror.
// A key store that refuses for any other reason writes nothing either, but
// keeps the file as it is (it may be a sealed one that still opens).

/** The native plugin that holds the key (`plugin:aregolandnative|…`). */
export const MIRROR_PLUGIN = 'aregolandnative';

/** File form of a sealed mirror. */
export const MIRROR_SEALED_VERSION = 2;

/** `true` when the shell has no key store for the mirror (no mirror there, 3406). */
export function isMirrorSealUnavailable(err: unknown): boolean {
  const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err ?? '');
  // 2949bl: only the forms that say the COMMAND is unknown, and only for
  // `mirror_seal` itself — Tauri's „Command mirror_seal not found" / „… not
  // allowed", the Kotlin shell's „command plugin:aregolandnative|mirror_seal not
  // found", the shim's „not_supported: …|mirror_seal". A key-store failure that
  // merely contains „not found" (e.g. „Key not found") must not count: it would
  // write the plaintext over a sealed file.
  if (/mirror_seal_unavailable/.test(msg)) return true;
  return /\bmirror_seal\b[^\n]*\bnot (?:found|allowed)\b/i.test(msg)
    || /not_supported:[^\n]*\|mirror_seal\b/.test(msg);
}

/** {@link mirrorFileBody}: the shell cannot seal — no file at all (3406). */
export const MIRROR_UNSEALABLE = 'unsealable';

/**
 * What goes into the mirror file for `payload` (the `v:1` dump): sealed
 * `{v:2, db, sealed}`; {@link MIRROR_UNSEALABLE} where the shell has no key
 * store — write nothing and remove the file, never the plaintext (3406); or
 * `null` — the key store refused this time: write nothing, keep the file.
 */
export async function mirrorFileBody(db: string, payload: string): Promise<string | typeof MIRROR_UNSEALABLE | null> {
  const sealed = await sealMirrorPayload(payload);
  if (sealed === 'failed') return null;
  if (sealed === 'unavailable') return MIRROR_UNSEALABLE;
  return JSON.stringify({ v: MIRROR_SEALED_VERSION, db, sealed });
}

async function sealMirrorPayload(payload: string): Promise<string | 'unavailable' | 'failed'> {
  try {
    // Tauri's own invoke, not `bridge.ts`: this module stays as light as the
    // start code that imports it (storage-mirror-boot.ts).
    const { invoke } = await import('@tauri-apps/api/core');
    const r = await invoke<{ dataB64?: string }>(`plugin:${MIRROR_PLUGIN}|mirror_seal`, {
      dataB64: bytesToB64(new TextEncoder().encode(payload)),
    });
    return typeof r?.dataB64 === 'string' && r.dataB64 ? r.dataB64 : 'failed';
  } catch (err) {
    return isMirrorSealUnavailable(err) ? 'unavailable' : 'failed';
  }
}

// ── Abzug (Dump) ──────────────────────────────────────────────────────────────

let installed = false;
let silenced = false;
const dirtyDbs = new Set<string>();
let dumpTimer: ReturnType<typeof setTimeout> | null = null;
let dumpRunning: Promise<void> | null = null;
/** When each database was last dumped, and what it held then (3784). */
const lastDumpAt = new Map<string, number>();
const lastPayload = new Map<string, string>();

/**
 * Eine BESTEHENDE DB öffnen, ohne sie anzulegen: Öffnen ohne Version — feuert
 * `onupgradeneeded` (DB existiert nicht, oldVersion 0), brechen wir ab und
 * liefern null. So erzeugt weder Dump noch Leer-Prüfung je eine Geister-DB.
 * Exportiert für die Leer-Prüfung der Boot-Rückholung (storage-mirror-boot.ts).
 */
export function openExistingDb(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let missing = false;
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(name);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      missing = true;
      try {
        req.transaction?.abort();
      } catch {
        /* Abbruch selbst darf nie werfen */
      }
    };
    req.onsuccess = () => resolve(missing ? null : req.result);
    req.onerror = () => resolve(null); // AbortError nach dem Abbruch oben — wie „fehlt"
  });
}

function storeRows(db: IDBDatabase, store: string): Promise<Array<{ k?: unknown; v: unknown }>> {
  return new Promise((resolve, reject) => {
    // 2949 (J F12): `transaction()` throws on a closing DB, and an aborted
    // transaction fires `onabort` without `onerror` (e.g. the DB is being deleted
    // by the account wipe) — both used to leave this promise open forever, and
    // `clearIdbMirror` waits for the running dump.
    let tx: IDBTransaction;
    try {
      tx = db.transaction(store, 'readonly');
    } catch (err) {
      reject(err);
      return;
    }
    const os = tx.objectStore(store);
    const inline = os.keyPath !== null;
    const keysReq = inline ? null : os.getAllKeys();
    const valsReq = os.getAll();
    tx.oncomplete = () => {
      const vals = (valsReq.result ?? []) as unknown[];
      const keys = (keysReq?.result ?? []) as unknown[];
      resolve(vals.map((v, i) => (inline ? { v: encodeIdbValue(v) } : { k: keys[i], v: encodeIdbValue(v) })));
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('idb_mirror_tx_aborted'));
  });
}

async function dumpDb(spec: MirroredDbSpec): Promise<void> {
  const db = await openExistingDb(spec.db);
  if (!db) return; // gibt es (noch) nicht — nichts zu sichern, Datei NICHT anfassen
  try {
    const stores: Record<string, Array<{ k?: unknown; v: unknown }>> = {};
    for (const s of spec.stores) {
      if (!db.objectStoreNames.contains(s.name)) continue;
      stores[s.name] = await storeRows(db, s.name);
    }
    const payload = JSON.stringify({ v: 1, db: spec.db, stores });
    // 3784: nothing changed since the last dump — the file already holds it.
    if (lastPayload.get(spec.db) === payload) return;
    const file = await mirrorFileBody(spec.db, payload);
    // 2949be: sealing failed on a device that has the key store — write
    // NOTHING (never the plaintext); the file there stays as it was and the
    // next occasion tries again.
    if (file === null) throw new Error('idb_mirror_seal_failed');
    // 3406: a shell that cannot seal keeps no mirror — and no plaintext file
    // from before either. The state itself lives on in IndexedDB.
    if (file === MIRROR_UNSEALABLE) {
      await appStorageDelete(idbMirrorFile(spec.db));
      return;
    }
    await appStoragePut(idbMirrorFile(spec.db), new TextEncoder().encode(file));
    lastPayload.set(spec.db, payload);
  } finally {
    db.close();
  }
}

function scheduleFlush(ms: number): void {
  if (dumpTimer) return;
  dumpTimer = setTimeout(() => {
    dumpTimer = null;
    void flushDumps();
  }, ms);
}

/** `now`: every dirty database, also one dumped less than {@link DUMP_MIN_GAP_MS} ago. */
async function flushDumps(now = false): Promise<void> {
  while (dumpRunning) await dumpRunning.catch(() => undefined);
  if (silenced || dirtyDbs.size === 0) return;
  const at = Date.now();
  const work = [...dirtyDbs].filter((name) => now || at - (lastDumpAt.get(name) ?? -Infinity) >= DUMP_MIN_GAP_MS);
  for (const name of work) dirtyDbs.delete(name);
  // The rest waits for its turn.
  if (dirtyDbs.size > 0) {
    const due = Math.min(...[...dirtyDbs].map((name) => (lastDumpAt.get(name) ?? at) + DUMP_MIN_GAP_MS));
    scheduleFlush(Math.max(DUMP_DEBOUNCE_MS, due - at));
  }
  if (work.length === 0) return;
  const run = (async () => {
    for (const name of work) {
      if (silenced) return;
      const spec = mirrorSpecFor(name);
      if (!spec) continue;
      lastDumpAt.set(name, Date.now());
      try {
        await dumpDb(spec);
      } catch {
        dirtyDbs.add(name); // nächster Anlass versucht es erneut
      }
    }
  })();
  dumpRunning = run;
  try {
    await run;
  } finally {
    dumpRunning = null;
  }
}

/**
 * Von den drei Quell-Modulen nach JEDEM Schreiben/Löschen gerufen (Browser =
 * No-Op). Sammeln — ein Schub Signal-Session-Updates wird EIN Abzug, 2 s nach
 * dem ersten Schreiben; je DB höchstens einer alle {@link DUMP_MIN_GAP_MS} (3784).
 */
export function notifyIdbMirror(dbName: string): void {
  if (!installed || silenced) return;
  dirtyDbs.add(dbName);
  scheduleFlush(DUMP_DEBOUNCE_MS);
}

/** Einmal früh im Boot (main-app.tsx), nur in der Hülle. */
export function initIdbMirror(): void {
  if (installed || !isAppStorageAvailable()) return;
  if (typeof indexedDB === 'undefined' || typeof window === 'undefined') return;
  installed = true;
  if (window.__aregolandIdbRestoreFailed) {
    silenced = true; // Rückholung scheiterte → Spiegel-Stand ist wertvoller
    return;
  }
  // 3784: what still waits for its turn goes when the page leaves the screen
  // or closes — the app may not come back before the store is cleared.
  const leaving = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
    void flushDumps(true);
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', leaving);
  window.addEventListener('pagehide', () => { void flushDumps(true); });
  // Voll-Abzug nach dem Boot-Trubel: Erst-Lauf füllt den Spiegel, spätere
  // heilen verpasste notify-Aufrufe.
  setTimeout(() => {
    for (const spec of mirroredDbSpecs()) dirtyDbs.add(spec.db);
    void flushDumps();
  }, BOOT_FULL_DUMP_DELAY_MS);
}

/**
 * 3277: the mirror file of ONE database, gone — an identity that left this
 * device must not come back from the mirror at the next start. Browser: No-Op.
 * `true` when no file lies there afterwards.
 */
export async function dropIdbMirrorFile(dbName: string): Promise<boolean> {
  if (!isAppStorageAvailable()) return true;
  dirtyDbs.delete(dbName);
  lastPayload.delete(dbName);
  try {
    await appStorageDelete(idbMirrorFile(dbName));
    return true;
  } catch {
    return false;
  }
}

/** 3277: the databases that have a mirror file (Browser: none). */
export async function listIdbMirrorDbs(): Promise<string[]> {
  if (!isAppStorageAvailable()) return [];
  const files = await appStorageList(IDB_MIRROR_PREFIX);
  const head = `${IDB_MIRROR_PREFIX}/`;
  return files
    .filter((f) => f.startsWith(head) && f.endsWith('.json'))
    .map((f) => f.slice(head.length, -'.json'.length));
}

/**
 * Spiegel räumen + für die Sitzung verstummen — wipeLocalAccount() wartet
 * darauf, damit gelöschte Konten-Schlüssel nicht beim nächsten Start aus dem
 * Spiegel auferstehen. Browser/PWA: No-Op.
 *
 * 2949 (J F5): `true` nur, wenn danach keine Spiegel-Datei mehr liegt — wie
 * `clearStorageMirror`. Eine Leiche hier brächte Signal-/MLS-Schlüssel des
 * gelöschten Kontos beim nächsten Start zurück.
 */
export async function clearIdbMirror(): Promise<boolean> {
  if (!isAppStorageAvailable()) return true;
  silenced = true;
  dirtyDbs.clear();
  lastPayload.clear();
  if (dumpTimer) {
    clearTimeout(dumpTimer);
    dumpTimer = null;
  }
  if (dumpRunning) await dumpRunning.catch(() => undefined);
  return clearMirrorFiles(IDB_MIRROR_PREFIX);
}

/**
 * Alle Dateien unter `prefix` löschen — zwei Durchgänge (ein IPC-Ruckler soll
 * nicht gleich das Konto zurückbringen), danach nachlisten. `true` = leer.
 * Geteilt mit `clearStorageMirror` (hier, weil dieses Modul nur app-storage braucht).
 */
export async function clearMirrorFiles(prefix: string): Promise<boolean> {
  for (let pass = 0; pass < 2; pass++) {
    let files: string[];
    try {
      files = await appStorageList(prefix);
    } catch {
      continue;
    }
    if (files.length === 0) return true;
    for (const file of files) {
      try { await appStorageDelete(file); } catch { /* der nächste Durchgang versucht es erneut */ }
    }
  }
  try {
    return (await appStorageList(prefix)).length === 0;
  } catch {
    return false;
  }
}

declare global {
  interface Window {
    __aregolandIdbRestoreFailed?: boolean;
  }
}
