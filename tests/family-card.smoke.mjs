// 2955eb — the guardian's contact card also goes out on its child's pull.
//
// The family handover (`contact_reverse`) left only from the `child_linked`
// frame, in timed attempts over ~22 s. A guardian app reloaded in that window
// lost them, and the child never had its guardian as a contact. Now the
// guardian hands its card over when its child pulls held deliveries
// (`flushGuardianDeliveries(childId)`): once per child and session, only to
// its own child, never on the backoff tick (no child id).
//
// Läuft als:  npx tsx tests/family-card.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.WebSocket = { OPEN: 1 };
globalThis.fetch = async () => { throw new Error("no network in this smoke"); };

const sent = [];
globalThis.__aregolandWs = { readyState: 1, send: (t) => sent.push(JSON.parse(t)) };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { IDENTITY_STORAGE_KEY } = await import("../src/app/auth/identity.ts");
const kp = await generateIdentityKeyPair();
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(kp);
const me = await deriveDeviceIdFromJwk(publicKeyJwk);
localStorage.setItem(IDENTITY_STORAGE_KEY, JSON.stringify({ deviceId: me, displayName: "Prüf-A", publicKeyJwk, privateKeyJwk }));
const CHILD = "aaaaaaaaaaaaaaaaaaaaaaaa";
const STRANGER = "bbbbbbbbbbbbbbbbbbbbbbbb";
localStorage.setItem("aregoland_linked_children", JSON.stringify([{ childId: CHILD, displayName: "Prüf-C", alId: null }]));

const { flushGuardianDeliveries } = await import("../src/app/lib/guardian-delivery-outbox.ts");
const { isMyChild } = await import("../src/app/lib/guardian-children.ts");
const tick = () => new Promise((r) => setTimeout(r, 20));

let rot = 0;
const halt = (name, ok, why) => { console.log(`  ${ok ? "ok  " : "ROT "} ${name}`); if (!ok) { rot++; console.log("       " + why); } };

halt("0 Vorbedingung: das Kind steht in meiner Liste", isMyChild(CHILD), "der Kinder-Cache wurde nicht gelesen — Schluessel geaendert?");

await flushGuardianDeliveries(CHILD); await tick();
const cards = sent.filter((f) => f.type === "contact_reverse");
halt("1 der Pull meines Kindes bringt ihm meine Karte", cards.length === 1 && cards[0].target_id === CHILD,
  `gesendet: ${JSON.stringify(sent.map((f) => [f.type, f.target_id]))}`);
let card = null;
try { card = JSON.parse(Buffer.from(cards[0]?.payload ?? "", "base64").toString("utf8")); } catch { /* unten rot */ }
halt("2 es ist die eigene Karte (der Server nimmt nur die des Absenders)", card?.deviceId === me, `Karte traegt ${card?.deviceId}`);

await flushGuardianDeliveries(CHILD); await tick();
halt("3 einmal je Kind und Sitzung", sent.filter((f) => f.type === "contact_reverse").length === 1, "ein zweiter Pull schickte die Karte erneut");

await flushGuardianDeliveries(STRANGER); await tick();
await flushGuardianDeliveries(); await tick();
halt("4 kein fremdes Kind, kein Backoff-Takt", sent.filter((f) => f.type === "contact_reverse").length === 1,
  `gesendet: ${JSON.stringify(sent.map((f) => [f.type, f.target_id]))}`);

console.log();
if (rot) { console.error(`✗ family-card: ${rot} Halt(e) gerissen`); process.exit(1); }
console.log("✓ family-card: der Pull des eigenen Kindes bringt ihm die Karte des Verwalters, einmal.");
