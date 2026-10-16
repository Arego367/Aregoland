// 3329at — only the group's OWNER switches its shared areas.
//
// Aras: „Mia kann die Gruppen verwalten, also das anzeigen lassen was sie
// möchte, ich meine Termine oder Aufgaben etc. Das sollte nur der Gründer
// machen können, nicht egal wer." Until 3329at the receiving device took a new
// area state from ANY member (`isMember` in the `onGroupAreaConfig` handler).
// Now `mayChangeGroupAreas` (group-area-gate.ts) asks for the `owner` entry of
// this device's member mirror, matched account-wide — his proven second device
// counts, a plain member and a stranger do not.
//
// Runs as:  npx tsx tests/group-area-owner.smoke.mjs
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

const { readFileSync } = await import("node:fs");
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("STAGE DOES NOT STAND:", msg); process.exit(1); } };

const { attestedAccount } = await import("./harness/attested-roster.mjs");
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { saveGroupMembers, loadGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");
const { mayChangeGroupAreas } = await import("../src/app/lib/group-area-gate.ts");

const papa = await attestedAccount(); // clears the store
const PAPA = papa.main.deviceId, PAPA_PC = papa.second.deviceId;
const MIA = "MIA-GERAET", FREMD = "FREMD-GERAET", G = "group-test-3329at";
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "EMMA-GERAET", displayName: "Emma" }));
saveGroupMembers(G, [
  { deviceId: PAPA, displayName: "Papa", role: "owner" },
  { deviceId: MIA, displayName: "Mia", role: "member" },
  { deviceId: "EMMA-GERAET", displayName: "Emma", role: "member" },
]);
buehne(loadGroupMembers(G).length === 3, "the group's mirror stands");

ok(mayChangeGroupAreas(G, PAPA), "the owner switches the areas");
ok(!mayChangeGroupAreas(G, MIA), "a plain member (Mia) does not (3329at)");
ok(!mayChangeGroupAreas(G, FREMD), "a stranger does not");
ok(!mayChangeGroupAreas("other-group", PAPA), "the owner of ANOTHER group does not");
ok(!mayChangeGroupAreas(G, PAPA_PC), "the owner's second device, while nothing proves it is his: not");
buehne(await handleIncomingDeviceRoster(PAPA, papa.msg), "the owner's attested roster arrives");
ok(mayChangeGroupAreas(G, PAPA_PC), "the owner's PROVEN second device does");
ok(!mayChangeGroupAreas(G, ""), "no sender, no change");

// The handler asks exactly this (a source point: it reads text, so it warns rather than blocks).
const quelle = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
const i = quelle.indexOf("manager.onGroupAreaConfig(");
const zweig = i >= 0 ? quelle.slice(i, i + 1500) : "";
ok(zweig.includes("mayChangeGroupAreas(msg.config.groupId, msg.senderDeviceId)") && !/const isMember = loadGroupMembers\(msg\.config\.groupId\)/.test(zweig),
  "the area handler asks mayChangeGroupAreas, not „is a member\"");

console.log(`\ngroup-area-owner.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
