// Smoke test for the 2949 E/J/H fixes of helper C (tile 10 Cloud audit).
//
// Covered (no browser; own localStorage / IndexedDB / Tauri-IPC stand-ins):
//   E F2  • a secret change drops the binary backup state (not only the package
//           state); `ownBinaryItemsSealedWithCurrentSecret` counts only items that
//           went up under the current secret; one-time catch-up for devices that
//           rotated before 2949
//         • chunked upload: fresh start takes the old marker down first; a secret
//           change mid-upload aborts before the marker (no mixed-key element)
//         • removed device may still know the provider access → reported
//   H7    • WCv2: a file uploaded on device A opens on device B (account wrap),
//           also with the previous secret during the grace period; header
//           tampering fails (AAD); WCv1 blobs still open
//   H LOW • master key recovery copy: written + read back; re-sealed with the new
//           secret after a rotation; a copy that does not open → key rotation
//           with the old key kept as read fallback
//   J F5  • mirror clear reports a delete that did not happen
//   J F12 • guardian mirror refuses far-future stamps; storage mirror skips
//           keys too long for the native store instead of retrying forever
//
// Runs as:  npx tsx tests/cloud-rekey-2949.smoke.mjs

import assert from "node:assert";

// ── localStorage ──────────────────────────────────────────────────────────────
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
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.dispatchEvent = () => true;

// ── IndexedDB (just what cloud-crypto uses) ───────────────────────────────────
const dbs = new Map(); // name → Map(store → Map(key → value))
function makeTx(data, storeName) {
  const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
  let pending = 0;
  let done = false;
  const settle = () => setTimeout(() => {
    if (pending === 0 && !done) { done = true; tx.oncomplete?.(); }
  }, 0);
  const op = (fn) => {
    const req = { onsuccess: null, onerror: null, result: undefined };
    pending++;
    setTimeout(() => {
      req.result = fn();
      req.onsuccess?.();
      pending--;
      settle();
    }, 0);
    return req;
  };
  const store = () => {
    if (!data.has(storeName)) data.set(storeName, new Map());
    return data.get(storeName);
  };
  tx.objectStore = () => ({
    get: (k) => op(() => store().get(k)),
    put: (v, k) => op(() => { store().set(k, v); return k; }),
    getAll: () => op(() => Array.from(store().values())),
    getAllKeys: () => op(() => Array.from(store().keys())),
  });
  settle();
  return tx;
}
globalThis.indexedDB = {
  open(name) {
    const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: undefined };
    setTimeout(() => {
      const fresh = !dbs.has(name);
      if (fresh) dbs.set(name, new Map());
      const data = dbs.get(name);
      req.result = {
        objectStoreNames: { contains: (s) => data.has(s) },
        createObjectStore: (s) => { data.set(s, new Map()); },
        transaction: (s) => makeTx(data, s),
        close: () => {},
        onversionchange: null,
      };
      if (fresh) req.onupgradeneeded?.();
      req.onsuccess?.();
    }, 0);
    return req;
  },
  deleteDatabase(name) {
    const req = { onsuccess: null };
    dbs.delete(name);
    setTimeout(() => req.onsuccess?.(), 0);
    return req;
  },
};

