// 4010z — the founder's apply of a member's continuation and the member's
// answer run on the core (card 6 6.141 part 3j): `space-member-continue.ts`
// keeps the one-copy guard, the answer, the reader list, sender keys, MLS and
// the binding. This drives the real adapter over the real core with real
// account keys.
//
//   1 the founder applies a valid statement: the entry moves to the new id with its role
//   2 sent again, it is only confirmed and the house stays as it is
//   3 the member takes the founder's confirmation: bound to the profile, re-keyed, nothing pending
//
// MUTANT (tests/mutants/tests/house-member-continue-apply-adapter.smoke.mjs.patch):
// the founder-device answer always says no → ✗ 1, ✗ 2 (nothing is applied).
//
// Lauf: npx tsx tests/house-member-continue-apply-adapter.smoke.mjs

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e?.type); return true; };
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/soft-blocks")) return { ok: true, status: 200, json: async () => ({ blocks: [], suggestion: {} }) };
  if (u.endsWith("/space-member-continue/verify")) return { ok: true, status: 200, json: async () => ({ ok: true }) };
  return { ok: false, status: 500, json: async () => ({}) };
};

await (await import("../src/app/lib/core/app-core.ts")).whenCards?.();
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const cert = await import("../src/app/lib/account-key-cert.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const cont = await import("../src/app/lib/space-member-continue.ts");

let failed = 0;
function ok(cond, msg, extra) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}${extra ? `\n   → ${extra}` : ""}`); }
}
const T0 = "2026-01-01T00:00:00.000Z";
async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const asPage = (k, name) => JSON.stringify({ deviceId: k.deviceId, displayName: name, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: T0, keyType: "jwk", isMainDevice: true });
const M = await makeKeys(), P = await makeKeys(), F = await makeKeys();
const houses = () => JSON.stringify([{ id: "space-S", name: "Sonnenweg", founderId: F.deviceId, members: [
  { deviceId: F.deviceId, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: T0 },
  { deviceId: M.deviceId, displayName: "Anna", role: "member", roles: ["member"], joinedAt: T0, points: 7 },
], removedMembers: [], channels: [], rooms: [] }]);
const spaceNow = () => JSON.parse(ls.get("aregoland_spaces"))[0];

// The member's device: sign and keep the statement.
ls.set("aregoland_identity", asPage(M, "Anna"));
ls.set("aregoland_eudi_hash", "hash-anna");
await accountKey.ensureAccountKey();
await cert.ensureAccountKeyCert({ allowTouch: true });
keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: "hash-anna", profileRoot: P.deviceId, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId], alId: "AL-PIA-0007", nickname: "Pia", avatar: null, createdAt: T0, hidden: false });
ls.set("aregoland_spaces", houses());
await cont.startSpaceContinuation("space-S", "profile-P");
const message = cont.pendingContinuationOf("space-S")?.message;
const member = new Map(ls);

// The founder's device.
ls.clear();
ls.set("aregoland_identity", asPage(F, "Fritz"));
ls.set("aregoland_eudi_hash", "hash-fritz");
await accountKey.ensureAccountKey();
await cert.ensureAccountKeyCert({ allowTouch: true });
ls.set("aregoland_spaces", houses());
const applied = message ? await cont.applyIncomingSpaceContinuation(message, M.deviceId) : "no statement";
const row = spaceNow().members.find((m) => m.deviceId === P.deviceId);
ok(applied === "applied" && row?.points === 7 && row.displayName === "Pia" && !spaceNow().members.some((m) => m.deviceId === M.deviceId),
  "1: the founder applies a valid statement: the entry moves to the new id", applied);
const after = ls.get("aregoland_spaces");
const again = message ? await cont.applyIncomingSpaceContinuation(message, M.deviceId) : "no statement";
ok(again === "confirmed-again" && ls.get("aregoland_spaces") === after, "2: sent again, it is only confirmed", again);

// The member's device takes the answer.
ls.clear();
for (const [k, v] of member) ls.set(k, v);
const taken = await cont.applyIncomingSpaceContinued({ kind: "space-member-continued", space_id: "space-S", old_id: M.deviceId, new_id: P.deviceId, at: message?.at, status: "done" }, F.deviceId);
ok(taken && registry.bindingFor("haus", "space-S")?.identityId === "profile-P" && haus.hausIdentity("space-S")?.deviceId === P.deviceId
  && spaceNow().members.some((m) => m.deviceId === P.deviceId) && !cont.pendingContinuationOf("space-S"),
  "3: the member takes the confirmation: bound to the profile, re-keyed, nothing pending");
void loadIdentity;

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
