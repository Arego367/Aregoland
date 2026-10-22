// Task 2942 — smoke test for the weather location store and its device sync
// (`src/app/lib/weather.ts`), against the REAL module:
//
//   1) Shape check: broken / foreign entries are skipped on reading and on a
//      sync (object as name, NaN coordinates, a `manual` entry with id `gps`,
//      duplicate ids).
//   2) Per-entry merge: two devices that each added a city offline both end up
//      with both — and merging the merged state again changes nothing (no
//      ping-pong between devices).
//   3) Removal markers: a removed city does not come back from a sibling that
//      still lists it; added again later, it stays.
//   4) Apply keeps the local GPS entry in place, clears the caches of a moved
//      `home`, and a legacy bare array still applies.
//   5) GPS entry: coarse coordinates, no stored name (translated at render).
//   6) A fetch in flight while its location is removed does not write the
//      cache back; a malformed cache is dropped instead of rendered.
//   7) upcomingHours reads place-local stamps through the place's offset.
//   8) isMissingNativeCommand: Tauri's wording yes, a SecurityException no.
//   9) GPS town (3526): the phone's own lookup names the entry, asked with the
//      coarse coordinate; no lookup / nothing found / a newer fix keeps
//      „Mein Standort"; the named entry still stays off the sync.
//
// Run:  npx tsx tests/weather-locations.smoke.mjs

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
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent === "undefined") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  expected: ${e}\n  got:      ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const W = await import("../src/app/lib/weather.ts");
const { isMissingNativeCommand } = await import("../src/app/lib/native/bridge.ts");

const LOC_KEY = "aregoland_weather_locations";
const REMOVED_KEY = "aregoland_weather_removed";
const reset = () => store.clear();
const city = (id, name, updatedAt, lat = 50, lon = 8) => ({ id, kind: "manual", name, latitude: lat, longitude: lon, updatedAt });

// ── 1) Shape check ──────────────────────────────────────────────────────────
reset();
localStorage.setItem(LOC_KEY, JSON.stringify([
  null,
  { id: "a", kind: "manual", name: { evil: 1 }, latitude: 1, longitude: 1 },
  { id: "b", kind: "manual", name: "Bonn", latitude: Number.NaN, longitude: 7 },
  { id: "gps", kind: "manual", name: "Fake", latitude: 1, longitude: 1 },
  { id: "c", kind: "manual", name: "Celle", latitude: 52.6, longitude: 10.1 },
  { id: "c", kind: "manual", name: "Celle again", latitude: 52.6, longitude: 10.1 },
]));
expect("only the sound entry is read", W.loadLocations().map((l) => l.name), ["Celle"]);
expect("received entries are checked too",
  W.parseSyncedLocations([{ id: "gps", kind: "gps", name: "", latitude: 1, longitude: 1 }, city("x", "Xanten", 1)]).locations.map((l) => l.id),
  ["x"]);
expect("garbage value is not a location list", W.parseSyncedLocations({ foo: 1 }), null);

// ── 2) Per-entry merge, convergence ──────────────────────────────────────────
{
  const a = { locations: [city("loc-a", "Aachen", 100)], removed: [] };
  const b = { locations: [city("loc-b", "Berlin", 200)], removed: [] };
  const onA = W.mergeSyncedLocations(a, b);
  expect("A keeps its own city and gets B's", onA.locations.map((l) => l.id).sort(), ["loc-a", "loc-b"]);
  const onB = W.mergeSyncedLocations(b, onA);
  expect("B takes A's merged state as it is", onB, onA);
  expect("merging the same state again changes nothing", W.mergeSyncedLocations(onA, onA), onA);
  const newer = W.mergeSyncedLocations(
    { locations: [city("loc-a", "Aachen alt", 100)], removed: [] },
    { locations: [city("loc-a", "Aachen neu", 300)], removed: [] },
  );
  expect("per entry the newer stamp wins", newer.locations[0].name, "Aachen neu");
  const localNewer = W.mergeSyncedLocations(
    { locations: [city("loc-a", "Aachen lokal", 400)], removed: [] },
    { locations: [city("loc-a", "Aachen fern", 300)], removed: [] },
  );
  expect("… also when the local one is newer", localNewer.locations[0].name, "Aachen lokal");
}

