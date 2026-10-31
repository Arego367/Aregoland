// 4010g — a circle group's founder binding runs on the core (card 6 6.141
// part 3h for card 11.35): `group-founder-binding.ts` is the adapter, the core
// decides. This drives the real adapter over the real core with real account
// keys.
//
//   1 the own bound group: the proof is built and its check hands back the
//     caller's own object
//   2 the founder's own list with the proof: accept, attested, heals, the
//     founder is the mirror's only owner
//   3 the same proof signed by a foreign account key for the same id: refused
//
// MUTANT (tests/mutants/tests/circle-founder-binding-adapter.smoke.mjs.patch):
// card 2's judgement always answers "other" → ✗ 1, ✗ 2 (no key fits the anchor).
//
// Lauf: npx tsx tests/circle-founder-binding-adapter.smoke.mjs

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
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const fb = await import("../src/app/lib/group-founder-binding.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, signData } = await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}

async function account() {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { publicKeyJwk, privateKeyJwk, createdAt: "2026-10-01T00:00:00.000Z" };
}
const FOUNDER = await account();
const FOREIGN = await account();
store.set("aregoland_account_key", JSON.stringify(FOUNDER));
store.set("aregoland_identity", JSON.stringify({ deviceId: "FOUNDER-PHONE", displayName: "Mama" }));

const MEMBERS = [
  { deviceId: "FOUNDER-PHONE", displayName: "Mama", role: "owner" },
  { deviceId: "LEA-PHONE", displayName: "Lea", role: "member" },
];
const GID = await fb.generateBoundGroupId();
const proof = GID ? await fb.buildGroupFounderProof({ groupId: GID, founderMemberId: "FOUNDER-PHONE", members: MEMBERS }) : null;
const checked = proof ? await fb.verifyGroupFounderProof(proof, GID) : null;
ok(!!proof && checked === proof, "1: the own bound group's proof is built and its check hands back the caller's own object",
  `id=${GID} proof=${!!proof} same=${checked === proof}`);

const verdict = proof ? await fb.evaluateGroupFounderBinding({ groupId: GID, members: MEMBERS, proof }) : { kind: "none" };
ok(verdict.kind === "accept" && verdict.attested && verdict.heals && verdict.ownerMemberId === "FOUNDER-PHONE"
  && fb.mirrorRoleFor(verdict, MEMBERS[0]) === "owner" && fb.mirrorRoleFor(verdict, MEMBERS[1]) === "member",
  "2: the founder's own list with the proof is accepted, attested, heals, and only the founder is owner", JSON.stringify(verdict.kind));

if (GID) {
  const core = { group_id: GID, founder_member_id: "FOUNDER-PHONE", members_digest: await fb.membersDigest(MEMBERS), issued_at: Date.now() };
  const forged = { v: 1, ...core, founder_account_key_jwk: FOREIGN.publicKeyJwk,
    account_signature: await signData({ keyType: "jwk", privateKeyJwk: FOREIGN.privateKeyJwk }, fb.groupFounderCanonical(core)) };
  ok(await fb.verifyGroupFounderProof(forged, GID) === null
    && (await fb.evaluateGroupFounderBinding({ groupId: GID, members: MEMBERS, proof: forged })).kind === "reject",
    "3: the same proof signed by a foreign account key is refused");
} else ok(false, "3: no bound id to forge against");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
