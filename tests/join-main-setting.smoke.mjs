// 3372h — „Häusern immer mit meinem Hauptprofil beitreten" (join-main-setting.ts,
// 3301 U1). Never set = off and reads as null; set writes '1'/'0' and announces
// it; the receiving side of its value pot takes only a boolean and writes only
// when it differs; and the key travels in the pot settings-sync registers.
//
// Runs as:  npx tsx tests/join-main-setting.smoke.mjs

import { code } from "./harness/source-reader.mjs";

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const store = new Map();
let writes = 0;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { writes++; store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const events = [];
globalThis.window = { dispatchEvent: (e) => { events.push(e.type); return true; }, addEventListener() {}, removeEventListener() {} };

const m = await import("../src/app/lib/identities/join-main-setting.ts");

ok(m.readJoinAlwaysMainSetting() === null, "never set → null");
ok(m.loadJoinAlwaysMain() === false, "never set → off");

ok(m.setJoinAlwaysMain(true) === true, "set on is taken");
ok(store.get("aregoland_join_always_main") === "1", "on is stored as '1'");
ok(m.loadJoinAlwaysMain() === true && m.readJoinAlwaysMainSetting() === true, "reads back on");
ok(events.includes(m.JOIN_ALWAYS_MAIN_CHANGED_EVENT), "set announces the change");

m.setJoinAlwaysMain(false);
ok(store.get("aregoland_join_always_main") === "0" && m.readJoinAlwaysMainSetting() === false, "off is stored as '0' and reads false, not null");

const before = writes;
m.internalApplyJoinAlwaysMain("1");
m.internalApplyJoinAlwaysMain(1);
m.internalApplyJoinAlwaysMain(null);
ok(writes === before && m.loadJoinAlwaysMain() === false, "a non-boolean from the pot is ignored");
m.internalApplyJoinAlwaysMain(false);
ok(writes === before, "the same value from the pot writes nothing");
m.internalApplyJoinAlwaysMain(true);
ok(m.loadJoinAlwaysMain() === true, "a different boolean from the pot is applied");

const sync = code("src/app/lib/settings-sync.ts");
ok(sync.includes("setting_join_always_main") || /internalApplyJoinAlwaysMain/.test(sync), "settings-sync registers the pot");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\njoin-main-setting: all checks green");
