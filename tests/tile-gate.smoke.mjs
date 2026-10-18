// Smoke test for the central tile gate (2942j) and the tile-pref leftovers (2942k).
//
// Covered:
//   • isTileReachable: FSK (Discover at 18), the guardian's world lever (child
//     under 12), the hidden house tile (no guardian, no house), screens without
//     a tile are always reachable.
//   • The catalogue: every dashboard tile has a `tile:*` entry, the client-only
//     set holds exactly the tiles + security:lock-escalation (a device
//     setting, 2941bd) (cloud:external-provider lost its level in
//     2949p, money:donate in 2948g — neither may come back unnoticed), and every
//     other entry equals the server table FSK_REQUIRED in signaling-server/server.js.
//   • Every manual chapter feature (BEDIENUNG_MODUL_MERKMAL) is a catalogue
//     key — an unknown one would count as 18 (2948k).
//   • normalizeTileLabel: trim, 24-char cap, whitespace-only → undefined; the
//     same rule on load.
//
// Runs as:  npx tsx tests/tile-gate.smoke.mjs

import { readFileSync } from "node:fs";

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
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.Event = globalThis.Event || class { constructor(t) { this.type = t; } };
globalThis.dispatchEvent = () => true;

const { isTileReachable, isTileShown, tileForScreen } = await import("../src/app/lib/tile-gate.ts");
const { FSK_REQUIRED, FSK_CLIENT_ONLY } = await import("../src/app/lib/fsk-catalog.ts");
const {
  DASHBOARD_TILE_DEFAULT_ORDER, normalizeTileLabel, TILE_LABEL_MAX,
  loadDashboardTilePrefs, DASHBOARD_TILES_PREFIX,
} = await import("../src/app/lib/dashboard-tiles.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

function setState({ level, child = false, worldMode = null, spaces = false }) {
  store.clear();
  store.set("aregoland_identity", JSON.stringify({ deviceId: "dev-test", is_child: child }));
  store.set("aregoland_fsk", JSON.stringify({ level, verified: true }));
  if (worldMode) store.set("aregoland_child_world_mode", worldMode);
  if (spaces) store.set("aregoland_spaces", JSON.stringify([{ id: "s1" }]));
}

// --- FSK ---------------------------------------------------------------------
setState({ level: 6, child: true, spaces: true });
ok(!isTileReachable("discover"), "FSK 6: Discover is not reachable");
ok(isTileReachable("world"), "FSK 6, lever on: World is reachable");
ok(isTileReachable("money"), "FSK 6: Money (tile 0) is reachable");
ok(isTileReachable("settings") && isTileReachable("chatConversation"), "screens without a tile are always reachable");
setState({ level: 18 });
ok(DASHBOARD_TILE_DEFAULT_ORDER.every((id) => isTileShown(id)), "FSK 18: every tile is shown");
ok(isTileReachable("discover"), "FSK 18: Discover is reachable");

// --- World lever --------------------------------------------------------------
setState({ level: 6, child: true, worldMode: "off", spaces: true });
ok(!isTileReachable("world"), "child under 12 with world off: World is not reachable");
setState({ level: 12, child: true, worldMode: "off" });
ok(isTileReachable("world"), "from FSK 12 the lever is gone: World is reachable again");
setState({ level: 6, child: true, worldMode: "limited", spaces: true });
ok(isTileReachable("world"), "world 'limited' keeps the screen (content is filtered inside)");

// --- House tile ---------------------------------------------------------------
setState({ level: 6, child: true });
ok(!isTileReachable("spaces"), "child without guardian and without a house: Haus is not reachable");
setState({ level: 6, child: true, spaces: true });
ok(isTileReachable("spaces"), "child already in a house keeps Haus (P5)");
setState({ level: 16 });
ok(isTileReachable("spaces"), "FSK 16: Haus is reachable");
ok(tileForScreen("spaces") === "community", "screen 'spaces' maps to tile 'community'");

// --- Catalogue ----------------------------------------------------------------
ok(DASHBOARD_TILE_DEFAULT_ORDER.every((id) => Object.hasOwn(FSK_REQUIRED, `tile:${id}`)),
  "every dashboard tile has its tile:* entry in the catalogue");
const tileKeys = Object.keys(FSK_REQUIRED).filter((f) => f.startsWith("tile:"));
ok(tileKeys.length === DASHBOARD_TILE_DEFAULT_ORDER.length, "no tile:* entry without a dashboard tile");
// money:donate (Aras 2948g) and cloud:external-provider (Aras 2949p) have no
// level any more. Client-only: the tiles, the day-lock escalation and the
// house's Wünsche area (2702, a house tile the server brokers nothing for), and
// today's profile page (3301: the server gates `account:identity-create`).
const expectedClientOnly = new Set([...tileKeys, "security:lock-escalation", "space-feature:wishes"]);
ok(!Object.hasOwn(FSK_REQUIRED, "money:donate") && !Object.hasOwn(FSK_REQUIRED, "cloud:external-provider"),
  "no level on the donation or on an external cloud provider");
ok(FSK_CLIENT_ONLY.size === expectedClientOnly.size && [...expectedClientOnly].every((f) => FSK_CLIENT_ONLY.has(f)),
  "client-only set = the tiles + security:lock-escalation + space-feature:wishes");

const server = readFileSync(new URL("../signaling-server/server.js", import.meta.url), "utf8");
const block = /const FSK_REQUIRED = \{([\s\S]*?)\n\};/.exec(server)?.[1] ?? "";
const serverTable = Object.fromEntries(
  [...block.matchAll(/^\s*'([^']+)':\s*(\d+),/gm)].map((m) => [m[1], Number(m[2])]),
);
ok(Object.keys(serverTable).length > 0, "server table FSK_REQUIRED found");
const mirrored = Object.keys(FSK_REQUIRED).filter((f) => !FSK_CLIENT_ONLY.has(f));
ok(mirrored.length === Object.keys(serverTable).length
  && mirrored.every((f) => serverTable[f] === FSK_REQUIRED[f]),
  "every non-client-only entry equals the server table (same names, same levels)");

// Every manual chapter's feature must be a catalogue key: hasFskFor treats an
// unknown key as 18, so a stale name would hide the chapter below 18 (2948k).
const catalogSrc = readFileSync(new URL("../src/app/lib/fsk-catalog.ts", import.meta.url), "utf8");
const chapterBlock = /const BEDIENUNG_MODUL_MERKMAL[^{]*\{([\s\S]*?)\n\};/.exec(catalogSrc)?.[1] ?? "";
const chapterFeatures = [...chapterBlock.matchAll(/^\s*"[^"]+":\s*"([^"]+)",/gm)].map((m) => m[1]);
ok(chapterFeatures.length > 0, "manual chapter map BEDIENUNG_MODUL_MERKMAL found");
ok(chapterFeatures.every((f) => Object.hasOwn(FSK_REQUIRED, f)),
  "every manual chapter feature is a catalogue key");

// --- Tile label ---------------------------------------------------------------
ok(normalizeTileLabel("  Hallo  ") === "Hallo", "label is trimmed");
ok(normalizeTileLabel("   ") === undefined, "whitespace-only label → default name");
ok(normalizeTileLabel("x".repeat(40))?.length === TILE_LABEL_MAX, `label is capped at ${TILE_LABEL_MAX}`);
setState({ level: 18 });
store.set(`${DASHBOARD_TILES_PREFIX}dev-test`, JSON.stringify([
  { id: "menschen", visible: true, customLabel: "y".repeat(60) },
  { id: "calendar", visible: true, customLabel: "   " },
]));
const loaded = loadDashboardTilePrefs();
ok(loaded.find((p) => p.id === "menschen")?.customLabel?.length === TILE_LABEL_MAX, "an overlong stored label is capped on load");
ok(loaded.find((p) => p.id === "calendar")?.customLabel === undefined, "a whitespace-only stored label is dropped on load");

// 3375cj: the Apple app (its own origin aregoland://app.localhost) has no Geld
// tile — it is the donation, and Apple allows money for the maker only through
// in-app purchase. Every other tile stays; the browser keeps Geld.
setState({ level: 18 });
globalThis.location.protocol = "aregoland:";
ok(!isTileShown("money") && !isTileReachable("money"), "Apple app: no Geld tile, no way onto the Geld screen");
ok(DASHBOARD_TILE_DEFAULT_ORDER.filter((id) => id !== "money").every((id) => isTileShown(id)), "Apple app: every other tile stays");
globalThis.location.protocol = "https:";
ok(isTileShown("money"), "browser: Geld stays");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall tile-gate checks passed");
