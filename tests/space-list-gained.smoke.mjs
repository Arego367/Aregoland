// 4012an (6:P27) — what a device GAINED (chats or rooms it holds now and never
// held) it shows every member who may see one of them, on the ladder of
// `space-list-show.ts` (`showGainedList`). The founder's single showing to a
// guest was lost on the way; the guest never took the founder as one who knew
// the chat (3004 `listKnownBy`), and the founder's later deletion of it stayed
// there for good. The end-to-end case is `tests/house-chat-founder-offline.spec.ts`
// (`P27_DROP_RESHOW`).
//
//   1 every other member who may see the gained chat: at once, then the full ladder
//   2 a member who may not see it gets nothing
//   3 it stops once the gained chat is gone here
//   4 a gain during a run joins it — no second run
//   5 the listener shows gains through it, at both places
//
// MUTANT (tests/mutants/tests/space-list-gained.smoke.mjs.patch): the gained
// showing goes once, as before → ✗ 1.
//
// Lauf: npx tsx tests/space-list-gained.smoke.mjs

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
const m = await import("../src/app/lib/space-list-show.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const A = "a0000000000a", B = "b0000000000b";
const now = "2026-11-03T08:00:00.000Z";
const house = (extra = {}) => ({
  id: "space-p27", founderId: A,
  members: [{ deviceId: A, role: "founder", roles: ["founder"] }, { deviceId: B, role: "Helfer", roles: ["Helfer"] }],
  customRoles: [{ id: "r1", name: "Helfer", color: "blue", permissions: { manageChats: true } }],
  channels: [
    { id: "ch-global", spaceId: "space-p27", name: "Global", isGlobal: true, readRoles: [], writeRoles: [], createdAt: now },
    { id: "ch-neu", spaceId: "space-p27", name: "Prüf-Neu", isGlobal: false, readRoles: ["founder", "Helfer", "guest"], writeRoles: ["Helfer"], createdAt: now },
  ],
  rooms: [],
  listKnownBy: { [A]: ["ch-global"] },
  ...extra,
});

const C = "c0000000000c";
const gainedHouse = (extra = {}) => house({
  members: [...house().members, { deviceId: C, role: "guest", roles: ["guest"] }],
  channels: [
    ...house().channels,
    { id: "ch-priv", spaceId: "space-p27", name: "Nur Helfer", isGlobal: false, readRoles: ["Helfer"], writeRoles: ["Helfer"], createdAt: now },
  ],
  ...extra,
});

function gainedLadder(read, ids) {
  const sent = [];
  const timers = [];
  m.resetListShowRuns();
  m.showGainedList("space-p27", A, ids, { send: (to) => sent.push(to), setTimer: (fn, ms) => timers.push({ fn, ms }), read });
  return { sent, timers, drain: () => { const p = []; for (let i = 0; i < 40 && timers.length; i++) { const t = timers.shift(); p.push(t.ms); t.fn(); } return p; } };
}

let gh = gainedHouse();
const g = gainedLadder(() => gh, ["ch-neu"]);
const atOnce = [...g.sent].sort().join();
g.drain();
const per = (to) => g.sent.filter((x) => x === to).length;
const rungs = 1 + m.LIST_SHOW_RETRY_MS.length;
ok(atOnce === [B, C].sort().join() && per(B) === rungs && per(C) === rungs && per(A) === 0,
  "1: every other member who may see the gained chat — at once, then the full ladder", JSON.stringify({ atOnce, B: per(B), C: per(C), A: per(A) }));

gh = gainedHouse();
const priv = gainedLadder(() => gh, ["ch-priv"]);
priv.drain();
ok(priv.sent.length > 0 && priv.sent.every((to) => to === B), "2: a member who may not see the gained chat gets nothing", JSON.stringify(priv.sent));

gh = gainedHouse();
const gone = gainedLadder(() => gh, ["ch-neu"]);
const before = gone.sent.length;
gh = gainedHouse({ channels: house().channels.filter((c) => c.id !== "ch-neu") });
gone.drain();
ok(before === 2 && gone.sent.length === 2 && gone.timers.length === 0, "3: it stops once the gained chat is gone here", JSON.stringify({ before, after: gone.sent.length }));

gh = gainedHouse();
const join = gainedLadder(() => gh, ["ch-neu"]);
m.showGainedList("space-p27", A, ["ch-priv"], { send: (to) => join.sent.push(to), setTimer: (fn, ms) => join.timers.push({ fn, ms }), read: () => gh });
ok(join.sent.length === 2 && join.timers.length === 2, "4: a gain during a run joins it — no second run", JSON.stringify({ sent: join.sent.length, timers: join.timers.length }));

const { readFileSync } = await import("node:fs");
const L = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
ok((L.match(/showGainedList\(/g) ?? []).length === 2 && !/for \(const m of (sp\.members \?\? \[\]|mergedMembers)\) \{\s*if \(m\?\.deviceId\) void sendSpaceSyncTo\(/.test(L),
  "5: the listener shows gains through the ladder at both places, no single send loop left");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
