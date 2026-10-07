// Smoke: Nest byte owners are kept PER PROFILE (3041k, review 3040 T5).
//
// Holds commit 55411edf (task 2949an) in `src/app/lib/nest/nest-byte-store.ts`:
// the store is content-addressed (one row per fingerprint), but every row
// carries `owners` — the device ids of the profiles that hold it, taken from
// the active identity (`loadIdentity().deviceId`, localStorage key
// `aregoland_identity`). A second profile on the same device must not see,
// read, or delete the first profile's bytes, and its own writes must not take
// the first profile's hold away.
//
// Driven against the REAL module; only browser globals are faked (one
// localStorage, one in-memory IndexedDB — a single device, two profiles).
// Checked:
//   1. Profile A stores an object; A sees it and reads its bytes.
//   2. Switch to profile B: B does not see A's object (has/get).
//   3. B stores the same fingerprint and a fingerprint of its own; B deletes
//      the shared one again — A's hold on the row survives all of it.
//   4. Back on A: A's object is intact (has/get, same bytes); B's own object
//      is not visible to A.
//
// Run:  npx tsx tests/nest-byte-owners-profile.smoke.mjs

import { createHash } from "node:crypto";

let failed = 0;
let passed = 0;
const ok = (cond, label, extra = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (extra ? `  (${extra})` : ""));
  if (cond) passed++; else failed++;
};

// ── Browser stand-ins: one device, one localStorage, one IndexedDB ───────────
const ls = {};
globalThis.localStorage = {
  getItem: (k) => (k in ls ? ls[k] : null),
  setItem: (k, v) => { ls[k] = String(v); },
  removeItem: (k) => { delete ls[k]; },
  key: (i) => Object.keys(ls)[i] ?? null,
  get length() { return Object.keys(ls).length; },
};
/** DB name → store name → Map(key → row). */
const idb = new Map();
const later = (fn) => queueMicrotask(fn);
function request(compute) {
  const r = {};
  later(() => { try { r.result = compute(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } });
  return r;
}
globalThis.indexedDB = {
  open(dbName) {
    const req = {};
    later(() => {
      if (!idb.has(dbName)) idb.set(dbName, new Map());
      const stores = idb.get(dbName);
      const storeApi = (name) => {
        const rows = stores.get(name);
        return {
          put: (v) => request(() => { rows.set(v.hash, structuredClone(v)); }),
          get: (k) => request(() => (rows.has(k) ? structuredClone(rows.get(k)) : undefined)),
          getKey: (k) => request(() => (rows.has(k) ? k : undefined)),
          delete: (k) => request(() => { rows.delete(k); }),
          getAll: () => request(() => [...rows.values()].map((r) => structuredClone(r))),
          createIndex: () => {},
        };
      };
      req.result = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n) => { stores.set(n, new Map()); return storeApi(n); },
        transaction: (n) => {
          const tx = { objectStore: () => storeApi(n) };
          setTimeout(() => tx.oncomplete?.(), 0);
          return tx;
        },
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true });

/** Switch the active profile on this device (what loadIdentity reads). */
const useProfile = (deviceId) => { ls.aregoland_identity = JSON.stringify({ deviceId }); };
/** Raw peek at a stored row (bypasses the module's owner filter). */
const rawRow = (hash) => idb.get("aregoland-nest-bytes")?.get("objects")?.get(hash);

const store = await import("../src/app/lib/nest/nest-byte-store.ts");

const sha = (s) => createHash("sha256").update(s).digest("hex");
const BYTES_A = "photo of profile A";
const H = sha(BYTES_A);
const BYTES_B_OWN = "document of profile B";
const H_B = sha(BYTES_B_OWN);
const obj = (hash, name, text, area = "photos") => ({
  hash, area, name, mime: "application/octet-stream", sizeBytes: text.length,
  blob: new Blob([text]), storedAt: "2026-10-08T00:00:00.000Z",
});

// ── 1. Profile A records an owner ────────────────────────────────────────────
useProfile("profile-A");
await store.putNestByteObject(obj(H, "a.jpg", BYTES_A));
ok(await store.hasNestByteObject(H), "A: has its own object");
{
  const got = await store.getNestByteObject(H);
  ok(got && (await got.blob.text()) === BYTES_A, "A: reads its own bytes");
}
ok(JSON.stringify(rawRow(H)?.owners) === JSON.stringify(["profile-A"]),
  "row owners = [profile-A]", JSON.stringify(rawRow(H)?.owners));

// ── 2. Profile B does not see A's owner record ───────────────────────────────
useProfile("profile-B");
ok((await store.hasNestByteObject(H)) === false, "B: does not see A's object (has)");
ok((await store.getNestByteObject(H)) === null, "B: cannot read A's object (get)");
ok(JSON.stringify(rawRow(H)?.owners) === JSON.stringify(["profile-A"]),
  "B's read did not adopt A's row", JSON.stringify(rawRow(H)?.owners));

// ── 3. B's writes do not change A's hold ─────────────────────────────────────
await store.deleteNestByteObject(H);
ok(rawRow(H) !== undefined, "B's delete of A's object is a no-op (row still there)");
await store.putNestByteObject(obj(H, "b-copy.jpg", BYTES_A));
{
  const owners = rawRow(H)?.owners ?? [];
  ok(owners.includes("profile-A") && owners.includes("profile-B") && owners.length === 2,
    "B's put of the same fingerprint adds B, keeps A", JSON.stringify(owners));
}
ok(await store.hasNestByteObject(H), "B: now holds the fingerprint itself");
await store.putNestByteObject(obj(H_B, "b.pdf", BYTES_B_OWN, "documents"));
ok(JSON.stringify(rawRow(H_B)?.owners) === JSON.stringify(["profile-B"]),
  "B's own object owned by B only", JSON.stringify(rawRow(H_B)?.owners));
await store.deleteNestByteObject(H);
ok(JSON.stringify(rawRow(H)?.owners) === JSON.stringify(["profile-A"]),
  "B's delete drops only B's hold, A's stays", JSON.stringify(rawRow(H)?.owners));
ok((await store.hasNestByteObject(H)) === false, "B: no longer sees the fingerprint after its delete");

// ── 4. Back on A: A's owner record is intact ─────────────────────────────────
useProfile("profile-A");
ok(await store.hasNestByteObject(H), "A again: still has its object");
{
  const got = await store.getNestByteObject(H);
  ok(got && (await got.blob.text()) === BYTES_A, "A again: bytes intact");
}
ok((await store.hasNestByteObject(H_B)) === false, "A again: does not see B's own object");
ok((await store.getNestByteObject(H_B)) === null, "A again: cannot read B's own object");
await store.deleteNestByteObject(H_B);
ok(rawRow(H_B) !== undefined, "A's delete of B's object is a no-op");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
