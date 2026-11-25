/**
 * An IndexedDB stand-in with compound keys, key ranges and cursors in key
 * order — what `file-chunk-store.ts` and `chat-media.ts` need, and what the
 * shared `installEnv` store does not have. Taken from
 * `tests/space-chat-files-transfer.smoke.mjs` (5201g). Returns the restore.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export function installChunkIdb(): () => void {
  const g = globalThis as any;
  const before = { indexedDB: g.indexedDB, IDBKeyRange: g.IDBKeyRange };
function cmpKey(a: any, b: any) {
  const rank = (k: any) => (typeof k === 'number' ? 0 : typeof k === 'string' ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (rank(a) === 2) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (i >= a.length) return -1;
      if (i >= b.length) return 1;
      const c = cmpKey(a[i], b[i]);
      if (c !== 0) return c;
    }
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}
g.IDBKeyRange = { bound: (lower: any, upper: any) => ({ lower, upper }) };

const databases = new Map<string, Map<string, any>>(); // dbName → Map<storeName, { keyPath, rows: Map }>

function tableOf(dbName: any, name: any) {
  return databases.get(dbName).get(name);
}

function makeTx(dbName: any) {
  const tx = { error: null, oncomplete: null, onerror: null, pending: 0, finished: false };
  const check = () => queueMicrotask(() => {
    if (tx.finished || tx.pending > 0) return;
    tx.finished = true;
    if (tx.error) tx.onerror?.({ target: tx });
    else tx.oncomplete?.({ target: tx });
  });
  const request = (compute: any) => {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
    tx.pending++;
    queueMicrotask(() => {
      try {
        req.result = compute();
        req.onsuccess?.({ target: req });
      } catch (err) {
        req.error = err;
        tx.error = err;
        req.onerror?.({ target: req });
      }
      tx.pending--;
      check();
    });
    return req;
  };
  const storeApi = (name: any) => {
    const t = tableOf(dbName, name);
    const keyOf = (v: any) => (Array.isArray(t.keyPath) ? t.keyPath.map((p: any) => v[p]) : v[t.keyPath]);
    const inRange = (k: any, r: any) => !r || (cmpKey(k, r.lower) >= 0 && cmpKey(k, r.upper) <= 0);
    const cursor = (range: any, withValue: any) => {
      const req = { result: undefined, onsuccess: null, onerror: null };
      const hits = [...t.rows.values()].sort((x: any, y: any) => cmpKey(x.key, y.key)).filter((r: any) => inRange(r.key, range));
      let i = 0;
      const step = () => {
        tx.pending++;
        queueMicrotask(() => {
          const row = hits[i++];
          req.result = row
            ? { key: row.key, primaryKey: row.key, value: withValue ? row.value : undefined, continue: step }
            : null;
          req.onsuccess?.({ target: req });
          tx.pending--;
          check();
        });
      };
      step();
      return req;
    };
    return {
      indexNames: { contains: () => true },
      createIndex: () => {},
      index: () => ({ openCursor: () => cursor({ lower: [], upper: [] }, true), openKeyCursor: () => cursor({ lower: [], upper: [] }, false) }),
      put: (value: any) => request(() => {
        const k = keyOf(value);
        t.rows.set(JSON.stringify(k), { key: k, value: structuredClone(value) });
        return k;
      }),
      get: (k: any) => request(() => t.rows.get(JSON.stringify(k))?.value),
      getKey: (k: any) => request(() => (t.rows.has(JSON.stringify(k)) ? k : undefined)),
      delete: (k: any) => request(() => { t.rows.delete(JSON.stringify(k)); }),
      openCursor: (range: any) => cursor(range, true),
      openKeyCursor: (range: any) => cursor(range, false),
    };
  };
  tx.objectStore = storeApi;
  check();
  return tx;
}

g.indexedDB = {
  open: (dbName: any) => {
    const req = { result: undefined, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
    queueMicrotask(() => {
      const fresh = !databases.has(dbName);
      if (fresh) databases.set(dbName, new Map());
      const stores = databases.get(dbName);
      const db = {
        objectStoreNames: { contains: (n: any) => stores.has(n) },
        createObjectStore: (n: any, opts: any) => {
          stores.set(n, { keyPath: opts.keyPath, rows: new Map() });
          return makeTx(dbName).objectStore(n);
        },
        transaction: () => makeTx(dbName),
        close: () => {},
        onversionchange: null,
      };
      req.result = db;
      req.transaction = { objectStore: (n: any) => makeTx(dbName).objectStore(n) };
      if (fresh) req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
  return () => { g.indexedDB = before.indexedDB; g.IDBKeyRange = before.IDBKeyRange; };
}
