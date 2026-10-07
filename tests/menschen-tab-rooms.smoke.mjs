// 2943 (Tile 4 People audit, item 4) — a people tab's room filter only counts
// rooms that still exist, and an old tab saved with the removed kind "group"
// does not hide every row.
//
// `entryMatchesFilter` (src/app/lib/menschen-tabs.ts) gets the ids of the rooms
// in the list (`liveRoomIds`, MenschenScreen). Before, a tab whose chosen rooms
// were all left hid EVERY room, although the editor shows "all rooms" for it.
//
// Runs as:  npx tsx tests/menschen-tab-rooms.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { entryMatchesFilter, loadTabs } = await import("../src/app/lib/menschen-tabs.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const room = (id) => ({ id, kind: "room", avatar: "", name: id, missedCallCount: 0, unreadCount: 0 });
const person = (id) => ({ id, kind: "person", avatar: "", name: id, missedCallCount: 0, unreadCount: 0, categories: [] });

const live = new Set(["r1", "r2"]);
const staleOnly = { kinds: [], categories: [], roomIds: ["gone"] };
ok(entryMatchesFilter(room("r1"), staleOnly, live), "tab with only left rooms: an existing room still shows");
ok(entryMatchesFilter(room("r2"), staleOnly, live), "… and the other one too (filter = all rooms, as the editor shows)");

const mixed = { kinds: [], categories: [], roomIds: ["gone", "r1"] };
ok(entryMatchesFilter(room("r1"), mixed, live), "chosen existing room shows");
ok(!entryMatchesFilter(room("r2"), mixed, live), "not chosen existing room stays hidden");
ok(entryMatchesFilter(person("p"), mixed, live), "people are untouched by the room filter");

ok(!entryMatchesFilter(room("r1"), staleOnly), "without liveRoomIds the old raw behaviour stays (callers opt in)");

// A tab saved while "group" was still a kind.
localStorage.setItem("aregoland_menschen_tabs", JSON.stringify([
  { id: "user-1", label: "Alt", isDefault: false, filter: { kinds: ["group"], categories: [], roomIds: [] }, sortMode: "az" },
]));
const tabs = loadTabs();
const old = tabs.find((t) => t.id === "user-1");
ok(old && old.filter.kinds.length === 0, `old "group" kind is dropped on load (kinds=${JSON.stringify(old?.filter.kinds)})`);
ok(old && entryMatchesFilter(person("p"), old.filter, live), "that tab shows rows again");

// The list itself (MenschenScreen `visibleEntries`): which room ids count as
// existing. A house hidden from the list (FSK gate, "not in Menschen") still
// exists — a tab for just that house must not turn into "all houses".
{
  const { cut, drive } = await import("./harness/source-reader.mjs");
  const ts = (await import("typescript")).default;
  const SCREEN = "src/app/components/MenschenScreen.tsx";
  const memo = cut(SCREEN, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
    && n.parent.expression.getText() === "useMemo" && n.getText().includes("entryMatchesFilter("));
  ok(!!memo.node, "stage: the visibleEntries memo is cut out of MenschenScreen");
  const run = (stored, entries, roomIds) => drive(memo.text, {
    entries,
    activeTab: { filter: { kinds: [], categories: [], roomIds } },
    entryMatchesFilter,
    loadSpaces: () => stored.map((id) => ({ id })),
  }, { name: SCREEN }).value();
  // "hidden" exists but is not listed; "shown" is listed.
  const seen = run(["shown", "hidden"], [room("shown"), person("p")], ["hidden"]);
  ok(!seen.some((e) => e.id === "shown"), "tab for a hidden house: other houses stay out (no fall-through to all)");
  ok(seen.some((e) => e.id === "p"), "… people still show");
  const gone = run(["shown"], [room("shown"), person("p")], ["deleted"]);
  ok(gone.some((e) => e.id === "shown"), "tab for a deleted house: all houses (as the editor shows it)");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall green");
