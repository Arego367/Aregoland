/**
 * The vault's second home (7123, `0 App Module.md` 0.88): chat texts lie in
 * IndexedDB instead of `localStorage`, whose end (5 MiB, 2,621,440 characters
 * on Safari, the iPhone and the Linux app) a handful of full chats reaches.
 *
 * Only the place differs. An entry is the same sealed bytes under the same
 * stored name as in `localStorage`; the vault reads both homes before the app
 * starts and answers from its view, so every reader stays synchronous.
 *
 * Here: which names live there, and the database with its transactions. No
 * app imports, like the vault itself.
 */

export const LARGE_DB = 'aregoland-vault-large';
const LARGE_STORE = 'entries';
/** An `indexedDB.open` can stay silent for good (WebKit); then it counts as failed. */
const OPEN_TIMEOUT_MS = 5_000;

/**
 * The 1:1 and group histories and the house chats, plain or in a put-away
 * profile's stand (`__p_<id>__…`, `profiles.ts`).
 */
const LARGE_NAMES = /^(?:__p_.+__)?aregoland_(?:msg_.*|space_chats|space_chats_unreadable)$/s;

export function isLargeName(name: string): boolean {
  return LARGE_NAMES.test(name);
}

function openLargeDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let over = false;
    const timer = setTimeout(() => { over = true; reject(new Error('vault_large_open_silent')); }, OPEN_TIMEOUT_MS);
    const fail = (e: unknown) => { clearTimeout(timer); over = true; reject(e instanceof Error ? e : new Error('vault_large_open')); };
    try {
      const req = indexedDB.open(LARGE_DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(LARGE_STORE)) req.result.createObjectStore(LARGE_STORE);
      };
      req.onsuccess = () => {
        if (over) { req.result.close(); return; }
        clearTimeout(timer);
        resolve(req.result);
      };
      req.onerror = () => fail(req.error);
    } catch (e) { fail(e); }
  });
}

interface Batch { os: IDBObjectStore; done: Promise<void> }

export class LargeStore {
  private db: IDBDatabase | null = null;
  private batch: Batch | null = null;

  /** Opens the database; throws when it does not open. */
  static async open(): Promise<LargeStore> {
    const s = new LargeStore();
    await s.connect();
    return s;
  }

  private async connect(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    const db = await openLargeDb();
    if (this.db) { db.close(); return this.db; }
    const gone = () => { if (this.db === db) { this.db = null; this.batch = null; } };
    // Closed by the browser (storage cleared, the iPhone's lost connection).
    db.onclose = gone;
    // The account wipe deletes every database: an open connection would block it.
    db.onversionchange = () => { db.close(); gone(); };
    this.db = db;
    return db;
  }

  /**
   * One transaction for everything written in one go (a profile switch moves
   * many entries: all of them or none). IndexedDB runs transactions of one
   * store in the order they were made, so a later write never lands first.
   */
  private open(): Batch {
    if (this.batch) return this.batch;
    if (!this.db) throw new Error('vault_large_closed');
    const tx = this.db.transaction(LARGE_STORE, 'readwrite');
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('vault_large_aborted'));
    });
    // Every writer of the batch hears of a failure itself; one that threw at its
    // own put has nobody waiting here.
    done.catch(() => undefined);
    const batch = { os: tx.objectStore(LARGE_STORE), done };
    this.batch = batch;
    queueMicrotask(() => { if (this.batch === batch) this.batch = null; });
    return batch;
  }

  /** Put (`null`: remove) one entry. Settles once the transaction is committed or has failed. */
  apply(storedKey: string, bytes: Uint8Array | null): Promise<void> {
    try {
      const { os, done } = this.open();
      if (bytes) os.put(bytes, storedKey);
      else os.delete(storedKey);
      return done;
    } catch (e) {
      this.batch = null;
      return Promise.reject(e);
    }
  }

  clear(): Promise<void> {
    try {
      const { os, done } = this.open();
      os.clear();
      return done;
    } catch (e) {
      this.batch = null;
      return Promise.reject(e);
    }
  }

  /** A fresh connection after a failed write. */
  async reconnect(): Promise<void> {
    const old = this.db;
    this.db = null;
    this.batch = null;
    try { old?.close(); } catch { /* it is gone */ }
    await this.connect();
  }

  async entries(): Promise<Array<[string, Uint8Array]>> {
    const db = await this.connect();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(LARGE_STORE, 'readonly');
      const os = tx.objectStore(LARGE_STORE);
      const keys = os.getAllKeys();
      const values = os.getAll();
      tx.oncomplete = () => {
        const out: Array<[string, Uint8Array]> = [];
        (keys.result as IDBValidKey[]).forEach((k, i) => {
          const v = values.result[i] as unknown;
          if (typeof k === 'string' && v instanceof Uint8Array) out.push([k, v]);
        });
        resolve(out);
      };
      tx.onabort = () => reject(tx.error ?? new Error('vault_large_read'));
    });
  }

  close(): void {
    this.db?.close();
    this.db = null;
    this.batch = null;
  }
}

/**
 * Two copies of one history that both claim to be the current one: a page of
 * an older version, which knows only `localStorage`, wrote beside the large
 * home. Both are kept — the large one, then every message of the other it does
 * not hold (by id). Channels of the house chats one by one.
 */
export function mergeLargeCopies(large: string, local: string): string {
  const parse = (s: string): unknown => { try { return JSON.parse(s) as unknown; } catch { return undefined; } };
  const a = parse(large);
  const b = parse(local);
  if (b === undefined) return large;
  if (a === undefined) return local;
  const idOf = (m: unknown) => (m as { id?: unknown } | null)?.id;
  const lists = (x: unknown[], y: unknown[]): unknown[] => {
    const held = new Set(x.map(idOf));
    return [...x, ...y.filter((m) => !held.has(idOf(m)))];
  };
  if (Array.isArray(a) && Array.isArray(b)) return JSON.stringify(lists(a, b));
  const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!plain(a) || !plain(b)) return large;
  const out: Record<string, unknown> = { ...a };
  for (const [channel, list] of Object.entries(b)) {
    const mine = out[channel];
    if (mine === undefined) out[channel] = list;
    else if (Array.isArray(mine) && Array.isArray(list)) out[channel] = lists(mine, list);
  }
  return JSON.stringify(out);
}

/** For the native restore, which runs before the vault opens: raw entries in and out. */
export async function withLargeStore<T>(fn: (s: LargeStore) => Promise<T>): Promise<T> {
  const s = await LargeStore.open();
  try { return await fn(s); } finally { s.close(); }
}
