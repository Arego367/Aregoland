// 3886b — every read of a house's node list carries the caller's public key.
//
// The server checks the list signature against the key proven at the WS
// login; while the line reconnects that key is gone, and a read without
// `x-aregoland-pubkey` came back 401 invalid_signature (#143, four GETs right
// after a wake-up). With the key in the header the server checks against it.
//
// Runs as:  npx tsx tests/space-nodes-pubkey.smoke.mjs

globalThis.window = globalThis;
globalThis.location = { origin: "https://localhost", href: "https://localhost/" };

const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), headers: init?.headers ?? {} });
  return { ok: true, json: async () => ({ nodes: [] }) };
};

const { readSpaceNodes, listSpaceNodes } = await import("../src/app/lib/space-nodes.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const privateKeyJwk = await crypto.subtle.exportKey("jwk", keys.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
const signingKey = { keyType: "jwk", privateKeyJwk };

await readSpaceNodes("space-1", "aaaa11112222333344445555", signingKey, publicKeyJwk);
await listSpaceNodes("space-1", "aaaa11112222333344445555", signingKey, publicKeyJwk);

ok(calls.length === 2, "both reads went out");
for (const [i, c] of calls.entries()) {
  const sent = c.headers["x-aregoland-pubkey"];
  ok(typeof sent === "string" && JSON.parse(sent).x === publicKeyJwk.x, `read ${i + 1} carries the caller's public key`);
  ok(!!c.headers["x-aregoland-signature"], `read ${i + 1} is signed`);
}

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("space-nodes-pubkey: all green");
