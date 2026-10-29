// Smoke for the owner succession of a Circle group (2950n, card 11.41).
//
// Aras 2950n („b"): the owner who leaves while others stay hands the group
// over — to a member she picks, without a pick to the member who has been in
// it longest, adults first. The handover is a signed chain
// (`group-owner-handover.ts`) every member checks itself; the end of the chain
// becomes `owner` in the mirror, and with it the rights (take in, take out,
// rename, moderate).
//
// Holds:
//   (1) DEFAULT    — longest in (list order), known children last, a group of
//                    children still gets an owner.
//   (2) BOUND      — founder signs on the anchor route; a member adopts, the
//                    successor owns the group (`groupOwnership` via handover),
//                    a plain member does not.
//   (3) FORGERY    — a tampered link, a foreign account on the anchor route,
//                    a foreign certificate: nothing changes.
//   (4) SECOND HOP — the successor hands on (certificate route), the chain
//                    grows, the next one owns it.
//   (5) BOOTSTRAP  — a member who joins later learns the owner from the rider
//                    on the founder proof (`evaluateGroupFounderBinding`); a
//                    broken rider is dropped and stored nowhere; nothing heals.
//   (6) BINDING    — the chain survives a wire-driven meta rebuild and a proof
//                    without the rider; the founder's fresh list no longer
//                    rewrites the mirror.
//   (7) MODERATE   — a moment whose author named the former owner may be
//                    moderated by the current one; the ex-founder's anchor no
//                    longer moderates.
//   (8) OLD KIND   — chain checked from the owner the mirror names, stored in
//                    `ownerHandover`; a replay changes nothing.
//   (9) WIRING     — source anchors: the `left` branch adopts BEFORE the entry
//                    goes, App.tsx sends the chain on `left`, the profile opens
//                    the successor sheet for the owner.
//
// Runs as:  npx tsx tests/group-owner-succession.smoke.mjs

import { readFileSync } from "node:fs";

const worlds = {};
let cur = new Map();
const useWorld = (name) => { cur = worlds[name] ??= new Map(); };
useWorld("scratch");