// ── 3) Removal markers ───────────────────────────────────────────────────────
{
  const removedHere = { locations: [], removed: [{ id: "loc-a", removedAt: 500 }] };
  const sibling = { locations: [city("loc-a", "Aachen", 100)], removed: [] };
  const merged = W.mergeSyncedLocations(removedHere, sibling);
  expect("a removed city does not come back", merged.locations.length, 0);
  expect("the marker stays", merged.removed, [{ id: "loc-a", removedAt: 500 }]);
  const readded = W.mergeSyncedLocations(removedHere, { locations: [city("loc-a", "Aachen", 900)], removed: [] });
  expect("added again later, it stays", readded.locations.map((l) => l.id), ["loc-a"]);
  expect("… and its marker is gone", readded.removed, []);
  expect("a legacy entry without stamp loses against a marker",
    W.mergeSyncedLocations({ locations: [], removed: [{ id: "loc-z", removedAt: 1 }] },
      { locations: [{ id: "loc-z", kind: "manual", name: "Z", latitude: 1, longitude: 1 }], removed: [] }).locations.length, 0);
}

// ── 4) Apply on the device ───────────────────────────────────────────────────
reset();
{
  localStorage.setItem(LOC_KEY, JSON.stringify([
    { id: "gps", kind: "gps", name: "", latitude: 48.1, longitude: 11.6 },
    { id: "home", kind: "home", name: "Köln", latitude: 50.94, longitude: 6.96, updatedAt: 100 },
  ]));
  localStorage.setItem("aregoland_weather_cache_home", "{}");
  const ok = W.internalApplySyncableLocations({
    v: 2,
    locations: [{ id: "home", kind: "home", name: "Hamburg", latitude: 53.55, longitude: 9.99, updatedAt: 200 }],
    removed: [],
  });
  expect("apply reports stored", ok, true);
  expect("GPS entry keeps its place in front", W.loadLocations().map((l) => l.id), ["gps", "home"]);
  expect("moved home: its old cache is gone", localStorage.getItem("aregoland_weather_cache_home"), null);
  expect("the synced value never carries the GPS entry", W.syncedLocationsValue().locations.map((l) => l.id), ["home"]);
  W.internalApplySyncableLocations([city("loc-l", "Lübeck", 0)]);
  expect("a legacy bare array still applies (union)", W.loadLocations().map((l) => l.id).sort(), ["gps", "home", "loc-l"]);
  W.removeLocation("loc-l");
  expect("removing leaves a marker for the siblings", JSON.parse(localStorage.getItem(REMOVED_KEY)).map((r) => r.id), ["loc-l"]);
  W.internalApplySyncableLocations([city("loc-l", "Lübeck", 0)]);
  expect("… so an old sibling cannot bring it back", W.loadLocations().some((l) => l.id === "loc-l"), false);
}

// ── 5) GPS entry ─────────────────────────────────────────────────────────────
reset();
{
  const entry = W.addLocation({ kind: "gps", name: "Mein Standort", latitude: 52.520008, longitude: 13.404954 });
  expect("GPS coordinates are coarse", [entry.latitude, entry.longitude], [52.52, 13.4]);
  expect("GPS entry stores no name", entry.name, "");
  expect("its name is translated at render", W.locationDisplayName(entry, (k) => `t:${k}`), "t:weather.gpsLocationName");
  const home = W.addLocation({ kind: "home", name: "Köln", latitude: 50.94, longitude: 6.96 });
  expect("home gets a stamp for the sync", typeof home.updatedAt, "number");
}

// ── 6) In-flight fetch after removal, malformed cache ────────────────────────
reset();
{
  const forecast = {
    timezone: "Europe/Berlin", utc_offset_seconds: 7200,
    current: { temperature_2m: 18, weather_code: 1, is_day: 1, time: "2026-10-05T12:00" },
    hourly: { time: [] }, daily: { time: [] },
  };
  let release;
  globalThis.fetch = () => new Promise((resolve) => { release = () => resolve({ ok: true, status: 200, json: async () => forecast }); });
  const loc = W.addLocation({ kind: "manual", name: "Kassel", latitude: 51.3, longitude: 9.5 });
  const pending = W.refreshLocation(loc);
  W.removeLocation(loc.id);
  release();
  await pending;
  expect("a fetch for a removed place does not write its cache back", localStorage.getItem(`aregoland_weather_cache_${loc.id}`), null);

  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ hourly: {}, daily: {} }) });
  const kept = W.addLocation({ kind: "manual", name: "Gotha", latitude: 50.9, longitude: 10.7 });
  let threw = false;
  try { await W.refreshLocation(kept); } catch { threw = true; }
  expect("an answer without current values is rejected", threw, true);
  expect("… and not cached as 0°", localStorage.getItem(`aregoland_weather_cache_${kept.id}`), null);

  localStorage.setItem(`aregoland_weather_cache_${kept.id}`, JSON.stringify({ fetchedAt: 1, current: {}, hourly: {}, daily: {} }));
  expect("a malformed cache is not handed to the screen", W.loadCachedSnapshot(kept.id), null);
  expect("… and is dropped", localStorage.getItem(`aregoland_weather_cache_${kept.id}`), null);
}

