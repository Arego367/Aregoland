// 4356 — every house node keeps the house's Wünsche, moderating or not: the
// REAL app module (space-wishes.ts) against the REAL node module
// (daemon/wishes.js), joined by the test seam in place of the Olm line.
//
// Held here (KZ showed no wish because the founder never switched
// „Wünsche moderieren" on — the app handed a node nothing without it):
//   • A member's new wish reaches the house node over its line, with no
//     `node` grant at all, and the node keeps it.
//   • A private kind (a report) does not go to a node that does not moderate.
//   • On opening the Wünsche a member hands the node what it signed itself,
//     the founder everything public — the two wishes written before the fix arrive.
//   • A record that could not be signed when written goes out on the next opening.
//   • What a house node sends (snapshot, request) is taken / answered; the
//     same from a node that is not the house's node is not.
//
// Run:  npx tsx tests/space-wishes-house-node.smoke.mjs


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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => "" });
globalThis.indexedDB = undefined;
// Answer notices are counted here (postAppNotification needs the browser's Notification).
const notices = [];
globalThis.Notification = class { constructor(title, opts) { notices.push({ title, ...opts }); } static permission = "granted"; };
// Sending is not under test here (no session, no network): its failure lines would only bury the result.
for (const level of ["error", "warn"]) {
  const real = console[level];
  console[level] = (...a) => { if (!String(a[0] ?? "").startsWith("[space-sync]")) real(...a); };
}



import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { openDaemonStore } = await import("../daemon/store.js");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createWishWriteProof } = await import("../src/app/lib/space-wishes-signature.ts");
const {
  postWish, reportWishItem, requestSpaceWishes, readWishRecords, applyNodeWishesMessage, setHouseNodeLineForTest,
} = await import("../src/app/lib/space-wishes.ts");
const { loadSpaces } = await import("../src/app/lib/spaces-domain.ts");
const { createWishes } = await import("../daemon/wishes.js");

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }
const settle = () => new Promise((r) => setTimeout(r, 400));

async function makeIdentity() {
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(idPub);
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}
let acting = null;
async function actAs(id) {
  acting = id;
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: id.acctPub, privateKeyJwk: id.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("cert-setup-failed");
}

const founder = await makeIdentity();
const anna = await makeIdentity();
const NODE = "node-KZaregolandAbCd12";
const OTHER_NODE = "node-NotThisHouse12345";
const SPACE = "space-4356";
const member = (id, role) => ({ deviceId: id.deviceId, displayName: role, role, roles: [role], joinedAt: "2026-01-01T00:00:00.000Z" });
store.set("aregoland_spaces", JSON.stringify([{
  id: SPACE, name: "Aregoland", founderId: founder.deviceId, createdAt: "2026-01-01T00:00:00.000Z",
  members: [member(founder, "founder"), member(anna, "member")],
  customRoles: [], channels: [], rooms: [],
  features: { channels: false, rooms: false, tasks: false, events: false, news: false, timetable: false, absence: false, customRoles: true, fsk: true, publicVisibility: false, wishes: true },
}]));
const space = () => loadSpaces().find((s) => s.id === SPACE);

// The node: the real daemon module, its member list from the house state.
const toMembers = [];
const dataDir = mkdtempSync(join(tmpdir(), "wishes-4356-"));
const daemonStore = openDaemonStore(dataDir);
const kz = createWishes({
  db: daemonStore.db, nodeId: NODE, spaceId: SPACE, privateKeyJwk: {}, signKey: null, send: () => true,
  memberLine: { sendTo: async (target, message) => { toMembers.push({ target, message }); return { sent: true }; } },
});
kz.setHouseState(space());

// The seam: the house's nodes, and the Olm line into the real node.
const line = [];
let houseNodes = [NODE];
setHouseNodeLineForTest({
  nodes: (sid) => (sid === SPACE ? houseNodes : []),
  send: async (sid, nodeId, message) => {
    line.push({ from: acting.deviceId, nodeId, message });
    if (nodeId === NODE) await kz.handleOlm({ sender: acting.deviceId, spaceId: sid, message });
    return true;
  },
});
const sentOps = () => line.map((x) => `${x.message.payload.op}:${x.message.payload.record_kind ?? Object.keys(x.message.payload.records ?? {}).join("+")}`);

console.log("\n── written before the fix: on the device only ──");
// Two wishes as they stand on the founder's device (signed, never handed to the node).
await actAs(founder);
houseNodes = [];
ok((await postWish(SPACE, { text: "Erster Testwunsch", category: "Idee" })).ok, "setup: the founder writes a wish with no house node known");
ok((await postWish(SPACE, { text: "Zweiter Testwunsch", category: "Allgemein" })).ok, "setup: and a second one");
ok(kz.status().counts.wish === 0 && !kz.status().moderating, "setup: the node holds none and does not moderate");
houseNodes = [NODE];

