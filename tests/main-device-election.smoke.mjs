// Aufgabe 717 (Welle B) — Smoke-Test für die automatische Hauptgerät-Wahl
// (`electMainDeviceId` in `src/app/auth/identity.ts`).
//
// Die Primär-Rolle und die Nutzer-Wahl des Hauptgeräts sind abgeschafft; das
// Hauptgerät wählt die App deterministisch: ÄLTESTES nicht-abgespaltenes
// Personen-Gerät (createdAt ASC, Tiebreak deviceId), Speicher-Geräte (Nest) nie.
//
// 1257a: Bis hierher bildete dieser Test die Wahl-Funktion NACH statt sie zu
// importieren — sieben grüne Zeilen, die nur ihre eigene Kopie prüften. Die
// Gegenprobe hat es bewiesen: dem ECHTEN `electMainDeviceId` den
// `isSeparated`-Riegel wegzunehmen ließ den Test vollständig grün. Ein Test, der
// beim Kaputtmachen des Geprüften grün bleibt, belegt nichts (S7) — er ist
// schlimmer als kein Test, weil er Deckung vortäuscht, die niemand nachprüft.
// Die alte Begründung („der Modul-Code hängt an TS + @/-Alias") trägt nicht:
// `npx tsx` importiert das Modul direkt, wie in `own-cluster-registry.smoke.mjs`.
// Nachgebaut wird nur noch die UMGEBUNG (localStorage/window), nie das Geprüfte.
//
// Lauf:  npx tsx tests/main-device-election.smoke.mjs

// ── Umgebung: identity.ts liest beim Laden Browser-Globals ───────────────────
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
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.dispatchEvent ??= () => true;
globalThis.fetch ??= async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = false;
const expect = (label, actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    console.error(`X ${label}\n  erwartet: ${JSON.stringify(expected)}\n  bekommen: ${JSON.stringify(actual)}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const { electMainDeviceId } = await import("../src/app/auth/identity.ts");

// Vorbedingung: ohne den echten Import prüft der Rest nichts (1257a).
if (typeof electMainDeviceId !== "function") {
  console.error("X electMainDeviceId ist nicht aus identity.ts importiert");
  process.exit(1);
}

const dev = (deviceId, createdAt, extra = {}) => ({ deviceId, createdAt, isSeparated: false, isStorageDevice: false, ...extra });

// ── 1) Ältestes Personen-Gerät gewinnt ───────────────────────────────────────
expect("ältestes gewinnt", electMainDeviceId([
  dev("pc", "2026-03-01T00:00:00Z"),
  dev("handy", "2026-01-01T00:00:00Z"),
  dev("tablet", "2026-02-01T00:00:00Z"),
]), "handy");

// ── 2) Speicher-Gerät (Nest) ist NIE Hauptgerät, auch wenn es das älteste ist ─
expect("Nest nie Hauptgerät (auch wenn älter)", electMainDeviceId([
  dev("nest", "2025-01-01T00:00:00Z", { isStorageDevice: true }),
  dev("handy", "2026-01-01T00:00:00Z"),
]), "handy");

// ── 3) Abgespaltenes Profil zählt nicht ───────────────────────────────────────
expect("abgespaltenes Gerät zählt nicht", electMainDeviceId([
  dev("split", "2025-01-01T00:00:00Z", { isSeparated: true }),
  dev("handy", "2026-01-01T00:00:00Z"),
]), "handy");

// ── 4) Gleichstand → lexikografisch kleinere deviceId ─────────────────────────
expect("Gleichstand → kleinere deviceId", electMainDeviceId([
  dev("bbb", "2026-01-01T00:00:00Z"),
  dev("aaa", "2026-01-01T00:00:00Z"),
]), "aaa");

// ── 5) Fällt das gewählte Gerät weg, rückt das nächstälteste nach ─────────────
{
  const all = [
    dev("handy", "2026-01-01T00:00:00Z"),
    dev("pc", "2026-02-01T00:00:00Z"),
  ];
  expect("vor Wegfall: handy", electMainDeviceId(all), "handy");
  expect("nach Wegfall handy: pc rückt nach", electMainDeviceId(all.filter(d => d.deviceId !== "handy")), "pc");
}

// ── 6) Nur Speicher-/abgespaltene Geräte → null (kein Personen-Gerät) ─────────
expect("kein Personen-Gerät → null", electMainDeviceId([
  dev("nest", "2026-01-01T00:00:00Z", { isStorageDevice: true }),
  dev("split", "2026-01-01T00:00:00Z", { isSeparated: true }),
]), null);

// ── 7) Einzel-Gerät → dieses Gerät ────────────────────────────────────────────
expect("Einzel-Gerät ist Hauptgerät", electMainDeviceId([dev("solo", "2026-01-01T00:00:00Z")]), "solo");

// ── 8) Leere Liste → null (kein Kandidat, kein Absturz) ──────────────────────
expect("leere Liste → null", electMainDeviceId([]), null);

if (failed) { console.error("\nFEHLGESCHLAGEN"); process.exit(1); }
console.log("\nAlle Hauptgerät-Wahl-Checks bestanden.");