// ── Tauri IPC (app-storage commands) ──────────────────────────────────────────
const files = new Map();
const failDelete = new Set();
const failDeleteTimes = new Map(); // file → deletes that still fail
let failPut = false;
const b64 = (u8) => Buffer.from(u8).toString("base64");
globalThis.__TAURI_INTERNALS__ = {
  async invoke(cmd, args) {
    switch (cmd) {
      case "app_storage_write": {
        if (failPut) throw new Error("disk full");
        const prev = args.append ? files.get(args.storageKey) ?? new Uint8Array() : new Uint8Array();
        const add = Buffer.from(args.dataB64, "base64");
        const out = new Uint8Array(prev.length + add.length);
        out.set(prev, 0); out.set(add, prev.length);
        files.set(args.storageKey, out);
        return;
      }
      case "app_storage_rename":
        files.set(args.toKey, files.get(args.fromKey)); files.delete(args.fromKey); return;
      case "app_storage_stat":
        return files.has(args.storageKey) ? files.get(args.storageKey).length : null;
      case "app_storage_read": {
        const f = files.get(args.storageKey);
        return f ? b64(f.subarray(args.offset, args.offset + args.maxLen)) : null;
      }
      case "app_storage_delete":
        if (failDelete.has(args.storageKey)) throw new Error("io");
        if (failDeleteTimes.get(args.storageKey) > 0) {
          failDeleteTimes.set(args.storageKey, failDeleteTimes.get(args.storageKey) - 1);
          throw new Error("busy");
        }
        files.delete(args.storageKey); return;
      case "app_storage_list":
        return Array.from(files.keys()).filter((k) => !args.prefix || k.startsWith(args.prefix + "/")).sort();
      default:
        throw new Error("unknown cmd " + cmd);
    }
  },
};

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log("ok  ", name); }
  catch (err) { failures++; console.error("FAIL", name, "\n   ", err?.stack || err); }
}
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const secret = await import("../src/app/auth/account-secret.ts");

// ── E F2: binary backup state follows the secret ─────────────────────────────
const BIN = "aregoland_cloud_backup_binary_state";
const PKG = "aregoland_cloud_backup_upload_state";

await test("rotation drops package AND binary state", async () => {
  ls.clear();
  secret.setAccountSecret("secret-one-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  await tick();
  ls.set(PKG, JSON.stringify({ chat: { storageKey: "x" } }));
  ls.set(BIN, JSON.stringify({ photos: { p1: { updatedAt: "2026-01-01T00:00:00.000Z", storageKey: "k1" } } }));
  assert.deepEqual([...secret.ownBinaryItemsSealedWithCurrentSecret("photos")], ["p1"]);
  secret.applyRotatedAccountSecret("secret-two-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", new Date().toISOString());
  assert.equal(ls.get(PKG), undefined);
  assert.equal(ls.get(BIN), undefined);
  assert.equal(secret.ownBinaryItemsSealedWithCurrentSecret("photos").size, 0);
  await tick();
});

await test("a backup run in flight across a rotation never writes its old-key state back", async () => {
  const engine = await import("../src/app/lib/cloud-backup-engine.ts");
  ls.clear();
  secret.setAccountSecret("secret-four-dddddddddddddddddddddddddddddddd");
  const kv = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => { ls.set(k, String(v)); return true; }, removeItem: (k) => ls.delete(k) };
  const T = "2026-10-01T00:00:00.000Z";
  const items = new Map(["el-one", "el-two", "el-three"].map((id) => [id, { updatedAt: T, text: id.toUpperCase() }]));
  engine.__clearBackupBinarySources();
  engine.registerBackupBinarySource("diary", {
    list: async () => Array.from(items, ([id, v]) => ({ id, updatedAt: v.updatedAt })),
    read: async (id) => (items.has(id) ? new Blob([items.get(id).text]) : null),
    has: async (id) => items.has(id),
    write: async () => {},
  });
  const objects = new Map();
  const gates = new Map(); // item id → [reached, release]
  const hold = (id) => {
    let reached, release;
    const r = new Promise((x) => { reached = x; });
    const g = new Promise((x) => { release = x; });
    gates.set(id, { reached: r, onReach: reached, gate: g, release });
  };
  hold("el-two"); hold("el-three");
  let uploads = 0;
  const deps = {
    store: kv, now: () => Date.parse(T), ready: () => true,
    context: () => ({ deviceId: "DEV-R", alId: "al-r", signingKey: { keyType: "jwk" } }),
    encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
    decrypt: async (blob) => await blob.arrayBuffer(),
    upload: async (key, blob) => {
      for (const [id, g] of gates) if (key.includes(`/${Buffer.from(id).toString("base64url")}.`) && !g.passed) { g.passed = true; g.onReach(); await g.gate; }
      uploads++;
      objects.set(key, await blob.arrayBuffer());
    },
    download: async (key) => new Blob([objects.get(key)]),
    list: async (prefix) => [...objects.keys()].filter((k) => k.startsWith(prefix)).map((storageKey) => ({ storageKey, lastModified: T, sizeBytes: 1 })),
    remove: async (key) => { objects.delete(key); },
  };
  const run = engine.runCloudBackup(deps, { respectScope: false });
  await gates.get("el-two").reached;
  assert.ok(JSON.parse(ls.get(BIN)).diary["el-one"], "el-one went up under the old secret");
  secret.applyRotatedAccountSecret("secret-five-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", new Date().toISOString());
  assert.equal(ls.get(BIN), undefined, "the rotation dropped it");
  gates.get("el-two").release();
  await tick();
  // The run is not over yet without the fix (it waits at el-three): an app closed
  // now must not find el-one/el-two on disk as "backed up".
  assert.equal(ls.get(BIN), undefined, "nothing written back while the run goes on");
  gates.get("el-three").release();
  await run;
  assert.equal(ls.get(BIN), undefined);
  // The next run seals every item again, with the new secret.
  const again = await engine.runCloudBackup(deps, { respectScope: false });
  assert.equal(again.binary.uploaded, 3);
  assert.deepEqual([...secret.ownBinaryItemsSealedWithCurrentSecret("diary")].sort(), ["el-one", "el-three", "el-two"]);
  engine.__clearBackupBinarySources();
});