// ── 7) upcomingHours across time zones ───────────────────────────────────────
{
  // Place 5 h behind UTC; its stamps are place-local without offset.
  const now = Date.now();
  const offset = -5 * 3600;
  const placeLocal = (ms) => new Date(ms + offset * 1000).toISOString().slice(0, 16);
  const hourMs = 3600 * 1000;
  const base = Math.floor(now / hourMs) * hourMs;
  const times = [-2, -1, 0, 1, 2, 3].map((h) => placeLocal(base + h * hourMs));
  const snap = {
    utcOffsetSeconds: offset,
    hourly: { time: times, temperature: [1, 2, 3, 4, 5, 6], weatherCode: [0, 0, 0, 0, 0, 0], precipitationProbability: [0, 0, 0, 0, 0, 0], isDay: [0, 0, 0, 1, 1, 1] },
  };
  const next = W.upcomingHours(snap, 2);
  expect("next hours start after now at the place", next.map((h) => h.index), [3, 4]);
  expect("day/night travels with the hour", next.map((h) => h.isDay), [true, true]);
}

// ── 8) Missing native command ────────────────────────────────────────────────
expect("Tauri: command not found", isMissingNativeCommand(new Error("command get_location not found")), true);
expect("Tauri ACL", isMissingNativeCommand(new Error("aregolandnative.get_location not allowed. Permissions associated with this command: x")), true);
expect("Android plugin without the method", isMissingNativeCommand(new Error("No command get_location found for plugin x")), true);
expect("a SecurityException is a real reason", isMissingNativeCommand(new Error("Caller is not allowed to access location")), false);
expect("permission-denied is a real reason", isMissingNativeCommand(new Error("permission-denied")), false);

// ── 9) GPS town from the phone's own lookup (3526) ──────────────────────────
reset();
{
  const bridge = await import("../src/app/lib/native/bridge.ts");
  // Off the forecast grid (0.02): the entry keeps 52.53/13.41, the lookup gets the grid point.
  const gps = W.addLocation({ kind: "gps", name: "", latitude: 52.5312, longitude: 13.4113 });
  expect("browser: no lookup, the entry stays nameless", await W.nameGpsLocation(gps, "de-DE"), null);
  expect("… and reads „Mein Standort\"", W.locationDisplayName(W.loadLocations()[0], (k) => `t:${k}`), "t:weather.gpsLocationName");

  const asked = [];
  let answer = { name: "Berlin" };
  globalThis.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    invoke: async (cmd, args) => {
      if (cmd === "plugin:aregolandnative|shell_info") return { platform: "android" };
      if (cmd === "plugin:aregolandnative|reverse_geocode") { asked.push(args); return answer; }
      throw new Error(`not faked: ${cmd}`);
    },
  };
  await bridge.initNativeBridge();
  expect("the shell's lookup names the entry", await W.nameGpsLocation(gps, "de-DE"), "Berlin");
  const grid = { latitude: Number(W.coarseCoord(gps.latitude, 0.02)), longitude: Number(W.coarseCoord(gps.longitude, 0.02)) };
  expect("the grid point differs from the stored position", grid.latitude !== gps.latitude || grid.longitude !== gps.longitude, true);
  expect("asked with the forecast's coarse grid and the UI language", asked[0], { ...grid, language: "de-DE" });
  const named = W.loadLocations().find((l) => l.id === "gps");
  expect("the town is shown instead of „Mein Standort\"", W.locationDisplayName(named, (k) => `t:${k}`), "Berlin");
  expect("the named GPS entry still stays off the sync", W.syncedLocationsValue().locations.some((l) => l.kind === "gps"), false);

  const moved = W.addLocation({ kind: "gps", name: "", latitude: 48.137, longitude: 11.575 });
  answer = { name: "München" };
  const late = W.nameGpsLocation(gps, "de-DE");
  expect("a lookup for an old position does not name the newer fix", await late, null);
  expect("… which stays nameless", W.loadLocations().find((l) => l.id === "gps").name, "");
  answer = {};
  expect("nothing found keeps „Mein Standort\"", await W.nameGpsLocation(moved, "de-DE"), null);
  answer = { name: "München" };
  asked.length = 0;
  W.nameMissingGpsLocation("de-DE");
  expect("the screen's retry does not ask twice for the same position", asked.length, 0);
  delete globalThis.__TAURI_INTERNALS__;
}

if (failed) {
  console.error("\nweather-locations smoke: RED");
  process.exit(1);
}
console.log("\nweather-locations smoke: green");
