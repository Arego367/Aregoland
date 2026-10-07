// 2955ea — a refused house life sign is not asked again on every render.
//
// A house without a hand FSK approval answers POST /fsk/heartbeat with 404
// (`not_approved`). `maybeFskHeartbeat` remembered only a success, so every
// render of the house asked again — measured on dev: every ~5 s, 28 times in
// one run. Now a refusal (403/404/410) holds the next try back for an hour,
// a network error does not, and a success keeps the 7-day rhythm.
//
// Läuft als:  npx tsx tests/fsk-heartbeat-refused.smoke.mjs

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
globalThis.fetch = async (url) => {
  if (String(url).includes("/fsk/heartbeat")) { calls++; return answer(); }
  throw new Error("unexpected fetch " + url);
};

const { generateIdentityKeyPair, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { maybeFskHeartbeat } = await import("../src/app/lib/spaces-api.ts");

const kp = await generateIdentityKeyPair();
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(kp);
const auth = { signingKey: { privateKeyJwk }, publicKeyJwk };

let rot = 0;
const halt = (name, ok, why) => { console.log(`  ${ok ? "ok  " : "ROT "} ${name}`); if (!ok) { rot++; console.log("       " + why); } };

await maybeFskHeartbeat("space-a", "founder", auth);
for (let i = 0; i < 5; i++) await maybeFskHeartbeat("space-a", "founder", auth);
halt("1 nach einem 404 fragt das Haus nicht bei jedem Render neu", calls === 1, `${calls} Anfragen statt 1`);

await Promise.all([maybeFskHeartbeat("space-b", "founder", auth), maybeFskHeartbeat("space-b", "founder", auth)]);
halt("2 zwei gleichzeitige Aufrufe fragen einmal", calls === 2, `${calls - 1} Anfragen für space-b statt 1`);

answer = () => { throw new Error("network down"); };
await maybeFskHeartbeat("space-c", "founder", auth);
await maybeFskHeartbeat("space-c", "founder", auth);
halt("3 ein Netzfehler ist keine Absage — der nächste Aufruf fragt wieder", calls === 4, `${calls - 2} Anfragen für space-c statt 2`);

answer = () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });
await maybeFskHeartbeat("space-d", "founder", auth);
await maybeFskHeartbeat("space-d", "founder", auth);
halt("4 ein Erfolg hält den 7-Tage-Takt", calls === 5, `${calls - 4} Anfragen für space-d statt 1`);

console.log();
if (rot) { console.error(`✗ fsk-heartbeat-refused: ${rot} Halt(e) gerissen`); process.exit(1); }
console.log("✓ fsk-heartbeat-refused: eine Absage wird gemerkt, ein Netzfehler nicht.");
