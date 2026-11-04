// 4012g — a circle group's move book and its refused moves run on the core
// (card 6 6.141 part 5g, for card 11.36): `group-move-log.ts` and
// `group-move-refused.ts` are adapters over the store. This drives the real
// adapters over the real core and the real store.
//
//   1 the move book: the first target wins, the redirect and „moved away" read back
//   2 done and announced are two stages: owed until announced
//   3 the refused moves: the event fires only when the book changes, the newest wins, cleared by the announced group
//   4 the sentence claims the same name only where both are present and equal
//
// MUTANT (tests/mutants/tests/circle-move-books-adapter.smoke.mjs.patch): the
// refusal's event fires even when nothing changed → ✗ 3.
//
// Lauf: npx tsx tests/circle-move-books-adapter.smoke.mjs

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
const L = await import("../src/app/lib/group-move-log.ts");
const R = await import("../src/app/lib/group-move-refused.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

const A = "group-old11111111", N = "group-gnew1111", M = "group-gother222";
const first = L.beginGroupMove(A, N), second = L.beginGroupMove(A, M);
ok(first === N && second === N && L.groupMovedTo(A) === N && L.isMovedAwayGroupId(A) && !L.isMovedAwayGroupId("group-x") && L.groupMovedTo("group-x") === "",
  "1: the first target wins, the redirect reads back", JSON.stringify({ first, second }));

const open = L.openGroupMoves().length;
L.finishGroupMove(A);
const owed = L.unannouncedGroupMoves();
L.finishGroupMoveAnnounce(A);
ok(open === 1 && owed.length === 1 && owed[0].to === N && L.unannouncedGroupMoves().length === 0 && L.allGroupMoves()[0].announced === true,
  "2: done, then owed until announced", JSON.stringify({ open, owed }));

fired.length = 0;
R.noteRefusedGroupMove(A, N);
R.noteRefusedGroupMove(A, N);
R.noteRefusedGroupMove(A, M);
const newest = R.refusedGroupMoveFor(A);
R.clearRefusedGroupMoveByAnnounced(M);
const ev = fired.filter((t) => t === R.GROUP_MOVE_REFUSED_EVENT).length;
ok(newest === M && ev === 3 && R.allRefusedGroupMoves().length === 0, "3: an event per change only, the newest wins, cleared by the announced group", JSON.stringify({ newest, ev }));

ok(R.refusedGroupMoveLine({ ownName: "Kreis", announcedGroup: { name: "Kreis" } }) === "kreis.groupMoveUnverifiedTwiceSameName"
  && R.refusedGroupMoveLine({ announcedGroup: { name: "" } }) === "kreis.groupMoveUnverifiedTwice"
  && R.refusedGroupMoveLine({}) === "kreis.groupMoveUnverified",
  "4: the same name only where both are present and equal");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
