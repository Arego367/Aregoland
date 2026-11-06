// 3510cn — the node's own Olm account, its bundle checked against the house
// grant, a member's 1:1 line to it, its keys sealed at rest and deleted when
// the house takes it off (daemon/node-olm.js, member-bundle.js, revocation.js,
// olm-core.js; src/app/lib/node-olm-bundle.ts).
//
// Real keys throughout: the founder signs a real house grant (account-key
// chain), the node runs the real core (the web app's committed WebAssembly),
// a member device has a real P-256 key, a self-certifying id and an Olm
// account. Measured:
//   1. the node's bundle gives keys only through the house's current grant:
//      a withdrawn grant, another node key, a tampered bundle give none
//   2. the node checks a member's bundle exactly as the app does
//      (`verifyPeerBundle`): ECDSA- and passkey-signed (WebAuthn), wrong
//      origin, tampered Olm part, foreign id — same verdict on both sides
//   3. a member opens a session to the node; later messages follow; a
//      pre-key message from an identity key the sender's bundle does not
//      carry, one without a bundle, one under another device's bundle are
//      refused
//   4. sealed at rest: the stored pickles do not hold the keys in clear, the
//      same node key opens them again (same identity), another one cannot
//   5. the fallback key turns over after a week; a session opened on the
//      previous one still opens
//   6. removal: every key goes (Olm tables, sender keys, MLS state, the
//      identity file), the posts stay, the mark keeps a restart quiet
//   7. shipping: the Docker image and the installer bundle carry every new
//      module and the core
//
// Run: `npx tsx tests/node-olm.smoke.mjs`.

import { readFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
if (typeof globalThis.addEventListener !== "function") globalThis.addEventListener = () => {};
if (typeof globalThis.removeEventListener !== "function") globalThis.removeEventListener = () => {};
if (typeof globalThis.dispatchEvent !== "function") globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const { verifyNodeOlmBundle } = await import("../src/app/lib/node-olm-bundle.ts");
const { verifyPeerBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { canonicalBundleString, canonicalOlmBundleString } = await import("../src/app/lib/signal/key-manager.ts");
const { loadOlmCore, OLM_PRE_KEY, OLM_NORMAL } = await import("../daemon/olm-core.js");
const { createNodeOlm, FALLBACK_ROTATE_MS, OlmUntrustedError } = await import("../daemon/node-olm.js");
const { memberOlmIdentityKey } = await import("../daemon/member-bundle.js");
const { wipeNodeKeys, revokedMark } = await import("../daemon/revocation.js");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createHandlers } = await import("../daemon/handlers.js");

let ok = 0, fail = 0;
const expect = (c, label) => { if (c) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };
const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "node-olm-")); dirs.push(d); return d; };
const core = await loadOlmCore();
const b64 = (u8) => Buffer.from(u8).toString("base64");

// ── the house: a founder phone with a real account key ─────────────────────
const phone = await (async () => {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
})();
const K1 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
store.set("aregoland_identity", JSON.stringify({
  deviceId: phone.deviceId, publicKeyJwk: phone.publicKeyJwk, privateKeyJwk: phone.privateKeyJwk,
  keyType: "jwk", displayName: "Gründer", createdAt: "2026-01-01T00:00:00.000Z",
}));
store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: K1.publicKeyJwk, privateKeyJwk: K1.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
const SPACE = "space-3510cn";
const NODE = "node-CCCCCCCCCCCCCCCCCCCCCC";
store.set("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: phone.deviceId, name: "Haus", members: [{ deviceId: phone.deviceId, role: "founder" }] }]));

// ── the node ─────────────────────────────────────────────────────────────────
const nodeDir = tmp();
const nodeIdentity = await loadOrCreateIdentity(nodeDir);
const nodeStore = openDaemonStore(nodeDir);
let clock = Date.now();
const node = await createNodeOlm({ db: nodeStore.db, identity: nodeIdentity, nodeId: NODE, now: () => clock });
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const grant = await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const house = (grants) => ({ id: SPACE, founderId: phone.deviceId, nodeGrants: grants });

console.log("1. the node's bundle, checked against the house grant");
const bundle = await node.bundle();
const keys = await verifyNodeOlmBundle(house([grant]), bundle);
expect(!!grant && keys?.identityKey === node.identityKey() && keys?.fallbackKey === node.fallbackKey(), "the current grant's node key signed it → the node's keys");
const withdrawn = await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: false, previousIssuedAt: grant.issued_at });
expect(await verifyNodeOlmBundle(house([grant, withdrawn]), bundle) === null, "grant withdrawn → no keys");
const otherNode = await loadOrCreateIdentity(tmp());
const otherGrant = await createNodeGrant({ spaceId: SPACE, founderId: phone.deviceId, nodeId: NODE,
  nodeKeyJwk: { kty: "EC", crv: "P-256", x: otherNode.publicKeyJwk.x, y: otherNode.publicKeyJwk.y }, active: true, previousIssuedAt: grant.issued_at });
