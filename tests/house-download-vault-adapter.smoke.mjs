// 4015f — the bound vault and opening a bound entry run on the core (card 6
// part 8f): `space-download-vault.ts` and `space-download-open.ts` are
// adapters. This drives the real adapters over the real core with a small
// IndexedDB stand-in.
//
//   1 the keys and a whole entry: put, read with its version, foreign refused
//   2 a chunked entry: begun unfinished (not there), the same version goes on, finished it lies here
//   3 the "lay here" list: kept after finishing, forgotten on drop, at most 500
//   4 opening: SVG as text, PDF not at all, the blob limit, locked and not bound refused first
//
// The whole open flow (entitlement, stream, wrong bytes, cleared by the system)
// stays proven end to end by tests/space-download-vault.smoke.mjs.
//
// MUTANT (tests/mutants/tests/house-download-vault-adapter.smoke.mjs.patch):
// the adapter goes on over another profile's head → ✗ 2.
//
// Lauf: npx tsx tests/house-download-vault-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

// The store's rows, key ranges, owner indexes and an aborting transaction.
const rows = new Map();
const inRange = (key, r) => (r && typeof r === "object" && "lower" in r ? key >= r.lower && key <= r.upper : key === (r && typeof r === "object" && "only" in r ? r.only : r));
const cursorReq = (hits) => {
  const req = {};
  let i = 0;
  const step = () => queueMicrotask(() => {
    if (i >= hits.length) { req.result = null; req.onsuccess?.(); return; }
    const row = hits[i++];
    req.result = { value: row, key: row.key, primaryKey: row.key, continue: step, delete: () => rows.delete(row.key) };
    req.onsuccess?.();
  });
  step();
  return req;
};
const objectStore = {
  put: (v) => { rows.set(v.key, v); return {}; },
  get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
  delete: (k) => { for (const key of [...rows.keys()]) if (inRange(key, k)) rows.delete(key); return {}; },
  openCursor: (range) => cursorReq([...rows.values()].filter((r) => inRange(r.key, range)).sort((a, b) => (a.key < b.key ? -1 : 1))),
  indexNames: { contains: () => false },
  createIndex: () => {},
  index: (name) => {
    const open = (range) => cursorReq([...rows.values()].filter((r) => (name === "owner" ? r.ownerDeviceId === range.only : r.ownerDeviceId === range.only[0] && r.spaceId === range.only[1])));
    return { openCursor: open, openKeyCursor: open };
  },
};
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => objectStore,
        transaction: () => {
          let aborted = false;
          const tx = { objectStore: () => objectStore, abort: () => { aborted = true; queueMicrotask(() => tx.onabort?.()); } };
          setTimeout(() => { if (!aborted) tx.oncomplete?.(); }, 0);
          return tx;
        },
        close() {},
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.IDBKeyRange = { only: (v) => ({ only: v }), bound: (lower, upper) => ({ lower, upper }) };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const v = await import("../src/app/lib/space-download-vault.ts");
const open = await import("../src/app/lib/space-download-open.ts");
const { setAppLockedNow } = await import("../src/app/auth/app-lock.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const refused = async (run) => { try { await run(); return ""; } catch (e) { return e.name; } };

async function person() {
  const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), pub: id.publicKeyJwk, priv: id.privateKeyJwk };
}
function actAs(p) {
  ls.set("aregoland_identity", JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.pub, privateKeyJwk: p.priv, keyType: "jwk", displayName: "T", createdAt: "2026-01-01T00:00:00.000Z" }));
}
const A = await person();
const B = await person();
const S = "space-4015f";
const blob = (n) => new Blob([new Uint8Array(n).fill(3)]);
const whole = { spaceId: S, entryId: "e1", keyId: "k1", contentHash: "aa", fileName: "a.bin", mimeType: "application/octet-stream", sizeBytes: 9 };
const chunked = { spaceId: S, entryId: "e2", chunkBytes: 8, chunkCount: 2, cipherBytes: 200, keyId: "k1", contentHash: "bb", fileName: "f.mp4", mimeType: "video/mp4", sizeBytes: 16 };

