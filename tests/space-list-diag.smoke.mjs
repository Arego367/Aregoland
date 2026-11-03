// 4012ax (6:P27) — what a house sync did with held chats and rooms it lacks,
// as a `sync` probe line (`space-list-diag.ts`): the trace a deletion that
// stayed at a member never left.
//
//   1 a sync that lacks nothing held, or from a sender without the list right: no line
//   2 a not-newer sync that lacks a held chat: „not newer", with both versions
//   3 a newer sync that deleted it: „removed"
//   4 a newer sync that kept it: „absence kept" — the gate, and whether the sender had shown it
//   5 the listener writes it on the not-newer path and next to the deletion
//   6 a house state that did not leave this device says so, with the reason
//
// MUTANT (tests/mutants/tests/space-list-diag.smoke.mjs.patch): a kept entry is
// reported as removed → ✗ 4.
//
// Lauf: npx tsx tests/space-list-diag.smoke.mjs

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
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const D = await import("../src/app/lib/space-list-diag.ts");
const { readFileSync } = await import("node:fs");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const G = { id: "ch-global", isGlobal: true, readRoles: [] };
const N = { id: "ch-neu", readRoles: ["guest"] };
const base = { spaceId: "space-1", sender: "a0000000000a", senderMay: true, incomingVersion: 6, localVersion: 5, seen: { channels: 5, rooms: 5 },
  heldChannels: [G, N], heldRooms: [], incomingChannels: [G], incomingRooms: [] };

ok(D.listAbsenceLine({ ...base, path: "newer", incomingChannels: [G, N] }) === null && D.listAbsenceLine({ ...base, path: "newer", senderMay: false }) === null,
  "1: nothing lacking, or no list right: no line");
const stale = D.listAbsenceLine({ ...base, path: "stale", incomingVersion: 5 });
ok(stale?.ev === "house list: not newer" && stale.detail.includes("v=5 local=5 seen=5/5 lacks=1"), "2: not newer, with both versions", JSON.stringify(stale));
const removed = D.listAbsenceLine({ ...base, path: "newer", gate: { channels: true, rooms: true }, removed: { channelIds: ["ch-neu"], roomIds: [] } });
ok(removed?.ev === "house list: removed" && removed.detail.includes("removed=1 gate=1/1"), "3: removed", JSON.stringify(removed));
const kept = D.listAbsenceLine({ ...base, path: "newer", gate: { channels: false, rooms: false }, removed: { channelIds: [], roomIds: [] }, knownBy: { a0000000000a: ["ch-global", "ch-neu"] } });
const unshown = D.listAbsenceLine({ ...base, path: "newer", gate: { channels: true, rooms: true }, removed: { channelIds: [], roomIds: [] }, knownBy: { a0000000000a: ["ch-global"] } });
ok(kept?.ev === "house list: absence kept" && kept.detail.includes("kept=1 shownBySender=1 gate=0/0") && unshown?.detail.includes("kept=1 shownBySender=0 gate=1/1"),
  "4: absence kept — the gate, and whether the sender had shown it", JSON.stringify({ kept, unshown }));

const L = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
const staleAt = L.indexOf("!SpaceVersionStore.shouldAccept(msg.space_id, versionGate2945))) {");
const removedAt = L.indexOf("const removedChannels2957 = new Set(removed2957.channelIds);");
ok(/noteListAbsence\(\{\s*path: 'stale'/.test(L.slice(staleAt, staleAt + 900)) && /noteListAbsence\(\{\s*path: 'newer'[\s\S]*removed: removed2957/.test(L.slice(removedAt - 900, removedAt)),
  "5: the listener writes it on the not-newer path and next to the deletion");

const S = readFileSync(new URL("../src/app/lib/space-sync-send.ts", import.meta.url), "utf8");
ok(/if \(r && !r\.ok\) logDiag\("sync", "house sync not sent", `[^`]*why=\$\{r\.reason/.test(S), "6: a house state that did not leave says so, with the reason");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
