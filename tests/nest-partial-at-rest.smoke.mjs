// Smoke: the Nest partial store seals its windows at rest (4889; card 10
// §10.65 row `nest-partial-store.ts`, card 0 0.79 point 14).
//
// A contact's big mail body (4353e), a mesh transfer between own devices
// (2916g) and a big fetched medium (4352c) lie window by window in IndexedDB
// `aregoland-nest-partials` until they are whole. Driven: the REAL store
// (`nest-partial-store.ts`) with the REAL at-rest key of the chat media
// (`media-at-rest.ts`) over an IndexedDB stand-in that keeps what was put.
//
//   1. after a put, the stored row holds none of 256 32-byte runs spread over
//      the plain window
//      and is marked sealed,
//   2. read back, the window is the plain bytes again; `heldNestWindows`
//      names it without opening,
//   3. a sealed window copied under another content hash or another window
//      number does not open — it is not counted and is deleted,
//   4. a plain row from before 4889 (no seal mark) is not trusted: not
//      counted, deleted,
//   5. drop empties the content.
//
// Mutant (tests/mutants/tests/nest-partial-at-rest.smoke.mjs.patch): the
// window is put plain under the seal mark — 1 goes red.
//
// Run:  npx tsx tests/nest-partial-at-rest.smoke.mjs

import { randomBytes } from "node:crypto";

let failed = 0;
const ok = (label, cond, extra = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (extra ? `  (${extra})` : ""));
  if (!cond) failed++;
};

// ── IndexedDB stand-in: DB → store → Map(key → structured clone) ────────────
const dbs = new Map();
const later = (fn) => queueMicrotask(fn);
globalThis.indexedDB = {
  open(name) {
    const req = {};
    later(() => {
      const fresh = !dbs.has(name);
      if (fresh) dbs.set(name, new Map());
      const stores = dbs.get(name);
      const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n, opts) => {
          stores.set(n, { keyPath: opts?.keyPath ?? "id", rows: new Map() });
          return { createIndex: () => {} };
        },
        transaction: (n) => {
          let pending = 0;
          const tx = {};
          const settle = () => setTimeout(() => { if (pending === 0) tx.oncomplete?.(); else settle(); }, 0);
          const request = (fn) => {
            const r = {};
            pending++;
            later(() => { try { r.result = fn(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } pending--; });
            return r;
          };
          const st = () => stores.get(Array.isArray(n) ? n[0] : n);
          tx.objectStore = () => ({
            put: (v) => request(() => { st().rows.set(v[st().keyPath], { ...v }); }),
            get: (k) => request(() => st().rows.get(k)),
            delete: (k) => request(() => { st().rows.delete(k); }),
            getAll: () => request(() => [...st().rows.values()].map((v) => ({ ...v }))),
            index: (field) => ({ getAll: (val) => request(() => [...st().rows.values()].filter((v) => v[field] === val).map((v) => ({ ...v }))) }),
          });
          settle();
          return tx;
        },
      };
      req.result = db;
      if (fresh) req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

const partials = await import("../src/app/lib/nest/nest-partial-store.ts");
const rowsOf = () => dbs.get("aregoland-nest-partials").get("windows").rows;

/**
 * Does `hay` contain a run of `plain`? 256 aligned 32-byte blocks spread over
 * the plain bytes are looked for at every offset (a plain window put as it is
 * holds all of them; random sealed bytes none).
 */
function holdsRun(hay, plain) {
  const h = Buffer.from(hay);
  const blocks = Math.floor(plain.length / 32);
  const step = Math.max(1, Math.floor(blocks / 256));
  for (let b = 0; b < blocks; b += step) if (h.indexOf(Buffer.from(plain.subarray(b * 32, b * 32 + 32))) >= 0) return true;
  return false;
}

const H1 = "a".repeat(64);
const H2 = "b".repeat(64);
const w0 = new Uint8Array(randomBytes(300_000));
const w1 = new Uint8Array(randomBytes(5 * 1024 * 1024 + 77)); // over one seal segment

await partials.putNestWindow(H1, 0, new Blob([w0]));
await partials.putNestWindow(H1, 1, new Blob([w1]));

// 1 — sealed at rest
{
  const r0 = rowsOf().get(`${H1}:0`);
  const r1 = rowsOf().get(`${H1}:1`);
  const raw0 = new Uint8Array(await r0.blob.arrayBuffer());
  const raw1 = new Uint8Array(await r1.blob.arrayBuffer());
  ok("1: the stored window holds no run of its plain bytes", !holdsRun(raw0, w0) && !holdsRun(raw1, w1));
  ok("1: the row carries the seal mark", r0.sealed === 1 && r1.sealed === 1);
  ok("1: the sealed row is not the plain size (iv + tag per segment)", raw0.length === w0.length + 28 && raw1.length === w1.length + 2 * 28);
}

// 2 — read back opened; held names without opening
{
  const held = await partials.heldNestWindows(H1);
  ok("2: heldNestWindows names both windows", held.size === 2 && held.has(0) && held.has(1));
  const got = await partials.getNestWindows(H1);
  const g0 = new Uint8Array(await (got.get(0) ?? new Blob([])).arrayBuffer());
  const g1 = new Uint8Array(await (got.get(1) ?? new Blob([])).arrayBuffer());
  ok("2: getNestWindows opens them to the plain bytes", Buffer.compare(g0, w0) === 0 && Buffer.compare(g1, w1) === 0);
}

// 3 — a window moved under another hash or number does not open
{
  const r0 = { ...rowsOf().get(`${H1}:0`) };
  rowsOf().set(`${H2}:0`, { ...r0, key: `${H2}:0`, hash: H2 });
  rowsOf().set(`${H1}:5`, { ...r0, key: `${H1}:5`, win: 5 });
  const other = await partials.getNestWindows(H2);
  ok("3: under another hash it does not open", other.size === 0);
  ok("3: …and that row is deleted", !rowsOf().has(`${H2}:0`));
  const same = await partials.getNestWindows(H1);
  ok("3: under another window number it does not open, the true ones do", same.size === 2 && !same.has(5));
  ok("3: …and that row is deleted", !rowsOf().has(`${H1}:5`));
}

// 4 — a plain row from before 4889 is not trusted
{
  rowsOf().set(`${H2}:3`, { key: `${H2}:3`, hash: H2, win: 3, blob: new Blob([w0]), at: Date.now() });
  const held = await partials.heldNestWindows(H2);
  ok("4: a plain row from before is not counted as held", held.size === 0);
  ok("4: …and it is deleted", !rowsOf().has(`${H2}:3`));
  rowsOf().set(`${H2}:3`, { key: `${H2}:3`, hash: H2, win: 3, blob: new Blob([w0]), at: Date.now() });
  ok("4: getNestWindows does not hand it out either", (await partials.getNestWindows(H2)).size === 0 && !rowsOf().has(`${H2}:3`));
}

// 5 — drop empties the content
{
  await partials.dropNestWindows(H1);
  ok("5: drop empties the content", (await partials.heldNestWindows(H1)).size === 0 && rowsOf().size === 0);
}

console.log(failed ? `\n${failed} red` : "\nall green");
process.exit(failed ? 1 : 0);