globalThis.localStorage = {
  getItem: (k) => (cur.has(k) ? cur.get(k) : null),
  setItem: (k, v) => cur.set(k, String(v)),
  removeItem: (k) => cur.delete(k),
  clear: () => cur.clear(),
  key: (i) => Array.from(cur.keys())[i] ?? null,
  get length() { return cur.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }
if (typeof globalThis.addEventListener !== "function") globalThis.addEventListener = () => {};
if (typeof globalThis.removeEventListener !== "function") globalThis.removeEventListener = () => {};
if (typeof globalThis.dispatchEvent !== "function") globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

// Card 11: the moments' feed store runs in the core's cards module (4000b).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const groups = await import("../src/app/lib/menschen-group-members.ts");
const { loadGroupMembers, saveGroupMembers, loadGroupMeta, saveGroupMeta, healGroupMirror } = groups;
const binding = await import("../src/app/lib/group-founder-binding.ts");
const { generateBoundGroupId, buildGroupFounderProof, evaluateGroupFounderBinding, founderAnchorOf } = binding;
const ownership = await import("../src/app/lib/group-ownership.ts");
const { groupOwnership, buildOwnerHandover, adoptOwnerHandover, defaultSuccessor } = ownership;
const handover = await import("../src/app/lib/group-owner-handover.ts");
const { pickDefaultSuccessor, ownerHandoverCanonical } = handover;
const { mayModerateMoment, mayModerateGroup } = await import("../src/app/lib/moments.ts");
const { mayChangeGroupAreas } = await import("../src/app/lib/group-area-gate.ts");

// Register the group pot, so the writes below do not shout „not registered" on stderr.
groups.initGroupSync();

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const stage = (cond, msg) => { if (!cond) { console.error("STAGE BROKEN:", msg); process.exit(1); } };
const clone = (v) => JSON.parse(JSON.stringify(v));

// ── Stage ────────────────────────────────────────────────────────────────────
async function makeDevice(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { name, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const makeAccount = async () => exportKeyPairAsJWK(await generateIdentityKeyPair());
function installIdentity(device, account) {
  cur.set("aregoland_identity", JSON.stringify({
    deviceId: device.deviceId, publicKeyJwk: device.publicKeyJwk, privateKeyJwk: device.privateKeyJwk,
    keyType: "jwk", displayName: device.name, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  cur.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: account.publicKeyJwk, privateKeyJwk: account.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
  }));
}

const anna = await makeDevice("Anna");     // founder
const ben = await makeDevice("Ben");
const caro = await makeDevice("Caro");
const dora = await makeDevice("Dora");
const mallory = await makeDevice("Mallory");
const ACC = { anna: await makeAccount(), ben: await makeAccount(), caro: await makeAccount(), dora: await makeAccount(), mallory: await makeAccount() };
const DEV = { anna, ben, caro, dora, mallory };
for (const n of Object.keys(DEV)) { useWorld(n); installIdentity(DEV[n], ACC[n]); }

const LIST = [
  { deviceId: anna.deviceId, displayName: "Anna", role: "owner" },
  { deviceId: ben.deviceId, displayName: "Ben", role: "member" },
  { deviceId: caro.deviceId, displayName: "Caro", role: "member" },
  { deviceId: dora.deviceId, displayName: "Dora", role: "member" },
];
const ownerOf = (id) => loadGroupMembers(id).filter((m) => m.role === "owner").map((m) => m.deviceId);

// ── (1) DEFAULT ──────────────────────────────────────────────────────────────
{
  const leaving = (id) => id === "A";
  const rows = [{ deviceId: "A" }, { deviceId: "K1" }, { deviceId: "B" }, { deviceId: "C" }];
  ok(pickDefaultSuccessor(rows, { isLeaving: leaving, isKnownChild: () => false })?.deviceId === "K1",
    "(1) without children the first in the list (longest in) takes over");
  ok(pickDefaultSuccessor(rows, { isLeaving: leaving, isKnownChild: (id) => id === "K1" })?.deviceId === "B",
    "(1) a known child is passed over for the next adult");
  ok(pickDefaultSuccessor(rows.slice(0, 2), { isLeaving: leaving, isKnownChild: () => true })?.deviceId === "K1",
    "(1) only children left: one of them still becomes owner");
  ok(pickDefaultSuccessor([{ deviceId: "A" }], { isLeaving: leaving, isKnownChild: () => false }) === null,
    "(1) nobody left: no successor (the group ends as before)");
}

// ── (2) BOUND: founder hands over to Ben ─────────────────────────────────────
useWorld("anna");
const G = await generateBoundGroupId();
stage(typeof G === "string" && G.startsWith("group-g"), "bound id");
const founderProof = await buildGroupFounderProof({ groupId: G, founderMemberId: anna.deviceId, members: LIST });
stage(!!founderProof, "founder proof");
function seed(world, id, proof, list = LIST) {
  useWorld(world);
  saveGroupMeta({ id, name: "Kegelclub", createdAt: "2026-01-02T03:04:05.000Z", ...(proof ? { founderProof: clone(proof), founderProofAt: proof.issued_at } : {}) });
  saveGroupMembers(id, clone(list));
}
for (const w of ["anna", "ben", "caro", "dora", "mallory"]) seed(w, G, founderProof);

useWorld("anna");
ok(defaultSuccessor(G, anna.deviceId)?.deviceId === ben.deviceId, "(2) default successor of Anna's group is Ben (first after her)");
const chain1 = await buildOwnerHandover(G, anna.deviceId, ben.deviceId);
ok(Array.isArray(chain1) && chain1.length === 1 && !chain1[0].from_account_key_cert, "(2) founder signs one link on the anchor route");
ok(await buildOwnerHandover(G, anna.deviceId, anna.deviceId) === null, "(2) no handover to myself");
useWorld("dora");
ok(await buildOwnerHandover(G, dora.deviceId, ben.deviceId) === null, "(2) a plain member cannot sign a handover");

for (const w of ["ben", "caro", "dora"]) {
  useWorld(w);
  ok(await adoptOwnerHandover(G, clone(chain1)) === true, `(2) ${w} adopts the handover`);
  ok(JSON.stringify(ownerOf(G)) === JSON.stringify([ben.deviceId]), `(2) at ${w} Ben is the one owner`);
}
useWorld("ben");
const vBen = await groupOwnership(G, ben.deviceId);
ok(vBen.mine === true && vBen.via === "handover", "(2) Ben owns the bound group (via handover)");
ok(mayModerateGroup(G, ben.deviceId), "(2) Ben's moderation is accepted (owner in the mirror)");
useWorld("caro");
ok((await groupOwnership(G, caro.deviceId)).mine === false, "(2) Caro does not own it");
ok(!mayModerateGroup(G, anna.deviceId), "(2) Anna (left) no longer moderates");
// 3347p: the receiving gate of the group's areas (mirror `owner`) says what the
// „Gruppe verwalten" sheet says (`groupOwnership`, via the chain).
ok(mayChangeGroupAreas(G, ben.deviceId) && !mayChangeGroupAreas(G, anna.deviceId) && !mayChangeGroupAreas(G, caro.deviceId),
  "(2) the area gate follows the handover: Ben's switch is taken, Anna's and Caro's are not [3347p]");

// ── (2b) SUCCESSOR NOT IN MY ROSTER (2950x) ───────────────────────────────────
// A member whose copy of the roster does not hold Ben yet: before, everybody
// became `member` and the group had no owner. Now Ben goes in as owner.
{
  seed("late", G, founderProof, LIST.filter((m) => m.deviceId !== ben.deviceId));
  ok(await adoptOwnerHandover(G, clone(chain1)) === true, "(2b) a member without Ben in the roster adopts the handover");
  ok(JSON.stringify(ownerOf(G)) === JSON.stringify([ben.deviceId]), "(2b) Ben is added as the one owner — the group keeps an owner");
  ok(loadGroupMembers(G).filter((m) => m.role === "owner").length === 1 && loadGroupMembers(G).some((m) => m.deviceId === anna.deviceId && m.role === "member"),
    "(2b) nobody else is owner");
}

// ── (3) FORGERY ──────────────────────────────────────────────────────────────
useWorld("mallory");
{
  const tampered = clone(chain1); tampered[0].to_member_id = mallory.deviceId;
  ok(await adoptOwnerHandover(G, tampered) === false, "(3) a link with a changed successor does not check out");
  const core = { group_id: G, from_member_id: anna.deviceId, to_member_id: mallory.deviceId, issued_at: Date.now() };
  const sig = await signData({ privateKeyJwk: ACC.mallory.privateKeyJwk }, ownerHandoverCanonical(core));
  ok(await adoptOwnerHandover(G, [{ v: 1, ...core, account_key_jwk: ACC.mallory.publicKeyJwk, sig }]) === false,
    "(3) a foreign account cannot start a chain on the anchor route");
  const malCert = await ensureAccountKeyCert({ allowTouch: false });
  ok(await adoptOwnerHandover(G, [{ v: 1, ...core, account_key_jwk: ACC.mallory.publicKeyJwk,
    from_identity_public_key_jwk: mallory.publicKeyJwk, from_account_key_cert: malCert, sig }]) === false,
    "(3) her own device's certificate does not speak for the founder entry");
  ok(JSON.stringify(ownerOf(G)) === JSON.stringify([anna.deviceId]), "(3) nothing changed at Mallory's");
}

// ── (4) SECOND HOP: Ben hands on to Caro ────────────────────────────────────
useWorld("ben");
const chain2 = await buildOwnerHandover(G, ben.deviceId, caro.deviceId);
ok(Array.isArray(chain2) && chain2.length === 2 && !!chain2[1].from_account_key_cert, "(4) the successor signs on the certificate route, the chain grows");
for (const w of ["caro", "dora"]) {
  useWorld(w);
  ok(await adoptOwnerHandover(G, clone(chain2)) === true, `(4) ${w} adopts the second hop`);
  ok(JSON.stringify(ownerOf(G)) === JSON.stringify([caro.deviceId]), `(4) at ${w} Caro is the owner`);
}
useWorld("dora");
ok(await adoptOwnerHandover(G, clone(chain1)) === false, "(4) the shorter chain changes nothing any more");
ok(JSON.stringify(ownerOf(G)) === JSON.stringify([caro.deviceId]), "(4) …Caro stays owner");
// 2950x: a link whose certificate no longer checks out today (stands in for
// Ben's account key retired by a normal rotation) — the chain stored here
// still holds; a chain this device never held does not.
{
  const { verifyOwnerHandoverChain } = handover;
  const stale = clone(chain2); stale[1].from_account_key_cert = "AAAA";
  const ctx = { groupId: G, anchor: founderAnchorOf(G), root: anna.deviceId };
  ok(await verifyOwnerHandoverChain(stale, ctx) === null, "(4) a link whose certificate fails is refused when it is new here");
  ok(Array.isArray(await verifyOwnerHandoverChain(stale, { ...ctx, known: stale })), "(4) …but the same link stored here keeps the chain");
  const forged = clone(stale); forged[1].to_member_id = dora.deviceId;
  ok(await verifyOwnerHandoverChain(forged, { ...ctx, known: stale }) === null, "(4) …and a changed link with the stored signature still fails its signature");
}
// 2950ah: KEY SUBSTITUTION. A P-256 signature does not bind its key: for a
// stored link's (r,s) and ANY new sentence, a public key Q' can be computed
// under which exactly those bytes verify. The forger keeps the stored link's
// signature, points it at Mallory, brings Q', and appends one honest link of
// his own. A signature-only „known" check let that through; whole-link
// equality must refuse it.
{
  const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
  const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
  const A = P - 3n;
  const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
  const Gp = [0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n];
  const mod = (a, m) => ((a % m) + m) % m;
  const pow = (b, e, m) => { let r = 1n; b = mod(b, m); while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; };
  const inv = (a, m) => pow(a, m - 2n, m);
  const add = (p1, p2) => {
    if (!p1) return p2; if (!p2) return p1;
    if (p1[0] === p2[0] && mod(p1[1] + p2[1], P) === 0n) return null;
    const l = p1[0] === p2[0] && p1[1] === p2[1]
      ? mod(3n * p1[0] * p1[0] + A, P) * inv(2n * p1[1], P) % P
      : mod(p2[1] - p1[1], P) * inv(mod(p2[0] - p1[0], P), P) % P;
    const x = mod(l * l - p1[0] - p2[0], P);
    return [x, mod(l * (p1[0] - x) - p1[1], P)];
  };
  const mul = (k, pt) => { let r = null; let q = pt; k = mod(k, N); while (k > 0n) { if (k & 1n) r = add(r, q); q = add(q, q); k >>= 1n; } return r; };
  const big = (bytes) => BigInt("0x" + Buffer.from(bytes).toString("hex"));
  const b64u = (n) => Buffer.from(n.toString(16).padStart(64, "0"), "hex").toString("base64url");
  async function substituteKey(sigB64, sentence) {
    const raw = Buffer.from(sigB64, "base64");
    const r = big(raw.subarray(0, 32)), sv = big(raw.subarray(32, 64));
    const e = mod(big(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sentence)))), N);
    const y = pow(mod(r * r * r + A * r + B, P), (P + 1n) / 4n, P);
    const R = [r, y];
    const Q = mul(inv(r, N), add(mul(sv, R), mul(N - e, Gp)));
    return { kty: "EC", crv: "P-256", x: b64u(Q[0]), y: b64u(Q[1]) };
  }
  const { verifyData } = await import("../src/app/auth/crypto.ts");
  const forged = clone(chain2);
  forged[1].to_member_id = mallory.deviceId;
  forged[1].account_key_jwk = await substituteKey(chain2[1].sig, ownerHandoverCanonical(forged[1]));
  stage(await verifyData(forged[1].account_key_jwk, forged[1].sig, ownerHandoverCanonical(forged[1])), "the substituted key verifies the stored signature over the changed sentence");
  useWorld("mallory");
  const malCert = await ensureAccountKeyCert({ allowTouch: false });
  const core = { group_id: G, from_member_id: mallory.deviceId, to_member_id: dora.deviceId, issued_at: forged[1].issued_at + 1 };
  const tail = { v: 1, ...core, account_key_jwk: ACC.mallory.publicKeyJwk, from_identity_public_key_jwk: mallory.publicKeyJwk,
    from_account_key_cert: malCert, sig: await signData({ privateKeyJwk: ACC.mallory.privateKeyJwk }, ownerHandoverCanonical(core)) };
  const attack = [...forged, tail];
  const { verifyOwnerHandoverChain, chainExtends } = handover;
  ok(await verifyOwnerHandoverChain(attack, { groupId: G, anchor: founderAnchorOf(G), root: anna.deviceId, known: chain2 }) === null,
    "(4) a stored signature under a substituted key does not make a changed link „known“");
  ok(!chainExtends(attack, chain2), "(4) …and the rewritten prefix is not the stored chain");
  useWorld("dora");
  ok(await adoptOwnerHandover(G, clone(attack)) === false, "(4) a member cannot take the group by key substitution");
  ok(JSON.stringify(ownerOf(G)) === JSON.stringify([caro.deviceId]), "(4) …Caro stays owner");
}
{
  const forged = clone(chain2); forged[1].from_account_key_cert = chain2[1].from_account_key_cert.slice(0, -4) + "AAAA";
  useWorld("mallory");
  ok(await adoptOwnerHandover(G, forged) === false, "(4) a broken certificate on the second link does not check out");
}
useWorld("caro");
ok((await groupOwnership(G, caro.deviceId)).mine === true, "(4) Caro owns it now");
ok(mayChangeGroupAreas(G, caro.deviceId) && !mayChangeGroupAreas(G, ben.deviceId) && !mayChangeGroupAreas(G, anna.deviceId),
  "(4) after the second hop the area gate takes Caro's switch, not Ben's or Anna's [3347p]");