await test("the own-cloud listing (precondition for dropping an original) needs the current-secret upload", async () => {
  const engine = await import("../src/app/lib/cloud-backup-engine.ts");
  const store = new Map();
  const kv = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const T = "2026-10-01T00:00:00.000Z";
  const keys = ["a", "b"].map((id) => engine.chunkedBinaryObjectKey("Tagebuch", "diary", id, T, "DEV-1"));
  const deps = {
    store: kv, ready: () => true,
    context: () => ({ deviceId: "DEV-1", alId: "al", signingKey: { keyType: "jwk" } }),
    list: async () => keys.map((storageKey) => ({ storageKey, lastModified: T, sizeBytes: 1 })),
  };
  // Both markers are listed, but only "a" went up under the current secret ("b"
  // is the object an earlier secret sealed, still lying under the same path).
  store.set(BIN, JSON.stringify({ diary: { a: { updatedAt: T, storageKey: keys[0] } } }));
  const own = await engine.listOwnBinaryItemIdsInCloud("diary", deps);
  assert.deepEqual([...own], ["a"]);
});

await test("only finished uploads count as sealed with the current secret", () => {
  ls.set(BIN, JSON.stringify({ photos: {
    done: { updatedAt: "2026-02-01T00:00:00.000Z", storageKey: "a" },
    half: { pending: { storageKey: "b", size: 10, chunkSize: 5, parts: 2, done: 1 } },
  } }));
  assert.deepEqual([...secret.ownBinaryItemsSealedWithCurrentSecret("photos")], ["done"]);
});

await test("catch-up: a device that rotated before 2949 drops its old binary state once", async () => {
  ls.clear();
  ls.set("aregoland_account_secret", "secret-three-cccccccccccccccccccccccccccccc");
  ls.set("aregoland_account_secret_rotated_at", "2026-09-01T00:00:00.000Z");
  ls.set(BIN, JSON.stringify({ photos: { old: { updatedAt: "2026-01-01T00:00:00.000Z" } } }));
  assert.equal(secret.ownBinaryItemsSealedWithCurrentSecret("photos").size, 0);
  assert.equal(ls.get(BIN), undefined);
  // once only: state written afterwards stays
  ls.set(BIN, JSON.stringify({ photos: { fresh: { updatedAt: "2026-10-01T00:00:00.000Z" } } }));
  secret.ensureAccountSecret();
  await tick();
  assert.deepEqual([...secret.ownBinaryItemsSealedWithCurrentSecret("photos")], ["fresh"]);
});

