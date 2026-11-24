// 2957 — the founder hand-over CHAIN.
//
// THE FINDING. The house sync carried only the LATEST hand-over, and
// `resolveIncomingFounderId` takes it only when its old founder is the founder
// this device knows. A device that missed one hand-over (A→B) could therefore
// never follow a later one (B→C): it still knows A, the sync shows B→C, and
// the change is rejected for good.
//
// WHAT IS MEASURED (real account-key chains, a test approval key pair):
//   A. Device knows A, sync brings chain A→B→C (latest only B→C) → C.
//   B. Broken link (A→B, X→Y, B→C) → the walk stops at B.
//   C. Non-newer link (B→C older than A→B) → stops at B.
//   D. Forged signature on B→C → stops at B; forged on A→B → stays A.
//   E. No chain → the old behaviour (single hand-over from the local founder
//      works, a later one alone is rejected).
//   F. Floor: a link at or before the hand-over this device already holds is
//      history (replay of A→B after B→A does not retake the house).
//   G. Chain helper: dedup, order, cap.
//   H. First sync: a chain that verifies up to the trusted founder is returned
//      as the floor; one that does not is not.
//
// Runs as:  npx tsx tests/space-founder-chain.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.atob) globalThis.atob = (b) => Buffer.from(b, "base64").toString("binary");
if (!globalThis.btoa) globalThis.btoa = (b) => Buffer.from(b, "binary").toString("base64");

const { approvalCanonical } = await import("../src/app/lib/founder-transfer-approval.ts");
const {
  createFounderTransfer, resolveIncomingFounderId, appendFounderTransferChain,
  applyRosterRoles,
} = await import("../src/app/lib/space-role-signature.ts");
// The chain cap is the core's (`MAX_FOUNDER_TRANSFER_CHAIN`, roles.rs; 5202h).
const MAX_FOUNDER_TRANSFER_CHAIN = 32;
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

// ── Test approval key (has nothing to do with the real one) ──────────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
const KEYS = [{ kty: "EC", crv: "P-256", x: pub.x, y: pub.y }];

async function approve(t) {
  const data = {
    request_id: 1, space_id: t.space_id,
    old_founder_id: t.old_founder_id, new_founder_id: t.new_founder_id,
    approved_at: "2026-10-05T10:00:00.000Z",
  };
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey,
    new TextEncoder().encode(approvalCanonical(data)));
  return { ...t, approval: { v: 1, ...data, signature: Buffer.from(sig).toString("base64") } };
}