useWorld("ben");
ok((await groupOwnership(G, ben.deviceId)).mine === true, "(4) stage: before hop 2 reaches his own store, Ben's device still says his");
ok(await adoptOwnerHandover(G, clone(chain2)) === true && (await groupOwnership(G, ben.deviceId)).mine === false,
  "(4) once hop 2 is in, Ben no longer owns it");

// ── (5) BOOTSTRAP of a newcomer ─────────────────────────────────────────────
{
  const list = LIST.filter((m) => m.deviceId !== anna.deviceId && m.deviceId !== ben.deviceId);
  const v = await evaluateGroupFounderBinding({ groupId: G, members: list, proof: { ...clone(founderProof), owner_handover: clone(chain2) } });
  ok(v.kind === "accept" && v.ownerMemberId === caro.deviceId, "(5) a newcomer's mirror makes the end of the chain owner");
  ok(v.kind === "accept" && v.heals === false, "(5) nothing heals after a handover");
  ok(v.kind === "accept" && v.proof.owner_handover?.length === 2, "(5) the checked chain is kept on the proof");
  const broken = clone(chain2); broken[1].to_member_id = mallory.deviceId;
  const vb = await evaluateGroupFounderBinding({ groupId: G, members: LIST, proof: { ...clone(founderProof), owner_handover: broken } });
  ok(vb.kind === "accept" && vb.ownerMemberId === anna.deviceId && vb.proof.owner_handover === undefined,
    "(5) a broken rider is dropped (founder stays the answer, nothing stored)");
}

