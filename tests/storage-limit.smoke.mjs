// Smoke-Test für das Speicher-Limit (src/app/lib/storage-limit.ts, Aufgabe 851
// Stufe 1). Abgesichert (reine Kern-Logik, ohne Browser):
//   • formatBytes: Grenzen B/KB/MB/GB, Rundung.
//   • pressureFrom: unbegrenzt → nie near/over; near ab 90 %, over ab 100 %.
//   • shouldSkipCopyFor: kein Limit / unbekannte Belegung / kleine Datei → nie
//     überspringen; große Datei, die ans/übers Limit brächte → überspringen.
//   • load/saveStorageLimit: Runde inkl. „Unbegrenzt", Änderungs-Event.
//   • isDeviceStorageTight (940): der GERÄTE-Speicher als zweiter Hinweis-Auslöser
//     — unabhängig vom selbst gesetzten Limit, Unbekanntes behauptet nichts.
//
// Läuft als:  npx tsx tests/storage-limit.smoke.mjs

import assert from "node:assert";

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
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

// Geräte-Identität, damit der Pro-Gerät-Schlüssel greift.
store.set("aregoland_identity", JSON.stringify({ deviceId: "dev-test" }));

const {
  formatBytes,
  pressureFrom,
  shouldSkipCopyFor,
  loadStorageLimit,
  saveStorageLimit,
  subscribeStorageLimit,
  isDeviceStorageTight,
  LARGE_MEDIA_BYTES,
} = await import("../src/app/lib/storage-limit.ts");

const MB = 1024 * 1024;
const GB = 1024 * MB;

// ── formatBytes ──────────────────────────────────────────────────────────────
assert.equal(formatBytes(0), "0 B");
assert.equal(formatBytes(-5), "0 B");
assert.equal(formatBytes(512), "512 B");
assert.equal(formatBytes(1536), "1.5 KB");
assert.equal(formatBytes(GB), "1 GB");
assert.equal(formatBytes(512 * MB), "512 MB");
console.log("✓ formatBytes");

// ── pressureFrom ─────────────────────────────────────────────────────────────
// Unbegrenzt (limit null) → nie near/over, ratio null.
let p = pressureFrom(999 * GB, null, 8 * GB);
assert.equal(p.near, false); assert.equal(p.over, false); assert.equal(p.ratio, null);
// Unbekannte Belegung → nie near/over.
p = pressureFrom(null, 2 * GB, 8 * GB);
assert.equal(p.near, false); assert.equal(p.over, false);
// 95 % → near, nicht over.
p = pressureFrom(950, 1000, 8 * GB);
assert.equal(p.near, true); assert.equal(p.over, false);
// 100 % → over.
p = pressureFrom(1000, 1000, 8 * GB);
assert.equal(p.over, true);
// 50 % → weder near noch over.
p = pressureFrom(500, 1000, null);
assert.equal(p.near, false); assert.equal(p.over, false);
assert.ok(Math.abs(p.ratio - 0.5) < 1e-9);
console.log("✓ pressureFrom");

// ── shouldSkipCopyFor ────────────────────────────────────────────────────────
// Kein Limit → nie überspringen (bisheriges Verhalten).
assert.equal(shouldSkipCopyFor(50 * MB, 100 * GB, null), false);
// Unbekannte Belegung → nie überspringen.
assert.equal(shouldSkipCopyFor(50 * MB, null, 2 * GB), false);
// Kleine Datei (< 1 MB) → nie überspringen, auch wenn übervoll.
assert.equal(shouldSkipCopyFor(LARGE_MEDIA_BYTES - 1, 2 * GB, 1 * GB), false);
// Große Datei, viel Platz frei → nicht überspringen.
assert.equal(shouldSkipCopyFor(10 * MB, 100 * MB, 2 * GB), false);
// Große Datei, die ans Limit brächte (≥ 90 %) → überspringen.
assert.equal(shouldSkipCopyFor(200 * MB, 1900 * MB, 2 * GB), true);
// Bereits über dem Limit + große Datei → überspringen.
assert.equal(shouldSkipCopyFor(5 * MB, 3 * GB, 2 * GB), true);
console.log("✓ shouldSkipCopyFor");

