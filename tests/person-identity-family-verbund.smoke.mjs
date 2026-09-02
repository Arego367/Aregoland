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
// dem EUDI-Anker). buildPersonIndex vereinigt sie direkt (ohne Hebel-2-Veto).
//
// 1606 HAT DIE TÜR GETAUSCHT, nicht die Wirkung. Bis dahin lag die Gruppe hinter
// dem exportierten Setzer `registerFamilyVerbund` — jeder Aufrufer konnte eine
// beliebige Gruppe hineinlegen, und der Beweis-Index glaubte sie (gemessen:
// `[[fremd, verwalter]]` stellte den Fremden in alle fünf Sende-Mengen). Es gibt
// den Setzer nicht mehr: geschrieben wird allein aus dem, was
// `/call/guardian-targets` ANTWORTET. Dieser Lauf stellt darum den SERVER und
// misst dieselben Eigenschaften an der echten Tür — Faltung, Idempotenz,
// Einzelgerät, Transitivität, Reset, kaputte Antwort.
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

globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; Object.assign(this, o ?? {}); } };

const { buildPersonIndex } = await import("../src/app/lib/person-identity.ts");
const { resolveGuardianTargets, clearServerVerbuende } =
  await import("../src/app/lib/signal/guardian-targets.ts");
const { setSessionToken } = await import("../src/app/auth/session-token.ts");

setSessionToken("test-token"); // der Weg mit Token — der Lauf muss nicht unterschreiben

/**
 * Der Server antwortet EINMAL mit `targets`; danach steht die Gruppe
 * `[anker, ...targets]` im Index. `targets: null` heißt „kaputte Antwort".
 * Rückgabe: was `resolveGuardianTargets` herausgibt.
 */
const ME = "ME";
async function serverSagt(anker, targets, status = 200) {
  const echt = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (!String(url).includes("/call/guardian-targets")) return echt(url);
    return { ok: status === 200, status, json: async () => ({ ok: status === 200, targets }) };
  };
  try {
    return await resolveGuardianTargets(ME, { keyType: "jwk", privateKeyJwk: {} }, anker, { kid: ME });
  } finally { globalThis.fetch = echt; }
}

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
  clearServerVerbuende();
  setSessionToken("test-token");
  localStorage.setItem(CONTACTS_KEY, JSON.stringify(ids.map(contact)));
}

const VOLL = { provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" };

// ── 1. Kernfall #64: Verwalter mit zwei Geräten faltet zu EINER Person ────────
// Kind hat den Verwalter als zwei getrennte Familien-Kontakte G1 + G2 (kein Roster,
// kein Konto-Schlüssel). Der auth_ok liefert die Verbund-Gruppe [G1, G2].
console.log("\n── Verwalter-Geräte G1+G2 falten über die Server-Auflösung ──");
{
  seedContacts(["G1", "G2"]);
  const before = buildPersonIndex(VOLL);
  ok(before.personIdOf("G1") !== before.personIdOf("G2"),
    "ohne Anker erscheint der Verwalter noch DOPPELT (zwei Personen)");

  const targets = await serverSagt("G1", ["G2"]);
  ok(targets.length === 1 && targets[0] === "G2", "der Server löst G1 → [G2] auf");

  const after = buildPersonIndex(VOLL);
  ok(after.personIdOf("G1") === after.personIdOf("G2"),
    "nach der Server-Auflösung sind G1 und G2 EINE Person");
  ok(after.devicesOf("G1").some((d) => d.deviceId === "G2"),
    "beide Verwalter-Geräte erscheinen als eine Person");
}

// ── 2. Idempotenz: dieselbe Gruppe erneut → keine Änderung ───────────────────
console.log("\n── Idempotenz ──");
{
  seedContacts(["G1", "G2"]);
  await serverSagt("G1", ["G2"]);
  await serverSagt("G2", ["G1"]);  // dieselbe Gruppe, andersherum aufgelöst
  const idx = buildPersonIndex(VOLL);
  ok(idx.devicesOf("G1").length === 2,
    `dieselbe Gruppe zweimal aufgelöst bleibt EINE Person mit zwei Geräten (ist: ${idx.devicesOf("G1").length})`);
}

// ── 3. Gruppe mit <2 IDs trägt nichts bei (Einzelgerät) ──────────────────────
console.log("\n── Einzelgerät-Gruppe wird ignoriert ──");
{
  seedContacts(["A", "B"]);
  ok((await serverSagt("A", [])).length === 0, "leere Antwort trägt nichts bei");
  const idx = buildPersonIndex(VOLL);
  ok(idx.personIdOf("A") !== idx.personIdOf("B"),
    "zwei unabhängige Geräte bleiben getrennt (kein Fehl-Merge)");
}

// ── 4. Transitiv über mehrere Verbund-Gruppen (Kind mit mehreren Geräten) ────
// Verwalter G1+G2 und ein Kind-Gerät-Paar, das über zwei überlappende Gruppen
// verbunden ist: [C1,C2] und [C2,C3] → C1,C2,C3 = eine Person.
console.log("\n── Transitiv über überlappende Gruppen ──");
{
  seedContacts(["C1", "C2", "C3"]);
  await serverSagt("C1", ["C2"]);
  await serverSagt("C2", ["C3"]);
  const idx = buildPersonIndex(VOLL);
  const p = idx.personIdOf("C1");
  ok(idx.personIdOf("C2") === p && idx.personIdOf("C3") === p,
    "C1, C2, C3 falten transitiv zu einer Person");
  ok(idx.devicesOf("C1").length === 3, "die Person hat genau drei Geräte");
}

// ── 5. clearServerVerbuende setzt zurück (Abmelden/Reset) ────────────────────
console.log("\n── Reset ──");
{
  seedContacts(["G1", "G2"]);
  await serverSagt("G1", ["G2"]);
  clearServerVerbuende();
  const idx = buildPersonIndex(VOLL);
  ok(idx.personIdOf("G1") !== idx.personIdOf("G2"),
    "nach clearServerVerbuende sind die Geräte wieder getrennt");
}

// ── 6. Fremde/kaputte Eingabe wird sauber ignoriert (Injection-Härte) ────────
console.log("\n── Robuste Eingabe-Prüfung ──");
{
  seedContacts(["A", "B"]);
  ok((await serverSagt("A", "nope")).length === 0, "Nicht-Array in der Antwort wird abgewiesen");
  ok((await serverSagt("A", [123, null])).length === 0, "Antwort ohne gültige String-IDs trägt nichts bei");
  ok((await serverSagt("A", ["B"], 403)).length === 0,
    "403 (keine solche Beziehung) trägt nichts bei — die Kennung im Aufruf ist eine FRAGE");
  const idx = buildPersonIndex(VOLL);
  ok(idx.personIdOf("A") !== idx.personIdOf("B"), "keine Fehl-Zusammenführung durch kaputte Antwort");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
console.log(`\n${failed === 0 ? "✓ alle Checks bestanden" : `✗ ${failed} Check(s) fehlgeschlagen`}`);
process.exit(failed === 0 ? 0 : 1);
