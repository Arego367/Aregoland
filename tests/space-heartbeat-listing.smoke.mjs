// 2955fb — a changed listing of an own public house reaches the directory at once.
//
// `maybeHeartbeat` throttled to 3 days and asked only „when": a tag added in
// the house's settings after founding never reached GET /spaces within the
// session (measured on dev, 6:P8). Now a changed digest of the listed fields
// (name, description, language, tags, level, join rule) sends at once; an
// unchanged one keeps the rhythm; the member count alone does not count.
//
// Läuft als:  npx tsx tests/space-heartbeat-listing.smoke.mjs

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

let calls = 0;
let answer = () => ({ ok: false, status: 404, json: async () => ({ error: "not_approved" }) });

const bodies = [];
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith("/spaces") && init?.method === "POST") {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ ok: true, al_id: null }) };
  }
  throw new Error("unexpected fetch " + url);
};

const { generateIdentityKeyPair, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { maybeHeartbeat } = await import("../src/app/lib/spaces-api.ts");
const kp = await generateIdentityKeyPair();
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(kp);
const auth = { signingKey: { privateKeyJwk }, publicKeyJwk };

let rot = 0;
const halt = (name, ok, why) => { console.log(`  ${ok ? "ok  " : "ROT "} ${name}`); if (!ok) { rot++; console.log("       " + why); } };

const house = { space_id: "space-h", name: "Haus", beschreibung: "", sprache: "de", tags: ["musik"], mitgliederzahl: 1, gruender_id: "founder", fsk: 18, join_identity: "displayName" };
await maybeHeartbeat(house, auth);
await maybeHeartbeat(house, auth);
halt("1 unveraendert: ein Lebenszeichen, dann der 3-Tage-Takt", bodies.length === 1, `${bodies.length} Anfragen statt 1`);

await maybeHeartbeat({ ...house, tags: ["musik", "pruef-1"] }, auth);
halt("2 ein spaeter Tag geht sofort ans Verzeichnis", bodies.length === 2 && JSON.stringify(bodies[1]?.tags) === JSON.stringify(["musik", "pruef-1"]),
  `Anfragen ${bodies.length}, Tags ${JSON.stringify(bodies[1]?.tags)}`);

await maybeHeartbeat({ ...house, tags: ["pruef-1", "musik"] }, auth);
halt("3 dieselben Tags in anderer Reihenfolge sind keine Aenderung", bodies.length === 2, `${bodies.length} Anfragen statt 2`);

await maybeHeartbeat({ ...house, tags: ["pruef-1", "musik"], mitgliederzahl: 5 }, auth);
halt("4 die Mitgliederzahl allein ist keine Listen-Aenderung", bodies.length === 2, `${bodies.length} Anfragen statt 2`);

await maybeHeartbeat({ ...house, tags: ["pruef-1", "musik"], beschreibung: "neu" }, auth);
halt("5 eine neue Beschreibung geht sofort", bodies.length === 3, `${bodies.length} Anfragen statt 3`);

console.log();
if (rot) { console.error(`✗ space-heartbeat-listing: ${rot} Halt(e) gerissen`); process.exit(1); }
console.log("✓ space-heartbeat-listing: eine geaenderte Liste geht sofort, eine gleiche nicht.");