// ── (6) BINDING survives the meta writers; the founder's list no longer heals ─
useWorld("dora");
{
  const m = loadGroupMeta(G);
  saveGroupMeta({ id: G, name: "Umbenannt", createdAt: m.createdAt });   // the `meta_updated` shape
  ok(loadGroupMeta(G)?.founderProof?.owner_handover?.length === 2, "(6) a wire-driven rename keeps the chain");
  const { owner_handover: _drop, ...bare } = loadGroupMeta(G).founderProof;
  saveGroupMeta({ ...loadGroupMeta(G), founderProof: bare });
  ok(loadGroupMeta(G)?.founderProof?.owner_handover?.length === 2, "(6) a proof without the rider keeps the chain");
  // The ex-founder signs a fresh, attested list with herself as owner.
  useWorld("anna");
  const fresh = await buildGroupFounderProof({ groupId: G, founderMemberId: anna.deviceId, members: LIST, issuedAt: Date.now() + 1000 });
  useWorld("dora");
  const vf = await evaluateGroupFounderBinding({ groupId: G, members: LIST, proof: fresh, localProofAt: loadGroupMeta(G).founderProofAt });
  stage(vf.kind === "accept", "fresh founder proof accepted as a proof");
  healGroupMirror({ groupId: G, members: LIST, verdict: vf, me: { deviceId: dora.deviceId, displayName: "Dora" } });
  ok(JSON.stringify(ownerOf(G)) === JSON.stringify([caro.deviceId]), "(6) the ex-founder's fresh list does not rewrite the mirror");
  ok(loadGroupMeta(G)?.founderProof?.owner_handover?.length === 2, "(6) …and the chain stays stored");
}

