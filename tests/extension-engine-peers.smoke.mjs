// 3384l — the extension marks itself removed only when the server says so.
//
// `refreshPeers` (extension/src/engine.ts) took ANY 404 from
// /identity/vault-peers as „this device was removed" — a state only a manual
// wipe clears. A proxy's 404, an older server or a missing route would have
// shut a healthy extension out for good. Now only `not_a_vault_device` does.
// Driven: the real Engine class with a stand-in fetch.
//
// Runs as:  npx tsx tests/extension-engine-peers.smoke.mjs

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log("ok:", msg); } else { fail++; console.error("FAIL:", msg); } };

const { Engine } = await import("../extension/src/engine.ts");
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const device = {
  deviceId: "AC-TEST-EXT",
  publicKeyJwk: await crypto.subtle.exportKey("jwk", pair.publicKey),
  privateKeyJwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
};

async function run(status, body) {
  const events = [];
  const engine = new Engine((e) => events.push(e));
  engine.device = device; // the feed's device, as startFeed sets it
  globalThis.fetch = async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  await engine.refreshPeers();
  return events;
}

ok((await run(404, { error: "not_a_vault_device" })).some((e) => e.kind === "removed"), "404 not_a_vault_device → removed");
ok(!(await run(404, "<html>Not Found</html>")).some((e) => e.kind === "removed"), "a proxy's 404 page → not removed (3384l)");
ok(!(await run(404, { error: "not_found" })).some((e) => e.kind === "removed"), "a 404 with another error → not removed");
const peers = await run(200, { peers: ["AC-PHONE"] });
ok(peers.some((e) => e.kind === "peers" && e.peers[0] === "AC-PHONE"), "200 → the peers arrive");

console.log(`\nextension-engine-peers.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