// ── E F2: chunked upload ──────────────────────────────────────────────────────
const chunks = await import("../src/app/lib/cloud-backup-chunks.ts");

function chunkDeps(onEncrypt) {
  const log = [];
  return {
    log,
    deps: {
      encrypt: async (buf) => { onEncrypt?.(); return new Blob([buf]); },
      decrypt: async (blob) => blob.arrayBuffer(),
      upload: async (key) => { log.push(["up", key]); },
      download: async () => { throw new Error("n/a"); },
      remove: async (key) => { log.push(["rm", key]); },
    },
  };
}
const MKEY = "Aregoland-Dateien/photos/dev1/p1__2026-01-01T00-00-00-000Z.bcv1";

await test("fresh chunked upload removes the old marker first, writes it last", async () => {
  const { deps, log } = chunkDeps();
  await chunks.uploadChunkedBinary(deps, MKEY, new Blob([new Uint8Array(10)]),
    { itemId: "p1", updatedAt: "2026-01-01T00:00:00.000Z", deviceId: "dev1" });
  assert.deepEqual(log[0], ["rm", MKEY]);
  assert.deepEqual(log[log.length - 1], ["up", MKEY]);
});

await test("secret change mid-upload aborts before the marker", async () => {
  let n = 0;
  const { deps, log } = chunkDeps(() => {
    if (++n === 1) secret.applyRotatedAccountSecret("secret-four-dddddddddddddddddddddddddddddd", new Date().toISOString());
  });
  await assert.rejects(
    chunks.uploadChunkedBinary(deps, MKEY, new Blob([new Uint8Array(10)]),
      { itemId: "p1", updatedAt: "2026-01-01T00:00:00.000Z", deviceId: "dev1" }),
    /chunk_secret_changed/,
  );
  assert.ok(!log.some(([op, k]) => op === "up" && k === MKEY), "marker must not go up");
});

// ── E F2: provider access a removed device still knows ───────────────────────
// 3835h (card 10): the provider rules run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const access = await import("../src/app/lib/cloud-access-sync.ts");

await test("access older than the last rotation is flagged, a newer one is not", () => {
  ls.set("aregoland_backup_cloud_access", JSON.stringify({ provider: "custom-s3", config: { k: 1 } }));
  ls.set("aregoland_account_secret_rotated_at", "2026-09-10T00:00:00.000Z");
  ls.set("aregoland_backup_cloud_access_at", "2026-09-01T00:00:00.000Z");
  assert.equal(access.isBackupCloudAccessKnownToRemovedDevice(), true);
  ls.set("aregoland_backup_cloud_access_at", "2026-09-11T00:00:00.000Z");
  assert.equal(access.isBackupCloudAccessKnownToRemovedDevice(), false);
  ls.delete("aregoland_backup_cloud_access");
  assert.equal(access.isBackupCloudAccessKnownToRemovedDevice(), false);
});

// ── H7 / AAD: WCv2 across own devices ─────────────────────────────────────────
const cc = await import("../src/app/lib/cloud-crypto.ts");
const OWNER = "owner-dev-1";

async function switchDevice() {
  // Same account (localStorage with the secret stays), fresh device-local keys.
  await cc.wipeCloudMasterKey();
  dbs.clear();
  files.clear();
}

// 3835d: the app writes the chunked WCv3 (same wraps); WCv2 stays readable
// (cloud.json / cloud-core.json hold it).
await test("WCv3 file from device A opens on device B; tampered head fails", async () => {
  ls.clear();
  secret.setAccountSecret("secret-five-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee");
  const plain = new TextEncoder().encode("hello cloud");
  const blob = await cc.encryptForUpload(OWNER, plain.buffer);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), "WCv3");
  assert.equal(new TextDecoder().decode(await cc.decryptDownload(OWNER, blob)), "hello cloud");
  await tick(50);

  await switchDevice();
  assert.equal(new TextDecoder().decode(await cc.decryptDownload(OWNER, blob)), "hello cloud");

  const bad = bytes.slice();
  bad[5] ^= 1; // IV1 of the device wrap — part of the AAD
  await assert.rejects(cc.decryptDownload(OWNER, new Blob([bad])));
});