// ── (7) MODERATE moments entrusted to a former owner ────────────────────────
useWorld("dora");
{
  const moment = { id: "m1", groupId: G, groupIdVetted: true, moderators: [anna.deviceId], authorDeviceId: dora.deviceId };
  ok(mayModerateMoment(moment, caro.deviceId), "(7) the current owner moderates a moment that named the founder");
  ok(!mayModerateMoment(moment, ben.deviceId), "(7) a former intermediate owner does not");
  ok(!mayModerateMoment(moment, anna.deviceId), "(7) the ex-founder does not");
}

// ── (8) OLD KIND ─────────────────────────────────────────────────────────────
const OLD = "group-" + "c".repeat(24);
for (const w of ["anna", "ben", "caro"]) seed(w, OLD, null);
useWorld("anna");
const old1 = await buildOwnerHandover(OLD, anna.deviceId, caro.deviceId);
ok(Array.isArray(old1) && old1.length === 1 && !!old1[0].from_account_key_cert, "(8) old kind: certificate route from the owner entry");
useWorld("ben");
ok(await adoptOwnerHandover(OLD, clone(old1)) === true, "(8) Ben adopts");
ok(JSON.stringify(ownerOf(OLD)) === JSON.stringify([caro.deviceId]), "(8) Caro is owner at Ben's");
ok(loadGroupMeta(OLD)?.ownerHandover?.length === 1, "(8) the chain is stored for the old kind");
ok(await adoptOwnerHandover(OLD, clone(old1)) === false, "(8) the same chain again changes nothing");
useWorld("caro");
ok(await adoptOwnerHandover(OLD, clone(old1)) === true && (await groupOwnership(OLD, caro.deviceId)).mine === true,
  "(8) Caro adopts and owns the old-kind group");
