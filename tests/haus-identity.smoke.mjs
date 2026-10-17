// 3301 (H1) — „me in this Haus": a Haus bound to a profile knows this device
// under that profile, everywhere — against the REAL server.
//
//   1. hausIdentity / isMeInHaus / hausSessionToken: the bound Haus answers with
//      the profile (its id, key, nickname, its own session token); an unbound
//      Haus with the page's identity, as always.
//   2. A Haus line (`attachSpaceSocketAuth`, as the chat, meta and MLS lines use
//      it) logs in as the profile: the server answers proven, for the profile id.
//   3. „Is this house mine" counts the profile: a public house above the own
//      level in which only the profile is a member is not filtered away.
//   4. Leaving the Haus releases the binding and notes `leftAt` on the profile.
//
// Runs as:  npx tsx tests/haus-identity.smoke.mjs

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


const TEST_DB = smokeDbPath("haus-identity-smoke.db");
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

const { makeIdentity, signEudiRegister, signIdentitySeparate, signFskSelfSet } = await import("../signaling-server/test-child-identity.mjs");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const { attachSpaceSocketAuth } = await import("../src/app/lib/space-socket-auth.ts");
const { storedSpaceFailsOwnFsk } = await import("../src/app/lib/space-fsk-rule.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const post = async (path, body) => {
  const r = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};

try {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
    await settle(100);
  }
  const HASH = "eudi-hash-3301-haus";
  const K = await makeIdentity();
  const P = await makeIdentity();
  ok((await post("/eudi/register", await signEudiRegister(K, HASH))).status === 200, "setup: K registers");
  ok((await post("/fsk/self-set", await signFskSelfSet(K, 12))).status === 200, "setup: K at 12");
  ok((await post("/identity/separate", await signIdentitySeparate(K, HASH, "create", P))).status === 200, "setup: profile P on the server");
  localStorage.setItem("aregoland_identity", JSON.stringify({
    deviceId: K.id, displayName: "Anna", publicKeyJwk: K.jwk,
    privateKeyJwk: await crypto.subtle.exportKey("jwk", K.priv), createdAt: "2026-10-15T00:00:00Z", keyType: "jwk",
  }));
  (await import("../src/app/auth/session-token.ts")).setSessionToken("token-main");
  keysStore.writeIdentityKeys({
    identityId: "profile-P", deviceId: P.id, publicKeyJwk: P.jwk,
    privateKeyJwk: await crypto.subtle.exportKey("jwk", P.priv), eudiHash: HASH, profileRoot: P.id, accountSecret: null,
  });
  (await import("../src/app/lib/identities/inbox-identities.ts")).setIdentitySessionToken("profile-P", "token-P");
  registry.putIdentity({ id: "profile-P", deviceIds: [P.id], alId: null, nickname: "Lena B.", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
  ok(registry.bindIdentity("profile-P", "haus", "S1"), "setup: Haus S1 bound to P");

  // 1.
  const inS1 = haus.hausIdentity("S1");
  ok(inS1?.deviceId === P.id && inS1.displayName === "Lena B." && !!inS1.privateKeyJwk, "1: Haus S1 knows me as P (id, nickname, key)");
  ok(haus.hausIdentity("S2")?.deviceId === K.id, "1: an unbound Haus knows me as the page's identity");
  ok(haus.isMeInHaus("S1", P.id) && !haus.isMeInHaus("S1", K.id) && haus.isMeInHaus("S2", K.id), "1: isMeInHaus per Haus");
  ok(haus.hausSessionToken("S1") === "token-P" && haus.hausSessionToken("S2") === "token-main", "1: the session token per Haus");
  ok(haus.ownIdentityForDevice(P.id)?.deviceId === P.id && haus.ownIdentityForDevice("AC-0000") === null, "1: ownIdentityForDevice");

  // 2.
  const ws = new globalThis.WebSocket(WS_URL);
  const answers = [];
  let check = () => false;
  ws.addEventListener("message", (ev) => {
    let msg = null;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (msg.type === "auth_ok") answers.push(msg);
    check(msg);
  });
  let ready = false;
  check = attachSpaceSocketAuth(ws, inS1, () => { ready = true; });
  await settle(1500);
  const okFrame = answers[0];
  ok(ready && okFrame?.proven === true && okFrame?.device_id === P.id, "2: the Haus line logs in as P, proven by the server");
  try { ws.close(); } catch {}

  // 3.
  const space = { id: "S1", visibility: "public", fsk: 18, members: [{ deviceId: P.id }] };
  ok(storedSpaceFailsOwnFsk(space, K.id, 12) === false, "3: a house above the own level in which my profile is a member is mine");
  ok(storedSpaceFailsOwnFsk({ ...space, id: "S9" }, K.id, 12) === true, "3: the same house without the binding is filtered (control)");

  // 4.
  haus.leaveHausBinding("S1");
  ok(!registry.bindingFor("haus", "S1") && typeof registry.getIdentity("profile-P")?.leftAt === "string", "4: leaving releases the binding and notes leftAt");
  ok(haus.hausIdentity("S1")?.deviceId === K.id, "4: afterwards S1 falls back to the page's identity");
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