await test("a file still opens with the previous secret during the grace period", async () => {
  const blob = await cc.encryptForUpload(OWNER, new TextEncoder().encode("before").buffer);
  await tick(50);
  await switchDevice();
  secret.applyRotatedAccountSecret("secret-six-ffffffffffffffffffffffffffffffff", new Date().toISOString());
  assert.equal(new TextDecoder().decode(await cc.decryptDownload(OWNER, blob)), "before");
  secret.clearPrevAccountSecret();
  await assert.rejects(cc.decryptDownload(OWNER, blob));
});

await test("WCv1 blobs still open", async () => {
  await switchDevice();
  // A known v2 master key for this device, then a hand-built WCv1 blob with it.
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const master = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey", "encrypt", "decrypt"]);
  dbs.set("aregoland-cloud-master-key", new Map([["keys", new Map([[OWNER + "::v2", master]])]]));
  const fileKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const iv1 = crypto.getRandomValues(new Uint8Array(12));
  const iv2 = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = new Uint8Array(await crypto.subtle.wrapKey("raw", fileKey, master, { name: "AES-GCM", iv: iv1 }));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv2 }, fileKey, new TextEncoder().encode("legacy")));
  const v1 = new Uint8Array([...new TextEncoder().encode("WCv1"), ...iv1, wrapped.length >> 8, wrapped.length & 0xff, ...wrapped, ...iv2, ...ct]);
  assert.equal(new TextDecoder().decode(await cc.decryptDownload(OWNER, new Blob([v1]))), "legacy");
});

// ── H LOW: master key recovery copy ──────────────────────────────────────────
await test("recovery copy is written and re-sealed after a rotation", async () => {
  await switchDevice();
  await cc.encryptForUpload(OWNER, new Uint8Array(4).buffer);
  await tick(80);
  const copy1 = files.get(`ck/master-${OWNER}`);
  assert.ok(copy1 && copy1.length > 0, "copy written");
  secret.applyRotatedAccountSecret("secret-seven-gggggggggggggggggggggggggggggg", new Date().toISOString());
  await cc.encryptForUpload(OWNER, new Uint8Array(4).buffer); // triggers the coverage check
  await tick(80);
  const copy2 = files.get(`ck/master-${OWNER}`);
  assert.ok(copy2 && !Buffer.from(copy2).equals(Buffer.from(copy1)), "copy re-sealed with the new secret");
});

await test("rotation keeps the previous master key as read fallback", async () => {
  await switchDevice();
  await cc.encryptForUpload(OWNER, new Uint8Array(4).buffer);
  await tick(80);
  // Break the copy, then force a fresh coverage check in a new session.
  files.set(`ck/master-${OWNER}`, crypto.getRandomValues(new Uint8Array(60)));
  const keyStore = dbs.get("aregoland-cloud-master-key");
  secret.applyRotatedAccountSecret("secret-eight-hhhhhhhhhhhhhhhhhhhhhhhhhhhhhh", new Date().toISOString());
  secret.clearPrevAccountSecret();
  // new secret → coverage re-checked on next use
  const blob = await cc.encryptForUpload(OWNER, new TextEncoder().encode("x").buffer);
  await tick(120);
  const names = Array.from(keyStore.get("keys").keys());
  assert.ok(names.some((n) => n.startsWith(OWNER + "::v2r::")), "old key retired, not lost: " + names.join(","));
  assert.equal(new TextDecoder().decode(await cc.decryptDownload(OWNER, blob)), "x");
});

