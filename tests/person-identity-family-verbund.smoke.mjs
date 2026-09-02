// Aufgabe 726 — Familien-Verbund-Anker im Personen-Index (person-identity.ts).
//
// Hintergrund (Forgejo #64, „Mia als Kind"): Der Verwalter verknüpft sein Kind oft
// von ZWEI eigenen Geräten (Handy + PC). Beide Geräte-IDs landen als guardian_1 /
// guardian_2 auf der Kind-Zeile und kommen als getrennte family_contacts zurück —
// zwei Kontakte, EIN Mensch → der Verwalter erschien beim Kind DOPPELT. Diese
// server-seitig entstandenen Familien-Kontakte teilen keinen gemeinsamen Roster
// (Roster-Hebel greift nicht) und tragen keinen accountKeyJwk (Konto-Schlüssel-
// Hebel greift nicht). Der Server liefert darum im auth_ok `family_verbuende`:
// pro Familien-Person eine Gruppe „diese Geräte-IDs sind EINE Person" (live aus
// dem EUDI-Anker). registerFamilyVerbund(groups) speist sie in den Personen-Index;
// buildPersonIndex vereinigt sie direkt (ohne Hebel-2-Veto).
//
// Läuft als:  npx tsx tests/person-identity-family-verbund.smoke.mjs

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

const { buildPersonIndex, registerFamilyVerbund, clearFamilyVerbuende } =
  await import("../src/app/lib/person-identity.ts");

// ── Test-Helfer ──────────────────────────────────────────────────────────────
let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

const CONTACTS_KEY = "aregoland_contacts";
const UPDATED = "2026-01-01T00:00:00.000Z";

function contact(deviceId) {
  return { deviceId, displayName: deviceId, publicKeyJwk: { kid: deviceId }, addedAt: UPDATED };
}

function seedContacts(ids) {
  store.clear();
  clearFamilyVerbuende();
  localStorage.setItem(CONTACTS_KEY, JSON.stringify(ids.map(contact)));
}

// ── 1. Kernfall #64: Verwalter mit zwei Geräten faltet zu EINER Person ────────
// Kind hat den Verwalter als zwei getrennte Familien-Kontakte G1 + G2 (kein Roster,
// kein Konto-Schlüssel). Der auth_ok liefert die Verbund-Gruppe [G1, G2].
console.log("\n── Verwalter-Geräte G1+G2 falten über family_verbuende ──");
{
  seedContacts(["G1", "G2"]);
  const before = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(before.personIdOf("G1") !== before.personIdOf("G2"),
    "ohne Anker erscheint der Verwalter noch DOPPELT (zwei Personen)");

  const changed = registerFamilyVerbund([["G1", "G2"]]);
  ok(changed === true, "registerFamilyVerbund meldet eine neue Gruppe");

  const after = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(after.personIdOf("G1") === after.personIdOf("G2"),
    "mit family_verbuende sind G1 und G2 EINE Person");
  ok(after.devicesOf("G1").some((d) => d.deviceId === "G2"),
    "beide Verwalter-Geräte erscheinen als eine Person");
}

// ── 2. Idempotenz: dieselbe Gruppe erneut → keine Änderung ───────────────────
console.log("\n── Idempotenz ──");
{
  seedContacts(["G1", "G2"]);
  ok(registerFamilyVerbund([["G1", "G2"]]) === true, "erste Registrierung ist neu");
  ok(registerFamilyVerbund([["G2", "G1"]]) === false,
    "dieselbe Gruppe (andere Reihenfolge) ist kanonisch dedupt → keine Änderung");
}

// ── 3. Gruppe mit <2 IDs trägt nichts bei (Einzelgerät) ──────────────────────
console.log("\n── Einzelgerät-Gruppe wird ignoriert ──");
{
  seedContacts(["A", "B"]);
  ok(registerFamilyVerbund([["A"]]) === false, "Gruppe mit nur einer ID ändert nichts");
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("A") !== idx.personIdOf("B"),
    "zwei unabhängige Geräte bleiben getrennt (kein Fehl-Merge)");
}

// ── 4. Transitiv über mehrere Verbund-Gruppen (Kind mit mehreren Geräten) ────
// Verwalter G1+G2 und ein Kind-Gerät-Paar, das über zwei überlappende Gruppen
// verbunden ist: [C1,C2] und [C2,C3] → C1,C2,C3 = eine Person.
console.log("\n── Transitiv über überlappende Gruppen ──");
{
  seedContacts(["C1", "C2", "C3"]);
  registerFamilyVerbund([["C1", "C2"], ["C2", "C3"]]);
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  const p = idx.personIdOf("C1");
  ok(idx.personIdOf("C2") === p && idx.personIdOf("C3") === p,
    "C1, C2, C3 falten transitiv zu einer Person");
  ok(idx.devicesOf("C1").length === 3, "die Person hat genau drei Geräte");
}

// ── 5. clearFamilyVerbuende setzt zurück (Abmelden/Reset) ─────────────────────
console.log("\n── Reset ──");
{
  seedContacts(["G1", "G2"]);
  registerFamilyVerbund([["G1", "G2"]]);
  clearFamilyVerbuende();
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("G1") !== idx.personIdOf("G2"),
    "nach clearFamilyVerbuende sind die Geräte wieder getrennt");
}

// ── 6. Fremde/kaputte Eingabe wird sauber ignoriert (Injection-Härte) ────────
console.log("\n── Robuste Eingabe-Prüfung ──");
{
  seedContacts(["A", "B"]);
  ok(registerFamilyVerbund("nope") === false, "Nicht-Array wird abgewiesen");
  ok(registerFamilyVerbund([[123, null, "A"]]) === false,
    "Gruppe ohne >=2 gültige String-IDs trägt nichts bei");
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("A") !== idx.personIdOf("B"), "keine Fehl-Zusammenführung durch kaputte Eingabe");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log(`\n${failed === 0 ? "✓ alle Checks bestanden" : `✗ ${failed} Check(s) fehlgeschlagen`}`);
process.exit(failed === 0 ? 0 : 1);
