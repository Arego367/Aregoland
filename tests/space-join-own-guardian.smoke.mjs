// 3329au — a child joining its own guardian's house by HIS code goes straight
// to him (`joinGoesStraightToGuardian`, space-join-own-guardian.ts): the join
// request instead of the guardian consent first. Only for the `guardian` gate,
// only with a code, only when the founder is my guardian (anchored or proven).
//
// Runs as:  npx tsx tests/space-join-own-guardian.smoke.mjs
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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const { attestedAccount } = await import("./harness/attested-roster.mjs");
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { addGuardianAnchor } = await import("../src/app/lib/guardian-anchors.ts");
const { joinGoesStraightToGuardian } = await import("../src/app/lib/space-join-own-guardian.ts");

const papa = await attestedAccount(); // clears the store
const PAPA = papa.main.deviceId, PAPA_PC = papa.second.deviceId;
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "MIA-GERAET", is_child: true, guardians: [PAPA], guardian_confirmed: true }));
buehne(addGuardianAnchor(PAPA), "Papa is anchored");

ok(joinGoesStraightToGuardian("guardian", PAPA, "QRCODE"), "Papa's house, his code, guardian gate: straight to him");
ok(!joinGoesStraightToGuardian("guardian", PAPA, ""), "no code: the consent first, as before");
ok(!joinGoesStraightToGuardian("guardian", "FREMD-GRUENDER", "QRCODE"), "somebody else's house: the consent first");
ok(!joinGoesStraightToGuardian("free", PAPA, "QRCODE"), "the free gate needs nothing anyway");
ok(!joinGoesStraightToGuardian("blocked", PAPA, "QRCODE"), "blocked stays blocked");
ok(!joinGoesStraightToGuardian("guardian", PAPA_PC, "QRCODE"), "a house founded from Papa's second device, not proven: the consent first");
buehne(await handleIncomingDeviceRoster(PAPA, papa.msg), "Papa's attested roster arrives");
ok(joinGoesStraightToGuardian("guardian", PAPA_PC, "QRCODE"), "…proven: straight to him");

console.log(`\nspace-join-own-guardian.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
