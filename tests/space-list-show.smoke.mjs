// 4012ad (6:P27) — a device with the list right shows a sender the chats it
// lacks again until the sender's own sync shows them (`space-list-show.ts`).
// The end-to-end case with lost syncs is `tests/house-chat-founder-offline.spec.ts`.
//
//   1 owed: the founder may see „Prüf-Neu“ and never showed it; not owed once he did
//   2 the first showing goes at once, then one per rung of the ladder
//   3 it stops by itself once the sender's sync showed the entries
//   4 one run per house and sender — a second call while it runs adds nothing
//   5 a device without the list right shows nothing
//
// MUTANT (tests/mutants/tests/space-list-show.smoke.mjs.patch): the ladder
// ends after the first showing → ✗ 2.
//
// Lauf: npx tsx tests/space-list-show.smoke.mjs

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

ok(m.listOwedTo(house(), A) && !m.listOwedTo(house({ listKnownBy: { [A]: ["ch-global", "ch-neu"] } }), A),
  "1: owed while the founder never showed „Prüf-Neu“, not once he did");

function ladder(read) {
  const sent = [];
  const timers = [];
  m.resetListShowRuns();
  m.showListToSender("space-p27", A, B, { send: (to) => sent.push(to), setTimer: (fn, ms) => timers.push({ fn, ms }), read });
  return { sent, timers, step: () => { const t = timers.shift(); t?.fn(); return t?.ms; } };
}

let sp = house();
const run = ladder(() => sp);
const first = run.sent.length;
const pauses = [];
for (let i = 0; i < 10 && run.timers.length; i++) pauses.push(run.step());
ok(first === 1 && run.sent.length === 1 + m.LIST_SHOW_RETRY_MS.length && JSON.stringify(pauses) === JSON.stringify([...m.LIST_SHOW_RETRY_MS]),
  "2: once at once, then one per rung of the ladder", JSON.stringify({ first, sent: run.sent.length, pauses }));

sp = house();
const stop = ladder(() => sp);
stop.step();
sp = house({ listKnownBy: { [A]: ["ch-global", "ch-neu"] } });
stop.step();
ok(stop.sent.length === 2 && stop.timers.length === 0, "3: it stops once the sender's sync showed the entries", JSON.stringify({ sent: stop.sent.length, timers: stop.timers.length }));

sp = house();
const twice = ladder(() => sp);
m.showListToSender("space-p27", A, B, { send: (to) => twice.sent.push(to), setTimer: () => {}, read: () => sp });
ok(twice.sent.length === 1, "4: a second call while a run goes adds nothing", String(twice.sent.length));

sp = house({ customRoles: [{ id: "r1", name: "Helfer", color: "blue", permissions: { manageChats: false } }] });
const none = ladder(() => sp);
ok(none.sent.length === 0 && none.timers.length === 0, "5: without the list right nothing is shown");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
