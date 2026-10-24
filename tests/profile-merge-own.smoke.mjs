// 3301 (H5d) — a separated profile's own, unshared data merge plainly into the
// main stores and travel on the main channel afterwards; nothing is lost.
//
//   1. Calendar events, recipes, diary entries and password entries of the
//      stand join the page's lists; the page's items stay.
//   2. Every merged item is announced like a change made by hand: it is in the
//      delta the person's other devices fetch (history), not only in a full
//      exchange.
//   3. A value pot (diary settings) the page had not set takes the profile's
//      value and travels.
//   4. The same id on both sides: the newer edit wins, as between two of the
//      person's devices.
//   5. An item the person deleted here after the stand was put away stays
//      deleted (orphan stand of the main identity).
//   6. The stand is empty of own data afterwards; a second run announces
//      nothing.
//
// Runs as:  npx tsx tests/profile-merge-own.smoke.mjs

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
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const ME = "AC-AAAA-1111-2222-3333-4444-5555";
const P = "AC-BBBB-1111-2222-3333-4444-6666";
const S = (k, v) => ls.set(`__p_profile-P__${k}`, typeof v === "string" ? v : JSON.stringify(v));
const T0 = "2026-09-01T00:00:00.000Z";
const T1 = "2026-10-01T00:00:00.000Z";

ls.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
ls.set("aregoland_calendar_events", JSON.stringify([{ id: "ev-page", title: "Zahnarzt", updatedAt: T0 }]));
ls.set("aregoland_recipes", JSON.stringify([{ id: "r-page", name: "Suppe", updatedAt: T0 }]));
ls.set("aregoland_diary_entries", JSON.stringify([{ id: "d-same", date: "2026-09-01", text: "alt", mood: null, updatedAt: T0, createdAt: T0 }]));

// 3642aa: card 14 lives in the core's cards module (card 0.134.5), which the
// app loads after the first paint; here it is waited for once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

const { writeIdentityKeys } = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
writeIdentityKeys({ identityId: "profile-P", deviceId: P, publicKeyJwk: { kty: "EC", x: "p" }, privateKeyJwk: { kty: "EC", d: "p" },
  eudiHash: "h", profileRoot: P, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P], alId: "AL-PIA", nickname: "Pia", avatar: null, createdAt: T0, hidden: false });

S("aregoland_identity", { deviceId: P, displayName: "Pia", publicKeyJwk: { kty: "EC", x: "p" } });
S("aregoland_calendar_events", [{ id: "ev-p", title: "Training", updatedAt: T1 }]);
S("aregoland_recipes", [{ id: "r-p", name: "Kuchen", updatedAt: T1 }]);
S("aregoland_diary_entries", [{ id: "d-same", date: "2026-09-01", text: "neu", mood: null, updatedAt: T1, createdAt: T0 },
  { id: "d-p", date: "2026-10-01", text: "Pias Tag", mood: null, updatedAt: T1, createdAt: T1 }]);
S("aregoland_diary_settings", { questionsEnabled: true, questions: [{ id: "q1", text: "Was war schön?" }], updatedAt: T1 });
S("aregoland_passwords", [{ id: "pw-p", name: "Club", tone: "blue", createdAt: T1, updatedAt: T1 }]);

const engine = await import("../src/app/lib/sync-engine.ts");
(await import("../src/app/lib/calendar-sync.ts")).initCalendarSync();
(await import("../src/app/lib/recipes.ts")).initRecipesSync();
(await import("../src/app/lib/diary.ts")).initDiarySync();
(await import("../src/app/lib/passwords/entries.ts")).initPasswordsSync();
engine.initSyncEngine(); // the app wires the engine before the merge (value pots join then)
const seq0 = engine.exportChangesSince(null).maxSeq;

const merge = await import("../src/app/lib/identities/profile-merge.ts");
const ALL = new Set(["relation", "union", "identity", "setting", "own"]);
const report = await merge.mergeStand("profile-P", { separated: true, classes: ALL });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const page = (k) => JSON.parse(ls.get(k) ?? "null");
const ids = (k) => (page(k) ?? []).map((x) => x.id).sort().join(",");

// 1.
ok(ids("aregoland_calendar_events") === "ev-p,ev-page", "1: the profile's event joins the page's calendar");
ok(ids("aregoland_recipes") === "r-p,r-page", "1: its recipe joins the page's recipes");
ok(ids("aregoland_diary_entries") === "d-p,d-same", "1: its diary entry joins the diary");
ok(ids("aregoland_passwords") === "pw-p", "1: its password entry joins the vault");

// 2.
const delta = engine.exportChangesSince(seq0);
const inDelta = (pot, id) => delta.changes.some((c) => c.pot === pot && c.id === id && c.op === "upsert");
ok(!delta.full, "2: the person's other devices fetch a delta, not the full state");
ok(inDelta("cal_event", "ev-p"), "2: the merged event travels");
ok(delta.changes.some((c) => c.id === "r-p") && delta.changes.some((c) => c.id === "d-p") && delta.changes.some((c) => c.id === "pw-p"),
  "2: the merged recipe, diary entry and password travel");
ok(!delta.changes.some((c) => c.id === "ev-page" || c.id === "r-page"), "2: the page's untouched items are not sent again");
ok(report.announced >= 6, `2: the report counts what was announced (${report.announced})`);

// 3.
ok(page("aregoland_diary_settings")?.questions?.[0]?.id === "q1", "3: the diary setting the page had not set takes the profile's value");
ok(delta.changes.some((c) => c.pot.includes("diary") && c.pot.includes("setting")), "3: and travels");

// 4.
const same = page("aregoland_diary_entries").find((e) => e.id === "d-same");
ok(same?.text === "neu", "4: on one id the newer edit wins");
ok(delta.changes.some((c) => c.id === "d-same"), "4: and the changed entry travels");

// 6.
const left = merge.standKeyNames("profile-P").filter((k) => k !== "aregoland_identity");
ok(left.length === 0, `6: nothing of the profile's own data is left in the stand (${left.join(",")})`);
const again = await merge.mergeStand("profile-P", { separated: true, classes: ALL });
ok(again.announced === 0, "6: a second run announces nothing");

// 5.
const recipes = await import("../src/app/lib/recipes.ts");
ok(recipes.removeRecipe("r-page"), "5: the person deletes the page's recipe");
ls.set("__p_OLD__aregoland_recipes", JSON.stringify([{ id: "r-page", name: "Suppe", updatedAt: T0 }, { id: "r-old", name: "Brot", updatedAt: T0 }]));
const seq1 = engine.exportChangesSince(null).maxSeq;
const orphan = await merge.mergeStand("OLD", { separated: false, classes: ALL });
ok(ids("aregoland_recipes") === "r-old,r-p", "5: the deleted recipe stays deleted, the other item of the old stand arrives");
ok(orphan.keptDeleted === 1, "5: the report names one item kept deleted");
const d2 = engine.exportChangesSince(seq1);
ok(d2.changes.some((c) => c.id === "r-old") && !d2.changes.some((c) => c.id === "r-page" && c.op === "upsert"), "5: only the arriving item travels");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
