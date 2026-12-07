// 5524a (card 6.73) — the app's line to its house's node.
//
// The real node door (`daemon/house-line-server.js`, plain HTTP on a free
// port) and the real app line (`src/app/lib/house-line.ts`) with a real
// founder key, the real line-bound proof and the real core (grant, reconnect
// wait). The address is laid beside the house as `keepHouseLines` lays it
// (a `ws://` stand-in: the core takes only `wss://`, which needs a
// certificate — the signed address itself is proven in house-lines-keep).
//
//   1. a house with a granted node and an address: the line opens, proven
//   2. frames both ways: node → app reach `onHouseLineFrame`, app → node
//      reach the node's `onFrame` as this device
//   3. the node closes the line: the app dials again by itself
//   4. a node of ANOTHER house behind the address: the line is not used
//   5. a node that does not let this device in: `refused`, no knocking
//   6. the grant withdrawn: the line ends
//   7. no address: nothing is dialled
//   8. (5794b) the diagnosis (probe `connection`) names every step of the
//      line with house and node: open, refused with its reason, ended
//
// Run: `npx tsx tests/house-line-app.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const line = await import("../src/app/lib/house-line.ts");
const diag = await import("../src/app/lib/diagnostics.ts");
diag.setProbeEnabled("connection", true);
const { startHouseLineServer } = await import("../daemon/house-line-server.js");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await wait(25); }
  return fn();
}

// ── the founder's device ─────────────────────────────────────────────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-12-01T00:00:00Z", keyType: "jwk", keyMaterial: "software" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });

const SPACE = "space-5524-line";
const NODE = "node-AAAAAAAAAAAAAAAAAAAAAA";
const nodeKp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: { kty: "EC", crv: "P-256", x: nodeKp.publicKeyJwk.x, y: nodeKp.publicKeyJwk.y }, active: true });
ok(!!grant, "setup: the founder grants the node");
const setGrants = (grants) => localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, name: "Haus", channels: [], rooms: [], removedMembers: [], nodeGrants: grants,
  members: [{ deviceId: F.deviceId, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: "2026-12-01T00:00:00Z" }] }]));
setGrants([grant]);

// ── the node's door ──────────────────────────────────────────────────────────
const got = [];
let members = [{ deviceId: F.deviceId }];
async function door(spaceId, port = 0) {
  const d = startHouseLineServer({ port, host: "127.0.0.1", spaceId, nodeId: NODE,
    houseState: () => ({ members }), anchor: () => null,
    onFrame: (deviceId, msg) => { got.push({ deviceId, msg }); } });
  await new Promise((r) => d.server.once("listening", r));
  return { d, url: `ws://127.0.0.1:${d.server.address().port}` };
}
const lay = (url) => localStorage.setItem(`aregoland_house_lines_${SPACE}`, JSON.stringify(url ? [{ nodeId: NODE, url }] : []));
const stateOf = () => line.houseLineStates()[0]?.state ?? null;

console.log("1. the line opens, proven");
let { d, url } = await door(SPACE);
lay(url);
await line.reconcileHouseLines();
ok(await until(() => line.houseLineOpen(SPACE)), `1 open (${stateOf()})`);
ok(d.count().devices === 1 && d.devices()[0] === F.deviceId, "1 the node holds one line, for this device");

console.log("2. frames both ways");
const heard = [];
const off = line.onHouseLineFrame((spaceId, frame) => heard.push({ spaceId, frame }));
ok(d.sendTo(F.deviceId, { type: "probe", n: 1 }) === 1, "2 the node sends");
ok(await until(() => heard.length === 1), "2 the app hears it");
ok(heard[0]?.spaceId === SPACE && heard[0]?.frame?.n === 1, "2 named with its house");
ok(line.sendOnHouseLine(SPACE, { type: "probe-back", n: 2 }) === true, "2 the app sends");
ok(await until(() => got.some((g) => g.msg.type === "probe-back")), "2 the node hears it");
ok(got.find((g) => g.msg.type === "probe-back")?.deviceId === F.deviceId, "2 as this device");
ok(line.sendOnHouseLine("other-house", { type: "x" }) === false, "2 no line for another house: false (the caller keeps its server way)");
off();

console.log("3. the node closes, the app dials again");
const port = d.server.address().port;
await d.close();
ok(await until(() => !line.houseLineOpen(SPACE), 3000), "3 closed");
({ d, url } = await door(SPACE, port));
ok(await until(() => line.houseLineOpen(SPACE), 15000), `3 open again by itself, same address (${stateOf()})`);
await d.close();
({ d, url } = await door(SPACE));
lay(url);
await line.reconcileHouseLines();
ok(await until(() => line.houseLineOpen(SPACE)), "3 a new address: the line follows it");

console.log("4. another house's node behind the address");
await d.close();
const other = await door("space-somebody-else");
lay(other.url);
await line.reconcileHouseLines();
ok(await until(() => stateOf() === "refused"), `4 refused (${stateOf()})`);
ok(!line.houseLineOpen(SPACE) && line.sendOnHouseLine(SPACE, { type: "x" }) === false, "4 nothing goes over it");
await other.d.close();

console.log("5. the node does not let this device in");
members = [{ deviceId: "AC-0000-0000-0000" }];
({ d, url } = await door(SPACE));
lay(url);
await line.reconcileHouseLines();
ok(await until(() => stateOf() === "refused"), `5 refused (${stateOf()})`);
await wait(1500);
ok(d.count().devices === 0, "5 no line held, and no knocking again at once");
members = [{ deviceId: F.deviceId }];
await line.reconcileHouseLines(true); // the house changed: a refused line tries again
ok(await until(() => line.houseLineOpen(SPACE)), "5 a house change tries again: open");

console.log("6. the grant withdrawn");
setGrants([]);
await line.reconcileHouseLines();
ok(line.houseLineStates().length === 0, "6 the line ends");
ok(await until(() => d.count().devices === 0), "6 the node holds no line");

console.log("7. no address, nothing dialled");
setGrants([grant]);
lay(null);
await line.reconcileHouseLines();
ok(line.houseLineStates().length === 0, "7 no line without an address");

console.log("8. the diagnosis names each line's way");
const text = diag.getProbeText("connection", "Verbindung");
const who = line.houseLineDetail(SPACE, NODE);
ok(who.startsWith("house=") && who.includes(" node=") && !who.includes(SPACE) && !who.includes(NODE), `8 house and node, short (${who})`);
for (const [ev, why] of [["house-line:connecting", ""], ["house-line:proving", ""], ["house-line:open", ""], ["house-line:closed", ""], ["house-line:waiting", ""], ["house-line:refused", "wrong-house"], ["house-line:refused", "not_member"], ["house-line:ended", ""]]) {
  ok(text.split("\n").some((l) => l.includes(`${ev} `) && l.includes(why ? `${who} ${why}` : who)), `8 ${ev}${why ? ` (${why})` : ""} with house and node`);
}

line.stopHouseLines();
await d.close();
finish();
