// 2957dd / 2957de — two house paths that left a member without the house.
//
// (1) 2957dd, check 6:P27 red again after 2957cx. Prüf-B makes a chat while
//     founder Prüf-A is offline (B's version v+1, last change by B); Prüf-A
//     edits offline (v+1, by A). Online again, the version probes tie and the
//     founder's role wins: B asks A for A's state, A asks nobody — and B's
//     own syncs had gone out while A was offline (live only, lost). 2957cx
//     taught the receiver to take new list entries from a not-newer sync, but
//     no such sync ever reached A. Now a device that accepts a prober's version
//     while ITS OWN last change is its own also shows its state to the prober.
//     The model replays the probe decision with the real `SpaceVersionStore`.
// (2) 2957de, a posting soft block cut a member off from receiving the house:
//     the server's soft-block wall stood on the `space-meta:` line too, where
//     only probes, sync requests and bundles travel (how a member pulls). Now
//     only the ban stands there; POST /space-sync keeps its 403 (source check).
// (3) 2957de, the moderator's report row forgot the block it set at the next
//     reload (the server gives block records only to the blocked person), so
//     „Soft-Block widerrufen“ was gone. Now kept locally while in force.
//
// Runs as:  npx tsx tests/space-probe-own-state.smoke.mjs

import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const { SpaceVersionStore } = await import("../src/app/lib/gossip.ts");
const { loadBlocksSetFromReports, saveBlocksSetFromReports } = await import("../src/app/lib/soft-blocks.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

const A = "dev-founder-a", B = "dev-chatwart-b";

// ── 1) the probe decision at B ───────────────────────────────────────────────
{
  // B's device: base v4, then B's own chat → v5 by B.
  SpaceVersionStore.set("s", { version: 4, lastChangedBy: A, lastChangedRole: "founder", lastChangedAt: "2026-10-08T05:30:00.000Z" });
  const mine = SpaceVersionStore.increment("s", B, "Chatwart");
  // A's probe after coming online: v5 by A (offline description edit).
  const fromA = { version: 5, lastChangedBy: A, lastChangedRole: "founder", lastChangedAt: "2026-10-08T05:35:10.000Z" };
  const accept = SpaceVersionStore.shouldAccept("s", fromA);
  ok(accept, "1 B accepts the founder's tied version (B asks A for A's state)");
  ok(mine.lastChangedBy === B && mine.version > 0, "1 B's last change is its own — A has never seen it");
  // The other direction: A would not ask B (the bug).
  const atA = { version: 5, lastChangedBy: A, lastChangedRole: "founder", lastChangedAt: "2026-10-08T05:35:10.000Z" };
  SpaceVersionStore.set("s-a", atA);
  ok(!SpaceVersionStore.shouldAccept("s-a", { ...mine, lastChangedRole: "Chatwart" }), "1 A rejects B's tied version — so only B can bring the chat to A");
  // After B merged A's state its last change is A's: no further push.
  SpaceVersionStore.set("s", { ...fromA });
  ok(SpaceVersionStore.get("s").lastChangedBy !== B, "1 after the merge B's last change is no longer its own — the push ends");

  const S = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
  const at = S.indexOf('if (SpaceVersionStore.shouldAccept(spaceId, incomingMeta)) {');
  const block = S.slice(at, at + 1600);
  ok(at > 0 && /space-version-sync-request/.test(block), "1 wiring: the accept branch of the probe handler");
  ok(/myMeta\.version > 0 && myMeta\.lastChangedBy === identity\.deviceId/.test(block), "1 wiring: only when my last change is my own");
  ok(/ownStateThrottle\.tryAcquire\(data\.responderId, Date\.now\(\)\)/.test(block) && /void sendSpaceSyncTo\(data\.responderId, probeHouse\)\.finally\(\(\) => ownStateThrottle\.release\(\)\)/.test(block), "1 wiring: throttled, sealed to the prober through the one exit");
}

// ── 2) the server's meta line ────────────────────────────────────────────────
{
  const srv = readFileSync(new URL("../signaling-server/server.js", import.meta.url), "utf8");
  const at = srv.indexOf("} else if (relayRoom.startsWith('space-meta:')) {");
  const branch = srv.slice(at, srv.indexOf("} else if (relayRoom.startsWith('space-mls:')) {", at));
  ok(at > 0 && /blockSpaceId = relayRoom\.slice\('space-meta:'\.length\)/.test(branch), "2 the meta line still knows its house (the ban stays)");
  ok(!/blockScope\s*=/.test(branch), "2 no soft-block scope on the meta line");
  ok(/findActiveSoftBlock\(callerId, 'space-post', spaceId\)/.test(srv), "2 POST /space-sync keeps the posting block");
}

// ── 3) the report row keeps its block ────────────────────────────────────────
{
  const now = Date.parse("2026-10-08T06:00:00.000Z");
  const block = (id, extra = {}) => ({ id, device_id: "c", scope: "space-post", scope_target: "s", reason: "", set_by: B, set_at: "2026-10-08T05:22:00.000Z", expires_at: "2026-10-09T05:22:00.000Z", status: "active", ...extra });
  saveBlocksSetFromReports({
    "rep-1": block("b1"),
    "rep-2": block("b2", { expires_at: "2026-10-08T05:59:00.000Z" }),
    "rep-3": block("b3", { status: "revoked" }),
  }, now);
  const back = loadBlocksSetFromReports(now);
  ok(back["rep-1"]?.id === "b1", "3 an active block survives the reload (revoke stays possible)");
  ok(!back["rep-2"] && !back["rep-3"], "3 expired and revoked blocks fall out");
  ok(Object.keys(loadBlocksSetFromReports(Date.parse("2026-10-10T00:00:00.000Z"))).length === 0, "3 nothing is offered after the block ran out");
  const S = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
  ok(/useState<Record<string, SoftBlock>>\(\(\) => loadBlocksSetFromReports\(\)\)/.test(S) && /saveBlocksSetFromReports\(softBlocksByReport\)/.test(S), "3 wiring: the report rows read and write the record");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
