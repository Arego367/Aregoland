// Aufgabe 418f (Wolke-Krypto Schritt 2/5, Card 6.74 / 10.7): lokaler Cache der
// empfangenen Ordner-Schlüssel.
//
// Wozu: Der Gründer verteilt den per ECIES gewrappten Ordner-Schlüssel
// (`space-cloud-folder-key.ts`, Schritt 1) über die Haus-Sync an die
// berechtigten Leser. Hat der Empfänger den Schlüssel einmal entpackt
// (`unwrapFolderKey`), muss er das rohe AES-256-Material lokal behalten, um
// künftige Datei-Downloads zu entschlüsseln (Schritt 3) — analog dem
// MLS-Epoch-Cache (`mls/cloud-exporter-cache.ts`), nur dass der Schlüssel hier
// nicht aus einem Gruppen-Secret abgeleitet, sondern als fertiges Material
// zugestellt wird.
//
// Cache-Schlüssel `(spaceId, folderId, keyId)`. Mehrere `keyId`-Generationen
// pro Ordner koexistieren: „Recht entziehen" erzeugt eine neue `keyId`, alte
// Dateien bleiben über den alten Schlüssel lesbar. `loadLatestFolderKey` wählt
// die jüngste Generation (höchstes `setAt`) für neue Uploads; `loadFolderKey`
// zieht eine konkrete `keyId` für einen Download.
//
// IndexedDB statt localStorage, weil hier rohes Schlüssel-Material liegt und der
// MLS-Cache dasselbe Muster nutzt (kein neues Storage-Konzept erfinden).

import type { FolderKey } from '@/app/lib/space-cloud-folder-key';
import { cardsReady, whenCards, queryCard, CoreCard } from '@/app/lib/core/app-core';

const DB_NAME = 'aregoland-space-cloud-folder-keys';
const DB_VERSION = 1;
const STORE = 'folderKeys';

export interface CachedFolderKey {
  /** Composite-Key `${spaceId}::${folderId}::${keyId}` */
  key: string;
  spaceId: string;
  folderId: string;
  keyId: string;
  /** Rohes AES-256-Schlüsselmaterial (32 Byte), Base64-kodiert. */
  keyBytesBase64: string;
  /** Wer den Schlüssel gesetzt hat (Gründer-DeviceId). */
  setBy: string;
  /** ISO-Datum der Verteilung — bestimmt die „jüngste" Generation. */
  setAt: string;
  updatedAt: number;
  /**
   * Who vouched for this generation on arrival. `authority` = it came from the
   * founder or an admin (the distributors of restricted keys); `member` = it came
   * from a plain member (the small-house first-upload mint). A member key stays
   * readable, but as soon as an authority generation exists for the folder, new
   * uploads never pick a member key — a member cannot plant the key the others
   * then write with. Missing on rows written before this field: treated as
   * `authority` (nothing already stored changes its role).
   */
  trust?: FolderKeyTrust;
}

export type FolderKeyTrust = 'authority' | 'member';

function trustOf(rec: Pick<CachedFolderKey, 'trust'>): FolderKeyTrust {
  return rec.trust === 'member' ? 'member' : 'authority';
}

/**
 * The generation new uploads use: the newest AUTHORITY generation; only when the
 * folder has none, the newest member generation. Ordering by `setAt` (ISO).
 */
// 3835cr: which row is laid down and which generation is the latest are the
// core's (`core/src/cards/cloud/house_keys.rs`, part `houseKeys`, card 10
// 10.54) — it sees a row's stamp and trust and whether the bytes match, never
// the key itself.
const askKeys = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { houseKeys: q });

/** none here → insert; the same bytes from an authority lift a member row → upgrade; else keep. */
function cacheDecision(existing: { sameBytes: boolean; trust?: FolderKeyTrust } | null, trust: FolderKeyTrust): 'insert' | 'upgrade' | 'keep' {
  return askKeys({ q: 'cacheDecision', existing: existing === null ? null : JSON.stringify(existing), trust });
}

/** An authority row before any member row, then the newest `setAt`. */
function pickLatest<T extends Pick<CachedFolderKey, 'setAt' | 'trust'>>(rows: readonly T[]): T | null {
  const at = askKeys<number | null>({ q: 'pickLatest', rows: JSON.stringify(rows.map((r) => ({ setAt: r.setAt, trust: r.trust }))) });
  return at === null ? null : rows[at];
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('space_cloud_folder_key_cache_indexeddb_unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('folder', 'folderId', { unique: false });
        store.createIndex('space', 'spaceId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Open, run one transaction's work, close. Every call used to open a fresh
 * connection and leave it open; and an aborted transaction (quota, another tab
 * deleting the database) settled nothing, so the caller hung. Now the connection
 * is closed when the work is done, and abort rejects like an error.
 */
async function withStore<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore, tx: IDBTransaction, done: (v: T) => void, fail: (e: unknown) => void) => void,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      let settled = false;
      const done = (v: T) => { if (!settled) { settled = true; resolve(v); } };
      const fail = (e: unknown) => { if (!settled) { settled = true; reject(e); } };
      const tx = db.transaction(STORE, mode);
      tx.onerror = () => fail(tx.error);
      tx.onabort = () => fail(tx.error ?? new Error('space_cloud_folder_key_cache_tx_aborted'));
      work(tx.objectStore(STORE), tx, done, fail);
    });
  } finally {
    db.close();
  }
}

