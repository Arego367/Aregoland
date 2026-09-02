// Aufgabe 691 — Härtung der Personen-Gruppierung (person-identity.ts / buildPersonIndex).
//
// Befund (691): Die P2P geteilten Kontakt-Geräte-Listen sind pro Eintrag
// selbst-zertifiziert (Geräte-ID == Fingerabdruck des Schlüssels), aber die
// GRUPPIERUNG war reine Selbst-Behauptung. Ein Kontakt, der den Public-Key eines
// fremden Geräts kennt, konnte dessen Eintrag in seine eigene Liste kopieren — der
// Personen-Index führte ihn dann app-weit mit der fremden Person zusammen (fremde
// Nachrichten landen im Chat der echten Person).
//
// Hebel 2 (Veto): Ein Gerät, das SELBST schon eine Liste über seinen eigenen
// authentifizierten Kanal geteilt hat (steht als knownDeviceId im Store), wird von
// einer fremden Liste nur dann übernommen, wenn dessen eigene Liste die Verbindung
// bestätigt. Geräte, die nie selbst gesprochen haben, werden weiter über die einzelne
// Behauptung zusammengeführt (538o bleibt).
//
// buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" }) liest ausschließlich aus localStorage (Schlüssel
// "aregoland_contact_device_rosters", Format { [knownDeviceId]: { devices, updatedAt } }).
// Der Test seedet die Roster direkt.
//
// Läuft als:  npx tsx tests/person-identity-mutual.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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

const { buildPersonIndex } = await import("../src/app/lib/person-identity.ts");

// ── Test-Helfer ──────────────────────────────────────────────────────────────
let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const ROSTER_KEY = "aregoland_contact_device_rosters";
const UPDATED = "2026-01-01T00:00:00.000Z";

/** Gerät als Roster-Eintrag (Public-Key hier irrelevant — buildPersonIndex prüft ihn nicht). */
function dev(deviceId, isMain = false) {
  return { deviceId, publicKeyJwk: { kid: deviceId }, isMain, updatedAt: UPDATED };
}

/** localStorage leeren und den Roster-Store aus { knownDeviceId: [devices…] } seeden. */
function seedRosters(rosters) {
  store.clear();
  const obj = {};
  for (const [knownDeviceId, devices] of Object.entries(rosters)) {
    obj[knownDeviceId] = { devices, updatedAt: UPDATED };
  }
  localStorage.setItem(ROSTER_KEY, JSON.stringify(obj));
}

// ── 1. Angriff: Kontakt kopiert das Gerät einer fremden Person einseitig ─────
// ATK ist mein Kontakt und kopiert VDEV (echtes, selbst-zertifiziertes Gerät der
// Person V, die AUCH mein Kontakt ist) in seine Liste. VDEVs eigene Liste listet ATK
// natürlich NICHT → Veto → ATK und VDEV bleiben getrennt.
console.log("\n── Angriff: einseitig kopiertes Fremd-Gerät ──");
{
  seedRosters({
    ATK:  [dev("ATK", true), dev("VDEV")],   // Angreifer beansprucht VDEV
    VDEV: [dev("VDEV", true)],               // Opfer-Gerät listet ATK NICHT
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("ATK") !== idx.personIdOf("VDEV"),
    "kopiertes Fremd-Gerät wird NICHT mit der fremden Person zusammengeführt");
  ok(!idx.devicesOf("VDEV").some((d) => d.deviceId === "ATK"),
    "VDEVs Personen-Geräte enthalten den Angreifer nicht");
}

// ── 2. Legitim (538o): nur EIN Gerät hat seine Liste geteilt ─────────────────
// A ist mein Kontakt und teilt die volle Konto-Liste [A, B]. B ist ein Zweitgerät,
// das ich NICHT direkt kenne (kein eigener Roster). B hat nie selbst gesprochen →
// die einzelne Behauptung von A trägt weiterhin.
console.log("\n── Legitim: nur ein Gerät teilt seine Liste (538o) ──");
{
  seedRosters({
    A: [dev("A", true), dev("B")],
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("A") === idx.personIdOf("B"),
    "Zweitgerät ohne eigene Liste wird über die einzelne Behauptung zusammengeführt");
  ok(idx.devicesOf("A").some((d) => d.deviceId === "B"),
    "beide Geräte erscheinen als eine Person");
}

// ── 3. Legitim: echte Gegenseitigkeit (beide Geräte sind meine Kontakte) ─────
// Person V mit Geräten A und B, beide mein Kontakt. Beide teilen die volle Liste
// [A, B] und bestätigen sich gegenseitig → zusammengeführt.
console.log("\n── Legitim: gegenseitige Bestätigung ──");
{
  seedRosters({
    A: [dev("A", true), dev("B")],
    B: [dev("A", true), dev("B")],
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("A") === idx.personIdOf("B"),
    "gegenseitig bestätigte Geräte werden zusammengeführt");
  ok(idx.devicesOf("A").length === 2,
    "die Person hat genau zwei Geräte");
}

// ── 4. Angriff bleibt blockiert, echte Person bleibt intakt (kombiniert) ─────
// ATK kopiert VDEV; V hat zusätzlich ein echtes Zweitgerät V2 (nur über VDEVs Liste
// bekannt). Erwartung: {VDEV, V2} bilden eine Person, ATK bleibt getrennt.
console.log("\n── Angriff blockiert + echte Person intakt ──");
{
  seedRosters({
    ATK:  [dev("ATK", true), dev("VDEV")],
    VDEV: [dev("VDEV", true), dev("V2")],   // echtes Zweitgerät V2
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("VDEV") === idx.personIdOf("V2"),
    "echtes Zweitgerät der Person bleibt zusammengeführt");
  ok(idx.personIdOf("ATK") !== idx.personIdOf("VDEV"),
    "der Angreifer bleibt von der Person getrennt");
  ok(!idx.devicesOf("VDEV").some((d) => d.deviceId === "ATK"),
    "die Personen-Geräte enthalten den Angreifer nicht");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log(`\n${failed === 0 ? "✓ alle Checks bestanden" : `✗ ${failed} Check(s) fehlgeschlagen`}`);
process.exit(failed === 0 ? 0 : 1);