// Caro hands back to Anna; Ben follows. A replay of the first link then starts
// at the owner his mirror names again (Anna) — it must not roll the group back.
useWorld("caro");
const old2 = await buildOwnerHandover(OLD, caro.deviceId, anna.deviceId);
ok(Array.isArray(old2) && old2.length === 2, "(8) Caro hands back to Anna, the chain carries both links");
useWorld("ben");
ok(await adoptOwnerHandover(OLD, clone(old2)) === true, "(8) Ben adopts the hand-back");
ok(JSON.stringify(ownerOf(OLD)) === JSON.stringify([anna.deviceId]), "(8) Anna is owner again at Ben's");
ok(await adoptOwnerHandover(OLD, clone(old1)) === false, "(8) a replayed older chain is refused");
ok(JSON.stringify(ownerOf(OLD)) === JSON.stringify([anna.deviceId]), "(8) …and Anna stays owner (no rollback)");
useWorld("mallory");
seed("mallory", OLD, null);
{
  const core = { group_id: OLD, from_member_id: anna.deviceId, to_member_id: mallory.deviceId, issued_at: Date.now() };
  const malCert = await ensureAccountKeyCert({ allowTouch: false });
  const sig = await signData({ privateKeyJwk: ACC.mallory.privateKeyJwk }, ownerHandoverCanonical(core));
  ok(await adoptOwnerHandover(OLD, [{ v: 1, ...core, account_key_jwk: ACC.mallory.publicKeyJwk,
    from_identity_public_key_jwk: mallory.publicKeyJwk, from_account_key_cert: malCert, sig }]) === false,
    "(8) a handover not certified by the owner's device does not check out");
  ok(JSON.stringify(ownerOf(OLD)) === JSON.stringify([anna.deviceId]), "(8) …nothing changed");
}

// ── (9) WIRING (source anchors) ──────────────────────────────────────────────
{
  const src = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
  const handlers = src("../src/app/hooks/use-p2p-handlers.ts");
  const leftAt = handlers.indexOf("evt.action === 'left' && evt.memberDeviceId");
  const leftBranch = handlers.slice(leftAt, handlers.indexOf("evt.action === 'member_removed' && evt.memberDeviceId", leftAt));
  const adoptAt = leftBranch.indexOf("adoptOwnerHandover(evt.groupId, evt.ownerHandover)");
  ok(leftAt > 0 && adoptAt > 0 && adoptAt < leftBranch.indexOf("removeGroupMember(evt.groupId, leaving)"),
    "(9) the `left` branch adopts the chain BEFORE the leaving entry goes");
  const app = src("../src/app/App.tsx");
  ok(/isSelf && ownerHandover \? \{ ownerHandover \}/.test(app), "(9) App.tsx sends the chain on the owner's own `left`");
  ok(/buildOwnerHandover\(groupId, me\.deviceId, next\.deviceId\)/.test(app) && app.indexOf("defaultSuccessor(groupId, me.deviceId)") > 0,
    "(9) removing a group from the Kreis hands over to the default successor");
  const profile = src("../src/app/components/GroupProfileScreen.tsx");
  ok(/iAmOwner && !membershipEnded && successorCandidates\(groupId, myDeviceId\)\.length > 0\) setSuccessorOpen\(true\)/.test(profile),
    "(9) the owner's leave opens the successor sheet when others stay");
}

console.log(`group-owner-succession: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
