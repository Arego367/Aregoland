// The vault's filters (597cl) — `lib/passwords/vault-filters.ts`.
//
// Guards:
//   • an own filter: a name is required (trimmed), picked ids are kept once
//     each, an entry may sit in several filters, edit keeps id/createdAt,
//     deleting a filter touches nothing else;
//   • a full store gives `undefined`/`false` and leaves the list as it was;
//   • the menu switches: a built-in filter can be taken out and back, „Alle"
//     never, unknown names are dropped from what is read back;
//   • `liveEntryCount` counts only picked entries that still exist;
//   • what comes back from storage or another device is shape-checked;
//   • both travel in their own pots (`vault_filter`, `setting_vault_filter_menu`).
//
// Runs as:  npx tsx tests/vault-filters.smoke.mjs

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

const F = await import("../src/app/lib/passwords/vault-filters.ts");
F.initVaultFiltersSync();
// 3828b: the records run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { resetLocalWriteState } = await import("../src/app/lib/local-store.ts");

let fail = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ✓ ${msg}`);
  else { fail++; console.log(`  ✗ ${msg}`); }
}
const realSet = localStorage.setItem;
const full = () => { localStorage.setItem = () => { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }; };
const unfull = () => { localStorage.setItem = realSet; };

// ── own filters ──────────────────────────────────────────────────────────────
ok(F.addVaultFilter({ name: "   ", entryIds: ["a"] }) === undefined, "a filter without a name is refused");
const work = F.addVaultFilter({ name: "  Arbeit ", entryIds: ["gh", "pb", "gh"] });
ok(!!work && work.name === "Arbeit" && work.entryIds.join(",") === "gh,pb", "name trimmed, a picked id kept once");
const family = F.addVaultFilter({ name: "Familie", entryIds: ["gh", "kino"] });
ok(!!family && F.loadVaultFilters().filter((f) => f.entryIds.includes("gh")).length === 2, "an entry may sit in several filters");
const edited = F.updateVaultFilter(work.id, { name: "Arbeit neu", entryIds: ["pb"] });
ok(!!edited && edited.id === work.id && edited.createdAt === work.createdAt && edited.entryIds.join() === "pb", "edit keeps id and createdAt");
ok(F.updateVaultFilter("nope", { name: "x", entryIds: [] }) === undefined, "editing an unknown filter gives undefined");
ok(F.liveEntryCount(family, new Set(["gh"])) === 1, "only picked entries that still exist are counted");

const before = store.get("aregoland_vault_filters");
full();
ok(F.addVaultFilter({ name: "X", entryIds: [] }) === undefined, "full store: a new filter gives undefined");
ok(F.removeVaultFilter(family.id) === false, "full store: removing gives false");
unfull();
ok(store.get("aregoland_vault_filters") === before, "full store: the list stays as it was");
resetLocalWriteState();
ok(F.removeVaultFilter(family.id) && F.loadVaultFilters().length === 1, "deleting a filter removes only the filter");

// ── the menu switches ────────────────────────────────────────────────────────
ok(F.loadFilterMenu().hidden.length === 0, "at first every built-in filter is in the menu");
ok(F.setBuiltinInMenu("tickets", false) && F.loadFilterMenu().hidden.join() === "tickets", "„Tickets\" taken out of the menu");
F.setBuiltinInMenu("all", false);
ok(!F.loadFilterMenu().hidden.includes("all"), "„Alle\" cannot be taken out");
F.setBuiltinInMenu("tickets", true);
ok(F.loadFilterMenu().hidden.length === 0, "and back in");
store.set("aregoland_vault_filter_menu", JSON.stringify({ hidden: ["cards", "all", "bogus", "cards"] }));
ok(F.loadFilterMenu().hidden.join() === "cards", "read back: „Alle\", unknown names and doubles are dropped");

// ── shapes, pots ─────────────────────────────────────────────────────────────
ok(!F.isVaultFilter({ id: "x", name: " ", entryIds: [], createdAt: "a", updatedAt: "a" }), "a filter without a name is no filter");
ok(!F.isVaultFilter({ id: "x", name: "A", entryIds: [1], createdAt: "a", updatedAt: "a" }), "ids must be strings");
store.set("aregoland_vault_filters", JSON.stringify([edited, { id: "bad" }, "x"]));
ok(F.loadVaultFilters().length === 1, "reading back drops what does not fit");
ok(F.POT_VAULT_FILTER === "vault_filter", "own filters travel in the pot vault_filter");
ok(String(F.VAULT_FILTER_MENU_KEY) === "aregoland_vault_filter_menu", "the menu switches lie in aregoland_vault_filter_menu");

if (fail) {
  console.log(`\nvault-filters: ${fail} check(s) red`);
  process.exit(1);
}
console.log("\nvault-filters: all checks green");
