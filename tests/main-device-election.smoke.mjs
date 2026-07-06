// Aufgabe 717 (Welle B) — Smoke-Test für die automatische Hauptgerät-Wahl
// (`electMainDeviceId` in `src/app/auth/identity.ts`).
//
// Die Primär-Rolle und die Nutzer-Wahl des Hauptgeräts sind abgeschafft; das
// Hauptgerät wählt die App deterministisch: ÄLTESTES nicht-abgespaltenes
// Personen-Gerät (createdAt ASC, Tiebreak deviceId), Speicher-Geräte (Nest) nie.
// Der Modul-Code hängt an TS + @/-Alias; wie die anderen Sync-Smokes bildet
// dieser Test die reine Wahl-Funktion nach und prüft die Regeln.
//
// Lauf:  node tests/main-device-election.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    console.error(`X ${label}\n  erwartet: ${JSON.stringify(expected)}\n  bekommen: ${JSON.stringify(actual)}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

// Spiegel von electMainDeviceId (identity.ts).
const electMainDeviceId = (devices) => {
  let best = null;
  for (const d of devices) {
    if (d.isSeparated || d.isStorageDevice) continue;
    if (!best) { best = d; continue; }
    const tb = Date.parse(best.createdAt) || 0;
    const td = Date.parse(d.createdAt) || 0;
    if (td < tb || (td === tb && d.deviceId < best.deviceId)) best = d;
  }
  return best?.deviceId ?? null;
};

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

if (failed) { console.error("\nFEHLGESCHLAGEN"); process.exit(1); }
console.log("\nAlle Hauptgerät-Wahl-Checks bestanden.");
