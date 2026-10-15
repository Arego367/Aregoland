// 3301 (F6) — the app's own code proves a further identity on the inbox line,
// against the REAL server, and keeps that identity's frames away from the
// main identity.
//
//   1. proveIdentitiesOnLine signs each identity of the key store with ITS key
//      over this line's nonce; the server answers with the identity's token,
//      which the app keeps per identity.
//   2. Until a handler is registered the identity's inbox room is NOT joined —
//      a message for it keeps waiting with the sender (nothing counts as
//      delivered to a room nobody reads).
//   3. With a handler: the room is joined, a frame for the identity goes to the
//      handler; routeIdentityFrame tells the main listener to leave it.
//   4. A frame for the line's own id is not taken by the router.
//   H3: the handler gets the line the frame came on; an identity proven before
//      its handler registers is told so at registration.
//
// Runs as:  npx tsx tests/inbox-identities.smoke.mjs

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


const TEST_DB = smokeDbPath("inbox-identities-smoke.db");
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
  const HASH = "eudi-hash-3301-inbox";
  const K = await makeIdentity();
  const P = await makeIdentity();
  const Q = await makeIdentity();
  ok((await post("/eudi/register", await signEudiRegister(K, HASH))).status === 200, "setup: K registers");
  ok((await post("/fsk/self-set", await signFskSelfSet(K, 12))).status === 200, "setup: K at 12");
  ok((await post("/identity/separate", await signIdentitySeparate(K, HASH, "create", P))).status === 200, "setup: profile P");
  ok((await post("/identity/separate", await signIdentitySeparate(K, HASH, "create", Q))).status === 200, "setup: profile Q");
  for (const [ident, id] of [[P, "profile-P"], [Q, "profile-Q"]]) {
    keysStore.writeIdentityKeys({
      identityId: id, deviceId: ident.id, publicKeyJwk: ident.jwk,
      privateKeyJwk: await crypto.subtle.exportKey("jwk", ident.priv),
      eudiHash: HASH, profileRoot: ident.id, accountSecret: null,
    });
  }

  // The main line, as the app's inbox listener holds it: a browser-shaped
  // socket (Node's own WebSocket, addEventListener) — the app code uses it.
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

  // 1.
  ok(await inbox.proveIdentitiesOnLine(ws, K.id) === 2, "1: both profiles are proven on the line");
  await settle(700);
  ok(typeof inbox.getIdentitySessionToken("profile-P") === "string" && typeof inbox.getIdentitySessionToken("profile-Q") === "string",
    "1: each keeps its own session token");
  ok(inbox.getIdentitySessionToken("profile-P") !== inbox.getIdentitySessionToken("profile-Q"), "1: the tokens differ");
  ok(!mainFrames.some((m) => m.type === "auth_identity_ok"), "1: the answers never reach the main listener");

  // 2. + 3.
  const forP = [];
  let provenP = 0;
  let lineSeen = true;
  // 3301 (H3): the handler gets the line the frame came on; a proven identity is told.
  inbox.registerIdentityInbox("profile-P", (m, ctx) => { forP.push(m); if (ctx?.ws !== ws) lineSeen = false; }, () => { provenP++; });
  ok(provenP === 1, "H3: an identity proven before its handler is told so at registration (it pulls what waits)");
  await settle(400);
  const sender = await open();
  sender.send(JSON.stringify({ type: "join", roomId: `inbox:${P.id}` }));
  const senderQ = await open();
  senderQ.send(JSON.stringify({ type: "join", roomId: `inbox:${Q.id}` }));
  await settle(400);
  sender.send(JSON.stringify({ type: "smoke_note", n: 1 }));
  senderQ.send(JSON.stringify({ type: "smoke_note", n: 2 }));
  await settle(700);
  ok(forP.some((m) => m.type === "smoke_note" && m.n === 1), "3: P's frame reaches P's handler");
  ok(lineSeen, "H3: with the line it came on");
  ok(!mainFrames.some((m) => m.type === "smoke_note"), "3: no profile frame reaches the main listener");
  ok(!forP.some((m) => m.n === 2), "2: Q has no handler — its room is not joined, its frame goes nowhere here");

  // 4.
  const senderK = await open();
  senderK.send(JSON.stringify({ type: "join", roomId: `inbox:${K.id}` }));
  ws.send(JSON.stringify({ type: "join", roomId: `inbox:${K.id}` }));
  await settle(400);
  senderK.send(JSON.stringify({ type: "smoke_note", n: 3 }));
  await settle(600);
  ok(mainFrames.some((m) => m.type === "smoke_note" && m.n === 3), "4: the line's own frame goes to the main listener");
  for (const s of [ws, sender, senderQ, senderK]) { try { s.close(); } catch {} }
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
