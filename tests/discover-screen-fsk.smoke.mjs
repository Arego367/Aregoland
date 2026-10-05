// 2947b — „Entdecken" (tile:discover, 18) is a screen behind an age tile: an
// account below the level never lands on it, whatever path leads there.
//
//   A) isScreenFskBlocked: discover blocked below 18, open at 18; money (0)
//      and any ungated screen are never blocked.
//   B) A guardian's start-screen order for „discover" is acknowledged but not
//      applied on a child below 18 — the stored start screen stays as it was.
//   C) 2947d/f „not even loaded": the boot preload does not fetch the Discover
//      chunk below 18, whether the landing screen comes from a stored start
//      screen or a remembered spot; at 18 it does.
//
// Läuft als:  npx tsx tests/discover-screen-fsk.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.Event = globalThis.Event || class { constructor(t) { this.type = t; } };
globalThis.dispatchEvent = () => true;

const { isScreenFskBlocked } = await import("../src/app/lib/fsk-catalog.ts");
const { applyGuardianSetting } = await import("../src/app/lib/guardian-settings.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) failed++;
};
const setLevel = (level) => saveFsk({ level, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: level >= 18 ? "eudi" : "parent" });

// A
setLevel(6);
check("A1 discover blocked at 6", isScreenFskBlocked("discover") === true);
check("A2 money open at 6", isScreenFskBlocked("money") === false);
check("A3 ungated screen open at 6", isScreenFskBlocked("world") === false);
setLevel(16);
check("A4 discover blocked at 16", isScreenFskBlocked("discover") === true);
setLevel(18);
check("A5 discover open at 18", isScreenFskBlocked("discover") === false);

// B
setLevel(6);
localStorage.setItem("aregoland_start_screen", "calendar");
const r = applyGuardianSetting("start_screen", "discover");
check("B1 acknowledged", r.applied === true);
check("B2 marked ignored", r.ignored === true);
check("B3 start screen unchanged", localStorage.getItem("aregoland_start_screen") === "calendar");
const r2 = applyGuardianSetting("start_screen", "world");
check("B4 an open screen still applies", r2.applied === true && !r2.ignored && localStorage.getItem("aregoland_start_screen") === "world");

// C
const chunks = await import("../src/app/screen-chunks.ts");
// 2942ac: the start preload asks the tile gate it is given — main-app.tsx hands it isTileReachable.
const { isTileReachable } = await import("../src/app/lib/tile-gate.ts");
let fetched = 0;
chunks.SCREEN_CHUNKS.discover = () => { fetched++; return Promise.resolve(); };
setLevel(16);
localStorage.setItem("aregoland_start_screen", "discover");
check("C1 landing screen is discover", chunks.landingScreen() === "discover");
chunks.preloadLandingScreen(isTileReachable);
check("C2 no Discover chunk at 16 (start screen)", fetched === 0);
chunks.preloadScreen("discover");
check("C3 no Discover chunk at 16 (direct)", fetched === 0);
setLevel(18);
chunks.preloadLandingScreen(isTileReachable);
check("C4 counter-probe: chunk fetched at 18", fetched === 1);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("discover-screen-fsk: all green");