function recordKey(spaceId: string, folderId: string, keyId: string): string {
  return `${spaceId}::${folderId}::${keyId}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK) as unknown as number[]);
  }
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toFolderKey(rec: CachedFolderKey): FolderKey {
  return { keyId: rec.keyId, keyBytes: base64ToBytes(rec.keyBytesBase64) };
}

/**
 * Legt einen entpackten Ordner-Schlüssel im lokalen Cache ab.
 *
 * A generation that is already here is NOT rewritten: its `setBy`/`setAt` are
 * the first word on it, and a later copy (a redistribution, a catch-up answer,
 * a forged push) may not move it to "newest" or claim another setter. The one
 * change allowed is an upgrade of `trust` from `member` to `authority`, when the
 * founder or an admin vouches for the SAME key bytes.
 */
export async function cacheFolderKey(args: {
  spaceId: string;
  folderId: string;
  folderKey: FolderKey;
  setBy: string;
  setAt: string;
  trust?: FolderKeyTrust;
}): Promise<void> {
  if (!cardsReady()) await whenCards();
  if (typeof indexedDB === 'undefined') return;
  const trust: FolderKeyTrust = args.trust === 'member' ? 'member' : 'authority';
  const full: CachedFolderKey = {
    key: recordKey(args.spaceId, args.folderId, args.folderKey.keyId),
    spaceId: args.spaceId,
    folderId: args.folderId,
    keyId: args.folderKey.keyId,
    keyBytesBase64: bytesToBase64(args.folderKey.keyBytes),
    setBy: args.setBy,
    setAt: args.setAt,
    updatedAt: Date.now(),
    trust,
  };
  await withStore<void>('readwrite', (store, tx, done, fail) => {
    const req = store.get(full.key);
    req.onsuccess = () => {
      const existing = req.result as CachedFolderKey | undefined;
      const decision = cacheDecision(existing ? { sameBytes: existing.keyBytesBase64 === full.keyBytesBase64, trust: existing.trust } : null, trust);
      let row: CachedFolderKey | null = null;
      if (decision === 'insert') row = full;
      else if (decision === 'upgrade') row = { ...existing!, trust: 'authority', updatedAt: Date.now() };
      // Otherwise leave the stored row as it is.
      if (!row) { done(); return; }
      tx.oncomplete = () => done();
      store.put(row);
    };
    req.onerror = () => fail(req.error);
  });
}

/** Holt eine konkrete `keyId`-Generation eines Ordners (Download-Pfad). */
export async function loadFolderKey(
  spaceId: string,
  folderId: string,
  keyId: string,
): Promise<FolderKey | null> {
  if (typeof indexedDB === 'undefined') return null;
  return withStore<FolderKey | null>('readonly', (store, _tx, done, fail) => {
    const req = store.get(recordKey(spaceId, folderId, keyId));
    req.onsuccess = () => done(req.result ? toFolderKey(req.result as CachedFolderKey) : null);
    req.onerror = () => fail(req.error);
  });
}

/** Wählt die jüngste Schlüssel-Generation eines Ordners (Upload-Pfad / „mit
 *  welchem Schlüssel verschlüssele ich neu"). `null`, wenn keiner gecacht ist.
 *  An authority generation always wins over a member one ({@link pickLatest}). */
export async function loadLatestFolderKey(
  spaceId: string,
  folderId: string,
): Promise<FolderKey | null> {
  if (!cardsReady()) await whenCards();
  if (typeof indexedDB === 'undefined') return null;
  return withStore<FolderKey | null>('readonly', (store, _tx, done, fail) => {
    const req = store.index('folder').getAll(folderId);
    req.onsuccess = () => {
      const rows = (req.result as CachedFolderKey[]).filter((r) => r.spaceId === spaceId);
      const best = pickLatest(rows);
      done(best ? toFolderKey(best) : null);
    };
    req.onerror = () => fail(req.error);
  });
}

/** Eine Schlüssel-Generation mit ihren Verteil-Metadaten — Grundlage des
 *  Catch-up-Antwort-Pfads (`respondToFolderKeyRequest`): der Verteiler wrappt
 *  seine eigenen Generationen frisch für den Anfrager und braucht dafür
 *  `setBy`/`setAt` (Generations-Ordnung beim Empfänger bleibt erhalten). */
export interface FolderKeyGeneration {
  folderId: string;
  folderKey: FolderKey;
  setBy: string;
  setAt: string;
  trust: FolderKeyTrust;
}

/** Enumeriert ALLE gecachten Schlüssel-Generationen eines Raums (jede `keyId`,
 *  auch überholte — alte Dateien bleiben nur über ihre alte Generation lesbar).
 *  Antwort-Seite des P2P-Catch-ups: der Verteiler beantwortet daraus die
 *  Schlüssel-Anfrage eines Mitglieds nach Offline-Phase / Neuinstallation. */
export async function loadAllFolderKeyGenerationsForSpace(spaceId: string): Promise<FolderKeyGeneration[]> {
  if (typeof indexedDB === 'undefined') return [];
  return withStore<FolderKeyGeneration[]>('readonly', (store, _tx, done, fail) => {
    const req = store.index('space').getAll(spaceId);
    req.onsuccess = () => {
      const rows = req.result as CachedFolderKey[];
      done(rows.map((r) => ({
        folderId: r.folderId, folderKey: toFolderKey(r), setBy: r.setBy, setAt: r.setAt, trust: trustOf(r),
      })));
    };
    req.onerror = () => fail(req.error);
  });
}

/** The generation new uploads of each folder use ({@link pickLatest}), with its
 *  distribution metadata. Basis of the join redistribution, which must pass
 *  `setBy`/`setAt` on unchanged. */
export async function loadLatestFolderKeyGenerationsForSpace(spaceId: string): Promise<Map<string, FolderKeyGeneration>> {
  if (!cardsReady()) await whenCards();
  const byFolder = new Map<string, FolderKeyGeneration[]>();
  for (const g of await loadAllFolderKeyGenerationsForSpace(spaceId)) {
    const list = byFolder.get(g.folderId) ?? [];
    list.push(g);
    byFolder.set(g.folderId, list);
  }
  const out = new Map<string, FolderKeyGeneration>();
  for (const [folderId, list] of byFolder) {
    const best = pickLatest(list);
    if (best) out.set(folderId, best);
  }
  return out;
}

/** 418n — Enumeriert die JÜNGSTE Schlüssel-Generation JEDES Ordners eines Raums.
 *  Map `folderId → jüngster FolderKey`. Grundlage der Nachverteilung an ein neu
 *  beigetretenes Mitglied (`redistributeFolderKeysToMember`): der Annehmende
 *  reicht dem Neuen die geltenden raum-weiten Ordner-Schlüssel nach, damit er
 *  bereits abgelegte verschlüsselte Dateien (und Namen, 418m) lesen kann. */
export async function loadLatestFolderKeysForSpace(spaceId: string): Promise<Map<string, FolderKey>> {
  const out = new Map<string, FolderKey>();
  for (const [folderId, g] of await loadLatestFolderKeyGenerationsForSpace(spaceId)) out.set(folderId, g.folderKey);
  return out;
}

/**
 * 1197t: ALLE Schlüssel-Generationen eines Hauses vom Gerät nehmen. Gehört zum
 * Räumen nach einem Rauswurf (`space-purge.ts`, Card 6.98) — und ist dort der
 * wichtigste Schritt: hier liegt ROHES AES-256-Material für die Ordner der
 * Haus-Wolke. Bleibt es liegen, sind die Dateien nicht weg, sondern nur zugedeckt.
 *
 * Über den `space`-Index, damit nicht der ganze Speicher durchgegangen werden
 * muss. Liefert die Anzahl der geräumten Generationen.
 */
export async function forgetFolderKeysForSpace(spaceId: string): Promise<number> {
  if (!spaceId || typeof indexedDB === 'undefined') return 0;
  return withStore<number>('readwrite', (store, tx, done, fail) => {
    const req = store.index('space').getAllKeys(spaceId);
    req.onsuccess = () => {
      const keys = req.result as IDBValidKey[];
      for (const k of keys) store.delete(k);
      tx.oncomplete = () => done(keys.length);
    };
    req.onerror = () => fail(req.error);
  });
}

// ── 3835cr: the rules, one call each ─────────────────────────────────────────
// The vectors (`scripts/native-shared/vectors/house-keys.ts`) drive these.
export const folderKeyCacheRules = {
  cacheDecision: (existing: { sameBytes: boolean; trust?: FolderKeyTrust } | null, trust: FolderKeyTrust) => cacheDecision(existing, trust),
  pickLatest: <T extends Pick<CachedFolderKey, 'setAt' | 'trust'>>(rows: readonly T[]): T | null => pickLatest(rows),
};
