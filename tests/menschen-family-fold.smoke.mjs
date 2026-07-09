// Support #64 (726 AA) — Reproduktion des ECHTEN Menschen-Listen-Faltpfads für
// Mias Konstellation: Verwalter mit zwei sichtbaren Kontakt-Geräten (49c6 als
// Familien-Kontakt + 4bdc als zweiter Kontakt), plus die server-gelieferte
// Verbund-Gruppe [49c6, 500e, 4bdc]. Erwartung: buildMenschenEntries faltet die
// zwei Verwalter-Einträge zu EINER Person-Zeile. Fällt der Test durch, liegt der
// Bug im Client-Faltpfad (nicht in Mias Daten).
//
// Läuft als:  npx tsx tests/menschen-family-fold.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {}, lang: "de", setAttribute() {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch {}
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; Object.assign(this, o); } };

const MIA = "b5be0a4b7703a94bc432e2e8";
const G1 = "49c6ee36f75cc832a52d9a6b"; // Verwalter Haupt-Gerät (Familien-Kontakt)
const G2 = "500eeb3cc05d8e6facb2338e"; // Verwalter Zweit-Gerät
const GHOST = "4bdcc1c41050b509ecf62e68"; // Verwalter Alt-/Geister-Gerät (nur al_id)
const UPDATED = "2026-01-01T00:00:00.000Z";

// Kind-Konto (FSK 6, gelockt) mit Verwalter G1 — realistische Mia-Lage.
store.set("aregoland_identity", JSON.stringify({ deviceId: MIA, displayName: "Mia", publicKeyJwk: { kid: MIA }, is_child: true, guardians: [G1] }));
store.set("aregoland_fsk", JSON.stringify({ level: 6, verified: false }));
// Zwei sichtbare Verwalter-Kontakte: G1 (Familien-Kontakt) + GHOST (Alt-Gerät,
// z.B. via alter contact_reverse/Anruf gelandet). Beide mit echtem Namen.
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: G1, displayName: "Papa", publicKeyJwk: { kid: G1 }, addedAt: UPDATED },
  { deviceId: GHOST, displayName: "Papa", publicKeyJwk: { kid: GHOST }, addedAt: UPDATED },
]));
store.set("aregoland_contact_categories", JSON.stringify({ [G1]: ["family"], [GHOST]: ["family"] }));

const { registerFamilyVerbund } = await import("../src/app/lib/person-identity.ts");
const { buildMenschenEntries } = await import("../src/app/lib/menschen.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

console.log("\n── VOR Verbund-Registrierung: Verwalter erscheint DOPPELT ──");
{
  const entries = buildMenschenEntries().filter((e) => e.kind === "person" && e.id !== MIA);
  const guardianEntries = entries.filter((e) => e.id === G1 || e.id === GHOST);
  ok(guardianEntries.length === 2, `ohne Verbund: zwei getrennte Verwalter-Einträge (ist: ${guardianEntries.length})`);
}

console.log("\n── NACH Verbund-Registrierung [G1,G2,GHOST]: faltet zu EINER Zeile ──");
{
  const changed = registerFamilyVerbund([[G1, G2, GHOST]]);
  ok(changed === true, "registerFamilyVerbund meldet neue Gruppe");
  const entries = buildMenschenEntries().filter((e) => e.kind === "person" && e.id !== MIA);
  const guardianEntries = entries.filter((e) => e.id === G1 || e.id === GHOST);
  ok(guardianEntries.length === 1, `mit Verbund: die zwei Verwalter-Kontakte falten zu EINER Zeile (ist: ${guardianEntries.length})`);
}

console.log(`\n${failed === 0 ? "✓ alle Checks bestanden" : `✗ ${failed} Check(s) fehlgeschlagen`}`);
process.exit(failed === 0 ? 0 : 1);
