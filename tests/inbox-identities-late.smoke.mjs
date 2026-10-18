// 2702fo — a further identity made AFTER the inbox line's login is proven on
// that line at once, the app's own code against the REAL server.
//
// The finding: the join dialog makes a new Haus profile (3301w) while the line
// is open; `proveIdentitiesOnLine` ran only at login, so the new identity had
// no session token — every /space-sync of it came back 401
// (session_token_required) and nothing for it was routed (no member list, no
// removal notice) until the next login.
//
//   1. An identity laid down after the login gets proven by
//      proveMissingIdentitiesOnLine and keeps its own token; /space-sync with
//      that token is no longer refused for the missing token.
//   2. A token the server refused (3359) is dropped and the identity proven
//      again on the same line — a fresh token.
//   3. No loop: an identity is proven at most three times per line.
//   4. The page's own identity and one with a token are left alone.
//
// Runs as:  npx tsx tests/inbox-identities-late.smoke.mjs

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


const TEST_DB = smokeDbPath("inbox-identities-late-smoke.db");
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
const SERVER_JS = new URL("../signaling-server/server.js", import.meta.url).pathname;
const server = spawn(process.execPath, [SERVER_JS], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: "test", S3_BUCKET: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
const out = [];
server.stdout.on("data", (b) => out.push(b.toString()));
server.stderr.on("data", (b) => out.push(b.toString()));

const { makeIdentity, signEudiRegister, signIdentitySeparate, signFskSelfSet, lineProof } = await import("../signaling-server/test-child-identity.mjs");
const inbox = await import("../src/app/lib/identities/inbox-identities.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body) => {
  const r = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
async function open() {
  const ws = new NodeWebSocket(WS_URL);
  await new Promise((r, j) => { ws.once("open", r); ws.once("error", j); });
  return ws;
}

try {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
    await settle(100);
  }
  const HASH = "eudi-hash-2702fo";
  const K = await makeIdentity();
  const P = await makeIdentity();
  const R = await makeIdentity();
  ok((await post("/eudi/register", await signEudiRegister(K, HASH))).status === 200, "setup: K registers");
  ok((await post("/fsk/self-set", await signFskSelfSet(K, 18))).status === 200, "setup: K at 18");
  ok((await post("/identity/separate", await signIdentitySeparate(K, HASH, "create", P))).status === 200, "setup: profile P");
  const lay = async (ident, id) => keysStore.writeIdentityKeys({
    identityId: id, deviceId: ident.id, publicKeyJwk: ident.jwk,
    privateKeyJwk: await crypto.subtle.exportKey("jwk", ident.priv),
    eudiHash: HASH, profileRoot: ident.id, accountSecret: null,
  });
  await lay(P, "profile-P");

  const ws = new globalThis.WebSocket(WS_URL);
  await new Promise((r, j) => { ws.addEventListener("open", r, { once: true }); ws.addEventListener("error", j, { once: true }); });
  const mainFrames = [];
  ws.addEventListener("message", (ev) => {
    let msg = null;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (inbox.routeIdentityFrame(ws, msg, K.id)) return;
    mainFrames.push(msg);
  });
  const nonce = await new Promise((resolve) => {
    const on = (ev) => { try { const m = JSON.parse(String(ev.data)); if (m.type === "auth_challenge") { ws.removeEventListener("message", on); resolve(m.nonce); } } catch {} };
    ws.addEventListener("message", on);
    ws.send(JSON.stringify({ type: "auth_challenge_request" }));
  });
  ws.send(JSON.stringify({ type: "auth", deviceId: K.id, publicKeyJwk: K.jwk, hideOnlineStatus: true, ...(await lineProof(null, K, "auth", { nonce })) }));
  await settle(500);
  ok(mainFrames.some((m) => m.type === "auth_ok" && m.proven === true), "setup: the main line is proven");
  // 3386h: a call parked as P (a leave request) is told the moment P's token is there.
  const arrived = [];
  const unsubArrived = inbox.onIdentityTokenArrived((deviceId) => arrived.push({ deviceId, token: inbox.getIdentitySessionToken("profile-P") }));
  ok(await inbox.proveIdentitiesOnLine(ws, K.id) === 1, "setup: P is proven at the line's login");
  await settle(600);
  const tokenP = inbox.getIdentitySessionToken("profile-P");
  ok(typeof tokenP === "string", "setup: P holds its token");
  ok(arrived.length === 1 && arrived[0].deviceId === P.id && arrived[0].token === tokenP,
    "3386h: the token listener hears P's device id, with the token already readable");
  unsubArrived();

  // 1. A profile made while the line is open (the join dialog's „neu").
  ok((await post("/identity/separate", await signIdentitySeparate(K, HASH, "create", R))).status === 200, "setup: profile R made after the login");
  await lay(R, "profile-R");
  ok(inbox.getIdentitySessionToken("profile-R") === null, "1: before 2702fo R stayed without a token here");
  ok(await inbox.proveMissingIdentitiesOnLine() === 1, "1: proveMissingIdentitiesOnLine proves R alone (P has its token)");
  await settle(600);
  const tokenR = inbox.getIdentitySessionToken("profile-R");
  ok(typeof tokenR === "string" && tokenR !== tokenP, "1: R keeps its own token");
  const sync = await fetch(`${BASE}/space-sync`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-session-token": tokenR },
    body: JSON.stringify({ target_user_id: K.id, space_id: "space-2702fo", enc: { v: 1 } }),
  });
  const syncBody = await sync.json().catch(() => ({}));
  ok(sync.status !== 401 && syncBody.error !== "session_token_required", `1: /space-sync with R's token is not refused for the token (${sync.status})`);
  const bare = await fetch(`${BASE}/space-sync`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target_user_id: K.id, space_id: "space-2702fo", enc: { v: 1 } }) });
  ok(bare.status === 401, "1: … without one it is (what the joiners saw)");

  // 2. A refused token is renewed on the same line.
  inbox.dropRefusedIdentitySessionToken(tokenR);
  ok(inbox.getIdentitySessionToken("profile-R") === null, "2: the refused token is gone");
  await settle(900);
  const tokenR2 = inbox.getIdentitySessionToken("profile-R");
  // The server may hand the same live token back for the same line; what counts is that one is back without a new login.
  ok(typeof tokenR2 === "string", "2: R was proven again — a token is back without a new login");

  // 3. + 4.
  inbox.dropRefusedIdentitySessionToken(tokenR2);
  await settle(900);
  const tokenR3 = inbox.getIdentitySessionToken("profile-R");
  ok(typeof tokenR3 === "string", "3: a third proof on this line still goes");
  inbox.dropRefusedIdentitySessionToken(tokenR3);
  await settle(900);
  ok(inbox.getIdentitySessionToken("profile-R") === null && await inbox.proveMissingIdentitiesOnLine() === 0,
    "3: after three proofs on one line no fourth — a server that keeps refusing makes no loop");
  ok(inbox.getIdentitySessionToken("profile-P") === tokenP, "4: P with its token was left alone throughout");
  try { ws.close(); } catch {}
} catch (e) {
  failed++;
  console.error(e?.stack || e);
  console.error(out.slice(-20).join(""));
} finally {
  server.kill("SIGTERM");
  await settle(200);
  for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
}
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