expect(await verifyNodeOlmBundle(house([otherGrant]), bundle) === null, "the grant names another node key → no keys");
const swapped = { ...bundle, olm: { ...bundle.olm, identityKey: core.OlmAccount ? new core.OlmAccount().curve25519Key() : "x" } };
expect(await verifyNodeOlmBundle(house([grant]), swapped) === null, "an identity key swapped in (a server's own) → no keys");
expect(await verifyNodeOlmBundle(house([]), bundle) === null, "no grant at all → no keys");

// ── a member device: P-256 key, self-certifying id, Olm account, signed bundle
async function memberDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  const account = new core.OlmAccount();
  account.generateFallbackKey();
  const unsigned = { v: 1, deviceId, signalIdentityKey: "sigid", registrationId: 4711, signedPreKeyId: 1, signedPreKey: "spk", signedPreKeySignature: "spks" };
  const olmPart = { identityKey: account.curve25519Key(), fallbackKey: account.fallbackKey() };
  const key = { keyType: "jwk", privateKeyJwk };
  const b = {
    ...unsigned,
    accountSig: await signData(key, canonicalBundleString(unsigned)),
    olm: { ...olmPart, sig: await signData(key, canonicalOlmBundleString(unsigned, olmPart)) },
  };
  return { deviceId, publicKeyJwk, privateKeyJwk, pair, account, bundle: b, unsigned, olmPart };
}
const A = await memberDevice();
const B = await memberDevice();

// A passkey-signed bundle: WebAuthn assertions as the app's `WA1:` form.
function rawToDer(raw) {
  const int = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = b.slice(i); if (v[0] & 0x80) v = Uint8Array.of(0, ...v); return Uint8Array.of(0x02, v.length, ...v); };
  const r = int(raw.slice(0, 32)); const s = int(raw.slice(32));
  return Uint8Array.of(0x30, r.length + s.length, ...r, ...s);
}
async function waSign(pair, data, origin = "https://aregoland.eu") {
  const { subtle } = globalThis.crypto;
  const host = new URL(origin).hostname;
  const rpIdHash = new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(host)));
  const authData = Uint8Array.of(...rpIdHash, 0x01, 0, 0, 0, 0);
  const challenge = Buffer.from(new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(data)))).toString("base64url");
  const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: "webauthn.get", challenge, origin }));
  const cdHash = new Uint8Array(await subtle.digest("SHA-256", clientDataJSON));
  const raw = new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, Uint8Array.of(...authData, ...cdHash)));
  const u = (x) => Buffer.from(x).toString("base64url");
  return "WA1:" + u(new TextEncoder().encode(JSON.stringify({ s: u(rawToDer(raw)), a: u(authData), c: u(clientDataJSON) })));
}
async function passkeyBundle(dev, origin) {
  return {
    ...dev.unsigned,
    accountSig: await waSign(dev.pair, canonicalBundleString(dev.unsigned), origin),
    olm: { ...dev.olmPart, sig: await waSign(dev.pair, canonicalOlmBundleString(dev.unsigned, dev.olmPart), origin) },
  };
}

