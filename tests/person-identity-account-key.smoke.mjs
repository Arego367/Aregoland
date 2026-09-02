// Aufgabe 693 — Konto-Schlüssel-Hebel im Personen-Index (person-identity.ts / buildPersonIndex).
//
// Hintergrund: 691 ließ EINE bewusste Rest-Kante offen — sind ZWEI Geräte derselben
// Person BEIDE direkte Kontakte und ist die eine geteilte Geräte-Liste per LWW
// veraltet (listet das Geschwister-Gerät noch nicht), erscheint die Person kurz
// doppelt (Forgejo #51, „ich sehe mich doppelt auf Emmas Handy"). Der Zusatz-Hebel
// aus 691c schließt das: zwei Kontakte mit demselben gebundenen KONTO-Schlüssel
// (635-TOFU, StoredContact.accountKeyJwk) sind beweisbar dieselbe Person → direkt
// zusammenführen, unabhängig vom Geräte-Listen-Abgleich.
//
// 1559 — DER ANKER ZÄHLT NUR MIT SEINEM BELEG. „Beweisbar dieselbe Person" galt
// bis dahin nicht: der Anker wurde beim Erst-Koppeln ungeprüft aus dem
// Share-Payload übernommen, und wer einen fremden Konto-Schlüssel in seinen
// eigenen QR schrieb, wurde hier mit dessen Eigentümerin vereinigt (1500o).
// Seitdem liest `readContactAccountKeys` nur Kontakte, die neben dem Anker seine
// Beglaubigung tragen (`accountKeyCert`). Der Index rechnet sie nicht nach — das
// tut `provenAccountAnchor` beim Koppeln bzw. `learnAccountKeyFromRoster` beim
// Geräte-Listen-Empfang, und `withProvenAnchor` räumt jedes Paar ohne Beleg weg.
// Dass die reine ANWESENHEIT hier reicht, ist genau der Grund, warum dieser Test
// den Beleg von Hand setzen darf: er prüft die Gruppierung, nicht die Krypto.
// Die Krypto steht in tests/pairing-account-key-proof.smoke.mjs.
//
// buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" }) liest ausschließlich aus localStorage:
//   - "aregoland_contact_device_rosters"  → { [knownDeviceId]: { devices, updatedAt } }
//   - "aregoland_contacts"                → [ { deviceId, accountKeyJwk?, … } ]
// Der Test seedet beide Stores direkt.
//
// Läuft als:  npx tsx tests/person-identity-account-key.smoke.mjs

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
const CONTACTS_KEY = "aregoland_contacts";
const UPDATED = "2026-01-01T00:00:00.000Z";

function dev(deviceId, isMain = false) {
  return { deviceId, publicKeyJwk: { kid: deviceId }, isMain, updatedAt: UPDATED };
}

/** Ein öffentlicher ECDSA-Konto-Schlüssel (nur die fachlichen Felder zählen fürs Gruppieren). */
function accountKey(id) {
  return { kty: "EC", crv: "P-256", x: `x-${id}`, y: `y-${id}` };
}

/**
 * Ein Kontakt-Eintrag. `beleg` = der `accountKeyCert` daneben (1559): mit ihm
 * zählt der Anker, ohne ihn nicht. Standard ist MIT — der ehrliche Fall.
 */
function contact(deviceId, accountKeyJwk, beleg = "cert") {
  return {
    deviceId, displayName: deviceId, publicKeyJwk: { kid: deviceId }, addedAt: UPDATED,
    ...(accountKeyJwk ? { accountKeyJwk } : {}),
    ...(accountKeyJwk && beleg ? { accountKeyCert: beleg } : {}),
  };
}

function seed({ rosters = {}, contacts = [] }) {
  store.clear();
  const obj = {};
  for (const [knownDeviceId, devices] of Object.entries(rosters)) {
    obj[knownDeviceId] = { devices, updatedAt: UPDATED };
  }
  localStorage.setItem(ROSTER_KEY, JSON.stringify(obj));
  localStorage.setItem(CONTACTS_KEY, JSON.stringify(contacts));
}

