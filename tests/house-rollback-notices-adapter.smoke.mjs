// 4012h — the stub-house rollback and the access notices run on the core
// (card 6 6.141 part 5h): `group-to-space-rollback.ts` and
// `space-access-notify.ts` are the adapters. This drives them over the real
// core and store.
//
//   1 the rollback takes only a real stub, sets the marker, fires the spaces event once
//   2 a second run after the marker changes nothing
//   3 a room made visible through a role I gained: one notice, its role translated by the given translator
//   4 the headline and a lost role keep the translator's texts
//
// MUTANT (tests/mutants/tests/house-rollback-notices-adapter.smoke.mjs.patch):
// the adapter hands the `{t}` marker to the translator untranslated → ✗ 3.
//
// Lauf: npx tsx tests/house-rollback-notices-adapter.smoke.mjs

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
const fired = [];
globalThis.dispatchEvent = (e) => { fired.push(e?.type); return true; };
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const R = await import("../src/app/lib/group-to-space-rollback.ts");
const N = await import("../src/app/lib/space-access-notify.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const SPACES = "aregoland_spaces", MARK = "aregoland_group_to_space_rollback_v1_done";
localStorage.setItem(SPACES, JSON.stringify([{ id: "stub", isImplicit: true }, { id: "two", isImplicit: true, members: [{ deviceId: "a" }, { deviceId: "b" }] }, { id: "plain" }]));
fired.length = 0;
const log = console.log; console.log = () => {};
R.runGroupToSpaceRollbackOnce();
console.log = log;
const left = JSON.parse(localStorage.getItem(SPACES)).map((h) => h.id).join(",");
ok(left === "two,plain" && !!localStorage.getItem(MARK) && fired.filter((t) => t === "aregoland:spaces-changed").length === 1,
  "1: only the real stub goes, the marker is set, one event", JSON.stringify({ left, fired }));

localStorage.setItem(SPACES, JSON.stringify([{ id: "late-stub", isImplicit: true }]));
fired.length = 0;
R.runGroupToSpaceRollbackOnce();
ok(localStorage.getItem(SPACES).includes("late-stub") && fired.length === 0, "2: after the marker nothing changes");

const t = (key, values) => (key === "spaces.role_admin" ? "Admin" : `${key}${values ? "|" + JSON.stringify(values) : ""}`);
const priv = { id: "r1", name: "Kasse", privacy: "private", visibleRoles: ["admin"] };
const got = N.computeAccessChangeNotices(
  { members: [{ deviceId: "me", roles: ["guest"] }], rooms: [priv] },
  { members: [{ deviceId: "me", roles: ["guest", "admin"] }], rooms: [priv] },
  "me", t, (rooms, room, id, members) => members.some((m) => m.deviceId === id && (m.roles ?? []).includes("admin")),
);
ok(got.length === 1 && got[0] === 'spaces.accessNotice.roomVisibleViaRole|{"room":"Kasse","role":"Admin"}', "3: one notice, the role's label from the translator", JSON.stringify(got));

const lost = N.computeAccessChangeNotices({ members: [{ deviceId: "me", roles: ["Helfer"] }] }, { members: [{ deviceId: "me", roles: ["guest"] }] }, "me", t);
ok(lost[0] === 'spaces.accessNotice.roleLost|{"role":"Helfer"}' && N.accessNoticeHeadline(["a", "b"], t) === 'spaces.accessNotice.more|{"first":"a","n":1}',
  "4: a lost role and the headline in the translator's words", JSON.stringify(lost));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
