// 2958cf + 2958eq / 3006a — where the FSK level came from, as the FSK page
// says it (src/app/components/settings/FskTab.tsx ~:66) and the level list
// following the stored level (src/app/components/FskLevelChoice.tsx).
//
// Aras (2958ep): under 12 the guardians alone hold the level (0 or 6). A level
// without a written origin on a supervised child is THEIRS — the link's start
// at 0 included, which said „Noch nicht gewählt" to a child that cannot choose.
// A display rule only: the stored method stays null.
//
// Part A renders the real FskTab (react-dom/server) and reads the status card
// title „FSK <n> — <origin>":
//   A1) supervised child at 0, no method → „parent"
//   A2) supervised child at 6, no method → „parent"
//   A3) child at 12+ with a guardian, no method → NOT „parent" (12+ is the
//       child's own; isGuardianFskLocked) → „unknown"
//   A4) no guardian at 0, no method → „none"; at 16 → „unknown"
//   A5) a written method always wins (self / eudi on a supervised child)
//   A6) the display rule writes nothing — the stored method stays null
// Part B (2958cf) — the list follows the stored level:
//   B1) FskLevelChoice renders the STORED level as the active card
//   B2) saveFsk announces the change on FSK_UPDATED_EVENT (the event the
//       list and the FSK page listen on)
//   B3) source: FskLevelChoice listens on FSK_UPDATED_EVENT, sets the level
//       only when the STORED level moved (an unsaved pick stays otherwise),
//       and removes the listener; FskTab re-renders on the same event and on
//       „aregoland-profile-updated" (a link writes the guardians there)
//
// Run:  npx tsx tests/fsk-level-origin.smoke.mjs

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { code } from "./harness/source-reader.mjs";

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
const events = [];
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (ev) => { events.push(ev.type); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// react-dom/server warns about useLayoutEffect in motion.tsx — noise, not a finding.
const realError = console.error;
console.error = (...a) => { if (!String(a[0]).includes("useLayoutEffect")) realError(...a); };

const FskTab = (await import("../src/app/components/settings/FskTab.tsx")).default;
const FskLevelChoice = (await import("../src/app/components/FskLevelChoice.tsx")).default;
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { FSK_UPDATED_EVENT } = await import("../src/app/lib/fsk-catalog.ts");

let passed = 0;
let failed = 0;
let n = 0;
const ok = (label, cond) => {
  n++;
  if (cond) { passed++; console.log(`  ok ${n} - ${label}`); }
  else { failed++; console.log(`  FAIL ${n} - ${label}`); }
};

const t = (key) => key;
const noop = () => {};
const GUARDIAN = "112233445566";
function world({ level, method = null, guardians = [] }) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: "aa11bb22cc33", displayName: "Kid",
    ...(guardians.length ? { is_child: true, guardians, guardian_confirmed: true } : {}),
  }));
  store.set("aregoland_fsk", JSON.stringify({ level, verified: level > 0, verifiedAt: null, method }));
}
/** The origin key the FSK page shows in its status card title. */
function originShown() {
  const html = renderToStaticMarkup(React.createElement(FskTab, {
    onBack: noop, t, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, onOpenSearch: noop,
  }));
  const m = /FSK (\d+) — settings\.(fskMethod[A-Za-z]+)/.exec(html);
  return m ? { level: Number(m[1]), key: m[2] } : null;
}

console.log("── A) the origin on the FSK page ──");
world({ level: 0, guardians: [GUARDIAN] });
let o = originShown();
ok("supervised child at 0, no method → parent", o?.level === 0 && o?.key === "fskMethodParent");
world({ level: 6, guardians: [GUARDIAN] });
o = originShown();
ok("supervised child at 6, no method → parent", o?.level === 6 && o?.key === "fskMethodParent");
world({ level: 12, guardians: [GUARDIAN] });
o = originShown();
ok("child at 12 with a guardian, no method → unknown (not parent)", o?.key === "fskMethodUnknown");
world({ level: 0 });
o = originShown();
ok("no guardian at 0, no method → none", o?.key === "fskMethodNone");
world({ level: 16 });
o = originShown();
ok("no guardian at 16, no method → unknown", o?.key === "fskMethodUnknown");
world({ level: 6, method: "self", guardians: [GUARDIAN] });
o = originShown();
ok("supervised child, written method self → self", o?.key === "fskMethodSelf");
world({ level: 6, method: "eudi", guardians: [GUARDIAN] });
o = originShown();
ok("supervised child, written method eudi → eudi", o?.key === "fskMethodEudi");
world({ level: 0, guardians: [GUARDIAN] });
originShown();
ok("display rule only: stored method stays null", JSON.parse(store.get("aregoland_fsk")).method === null);

console.log("── B) the level list follows the stored level ──");
const activeLevels = (html) => {
  // RadioCardGroup marks the active card with aria-checked="true"; its label is
  // the key settings.fskChoice<level> (t returns the key).
  return [...html.matchAll(/aria-checked="true"[\s\S]*?settings\.fskChoice(\d+)/g)].map((m) => Number(m[1]));
};
// 5022 + 5685: a guardian's 6 and the start 0 are no card of the own choice —
// none stands active until the person picks one (and nothing offers a 0).
world({ level: 6 });
let html = renderToStaticMarkup(React.createElement(FskLevelChoice, { t, onDone: noop }));
let act = activeLevels(html);
ok("stored 6 → no active card", act.length === 0);
world({ level: 0 });
html = renderToStaticMarkup(React.createElement(FskLevelChoice, { t, onDone: noop }));
act = activeLevels(html);
ok("stored 0 → no active card, and no card for 0 at all", act.length === 0 && !html.includes("settings.fskChoice0"));
world({ level: 16 });
html = renderToStaticMarkup(React.createElement(FskLevelChoice, { t, onDone: noop }));
act = activeLevels(html);
ok("stored 16 → exactly one active card, FSK 16", act.length === 1 && act[0] === 16);

events.length = 0;
saveFsk({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: "self" });
ok("saveFsk announces FSK_UPDATED_EVENT", events.includes(FSK_UPDATED_EVENT));

const choice = code("src/app/components/FskLevelChoice.tsx");
const followAt = choice.indexOf("const follow = () =>");
const follow = followAt >= 0 ? choice.slice(followAt, choice.indexOf("}, []);", followAt)) : "";
ok("FskLevelChoice listens on FSK_UPDATED_EVENT and cleans up",
  /addEventListener\(FSK_UPDATED_EVENT, follow\)/.test(follow) && /removeEventListener\(FSK_UPDATED_EVENT, follow\)/.test(follow));
ok("…sets the level only when the STORED level moved",
  /if \(stored === storedLevelRef\.current\) return;/.test(follow) && /setLevel\(stored\)/.test(follow)
    && follow.indexOf("storedLevelRef.current) return") < follow.indexOf("setLevel(stored)"));
const tab = code("src/app/components/settings/FskTab.tsx");
ok("FskTab re-renders on FSK_UPDATED_EVENT and aregoland-profile-updated",
  /addEventListener\(FSK_UPDATED_EVENT, rerender\)/.test(tab) && /addEventListener\("aregoland-profile-updated", rerender\)/.test(tab));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
