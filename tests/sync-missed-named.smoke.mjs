// 3630f — „state ← device unvollständig" names which pot and why
// (sync-engine.ts `applyState`).
//
// THE FINDING (diagnose #119, 22.10.): „2 nicht übernommen, Merker bleibt"
// twice in a row on a Windows app — and nothing said whether those two would
// ever come in. An unknown pot comes in after the update; a refused write
// with free space; a deferral when its reason clears. Three owners.
//
// HOLDS:
//   M1  an entry of an unknown pot is named with its pot and „unbekannter Topf"
//   M2  a deferred entry is named with its pot and „zurückgestellt"
//   M3  the count stays in front, the watermark stays (no change of the rule)
//
// Counter-check: `noteMiss(pot, lastMissWhy)` → `noteMiss(pot, "unbekannter Topf")`
//   -> M2 turns red.
//
// Runs as:  npx tsx tests/sync-missed-named.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const { registerSyncPot, applySyncState, deferIncomingEntry } = await import("../src/app/lib/sync-engine.ts");
const { setProbeEnabled, getProbeText, clearProbe } = await import("../src/app/lib/diagnostics.ts");

let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  XX  ${label}`); }
};

registerSyncPot({
  pot: "smoke_later",
  idOf: (x) => x.id,
  updatedAtOf: (x) => x.updatedAt,
  applyUpsert: () => { deferIncomingEntry(); return false; },
  applyRemove: () => false,
  readState: () => [],
});

setProbeEnabled("sync", true);
clearProbe("sync");
const at = new Date().toISOString();
await applySyncState({
  type: "sync_state", full: false, maxSeq: 7,
  pots: {
    smoke_from_the_future: [{ id: "a", updatedAt: at }],
    smoke_later: [{ id: "b", updatedAt: at }],
  },
}, "peer-device-000000000000");
const text = getProbeText("sync", "Geräte-Abgleich");
const line = text.split("\n").find((l) => l.includes("unvollständig")) ?? "";
ok(line.includes("smoke_from_the_future: unbekannter Topf 1"), `M1 the unknown pot is named (${line.trim()})`);
ok(line.includes("smoke_later: zurückgestellt 1"), "M2 the deferred entry is named with its reason");
ok(/2 nicht übernommen \(.*\), Merker bleibt/.test(line), "M3 the count stays in front, the watermark stays");

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
