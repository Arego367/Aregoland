// The node stand-ins the Olm smokes share (3534d): localStorage, window and
// friends, an IndexedDB keyed by database + object store + key (with
// deleteDatabase and databases(); no third-party fake — that needs Aras'
// approval), and the committed WebAssembly core handed to `loadOlm`, because
// node's fetch cannot load a `file:` URL.
//
// Import it FIRST in a smoke: `const env = await import("./olm-test-env.mjs");`

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (!globalThis.CustomEvent) globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

export const idbRows = new Map();
export const dbNames = new Set();
const SEP = String.fromCharCode(0);
const idbKey = (db, store, key) => `${db}${SEP}${store}${SEP}${String(key)}`;
/** A row as the module wrote it (structured clone not simulated). */
export const row = (db, store, key) => idbRows.get(idbKey(db, store, key));
globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      dbNames.add(dbName);
      const makeStore = (storeName) => ({
        put: (value, key) => { idbRows.set(idbKey(dbName, storeName, key), value); return {}; },
        get: (key) => {
          const r = {};
          queueMicrotask(() => { r.result = idbRows.get(idbKey(dbName, storeName, key)); r.onsuccess?.(); });
          return r;
        },
        delete: (key) => { idbRows.delete(idbKey(dbName, storeName, key)); return {}; },
      });
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: (storeName) => makeStore(storeName),
        transaction: (storeName) => {
          const tx = { objectStore: (n) => makeStore(n ?? storeName) };
          queueMicrotask(() => tx.oncomplete?.());
          return tx;
        },
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
  deleteDatabase: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      dbNames.delete(dbName);
      for (const k of [...idbRows.keys()]) if (k.startsWith(dbName + SEP)) idbRows.delete(k);
      req.onsuccess?.();
    });
    return req;
  },
  databases: async () => [...dbNames].map((name) => ({ name, version: 1 })),
};

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const olmIndex = await import("../../../src/app/lib/olm/index.ts");
olmIndex.useOlmBytesForTests(readFileSync(path.join(ROOT, "src/app/lib/core/wasm/aregoland_core_bg.wasm")));

let failed = 0;
export function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
export async function rejects(promise, name) {
  try { await promise; return false; } catch (e) { return name ? e?.name === name : true; }
}
export function finish() {
  if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
  console.log("\nall checks passed");
}

/** An account identity (P-256, self-certifying device id) as the app makes one. */
export async function makeAccount() {
  const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../../../src/app/auth/crypto.ts");
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, signingKey: { privateKeyJwk } };
}
