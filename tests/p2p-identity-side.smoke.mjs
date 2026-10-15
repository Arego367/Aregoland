// 3301 (H4b) — the P2P manager runs a connection as the own identity on its
// side of the pair room.
//
//   1. A room of the page's identity runs as the page (no own side); a room of
//      a further identity (a profile in a Haus) gets that identity's side: its
//      id, its nickname, its signed bundle.
//   2. The id handshake on the profile's connection introduces the PROFILE —
//      its id, its outward nickname (the page's privacy rule is not its), its
//      bundle, its MLS key packages — and nothing of the page.
//   3. The page's connection stays exactly the page's.
//   4. Peer and initiator are read from the identity on this side of the room.
//   5. A peer met under the profile is never filed as the page's contact.
//
// Driven on the real P2PManager with fake open channels.
//
// Runs as:  npx tsx tests/p2p-identity-side.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const ME = "AC-AAAA-1111-2222-3333-4444-5555";
const P = "AC-BBBB-1111-2222-3333-4444-6666";
const PEER = "AC-CCCC-1111-2222-3333-4444-7777";
const bundle = (deviceId) => ({ v: 1, deviceId, signalIdentityKey: `ik-${deviceId}`, registrationId: 1, signedPreKeyId: 1, signedPreKey: "spk", signedPreKeySignature: "sig", accountSig: "as" });

store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: { kty: "EC", x: "main" } }));
store.set("aregoland_local_signal_bundle", JSON.stringify(bundle(ME)));
store.set("aregoland_mls_handshake_pool", JSON.stringify(["kp-main"]));
const { writeIdentityKeys, IDENTITY_MLS_POOL_PREFIX } = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
writeIdentityKeys({ identityId: "profile-P", deviceId: P, publicKeyJwk: { kty: "EC", x: "profile" }, privateKeyJwk: { kty: "EC", d: "p" },
  eudiHash: "h", profileRoot: P, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P], alId: null, nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
store.set("aregoland_identity_signal_bundle_profile-P", JSON.stringify(bundle(P)));
store.set(IDENTITY_MLS_POOL_PREFIX + "profile-P", JSON.stringify(["kp-profile"]));
// The page shares „Persönliches" with nobody — the profile's nickname still goes.
const { savePrivacyVisibility, loadPrivacyVisibility } = await import("../src/app/lib/privacy-visibility.ts");
savePrivacyVisibility({ ...loadPrivacyVisibility(), personal: "nobody", personalCats: [] });

const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");
let failed = 0;
const ok = (label, cond) => { console.log((cond ? "✓ " : "✗ ") + label); if (!cond) failed++; };
const pair = (a, b) => [a, b].sort().join(":");

const m = new P2PManager();
m.encryptForRelay = async (_c, text) => text;
m.setSignalBundle(bundle(ME)); // as BackgroundPiece does for the page
async function introduce(roomId, side) {
  const sent = [];
  const c = {
    roomId, channel: { readyState: "open", send: (x) => sent.push(x) }, sessionKey: {}, signalSession: {},
    identityPayload: side ? side.payload : JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: { kty: "EC", x: "main" } }),
    ...(side ? { own: side.own } : {}),
  };
  await m.sendIdHandshake(c);
  return sent.map((x) => JSON.parse(x))[0] ?? null;
}

// 1.
const roomMain = pair(ME, PEER);
const roomP = pair(P, PEER);
ok("1: a room of the page runs as the page", m.ownSideFor(roomMain) === null);
const side = m.ownSideFor(roomP);
ok("1: a room of the profile gets the profile's side", side?.own?.deviceId === P && side?.own?.identityId === "profile-P");
ok("1: with the profile's id and nickname", JSON.parse(side?.payload ?? "{}").deviceId === P && JSON.parse(side?.payload ?? "{}").displayName === "Pia");
ok("1: and the profile's bundle", side?.own?.bundle?.deviceId === P);

// 2.
const idP = await introduce(roomP, side);
ok("2: the handshake introduces the profile", idP?.deviceId === P);
ok("2: with its outward nickname", idP?.displayName === "Pia" && idP?.nameWithheld === undefined);
ok("2: with its bundle", idP?.signalBundle?.deviceId === P);
ok("2: with its MLS key packages", JSON.stringify(idP?.mlsKeyPackages) === JSON.stringify(["kp-profile"]));
ok("2: and nothing of the page", !JSON.stringify(idP).includes(ME) && !JSON.stringify(idP).includes("kp-main") && !JSON.stringify(idP).includes("Aras"));

// 3.
const idMain = await introduce(roomMain, null);
ok("3: the page's connection introduces the page", idMain?.deviceId === ME && idMain?.signalBundle?.deviceId === ME);
ok("3: with the page's pool, and the page's privacy rule on its name", JSON.stringify(idMain?.mlsKeyPackages) === JSON.stringify(["kp-main"]) && idMain?.displayName === undefined);

// 4.
ok("4: the peer of the profile's room is the other side", m.peerForRoom(roomP) === PEER);
ok("4: the initiator is read from the profile's id", m.isPairInitiator(roomP) === (roomP.split(":")[0] === P));
ok("4: a room of neither own identity names no peer", m.peerForRoom(pair("AC-X", PEER)) === null);

// 5.
{
  const R = await import("./harness/source-reader.mjs");
  const HOOK = "src/app/hooks/use-p2p-handlers.ts";
  const handler = R.cut(HOOK, { callArg: "manager.onContactDiscovered" });
  ok("5 stage: the contact-discovered handler is cut out of the hook", !!handler.node);
  const log = [];
  const { loadIdentity } = await import("../src/app/auth/identity.ts");
  const { ownIdentityForRoom } = await import("../src/app/lib/identities/haus-identity.ts");
  const run = R.drive(handler.text, {
    loadIdentity, ownIdentityForRoom,
    saveContact: R.spy("saveContact", () => true, log),
    getContactStatus: R.spy("getContactStatus", () => undefined, log),
    loadContacts: () => [],
  }, { log, name: HOOK });
  run.value({ deviceId: PEER, displayName: "Peer", publicKeyJwk: { kty: "EC" } }, roomP);
  ok("5: a peer met under the profile is not filed as the page's contact",
    !log.some((e) => e.call && (e.name === "saveContact" || e.name === "getContactStatus")));
  log.length = 0;
  run.value({ deviceId: PEER, displayName: "Peer", publicKeyJwk: { kty: "EC" } }, roomMain);
  ok("5: counter-probe: a peer met under the page goes on into the contact path", log.some((e) => e.call && e.name === "getContactStatus"));
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