// ── J F5: mirror clear reports failure ───────────────────────────────────────
const idbMirror = await import("../src/app/lib/native/idb-mirror.ts");
const kvMirror = await import("../src/app/lib/native/storage-mirror.ts");

await test("clearStorageMirror / clearIdbMirror say false when a file stays", async () => {
  files.clear();
  files.set("kv/a", new Uint8Array([1]));
  files.set("kv/b", new Uint8Array([2]));
  failDelete.add("kv/b");
  assert.equal(await kvMirror.clearStorageMirror(), false);
  failDelete.clear();
  assert.equal(await kvMirror.clearStorageMirror(), true);
  files.set("idb/aregoland-signal.json", new Uint8Array([3]));
  assert.equal(await idbMirror.clearIdbMirror(), true);
  assert.equal(files.size, 0);
});

await test("account wipe reports a mirror file that stayed", async () => {
  const deletion = await import("../src/app/auth/account-deletion.ts");
  files.clear();
  files.set("kv/stuck", new Uint8Array([1]));
  failDelete.add("kv/stuck");
  assert.equal(await deletion.wipeLocalAccount(), false);
  assert.equal(await deletion.wipeLocalCacheKeepIdentity(), false);
  failDelete.clear();
  assert.equal(await deletion.wipeLocalAccount(), true);
  assert.equal(files.size, 0);
});

await test("account wipe tries a held mirror file once more at its end", async () => {
  const deletion = await import("../src/app/auth/account-deletion.ts");
  for (const wipe of [deletion.wipeLocalAccount, deletion.wipeLocalCacheKeepIdentity]) {
    files.clear();
    files.set("kv/busy", new Uint8Array([1]));
    // Busy for both passes of the first clear, free by the end of the wipe.
    failDeleteTimes.set("kv/busy", 2);
    assert.equal(await wipe(), true);
    assert.equal(files.size, 0);
  }
});

await test("wipe callers act on a mirror file that stayed (source check)", async () => {
  const { readFileSync } = await import("node:fs");
  const src = (f) => readFileSync(new URL(`../src/app/components/settings/${f}`, import.meta.url), "utf8");
  // Device removed: the „removed and therefore reset" notice only after a full wipe.
  const tab = src("CloudDeviceBackupTab.tsx");
  assert.match(tab, /wiped = await wipeLocalAccount\(\)/);
  assert.match(tab, /if \(wiped\) writeLocal\(POST_RESET_NOTICE_KEY, POST_RESET_NOTICE_DEVICE_REMOVED\)/);
  // Account switch: never joins the new account on top of old mirror leftovers.
  const panel = src("ShowThisDeviceCodePanel.tsx");
  const wipe = panel.indexOf("const wiped = await wipeLocalAccount()");
  const stop = panel.indexOf('if (!wiped) throw new Error("switch_wipe_incomplete")');
  assert.ok(wipe > 0 && stop > wipe, "switch stops on an incomplete wipe");
  assert.ok(stop < panel.indexOf("await addThisDeviceToEudi(p.eudiHash"), "… before it joins the new account");
});

await test("keys too long for the native store are not mirrorable", () => {
  assert.equal(kvMirror.isMirrorableKey("aregoland_short"), true);
  assert.equal(kvMirror.isMirrorableKey("x".repeat(400)), false);
});

// ── J F12: guardian mirror future-skew ───────────────────────────────────────
await test("guardian mirror refuses a far-future stamp", async () => {
  const gm = await import("../src/app/lib/guardian-mirror.ts");
  const future = new Date(Date.now() + 24 * 3600_000).toISOString();
  assert.equal(gm.adoptGuardianSetting("child-1", "language", "en", future), false);
  assert.equal(gm.adoptGuardianSetting("child-1", "language", "de", new Date().toISOString()), true);
  assert.equal(gm.adoptVisibleSpaces("child-1", ["s1"], future), false);
});

if (failures) { console.error(`\n${failures} failing`); process.exit(1); }
console.log("\nall green");
