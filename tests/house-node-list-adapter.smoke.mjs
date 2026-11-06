// 4017c — the house's node list and pairing a node run on the core (card 6
// part 10b): `space-nodes.ts` and `node-pairing.ts` are adapters. This drives
// the real adapters over the real core, with the server stubbed.
//
//   1 a claim is sent as a proposal and holds only while the node must confirm
//   2 a list is read, or null when it could not be — never „no node"
//   3 a name is trimmed and cut before it is signed; a blank one is never sent
//   4 a grant post holds for stale_grant; a sealed page packet says `site`
//   5 Code S: the node's own half opens it, another key's half is a mismatch
//   6 the paired node is the caller's own row, a removed one is skipped
//
// MUTANT (tests/mutants/tests/house-node-list-adapter.smoke.mjs.patch):
// the wait hands back the core's copy instead of the caller's row → ✗ 6.
//
// Lauf: npx tsx tests/house-node-list-adapter.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { origin: "https://app.test", href: "https://app.test/" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const sn = await import("../src/app/lib/space-nodes.ts");
const np = await import("../src/app/lib/node-pairing.ts");
const { nestKeyHalf } = await import("../src/app/lib/nest-pairing.ts");
const { encryptStringWithCode } = await import("../src/app/lib/short-code-crypto.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

let queue = [];
let sent = [];
globalThis.fetch = async (url, init) => {
  sent.push({ url: String(url), body: init?.body ?? null });
  const r = queue.shift();
  if (!r) throw new TypeError("Failed to fetch");
  return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
};
const serve = (...r) => { queue = r; sent = []; };

const me = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const ME = await deriveDeviceIdFromJwk(me.publicKeyJwk);
const signingKey = { keyType: "jwk", privateKeyJwk: me.privateKeyJwk };
const S = "space-smoke-list";

// 1
serve({ body: { ok: true, awaiting_confirm: true } });
const c1 = await sn.claimSpaceNode({ token: "tok", space_id: S, claimed_by: ME, signingKey, label: "Keller" });
const b1 = JSON.parse(sent[0].body);
ok(c1.ok === true && b1.propose === true && b1.label === "Keller" && typeof b1.signature === "string" && !("signingKey" in b1), "1 a claim is sent as a proposal and holds while the node must confirm", sent[0].body);
serve({ body: { ok: true } });
ok((await sn.claimSpaceNode({ token: "tok", space_id: S, claimed_by: ME, signingKey })).ok === false, "1 „bound\" without the node's confirmation is no claim");
// 2
serve({ body: { nodes: [{ id: "node-a", status: "active" }] } });
const l2 = await sn.readSpaceNodes(S, ME, signingKey, me.publicKeyJwk);
ok(Array.isArray(l2) && l2[0].id === "node-a", "2 a list is read");
serve({ status: 401, body: {} });
ok((await sn.readSpaceNodes(S, ME, signingKey, me.publicKeyJwk)) === null && (await sn.listSpaceNodes(S, ME, signingKey, me.publicKeyJwk)).length === 0, "2 an unread list is null (listSpaceNodes: empty)");
// 3
serve({ body: { label: "Dachboden" } });
const r3 = await sn.relabelSpaceNode("node-a", `  Dachboden${" ".repeat(3)}`, ME, signingKey);
ok(r3.ok && r3.label === "Dachboden" && JSON.parse(sent[0].body).label === "Dachboden", "3 a name is trimmed before it is signed and sent");
serve();
ok((await sn.relabelSpaceNode("node-a", " \n ", ME, signingKey)).ok === false && sent.length === 0, "3 a blank name is never sent");
// 4
serve({ status: 409, body: { error: "stale_grant" } });
ok((await sn.postNodeGrant({ space_id: S, node_id: "node-a", issued_at: 5, active: true }, ME, signingKey)) === true, "4 a grant post holds for stale_grant");
serve({ body: {} });
await sn.postSealedToNode(S, "node-a", "ZW5j", "sess", "site");
ok(JSON.parse(sent[0].body).kind === "site", "4 a sealed page packet says site");
// 5
const node = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const other = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const NODE_ID = await deriveDeviceIdFromJwk(node.publicKeyJwk);
const FIRST = "QW3RTY";
const half = await nestKeyHalf(node.publicKeyJwk, FIRST);
const rendezvous = async () => ({ body: {
  payload: Buffer.from(JSON.stringify({ v: "node1", deviceId: NODE_ID, publicKeyJwk: node.publicKeyJwk })).toString("base64"),
  sealed: await encryptStringWithCode(FIRST, JSON.stringify({ kind: "house-node", token: "tok-pair", node_kind: "traffic", name: "Keller" })),
} });
serve(await rendezvous());
const r5 = await np.redeemNodePairCode(`${FIRST.toLowerCase()}-${half}`);
ok(r5.kind === "ok" && r5.info.deviceId === NODE_ID && r5.info.token === "tok-pair" && r5.info.nodeKind === "traffic" && sent[0].url.endsWith(`/code/${FIRST}`), "5 the node's own half opens Code S", JSON.stringify(r5).slice(0, 160));
serve(await rendezvous());
ok((await np.redeemNodePairCode(`${FIRST}${await nestKeyHalf(other.publicKeyJwk, FIRST)}`)).kind === "mismatch", "5 another key's half is a mismatch");
// 6
const pk = JSON.stringify({ kty: "EC", crv: "P-256", x: node.publicKeyJwk.x, y: node.publicKeyJwk.y });
const list = [{ id: "node-gone", status: "revoked", public_key: pk }, { id: "node-real", status: "active", public_key: pk }];
const found = await np.waitForPairedNode(async () => list, node.publicKeyJwk, { timeoutMs: 5_000, everyMs: 0 });
ok(found === list[1], "6 the paired node is the caller's own row, the removed one skipped", JSON.stringify(found));
ok(np.nodeHasKey(list[1], node.publicKeyJwk) && !np.nodeHasKey(list[1], other.publicKeyJwk), "6 a row carries its key, not another");

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