console.log("\n── a member writes ──");
{
  await actAs(anna);
  line.length = 0;
  const r = await postWish(SPACE, { text: "Nest vermieten", category: "Idee" });
  await settle();
  ok(r.ok && !!r.record.writeProof, "Anna's wish is signed");
  ok(line.some((x) => x.nodeId === NODE && x.message.kind === "space-wishes" && x.message.payload.op === "add"), "it goes to the house node over its line — no `node` grant needed");
  ok(kz.list().records.wish.some((w) => w.text === "Nest vermieten"), "the node keeps it");
  line.length = 0;
  ok((await reportWishItem(SPACE, r.record.id, "wish", "spam")).ok, "Anna reports something");
  await settle();
  ok(!line.some((x) => x.message.payload.record_kind === "report") && kz.status().counts.report === 0, "a report does not go to a node that does not moderate");
}

console.log("\n── opening the Wünsche ──");
{
  await actAs(anna);
  line.length = 0;
  requestSpaceWishes(SPACE);
  await settle();
  const snaps = line.filter((x) => x.message.payload.op === "snapshot").flatMap((x) => Object.values(x.message.payload.records).flat());
  ok(line[0]?.message.payload.op === "request", "a member asks the node first");
  ok(snaps.length > 0 && snaps.every((rec) => rec.writeProof.signer_id === anna.deviceId), "… and hands only what it signed itself");
  await actAs(founder);
  line.length = 0;
  requestSpaceWishes(SPACE);
  await settle();
  const texts = kz.list().records.wish.map((w) => w.text).sort();
  ok(texts.join("|") === ["Erster Testwunsch", "Nest vermieten", "Zweiter Testwunsch"].sort().join("|"), "the founder opens the Wünsche → the two older wishes reach the node too");
  ok(!sentOps().some((o) => o.includes("report")), "the founder's hand-over carries no private kind to a non-moderating node");
}

console.log("\n── a record that could not be signed ──");
{
  await actAs(anna);
  store.delete("aregoland_account_key");
  store.delete("aregoland_account_key_cert");
  const r = await postWish(SPACE, { text: "Unterwegs geschrieben", category: "Idee" });
  ok(r.ok && !r.record.writeProof, "setup: written without a key → stays unsigned on the device");
  ok(!kz.list().records.wish.some((w) => w.text === "Unterwegs geschrieben"), "setup: the node does not have it");
  await actAs(anna);
  requestSpaceWishes(SPACE);
  await settle();
  ok(!!readWishRecords("wish", SPACE).find((w) => w.text === "Unterwegs geschrieben")?.writeProof, "on the next opening it is signed");
  ok(kz.list().records.wish.some((w) => w.text === "Unterwegs geschrieben"), "… and reaches the node");
}

console.log("\n── what a house node sends ──");
{
  await actAs(founder);
  const foreign = { id: "w-fromnode", spaceId: SPACE, text: "Vom Knoten", category: "Idee", authorId: founder.deviceId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const signed = { ...foreign, writeProof: await createWishWriteProof("wish", foreign) };
  await actAs(anna);
  const snap = { kind: "space-wishes", op: "snapshot", space_id: SPACE, records: { wish: [signed] }, ts: new Date().toISOString() };
  await applyNodeWishesMessage({ kind: "space-wishes", payload: snap }, { spaceId: SPACE, nodeId: OTHER_NODE });
  ok(!readWishRecords("wish", SPACE).some((w) => w.id === "w-fromnode"), "from a node that is not the house's → nothing");
  await applyNodeWishesMessage({ kind: "space-wishes", payload: snap }, { spaceId: SPACE, nodeId: NODE });
  ok(readWishRecords("wish", SPACE).some((w) => w.id === "w-fromnode"), "from the house node (not moderating) → taken, checked against its signer");
  await actAs(founder);
  line.length = 0;
  await applyNodeWishesMessage({ kind: "space-wishes", payload: { kind: "space-wishes", op: "request", space_id: SPACE, ts: new Date().toISOString() } }, { spaceId: SPACE, nodeId: NODE });
  ok(line.some((x) => x.nodeId === NODE && x.message.payload.op === "snapshot"), "the house node asks the founder → answered over its line");
  toMembers.length = 0;
  await kz.handleOlm({ sender: anna.deviceId, spaceId: SPACE, message: { kind: "space-wishes", payload: { kind: "space-wishes", op: "request", space_id: SPACE } } });
  ok(toMembers.some((x) => x.target === anna.deviceId && x.message.payload.records?.wish?.length >= 4), "the node answers a member's request with the wishes it keeps");
}

setHouseNodeLineForTest(null);
try { daemonStore.db.close(); } catch { /* closed */ }
rmSync(dataDir, { recursive: true, force: true });
console.log(failed ? `\n${failed} space-wishes house-node checks FAILED` : "\nall space-wishes house-node checks passed");
process.exit(failed ? 1 : 0);
