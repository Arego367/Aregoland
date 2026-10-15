// 3301 (H4d) — a profile in a Haus becomes a member's contact AS the profile,
// against the REAL server.
//
//   1. „Einfügen" from the profile's Haus: the request reaches the member from
//      the profile's id — the profile's nickname and AL-ID sealed for him, the
//      profile's own account key with both proofs — and nothing of the page.
//   2. A request to a target that cannot be reached yet waits as the PROFILE's
//      job (its identity, the key it was handed), beside the page's jobs.
//   3. The member's answer (a pairing to the profile) arrives on the page's line
//      tagged for the profile; the listener's instance for the profile files him
//      as the PROFILE's contact and conversation and ends the profile's job —
//      the page's contacts and rows stay untouched.
//   4. The „asked" note is the profile's: the same pairing to the page counts as
//      not asked.
//
// Runs as:  npx tsx tests/identity-contact-flow.smoke.mjs

import { spawn } from "node:child_process";
import { unlinkSync, existsSync } from "node:fs";
import { smokePort } from "../signaling-server/test-port.mjs";
import { smokeDbPath } from "../signaling-server/test-db.mjs";
import { WebSocket as NodeWebSocket } from "../signaling-server/websocket-client.js";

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }

const TEST_DB = smokeDbPath("identity-contact-flow-smoke.db");
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
globalThis.location = { protocol: "http:", host: `127.0.0.1:${TEST_PORT}`, hostname: "127.0.0.1", href: BASE + "/", origin: BASE };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
const SERVER_JS = new URL("../signaling-server/server.js", import.meta.url).pathname;
const server = spawn(process.execPath, [SERVER_JS], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: "test", S3_BUCKET: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
const out = [];
server.stdout.on("data", (b) => out.push(b.toString()));
server.stderr.on("data", (b) => out.push(b.toString()));

const T = await import("../signaling-server/test-child-identity.mjs");
const { cut, drive, settle } = await import("./harness/source-reader.mjs");
let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body) => {
  const r = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const canonicalPub = (j) => JSON.stringify({ kty: j?.kty, crv: j?.crv, x: j?.x, y: j?.y });

async function provenLine(ident) {
  const ws = new NodeWebSocket(WS_URL);
  await new Promise((r, j) => { ws.once("open", r); ws.once("error", j); });
  const frames = [];
  ws.on("message", (raw) => { try { frames.push(JSON.parse(raw.toString())); } catch {} });
  ws.send(JSON.stringify({ type: "auth", deviceId: ident.id, publicKeyJwk: ident.jwk, hideOnlineStatus: true, ...(await T.signWsAuth(ident, ws)) }));
  for (let i = 0; i < 100 && !frames.some((f) => f.type === "auth_ok"); i++) await wait(30);
  return { ws, frames };
}
const nextOf = async (line, pred, ms = 4000) => {
  const seen = line.frames.length;
  for (let t = 0; t < ms; t += 30) { const f = line.frames.slice(seen).find(pred) ?? line.frames.find(pred); if (f) return f; await wait(30); }
  return null;
};
async function acceptStrangers(ident) {
  const ts = Date.now();
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, ident.priv, new TextEncoder().encode(`contact-request-policy|${ident.id}|1|${ts}`));
  return post("/contact-request-policy", { deviceId: ident.id, accept: true, timestamp: ts, publicKeyJwk: ident.jwk, signature: Buffer.from(sig).toString("base64") });
}

