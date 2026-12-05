// Smoke 5819 — every value pot with its own stamp key wires in the REAL core.
//
// 4.12 21:00Z: 5356aq added the value pot `account_proof_pending` with its own
// `atKey` (`aregoland_account_proof_pending_at`) but not to the core's fixed
// set `STAMP_KEYS` (core/src/cards/account/sync.rs). `valueWire` refused the
// key, `initSyncEngine` threw at every start, BackgroundPiece kept the shared
// line shut (listen latch) — on every device no message, picture or call came
// in for three hours (5819 and ~70 sibling reds). Nothing ran the wiring: the
// pot's own smoke never called `initSyncEngine`.
//
// What this run does, with the REAL sync engine and the REAL core:
//   1. finds every module under src/app that registers a value pot with an
//      `atKey:` (by glob, so a new pot is covered without touching this file),
//   2. calls every exported `init…` of it (registration only),
//   3. calls `initSyncEngine()` — it must not throw,
//   4. every pot those modules define (`defineValuePot("…")`) travels after.
//
// CROSS-CHECKED: against the core modules of main 77fa33478 (key missing from
// STAMP_KEYS) 3 and 4 go red naming `aregoland_account_proof_pending_at`
// (14 of 26 red); with the key in and the core rebuilt, green. A mutant
// patch cannot carry this: it needs the core rebuilt (cargo).
//
// Run: npx tsx tests/value-pot-stamp-keys.smoke.mjs
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

let store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const bus = new EventTarget();
globalThis.window = globalThis;
globalThis.addEventListener = bus.addEventListener.bind(bus);
globalThis.removeEventListener = bus.removeEventListener.bind(bus);
globalThis.dispatchEvent = bus.dispatchEvent.bind(bus);
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost", search: "" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.indexedDB ??= { open() { const r = {}; queueMicrotask(() => { r.error = new Error("no idb"); r.onerror?.(); }); return r; } };
// The hourly asks some pots start must not keep this process alive.
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const t = realSetInterval(...a); t?.unref?.(); return t; };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };

store.set("aregoland_identity", JSON.stringify({ deviceId: "AC-MMMM-1111-2222-3333-4444-0001", displayName: "Anna", publicKeyJwk: { kty: "EC" } }));

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}
const found = walk(path.join(ROOT, "src/app"))
  .map((file) => ({ file, text: readFileSync(file, "utf8") }))
  .filter(({ text }) => text.includes("registerSyncedValue(") && /\batKey:/.test(text));

ok(found.length >= 9, `value pots with their own stamp key found by glob (${found.length})`);

const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
getDeviceSync().broadcast = async () => {};
const engine = await import("../src/app/lib/sync-engine.ts");
const { whenCards } = await import("../src/app/lib/core/app-core.ts");
await whenCards();

const pots = [];
for (const { file, text } of found) {
  const rel = path.relative(ROOT, file);
  const mod = await import(pathToFileURL(file).href);
  const inits = Object.keys(mod).filter((k) => /^init[A-Z]/.test(k) && typeof mod[k] === "function");
  ok(inits.length > 0, `${rel}: has an init to register its pot`);
  for (const k of inits) {
    try { mod[k](); } catch (err) { ok(false, `${rel}: ${k}() threw: ${err?.message ?? err}`); }
  }
  for (const m of text.matchAll(/defineValuePot\("([a-z0-9_]+)"\)/g)) pots.push({ pot: m[1], rel });
}

let thrown = null;
try { engine.initSyncEngine(); } catch (err) { thrown = err; }
ok(thrown === null, `initSyncEngine() wires every value pot${thrown ? ` — threw: ${thrown?.message ?? thrown}` : ""}`);
for (const { pot, rel } of pots) ok(engine.potTravels(pot), `pot ${pot} (${rel}) travels after the wiring`);

console.log(`\n${pass} checks passed, ${fail} failed.`);
process.exit(fail ? 1 : 0);