async function newIdentity() {
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(idPub);
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

async function actAs(id) {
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

const SPACE = "space-2957-chain";
const A = await newIdentity();
const B = await newIdentity();
const C = await newIdentity();
const X = await newIdentity();
const Y = await newIdentity();
const NOW = Date.parse("2026-10-05T12:00:00.000Z");

async function transfer(from, to, at) {
  await actAs(from);
  const t = await createFounderTransfer({ spaceId: SPACE, newFounderId: to.deviceId, now: at });
  if (!t) throw new Error("transfer-setup-failed");
  return approve(t);
}

const tAB = await transfer(A, B, NOW - 3000);
const tBC = await transfer(B, C, NOW - 2000);
const tXY = await transfer(X, Y, NOW - 2500);
const tBA = await transfer(B, A, NOW - 1000);

const resolve = (extra) => resolveIncomingFounderId({
  spaceId: SPACE, now: NOW, approvalKeys: KEYS, ...extra,
});

// ── A. Missed hand-over, chain carries it ────────────────────────────────────
console.log("── chain A→B→C ──");
{
  const r = await resolve({
    localFounderId: A.deviceId, incomingFounderId: C.deviceId,
    incomingTransfer: tBC, incomingChain: [tAB, tBC],
  });
  ok(r.founderId === C.deviceId && r.changed && r.via === "transfer", "A1 device knowing A follows A→B→C to C");
  ok(r.oldFounderId === A.deviceId, "A2 old founder is the local one (A)");
  ok(r.transfers?.length === 2 && r.transfers[1] === tBC, "A3 both links are returned to store (last = B→C)");
  ok(JSON.stringify(r.formerFounderIds) === JSON.stringify([A.deviceId, B.deviceId]), "A4 A and B are former founders");
  // The chain's order on the wire does not matter.
  const r2 = await resolve({
    localFounderId: A.deviceId, incomingFounderId: C.deviceId,
    incomingTransfer: tBC, incomingChain: [tBC, tAB],
  });
  ok(r2.founderId === C.deviceId, "A5 reversed wire order still reaches C");
  // Without the chain the same sync is rejected — that is the finding.
  const r3 = await resolve({ localFounderId: A.deviceId, incomingFounderId: C.deviceId, incomingTransfer: tBC });
  ok(r3.founderId === A.deviceId && !r3.changed && r3.via === "rejected", "A6 without the chain the device stays at A (finding)");
  // Roles: B, the founder in between, steps down to admin; a grant would rule.
  const members = [
    { deviceId: A.deviceId, role: "founder", roles: ["founder"] },
    { deviceId: B.deviceId, role: "guest", roles: ["guest"] },
    { deviceId: C.deviceId, role: "guest", roles: ["guest"] },
  ];
  const roles = applyRosterRoles(members, {
    founderId: C.deviceId, oldFounderId: A.deviceId, formerFounderIds: r.formerFounderIds,
    bestGrants: new Map(), localById: new Map(members.map((m) => [m.deviceId, m])),
  });
  const byId = Object.fromEntries(roles.map((m) => [m.deviceId, m.role]));
  ok(byId[C.deviceId] === "founder" && byId[A.deviceId] === "admin" && byId[B.deviceId] === "admin",
    "A7 roles: C founder, A and B admin");
}

// ── B. Broken link ──────────────────────────────────────────────────────────
console.log("\n── broken link ──");
{
  // X→Y sits between A→B and B→C in time and does not start at B.
  const r = await resolve({
    localFounderId: A.deviceId, incomingFounderId: C.deviceId,
    incomingTransfer: tBC, incomingChain: [tAB, tXY, tBC],
  });
  ok(r.founderId === B.deviceId && r.changed, "B1 the walk stops at B at the broken link");
  // Missing middle link: chain only B→C.
  const r2 = await resolve({
    localFounderId: A.deviceId, incomingFounderId: C.deviceId,
    incomingTransfer: tBC, incomingChain: [tBC],
  });
  ok(r2.founderId === A.deviceId && !r2.changed, "B2 without A→B there is no step from A");
}

// ── C. Non-newer link ───────────────────────────────────────────────────────
console.log("\n── non-newer link ──");
{
  const tBCold = await transfer(B, C, NOW - 4000); // older than A→B
  const r = await resolve({
    localFounderId: A.deviceId, incomingFounderId: C.deviceId,
    incomingTransfer: tBCold, incomingChain: [tAB, tBCold],
  });
  ok(r.founderId === B.deviceId, "C1 B→C older than A→B is not taken (stops at B)");
  const tBCsame = await transfer(B, C, NOW - 3000); // same stamp as A→B
  const r2 = await resolve({
    localFounderId: A.deviceId, incomingFounderId: C.deviceId,
    incomingTransfer: tBCsame, incomingChain: [tAB, tBCsame],
  });
  ok(r2.founderId === B.deviceId, "C2 B→C with the same stamp as A→B is not taken");
}

// ── D. Forged signature ─────────────────────────────────────────────────────
console.log("\n── forged signature ──");
{
  const forgedBC = { ...tBC, account_signature: tAB.account_signature };
  const r = await resolve({
    localFounderId: A.deviceId, incomingFounderId: C.deviceId,
    incomingTransfer: forgedBC, incomingChain: [tAB, forgedBC],
  });
  ok(r.founderId === B.deviceId, "D1 forged B→C: the walk stops at B");
  const forgedAB = { ...tAB, account_signature: tBC.account_signature };
  const r2 = await resolve({
    localFounderId: A.deviceId, incomingFounderId: C.deviceId,
    incomingTransfer: tBC, incomingChain: [forgedAB, tBC],
  });
  ok(r2.founderId === A.deviceId && !r2.changed, "D2 forged A→B: the device stays at A");
  // A link "signed" by somebody else for A's house: X builds A→X with its own keys.
  await actAs(X);
  const own = await createFounderTransfer({ spaceId: SPACE, newFounderId: X.deviceId, now: NOW - 1500 });
  const fakeAX = await approve({ ...own, old_founder_id: A.deviceId });
  const r3 = await resolve({
    localFounderId: A.deviceId, incomingFounderId: X.deviceId,
    incomingTransfer: fakeAX, incomingChain: [fakeAX],
  });
  ok(r3.founderId === A.deviceId && !r3.changed, "D3 a link not signed by A is not taken");
  // Without our approval a link does not count.
  const noApproval = { ...tAB, approval: undefined };
  const r4 = await resolve({
    localFounderId: A.deviceId, incomingFounderId: B.deviceId,
    incomingTransfer: noApproval, incomingChain: [noApproval],
  });
  ok(r4.founderId === A.deviceId, "D4 a link without our approval is not taken");
}

// ── E. No chain: old behaviour ──────────────────────────────────────────────
console.log("\n── no chain ──");
{
  const r = await resolve({ localFounderId: A.deviceId, incomingFounderId: B.deviceId, incomingTransfer: tAB });
  ok(r.founderId === B.deviceId && r.via === "transfer", "E1 single hand-over from the local founder still works");
  ok(r.transfers?.length === 1 && r.transfers[0] === tAB, "E2 and is returned to store");
  const r2 = await resolve({ localFounderId: A.deviceId, incomingFounderId: A.deviceId, incomingTransfer: tAB });
  ok(r2.founderId === A.deviceId && r2.via === "unchanged", "E3 unchanged founder stays unchanged");
  const r3 = await resolve({ localFounderId: A.deviceId, incomingFounderId: B.deviceId });
  ok(r3.founderId === A.deviceId && r3.via === "rejected", "E4 a change without hand-over is rejected");
  const r4 = await resolve({ localFounderId: undefined, incomingFounderId: B.deviceId });
  ok(r4.founderId === B.deviceId && r4.via === "first-sync" && !r4.transfers, "E5 first sync without chain: TOFU as before");
  const r5 = await resolve({ localFounderId: A.deviceId, incomingFounderId: B.deviceId, incomingTransfer: tAB, incomingChain: "junk" });
  ok(r5.founderId === B.deviceId, "E6 a malformed chain field changes nothing");
}

// ── F. Floor ────────────────────────────────────────────────────────────────
console.log("\n── floor ──");
{
  // Device followed A→B and B→A; B presents the old A→B again.
  const r = await resolve({
    localFounderId: A.deviceId, incomingFounderId: B.deviceId,
    incomingTransfer: tAB, incomingChain: [tAB], localTransfer: tBA,
  });
  ok(r.founderId === A.deviceId && !r.changed, "F1 replayed A→B after B→A (floor = local transfer) is rejected");
  const r2 = await resolve({
    localFounderId: A.deviceId, incomingFounderId: B.deviceId,
    incomingTransfer: tAB, incomingChain: [tAB], localChain: [tAB, tBA],
  });
  ok(r2.founderId === A.deviceId && !r2.changed, "F2 floor from the local chain works the same");
  // Device at B (followed A→B); chain A→B→C brings it to C, A→B is history.
  const r3 = await resolve({
    localFounderId: B.deviceId, incomingFounderId: C.deviceId,
    incomingTransfer: tBC, incomingChain: [tAB, tBC], localTransfer: tAB,
  });
  ok(r3.founderId === C.deviceId && r3.transfers?.length === 1, "F3 device at B takes only B→C");
}

// ── G. Chain helper ─────────────────────────────────────────────────────────
console.log("\n── appendFounderTransferChain ──");
{
  const c = appendFounderTransferChain([tBC, tAB, tAB], [tBC, null, undefined, { junk: 1 }], SPACE);
  ok(c.length === 2 && c[0] === tAB && c[1] === tBC, "G1 dedup + oldest first + junk dropped");
  ok(appendFounderTransferChain([{ ...tAB, space_id: "other" }], [], SPACE).length === 0, "G2 other house dropped");
  const many = [];
  for (let i = 0; i < MAX_FOUNDER_TRANSFER_CHAIN + 10; i++) {
    many.push({ ...tAB, transferred_at: i + 1, account_signature: `sig${i}` });
  }
  const capped = appendFounderTransferChain(many, [], SPACE);
  ok(capped.length === MAX_FOUNDER_TRANSFER_CHAIN && capped[capped.length - 1].transferred_at === MAX_FOUNDER_TRANSFER_CHAIN + 10,
    `G3 capped to the newest ${MAX_FOUNDER_TRANSFER_CHAIN}`);
}

// ── H. First sync ───────────────────────────────────────────────────────────
console.log("\n── first sync ──");
{
  const r = await resolve({
    localFounderId: undefined, incomingFounderId: C.deviceId,
    incomingTransfer: tBC, incomingChain: [tAB, tBC],
  });
  ok(r.founderId === C.deviceId && r.via === "first-sync" && r.transfers?.length === 2, "H1 verified chain up to the trusted founder is kept as floor");
  const r2 = await resolve({
    localFounderId: undefined, incomingFounderId: B.deviceId,
    incomingTransfer: tBC, incomingChain: [tAB, tBC],
  });
  ok(r2.founderId === B.deviceId && !r2.transfers, "H2 chain that does not end at the trusted founder is not kept");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