console.log("2. the node checks a member's bundle as the app does");
const cases = [
  ["ECDSA-signed", A.deviceId, A.publicKeyJwk, A.bundle, true],
  ["passkey-signed (WebAuthn)", A.deviceId, A.publicKeyJwk, await passkeyBundle(A, "https://aregoland.eu"), true],
  ["passkey from a foreign origin", A.deviceId, A.publicKeyJwk, await passkeyBundle(A, "https://evil.example"), false],
  ["Olm part tampered", A.deviceId, A.publicKeyJwk, { ...A.bundle, olm: { ...A.bundle.olm, identityKey: B.olmPart.identityKey } }, false],
  ["another device's key for this id", A.deviceId, B.publicKeyJwk, A.bundle, false],
  ["bundle of another device", A.deviceId, A.publicKeyJwk, B.bundle, false],
];
for (const [label, id, jwk, b, want] of cases) {
  const app = await verifyPeerBundle(id, jwk, b);
  const daemon = (await memberOlmIdentityKey(id, jwk, b)) !== null;
  expect(app === want && daemon === want, `${label}: app ${app}, node ${daemon} (want ${want})`);
}

console.log("3. a member opens a session to the node");
const enc = (session, obj) => { const e = session.encrypt(new TextEncoder().encode(JSON.stringify(obj))); const r = { type: e.messageType, body: e.body }; e.free(); return r; };
const dec = (u8) => JSON.parse(new TextDecoder().decode(u8));
const outA = A.account.createOutboundSession(keys.identityKey, keys.fallbackKey);
let m = enc(outA, { kind: "probe", n: 1 });
expect(m.type === OLM_PRE_KEY, "the first message is a pre-key message");
let plain = await node.decrypt({ sender: A.deviceId, type: m.type, body: m.body, senderPublicKeyJwk: A.publicKeyJwk, senderBundle: A.bundle });
expect(dec(plain).n === 1, "the node opens it (sender's own bundle carries that key)");
m = enc(outA, { kind: "probe", n: 2 });
plain = await node.decrypt({ sender: A.deviceId, type: m.type, body: m.body });
expect(dec(plain).n === 2, "the next message follows on the same session (no bundle needed)");

const mallory = new core.OlmAccount(); mallory.generateFallbackKey();
const outM = mallory.createOutboundSession(keys.identityKey, keys.fallbackKey);
const forged = enc(outM, { kind: "probe", n: 99 });
const refused = async (args) => { try { await node.decrypt(args); return false; } catch (e) { return e instanceof OlmUntrustedError; } };
expect(await refused({ sender: A.deviceId, type: forged.type, body: forged.body, senderPublicKeyJwk: A.publicKeyJwk, senderBundle: A.bundle }),
  "a pre-key message from a key A's bundle does not carry → refused (no server-made key)");
expect(await refused({ sender: B.deviceId, type: forged.type, body: forged.body }), "no bundle and nothing bound → refused");
expect(await refused({ sender: B.deviceId, type: forged.type, body: forged.body, senderPublicKeyJwk: A.publicKeyJwk, senderBundle: A.bundle }),
  "under another device's bundle → refused");

// The daemon's frame handler: opened and handed to the handler of its kind.
const seen = [];
const handlers = createHandlers({ store: nodeStore, storage: null, log: () => {}, nodeOlm: node, olmKinds: { probe: async (x) => { seen.push(x); } } });
const outB = B.account.createOutboundSession(keys.identityKey, keys.fallbackKey);
const mb = enc(outB, { kind: "probe", n: 7 });
await handlers.dispatch({ type: "node_olm", space_id: SPACE, sender_device_id: B.deviceId, olm_message: { type: mb.type, body: b64(mb.body) },
  sender_public_key_jwk: B.publicKeyJwk, sender_bundle: B.bundle });
expect(seen.length === 1 && seen[0].sender === B.deviceId && seen[0].message.n === 7 && seen[0].spaceId === SPACE,
  "a `node_olm` frame is opened and goes to the handler of its kind");
expect(nodeStore.db.prepare("SELECT COUNT(*) AS n FROM messages").get().n === 0, "… and lands in no log");

console.log("4. sealed at rest");
const rows = nodeStore.db.prepare("SELECT value FROM node_olm WHERE key = 'account'").get();
const sessionRows = nodeStore.db.prepare("SELECT pickles FROM node_olm_sessions").all().map((r) => r.pickles).join("");
expect(!!rows && !rows.value.includes(node.identityKey()) && !sessionRows.includes(A.olmPart.identityKey), "the stored pickles hold no key in clear");
const again = await createNodeOlm({ db: nodeStore.db, identity: nodeIdentity, nodeId: NODE, now: () => clock });
expect(again.identityKey() === node.identityKey(), "the same node key opens them again — the same identity");
m = enc(outA, { kind: "probe", n: 3 });
expect(dec(await again.decrypt({ sender: A.deviceId, type: m.type, body: m.body })).n === 3, "… with its sessions");
let refusedOther = false;
try { await createNodeOlm({ db: nodeStore.db, identity: otherNode, nodeId: NODE }); } catch { refusedOther = true; }
expect(refusedOther, "another node key cannot open them");

