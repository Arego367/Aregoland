// 4010t — a house member's continuation statement runs on the core (card 6
// 6.141 part 3i): `space-member-continue.ts` is the adapter for the statement,
// its check, the re-key and the pending list. This drives the real adapter
// over the real core with real account keys.
//
//   1 the statement signed by both identities holds; a moved date does not
//   2 the start keeps it pending (no line to the founder here) and fires the change event
//   3 dismissing it removes it and fires the event again
//
// MUTANT (tests/mutants/tests/house-member-continue-adapter.smoke.mjs.patch):
// card 2's chain check always says yes → ✗ 1 (the moved date holds).
//
// Lauf: npx tsx tests/house-member-continue-adapter.smoke.mjs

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
  if (String(url).includes("/soft-blocks")) return { ok: true, status: 200, json: async () => ({ blocks: [], suggestion: {} }) };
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
const M = await makeKeys(), P = await makeKeys(), F = await makeKeys();
ls.set("aregoland_identity", JSON.stringify({ deviceId: M.deviceId, displayName: "Anna", publicKeyJwk: M.publicKeyJwk, privateKeyJwk: M.privateKeyJwk, createdAt: T0, keyType: "jwk", isMainDevice: true }));
ls.set("aregoland_eudi_hash", "hash-anna");
await accountKey.ensureAccountKey();
await cert.ensureAccountKeyCert({ allowTouch: true });
keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: "hash-anna", profileRoot: P.deviceId, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId], alId: "AL-PIA-0007", nickname: "Pia", avatar: null, createdAt: T0, hidden: false });
ls.set("aregoland_spaces", JSON.stringify([{ id: "space-S", name: "Sonnenweg", founderId: F.deviceId, members: [
  { deviceId: F.deviceId, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: T0 },
  { deviceId: M.deviceId, displayName: "Anna", role: "member", roles: ["member"], joinedAt: T0 },
] }]));

const stmt = await cont.buildContinueStatement({ spaceId: "space-S", from: loadIdentity(), to: haus.ownIdentityForDevice(P.deviceId) });
ok(!!stmt && await cont.verifyContinueStatement(stmt) && !(await cont.verifyContinueStatement({ ...stmt, at: stmt.at + 1 })),
  "1: the statement signed by both identities holds; a moved date does not", JSON.stringify(stmt?.next_name));

events.length = 0;
const started = await cont.startSpaceContinuation("space-S", "profile-P");
const pend = cont.pendingContinuationOf("space-S");
ok(started === "waiting" && pend?.message.next.device_id === P.deviceId && pend.toIdentityId === "profile-P" && events.includes(cont.SPACE_CONTINUE_CHANGED_EVENT),
  "2: the start keeps it pending and fires the change event", started);

events.length = 0;
cont.dismissContinuation("space-S");
ok(cont.pendingContinuationOf("space-S") === null && cont.listPendingContinuations().length === 0 && events.includes(cont.SPACE_CONTINUE_CHANGED_EVENT),
  "3: dismissing it removes it and fires the event");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