try {
  for (let i = 0; i < 100; i++) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch {} await wait(100); }
  const HASH = "eudi-hash-3301-h4d";
  const K = await T.makeIdentity();
  const P = await T.makeIdentity();
  const X = await T.makeIdentity();
  ok((await post("/eudi/register", await T.signEudiRegister(K, HASH))).status === 200, "setup: K registers");
  ok((await post("/fsk/self-set", await T.signFskSelfSet(K, 18))).status === 200, "setup: K at 18");
  ok((await post("/identity/separate", await T.signIdentitySeparate(K, HASH, "create", P))).status === 200, "setup: profile P on the server");
  ok((await post("/eudi/register", await T.signEudiRegister(X, "eudi-hash-3301-h4d-x"))).status === 200, "setup: a member X");
  ok((await post("/fsk/self-set", await T.signFskSelfSet(X, 18))).status === 200 && (await acceptStrangers(X)).status === 200 && (await acceptStrangers(P)).status === 200,
    "setup: X and P take requests");

  // The app's side: page K, further identity P (a profile in Haus space-H).
  const kPriv = await crypto.subtle.exportKey("jwk", K.priv);
  const pPriv = await crypto.subtle.exportKey("jwk", P.priv);
  store.set("aregoland_identity", JSON.stringify({ deviceId: K.id, displayName: "Anna", publicKeyJwk: K.jwk, privateKeyJwk: kPriv, createdAt: "2026-10-15T00:00:00Z", keyType: "jwk" }));
  store.set("aregoland_eudi_hash", HASH);
  store.set("aregoland_al_id", "AL-ANNA");
  store.set("aregoland_fsk", JSON.stringify({ level: 18, verified: true })); // an adult, verified account
  const keysStore = await import("../src/app/lib/identities/keys.ts");
  const registry = await import("../src/app/lib/identities/registry.ts");
  keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.id, publicKeyJwk: P.jwk, privateKeyJwk: pPriv, eudiHash: HASH, profileRoot: P.id, accountSecret: null });
  registry.putIdentity({ id: "profile-P", deviceIds: [P.id], alId: "AL-PIA", nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
  registry.bindIdentity("profile-P", "haus", "space-H");
  const ak = await import("../src/app/lib/identities/identity-account-key.ts");
  await ak.ensureIdentityAccountKeyCert("profile-P");
  await ak.ensureIdentityDeviceBinding("profile-P");
  const accountKey = await import("../src/app/lib/account-key.ts");
  await accountKey.ensureAccountKey();
  const pAccount = accountKey.getAccountPublicKeyJwk(P.id);
  const haus = await import("../src/app/lib/identities/haus-identity.ts");
  const pIdentity = haus.hausIdentity("space-H");
  ok(pIdentity?.deviceId === P.id, "setup: the Haus knows me as P");

  // 1.
  const x = await provenLine(X);
  const pairing = await import("../src/app/lib/contact-pairing.ts");
  const req = await pairing.sendContactRequest(pIdentity, X.id, { spaceId: "space-H", recipientPublicKeyJwk: X.jwk });
  ok(req.ok, "1: the profile's request is taken");
  const got = await nextOf(x, (f) => f.type === "contact_request");
  ok(!!got, "1: it reaches X");
  const payload = got ? JSON.parse(Buffer.from(got.payload, "base64").toString("utf8")) : {};
  ok(payload.deviceId === P.id && canonicalPub(payload.publicKeyJwk) === canonicalPub(P.jwk), "1: from the profile's id and key");
  ok(canonicalPub(payload.accountKeyJwk) === canonicalPub(pAccount) && !!payload.accountKeyCert && !!payload.accountKeySignature,
    "1: with the profile's own account key and both proofs");
  const { decryptStringFromSender, encryptStringForRecipient } = await import("../src/app/lib/cross-owner-crypto.ts");
  const xPriv = await crypto.subtle.exportKey("jwk", X.priv);
  const sealed = got ? JSON.parse(await decryptStringFromSender(xPriv, X.id, got.sealed)) : {};
  ok(sealed.displayName === "Pia" && sealed.al_id === "AL-PIA", "1: sealed for X: the profile's nickname and AL-ID");
  ok(!JSON.stringify(got).includes(K.id) && !JSON.stringify(sealed).includes("Anna") && !JSON.stringify(sealed).includes("AL-ANNA")
    && canonicalPub(payload.accountKeyJwk) !== canonicalPub(accountKey.getAccountPublicKeyJwk()), "1: nothing of the page");

  // 2.
  const Y = await T.makeIdentity();
  const outbox = await import("../src/app/lib/contact-outbox.ts");
  await pairing.sendContactRequest(pIdentity, Y.id, { spaceId: "space-H", recipientPublicKeyJwk: Y.jwk });
  const jobs = outbox.loadContactOutbox().filter((i) => i.targetDeviceId === Y.id);
  ok(jobs.length === 1 && jobs[0].fromIdentityId === "profile-P", "2: an unreachable target waits as the profile's job");
  ok(canonicalPub(jobs[0]?.recipientPublicKeyJwk) === canonicalPub(Y.jwk), "2: with the key it was handed");
  ok(outbox.getContactOutboxForTarget(Y.id).length === 0 && outbox.getContactOutboxForTarget(Y.id, "profile-P").length === 1,
    "2: never one of the page's jobs");
  ok(!outbox.contactOutboxTargets().includes(Y.id), "2: and the page's line does not watch for it");

  // 3. X accepts: his pairing to P reaches K's line, tagged for P.
  const k = await provenLine(K);
  const proofP = await T.lineProof(k.ws, P, "auth-identity");
  k.ws.send(JSON.stringify({ type: "auth_identity", ...proofP, deviceId: P.id, publicKeyJwk: P.jwk }));
  ok(!!(await nextOf(k, (f) => f.type === "auth_identity_ok")), "3: setup: P proven on K's line");
  const ts = Date.now();
  const symPayload = Buffer.from(JSON.stringify({ v: 1, deviceId: X.id, displayName: "", publicKeyJwk: X.jwk, exp: Date.now() + 86_400_000, n: "nonce-x-1" })).toString("base64");
  const symSealed = await encryptStringForRecipient(P.id, P.jwk, JSON.stringify({ displayName: "Xaver" }));
  const symSig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, X.priv, new TextEncoder().encode(`sym-pairing|${X.id}|${P.id}|${ts}`));
  const sp = await post(`/sym-pairing/${encodeURIComponent(P.id)}`, { payload: symPayload, sealed: symSealed, signature: Buffer.from(symSig).toString("base64"), timestamp: ts });
  ok(sp.status === 202, `3: X's pairing is taken (${sp.status})`);
  const frame = await nextOf(k, (f) => f.type === "sym_pairing");
  ok(frame?.for_identity === P.id, "3: it reaches K's line tagged for P");

  // The listener's instance for P, driven on its real code.
  const LISTENER = "src/app/hooks/use-inbox-listener.ts";
  const R = await import("./harness/source-reader.mjs");
  const handler = cut(LISTENER, "handleMessage");
  const real = await R.importsFor(LISTENER, [
    "isChildLocked", "decodePayload", "isBlocked", "isNonceUsed", "markNonceUsed", "isKeySelfCertifying", "getOpeningKey",
    "decryptStringFromSender", "judgePairing", "loadContacts", "getContactStatus", "removeContactRequest", "provenAccountAnchor",
    "onPairingAnswered", "learnPairedSignalBundle", "deriveRoomId", "loadPersistedChats", "savePersistedChat", "clockStamp",
    "identityChatRowFor", "findIdentityContact", "saveIdentityContact", "IDENTITY_INBOX_TYPES",
  ]);
  const connected = [];
  const scope = {
    ...real,
    lineOwner: false, furtherId: "profile-P", identity: pIdentity,
    admitInboxMessage: () => ({ pass: true }),
    manager: { ensureFreshConnection: (rid) => connected.push(rid) },
    setContactsVersion: () => {}, setChatListVersion: () => {}, setToast: () => {},
    learnPairedSignalBundle: async () => {},
  };
  const run = drive(handler.text, scope, { name: LISTENER });
  const contactsBefore = real.loadContacts().length;
  run.value(k.ws, { data: JSON.stringify(frame) }, { serverFrame: true });
  for (let i = 0; i < 60 && !real.findIdentityContact("profile-P", X.id); i++) await wait(50);
  await settle();
  const filed = real.findIdentityContact("profile-P", X.id);
  ok(filed?.displayName === "Xaver", "3: X is filed as the PROFILE's contact, under the name sealed for it");
  ok(real.loadContacts().length === contactsBefore && !real.loadContacts().some((c) => c.deviceId === X.id), "3: the page's contacts are untouched");
  const row = real.loadPersistedChats().find((c) => c.identityId === "profile-P" && c.peerId === X.id);
  ok(row?.id === `${X.id}@profile-P` && row?.roomId === [P.id, X.id].sort().join(":"), "3: the profile's conversation stands, in the profile's room");
  ok(!real.loadPersistedChats().some((c) => c.id === X.id), "3: no page row for X");
  ok(connected.includes([P.id, X.id].sort().join(":")), "3: the profile's room is connected");
  ok(outbox.getContactOutboxForTarget(X.id, "profile-P").length === 0, "3: the profile's job to X is done");

  // 4.
  const offers = await import("../src/app/lib/pairing-offers.ts");
  ok(await offers.judgePairing(X.id, P.id, null) === "asked", "4: X's pairing counts as asked for the profile");
  ok(await offers.judgePairing(X.id, K.id, null) === "none", "4: but not for the page, which never asked him");

  for (const l of [x, k]) { try { l.ws.close(); } catch {} }
} catch (e) {
  failed++;
  console.error(e?.stack || e);
  console.error(out.slice(-20).join(""));
} finally {
  server.kill("SIGKILL");
}
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