// ── load / saveStorageLimit + Event ──────────────────────────────────────────
assert.equal(loadStorageLimit(), null, "Default = unbegrenzt");
let events = 0;
const unsub = subscribeStorageLimit(() => { events++; });
saveStorageLimit(2 * GB);
assert.equal(loadStorageLimit(), 2 * GB);
saveStorageLimit(null);
assert.equal(loadStorageLimit(), null, "null = Unbegrenzt round-trip");
assert.equal(events, 2, "zwei Änderungs-Events");
unsub();
saveStorageLimit(1 * GB);
assert.equal(events, 2, "nach unsub keine weiteren Events");
// Ungültiger Rohwert → als unbegrenzt gelesen (robust).
store.set("aregoland.storage.limit.v1", "-3");
assert.equal(loadStorageLimit(), null);
console.log("✓ load/saveStorageLimit + Event");

// ── 2941h: EIN Limit je Gerät, nicht je Profil-Identität ─────────────────────
// Das Limit gilt dem Speicher des Geräts. Wechselt das aktive Profil (andere
// Geräte-ID in `aregoland_identity`), bleibt es stehen.
saveStorageLimit(3 * GB);
store.set("aregoland_identity", JSON.stringify({ deviceId: "dev-anderes-profil" }));
assert.equal(loadStorageLimit(), 3 * GB, "das Limit gilt auch im anderen Profil");
// Übernahme: ein altes Limit je Identität wird gelesen, solange der neue
// Schlüssel fehlt — und der neue gewinnt, sobald er steht.
store.delete("aregoland.storage.limit.v1");
store.set("aregoland.storage.limit.v1.dev-anderes-profil", String(4 * GB));
assert.equal(loadStorageLimit(), 4 * GB, "altes Limit je Identität wird übernommen");
saveStorageLimit(5 * GB);
assert.equal(loadStorageLimit(), 5 * GB, "der neue Schlüssel gewinnt");
saveStorageLimit(null);
assert.equal(loadStorageLimit(), null, "„Unbegrenzt\" überdeckt das alte Limit");
store.delete("aregoland.storage.limit.v1.dev-anderes-profil");
store.set("aregoland_identity", JSON.stringify({ deviceId: "dev-test" }));
console.log("✓ ein Limit je Gerät (2941h)");

// ── isDeviceStorageTight (940) ───────────────────────────────────────────────
// Zweiter Hinweis-Auslöser: der Geräte-Speicher selbst. Muss OHNE gesetztes Limit
// funktionieren — kein Limit ist der Standard, sonst bliebe der häufigste Engpass
// („das alte Tablet ist voll") stumm.
assert.equal(isDeviceStorageTight(9 * GB, 10 * GB), true, "90 % der Quota = eng");
assert.equal(isDeviceStorageTight(10 * GB, 10 * GB), true, "voll = eng");
assert.equal(isDeviceStorageTight(8.9 * GB, 10 * GB), false, "unter 90 % = nicht eng");
assert.equal(isDeviceStorageTight(null, 10 * GB), false, "Belegung unbekannt → nichts behaupten");
assert.equal(isDeviceStorageTight(9 * GB, null), false, "Quota unbekannt → nichts behaupten");
assert.equal(isDeviceStorageTight(9 * GB, 0), false, "Quota 0 → keine Division, nichts behaupten");
// Unabhängig vom Limit: hier steht eines auf 1 GB (oben gesetzt), das darf die
// Geräte-Rechnung nicht beeinflussen.
assert.equal(loadStorageLimit(), null, "Vorbedingung: Limit gerade unbegrenzt");
assert.equal(isDeviceStorageTight(9 * GB, 10 * GB), true, "ohne Limit trotzdem eng erkannt");
console.log("✓ isDeviceStorageTight (940)");

console.log("\nAlle Speicher-Limit-Checks bestanden.");