// 1
ok(v.vaultKey(S, "e1") === `${S}/e1` && v.vaultChunkKey(S, "e1", 3) === `${S}/e1#3`, "1 the keys");
actAs(A);
await v.putVaultEntry({ ...whole, cipher: blob(30) });
const row = rows.get(`${S}/e1`);
ok(row.ownerDeviceId === A.deviceId && row.blob.size === 30 && typeof row.storedAt === "string", "1 a whole entry lies as A's ciphertext");
ok((await v.getVaultCipher(S, "e1", { keyId: "k1" }))?.size === 30 && (await v.getVaultCipher(S, "e1", { keyId: "k2" })) === null, "1 read only with its version");
actAs(B);
ok((await refused(() => v.putVaultEntry({ ...whole, cipher: blob(5) }))) === "VaultForeignOwnerError" && rows.get(`${S}/e1`).ownerDeviceId === A.deviceId, "1 another profile is refused, A's row stays");
ok(!(await v.hasVaultEntry(S, "e1")), "1 another profile does not see it");

// 2
actAs(A);
ok((await v.beginVaultChunks(chunked)) === false && !(await v.hasVaultEntry(S, "e2")), "2 begun, unfinished, not there");
await v.putVaultChunk(S, "e2", 0, blob(10));
ok((await v.beginVaultChunks(chunked)) === true && rows.has(`${S}/e2#0`), "2 the same version goes on, the piece stays");
actAs(B);
ok((await refused(() => v.beginVaultChunks(chunked))) === "VaultForeignOwnerError", "2 another profile cannot go on over A's head");
actAs(A);
await v.putVaultChunk(S, "e2", 1, blob(10));
ok([...(await v.listVaultChunkIndexes(S, "e2"))].sort().join() === "0,1", "2 both pieces lie here");
await v.finishVaultChunks(S, "e2");
ok((await v.hasVaultEntry(S, "e2")) && !("pending" in rows.get(`${S}/e2`)), "2 finished, it lies here");
const listed = await v.listVaultEntries(S);
ok(listed.length === 2 && listed.every((r) => !("blob" in r)) && listed[0].entryId === "e2", "2 the list: heads only, no bytes, newest first", JSON.stringify(listed.map((r) => r.entryId)));

// 3
ok(v.wasKeptOnDevice(S, "e2"), "3 a finished entry is kept");
await v.dropVaultEntry(S, "e2");
ok(!v.wasKeptOnDevice(S, "e2") && !rows.has(`${S}/e2#0`), "3 dropped: forgotten, no piece left");
ls.set("aregoland_space_download_kept_v1", JSON.stringify(Array.from({ length: 700 }, (_, i) => ({ owner: A.deviceId, key: `${S}/k${i}` }))));
await v.putVaultEntry({ ...whole, entryId: "e9", cipher: blob(4) });
ok(JSON.parse(ls.get("aregoland_space_download_kept_v1")).length === 500, "3 at most 500 marks");
const cleared = await v.clearOwnVault();
ok(cleared === 2 && (await v.listVaultEntries()).length === 0, "3 a clear counts entries, not pieces", String(cleared));

// 4
ok(open.viewerShapeFor("Image/SVG+XML; x") === "text" && open.viewerShapeFor("application/pdf") === "none" && open.viewerShapeFor("video/mp4") === "video", "4 SVG as text, PDF not at all");
Object.defineProperty(globalThis, "navigator", { value: { deviceMemory: 4 }, configurable: true, writable: true });
ok(open.blobViewLimitBytes() === 1832910848, "4 a 4 GB device carries 1748 MB on the blob way", String(open.blobViewLimitBytes()));
Object.defineProperty(globalThis, "navigator", { value: { deviceMemory: Infinity }, configurable: true, writable: true });
ok(open.blobViewLimitBytes() === open.BLOB_VIEW_MAX_BYTES, "4 never above the 2 GiB wall");
ok((await refused(() => open.openBoundDownload({ access: "open", spaceId: S, id: "e1" }))) === "Error", "4 an open entry is no bound one");
setAppLockedNow(true);
ok((await refused(() => open.openBoundDownload({ access: "bound", spaceId: S, id: "e1" }))) === "AppLockedError", "4 locked: nothing");
setAppLockedNow(false);

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