console.log("5. the fallback key turns over weekly");
const oldFallback = again.fallbackKey();
expect(again.rotateIfDue() === false, "not before a week");
const C = await memberDevice();
const outCOld = C.account.createOutboundSession(again.identityKey(), oldFallback);
clock += FALLBACK_ROTATE_MS + 1;
expect(again.rotateIfDue() === true && again.fallbackKey() !== oldFallback, "after a week: a new fallback key");
const mc = enc(outCOld, { kind: "probe", n: 5 });
plain = await again.decrypt({ sender: C.deviceId, type: mc.type, body: mc.body, senderPublicKeyJwk: C.publicKeyJwk, senderBundle: C.bundle });
expect(dec(plain).n === 5, "a session opened on the previous one still opens");

console.log("6. removal");
nodeStore.db.prepare("INSERT INTO chat_posts (room, msg_id, ts, wire, received_at) VALUES (?, ?, ?, ?, ?)").run("space-chat:x:y", "p1", "1", "sealed", "now");
nodeStore.upsertSenderKey("x", "y", "z", { k: 1 });
const removed = wipeNodeKeys({ db: nodeStore.db, dataDir: nodeDir, identity: nodeIdentity, nodeId: NODE, nodeOlm: again });
const count = (t) => nodeStore.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
expect(count("node_olm") === 0 && count("node_olm_sessions") === 0, "Olm account and sessions gone");
expect(count("sender_keys") === 0 && count("mls_group_state") === 0, "sender keys and MLS state gone");
expect(!existsSync(join(nodeDir, "identity.json")) && removed.includes("identity"), "the node's identity key gone");
expect(count("chat_posts") === 1, "the posts it kept stay — content is never deleted unasked");
expect(revokedMark(nodeDir)?.node_id === NODE, "the mark keeps a restart quiet");

console.log("7. shipping");
const dockerfile = readFileSync(new URL("../daemon/Dockerfile", import.meta.url), "utf8");
const ignore = readFileSync(new URL("../daemon/Dockerfile.dockerignore", import.meta.url), "utf8");
const publish = readFileSync(new URL("../scripts/publish-node-installer.sh", import.meta.url), "utf8");
const runtime = new Set();
const walk = (file) => {
  if (runtime.has(file)) return;
  runtime.add(file);
  const text = readFileSync(new URL(`../daemon/${file}`, import.meta.url), "utf8");
  const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/") + 1) : "";
  for (const [, rel] of text.matchAll(/(?:from|import\()\s*'(\.\.?\/[^']+\.js)'/g)) {
    walk(new URL(rel, `file:///d/${dir}`).pathname.slice(3));
  }
};
walk("index.js");
const missing = [...runtime].filter((f) => !dockerfile.includes(`daemon/${f}`));
expect(missing.length === 0, `every module index.js loads is copied into the image${missing.length ? ` (missing: ${missing.join(", ")})` : ""}`);
expect(["olm-core.js", "node-olm.js", "member-bundle.js", "revocation.js"].every((f) => runtime.has(f)), "… the new ones among them");
expect(/aregoland_core\.js.*aregoland_core_bg\.wasm.*\.\/olm\//.test(dockerfile) && ignore.includes("!src/app/lib/core/wasm/aregoland_core_bg.wasm"),
  "the image carries the core (and its context lets it in)");
// 4012ci: the installer lays its program through scripts/lay-node-program.sh
// (the whole of daemon/ and the core) — the loop lives there now (4307ai).
const lay = readFileSync(new URL("../scripts/lay-node-program.sh", import.meta.url), "utf8");
expect(publish.includes('lay-node-program.sh" "$REPO" "$ROOT"')
  && /for f in aregoland_core\.js aregoland_core_bg\.wasm THIRD-PARTY\.md/.test(lay) && lay.includes('"$DEST/olm/$f"'),
  "the installer bundle carries the core");

nodeStore.close();
for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
