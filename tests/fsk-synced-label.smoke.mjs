// Der `account_fsk_synced`-Weckruf etikettiert eine Stufe nicht um (2941h).
//
// DER BEFUND. Der Rahmen ist relayfähig; die Stufe selbst liest die App seit
// 1301b aus der nachgewiesenen `/whoami`-Antwort. `self_set` aus dem Rahmen blieb
// aber die Weiche — und `applySelfChosenFsk` schrieb `method: "self"` auch dann,
// wenn die Stufe schon stand. Ein weitergereichter Rahmen mit `self_set: true`
// machte so aus einer geprüften 18 (`eudi`) still eine Selbstauskunft.
//
// Geprüft (`applySyncedAccountFsk`, die Funktion hinter dem Zweig):
//   1. self_set + gleiche Stufe → nichts geschrieben, Etikett bleibt `eudi`.
//   2. self_set + gleiche Stufe beim Verwalter-Etikett → bleibt `parent`.
//   3. self_set + andere Stufe → übernommen, Etikett `self` (Senken geht).
//   4. ohne self_set → nur heben (der `>=`-Riegel), Etikett bleibt.
//
// Lauf: npx tsx tests/fsk-synced-label.smoke.mjs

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
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.Event = globalThis.Event || class { constructor(t) { this.type = t; } };
globalThis.dispatchEvent = () => true;

const { applySyncedAccountFsk, saveFsk, loadFsk } = await import("../src/app/auth/fsk.ts");

let rot = 0;
function halt(name, ok, sagt) {
  if (ok) { console.log(`  ok   ${name}`); return; }
  rot++;
  console.error(`  FEHLT ${name}: ${sagt}`);
}
const stand = (level, method) => saveFsk({
  level, verified: level > 0, verifiedAt: "2026-10-01T00:00:00.000Z", method, eudiHash: method === "eudi" ? "hash-2941h" : null,
});

// 1) Geprüfte 18, weitergereichter Rahmen mit self_set:true, Server sagt 18.
stand(18, "eudi");
let r = applySyncedAccountFsk(18, true);
halt("1 gleiche Stufe schreibt nichts", r === false, `Rückgabe ${r}`);
halt("1 das Etikett bleibt eudi", loadFsk()?.method === "eudi", JSON.stringify(loadFsk()));

// 2) Vom Verwalter gesetzte 6 — dasselbe.
stand(6, "parent");
applySyncedAccountFsk(6, true);
halt("2 das Verwalter-Etikett bleibt", loadFsk()?.method === "parent", JSON.stringify(loadFsk()));

// 3) Echte Selbstauskunft auf einem anderen Gerät: 18 → 12.
stand(18, "self");
r = applySyncedAccountFsk(12, true);
halt("3 eine echte Senkung wird übernommen", r === true && loadFsk()?.level === 12, JSON.stringify(loadFsk()));
halt("3 mit dem Etikett self", loadFsk()?.method === "self", JSON.stringify(loadFsk()));

// 4) Ohne self_set nur heben.
stand(16, "eudi");
r = applySyncedAccountFsk(12, false);
halt("4 ohne self_set wird nicht gesenkt", r === false && loadFsk()?.level === 16, JSON.stringify(loadFsk()));
applySyncedAccountFsk(18, false);
halt("4 aber gehoben, Etikett bleibt", loadFsk()?.level === 18 && loadFsk()?.method === "eudi", JSON.stringify(loadFsk()));

if (rot) {
  console.error(`\n✗ fsk-synced-label: ${rot} rot`);
  process.exit(1);
}
console.log("\n✓ fsk-synced-label: der Weckruf etikettiert keine Stufe um.");