// ── 1. Rest-Kante (691): zwei Geräte, veraltete Liste — Hebel führt zusammen ──
// Person hat Handy A und PC B, beide meine direkten Kontakte, beide an denselben
// Konto-Schlüssel K gebunden. As Liste ist per LWW veraltet und listet B noch nicht;
// B hat noch gar keine Liste geteilt. Ohne den Hebel blieben A und B getrennt
// (A listet B nicht) → doppelt. Mit dem Konto-Schlüssel-Hebel: zusammengeführt.
console.log("\n── Rest-Kante: gleicher Konto-Schlüssel führt trotz veralteter Liste zusammen ──");
{
  seed({
    rosters: { A: [dev("A", true)] },              // As geteilte Liste kennt B (noch) nicht
    contacts: [contact("A", accountKey("K")), contact("B", accountKey("K"))],
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("A") === idx.personIdOf("B"),
    "zwei Kontakte mit gleichem Konto-Schlüssel sind EINE Person");
  ok(idx.devicesOf("A").some((d) => d.deviceId === "B"),
    "beide Geräte erscheinen als eine Person");
}

// ── 2. Verschiedene Konto-Schlüssel bleiben getrennt ─────────────────────────
console.log("\n── Verschiedene Konto-Schlüssel bleiben getrennt ──");
{
  seed({
    contacts: [contact("A", accountKey("K1")), contact("B", accountKey("K2"))],
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("A") !== idx.personIdOf("B"),
    "unterschiedlich gebundene Kontakte werden NICHT zusammengeführt");
}

// ── 3. Kontakt ohne gebundenen Schlüssel → kein Hebel (kein Fehl-Merge) ──────
console.log("\n── Kontakt ohne Konto-Schlüssel: Hebel greift nicht ──");
{
  seed({
    contacts: [contact("A", accountKey("K")), contact("B", /* kein Anker */ undefined)],
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("A") !== idx.personIdOf("B"),
    "ein Kontakt ohne gebundenen Schlüssel bleibt eigenständig (kein leerer-Schlüssel-Merge)");
}

// ── 4. Hebel + Roster kombiniert: transitive Gruppe ──────────────────────────
// A und B via Konto-Schlüssel K; A teilt zusätzlich [A, C] (C Zweitgerät ohne eigene
// Liste, 538o). Erwartung: A, B und C bilden EINE Person.
console.log("\n── Hebel + Roster transitiv ──");
{
  seed({
    rosters: { A: [dev("A", true), dev("C")] },
    contacts: [contact("A", accountKey("K")), contact("B", accountKey("K"))],
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  const p = idx.personIdOf("A");
  ok(idx.personIdOf("B") === p && idx.personIdOf("C") === p,
    "Konto-Schlüssel-Hebel und Roster-Zusammenführung greifen transitiv (A, B, C = eine Person)");
  ok(idx.devicesOf("A").length === 3, "die Person hat genau drei Geräte");
}

// ── 5. Kein Anker irgendwo → unveränderter Ein-Geräte-Pfad ───────────────────
console.log("\n── Ohne Anker: keine Regression ──");
{
  seed({ contacts: [contact("A", undefined), contact("B", undefined)] });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("A") === "A" && idx.personIdOf("B") === "B",
    "ohne gebundene Schlüssel bleibt jeder Kontakt für sich");
}

// ── 6. (1559) Anker OHNE Beleg vereinigt nicht ───────────────────────────────
// Genau die Lage aus 1500o: der Angreifer hat beim Erst-Koppeln Annas
// Konto-Schlüssel als seinen ausgegeben. Vor 1559 wurden beide hier zu EINER
// Person — keine Berechtigung, aber die App führte zwei Menschen als einen.
console.log("\n── Anker ohne Beleg: kein Hebel (1559) ──");
{
  seed({
    contacts: [contact("A", accountKey("K"), null), contact("B", accountKey("K"), null)],
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("A") !== idx.personIdOf("B"),
    "gleicher Konto-Schlüssel OHNE Beglaubigung führt NICHT zusammen");
}

// ── 7. (1559) Ein Beleg auf der einen Seite reicht nicht ─────────────────────
// Der Angreifer koppelt ehrlich (sein eigener Anker ist belegt) und schreibt
// daneben den fremden Schlüssel unbelegt hin — nur die belegte Seite zählt.
console.log("\n── Nur eine Seite belegt: kein Hebel ──");
{
  seed({
    contacts: [contact("A", accountKey("K")), contact("B", accountKey("K"), null)],
  });
  const idx = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(idx.personIdOf("A") !== idx.personIdOf("B"),
    "ein belegter und ein unbelegter Anker bleiben getrennt");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log(`\n${failed === 0 ? "✓ alle Checks bestanden" : `✗ ${failed} Check(s) fehlgeschlagen`}`);
process.exit(failed === 0 ? 0 : 1);
