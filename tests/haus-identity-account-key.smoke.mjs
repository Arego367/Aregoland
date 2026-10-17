// 3301 (H2b) — a Haus that knows this device under a profile sees the
// PROFILE's account-key chain in everything it signs: member id → the
// profile's device key → the profile's own account key → the signature. The
// main account key never stands there.
//
//   1. The account-key API acts as the id it is given: the profile's own key
//      and cert for its device id; the page's for the page's id and without one.
//   2. A Haus signature (role delegation) from the profile's Haus verifies
//      along the profile's chain and carries no main key; from an unbound Haus
//      it is the main chain, as before.
//   3. The member-device proof of the profile: its cluster read with the
//      profile's own token, its sibling listed with the sibling's cert, signed
//      by the profile's account key — it verifies for the profile's member id.
//   4. The identity's devices agree on one key: a younger sibling gets the
//      older key sealed to its key for the identity (only that device can open
//      it), a sibling on the same key leaves its cert, an older key that
//      arrives replaces a younger one, and a hidden identity says nothing.
//   5. A download grant to the profile's account opens with the profile's key.
//
// Runs as:  npx tsx tests/haus-identity-account-key.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

// /identity/list answers with the cluster of whoever's token asks.
const clusterCalls = [];
let profileCluster = [];
globalThis.fetch = async (url, init) => {
  if (String(url).endsWith("/identity/list")) {
    const token = init?.headers?.["x-session-token"] ?? null;
    clusterCalls.push(token);
    const rows = token === "token-P" ? profileCluster : [];
    return { ok: true, status: 200, json: async () => ({ linked_identities: rows }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, verifyData } = await import("../src/app/auth/crypto.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const ak = await import("../src/app/lib/identities/identity-account-key.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const cert = await import("../src/app/lib/account-key-cert.ts");
const { accountKeyFingerprint } = await import("../src/app/lib/account-key-lineage.ts");
const { encryptStringForRecipient, decryptStringFromSender } = await import("../src/app/lib/cross-owner-crypto.ts");
const { createRoleDelegation, verifyRoleDelegation } = await import("../src/app/lib/space-role-signature.ts");
const { buildOwnMemberDevices, verifyMemberDevices } = await import("../src/app/lib/space-member-devices.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const canon = (j) => JSON.stringify({ kty: j?.kty, crv: j?.crv, x: j?.x, y: j?.y });

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
async function makeAccountKey(createdAt) {
  const k = await makeKeys();
  return { publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt };
}
async function certBy(deviceKeys, accountPub) {
  const { signData } = await import("../src/app/auth/crypto.ts");
  return signData({ keyType: "jwk", privateKeyJwk: deviceKeys.privateKeyJwk }, cert.accountKeyCertPayload(accountPub));
}

// Setup: main identity K with its own account key and cert; a further identity
// P (profile-P) bound to the Haus space-P.
const K = await makeKeys();
localStorage.setItem("aregoland_identity", JSON.stringify({
  deviceId: K.deviceId, displayName: "Anna", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk,
  createdAt: "2026-10-15T00:00:00Z", keyType: "jwk", isMainDevice: true,
}));
localStorage.setItem("aregoland_eudi_hash", "hash-3301");
(await import("../src/app/auth/session-token.ts")).setSessionToken("token-main");
const mainAccount = await accountKey.ensureAccountKey();
const mainCert = await cert.ensureAccountKeyCert({ allowTouch: true });
ok(!!mainAccount && !!mainCert, "setup: the main account key is certified");

const P = await makeKeys();
keysStore.writeIdentityKeys({
  identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk,
  eudiHash: "hash-3301", profileRoot: P.deviceId, accountSecret: null,
});
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId], alId: null, nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
registry.bindIdentity("profile-P", "haus", "space-P");
haus.keepSessionTokenOf(P.deviceId, "token-P");

// 1.
ok(accountKey.getAccountPublicKeyJwk(P.deviceId) === null, "1: before it is made, the profile has no account key (no fallback to the main one)");
const pCert = await cert.ensureAccountKeyCert({ allowTouch: false }, P.deviceId);
const pPub = accountKey.getAccountPublicKeyJwk(P.deviceId);
ok(!!pCert && !!pPub, "1: the profile's account key is made and certified on first need");
ok(canon(pPub) !== canon(mainAccount.publicKeyJwk), "1: it is not the main account key");
ok(canon(accountKey.getAccountPublicKeyJwk()) === canon(mainAccount.publicKeyJwk)
  && canon(accountKey.getAccountPublicKeyJwk(K.deviceId)) === canon(mainAccount.publicKeyJwk),
  "1: without `as` and for the page's id it is the main key");
ok(cert.getAccountKeyCertSig(P.deviceId) === pCert && cert.getAccountKeyCertSig() === mainCert, "1: each id has its own cert");
ok(await cert.verifyAccountKeyCertificate({ deviceId: P.deviceId, identityPublicKeyJwk: P.publicKeyJwk, accountKeyJwk: pPub, accountKeyCert: pCert }),
  "1: the profile's device key certifies the profile's account key");
const sigP = await accountKey.signWithAccountKey("probe", P.deviceId);
ok(await verifyData(pPub, sigP, "probe") && !(await verifyData(mainAccount.publicKeyJwk, sigP, "probe")),
  "1: signing as the profile uses the profile's key");
ok(accountKey.getAccountKeyLineage(P.deviceId).length === 0, "1: a profile's key has no lineage");

// 2.
const delP = await createRoleDelegation({ spaceId: "space-P", delegateDeviceId: "AC-DELEGATE" });
ok(delP?.founder_id === P.deviceId, "2: the profile's Haus signs as the profile's member id");
ok(canon(delP?.founder_account_key_jwk) === canon(pPub), "2: it carries the profile's account key");
ok(canon(delP?.founder_account_key_jwk) !== canon(mainAccount.publicKeyJwk), "2: and not the main one");
ok(await verifyRoleDelegation(delP, { spaceId: "space-P", founderId: P.deviceId }), "2: it verifies along the profile's chain");
const delM = await createRoleDelegation({ spaceId: "space-M", delegateDeviceId: "AC-DELEGATE" });
ok(delM?.founder_id === K.deviceId && canon(delM?.founder_account_key_jwk) === canon(mainAccount.publicKeyJwk)
  && await verifyRoleDelegation(delM, { spaceId: "space-M", founderId: K.deviceId }),
  "2: an unbound Haus signs with the main chain, as before");

// 3. A sibling device S of the profile, on the same account key, left its cert.
const S = await makeKeys();
const sCert = await certBy(S, pPub);
const helloS = { kind: "hello", identityId: "profile-P", deviceId: S.deviceId, publicKeyJwk: S.publicKeyJwk,
  accountKeyJwk: pPub, createdAt: keysStore.readIdentityKeys("profile-P").accountKey.createdAt, cert: sCert, reply: true };
const sent = [];
ak.setIdentityAccountChannel({ broadcast: (p) => sent.push({ to: "*", p }), sendTo: (to, p) => sent.push({ to, p }) });
ok(await ak.takeIdentityAccountHello(helloS, "main-of-S") === "kept", "3: setup: the sibling's cert is kept");
profileCluster = [
  { device_id: P.deviceId, is_separated: true, profile_root: P.deviceId, created_at: "2026-10-15T00:00:00Z" },
  { device_id: S.deviceId, is_separated: true, profile_root: P.deviceId, created_at: "2026-10-15T01:00:00Z" },
];
const built = await buildOwnMemberDevices("space-P");
ok(clusterCalls.at(-1) === "token-P", "3: the cluster is read with the profile's own token");
ok(built.status === "proof", "3: a proof is built for the profile");
const proof = built.proof;
ok(proof && canon(proof.accountKeyJwk) === canon(pPub) && canon(proof.identityPublicKeyJwk) === canon(P.publicKeyJwk),
  "3: it carries the profile's keys");
ok(proof && proof.devices.length === 1 && proof.devices[0].deviceId === S.deviceId, "3: it lists the sibling, not the main devices");
ok(proof && await verifyMemberDevices("space-P", P.deviceId, proof), "3: it verifies for the profile's member id");
ok(!JSON.stringify(proof).includes(mainAccount.publicKeyJwk.x) && !JSON.stringify(proof).includes(K.deviceId),
  "3: nothing of the main identity stands in it");

// 4a. A younger sibling Y: it gets the older key, sealed to its key for the identity.
sent.length = 0;
const Y = await makeKeys();
const yAccount = await makeAccountKey("2099-01-01T00:00:00Z");
const helloY = { kind: "hello", identityId: "profile-P", deviceId: Y.deviceId, publicKeyJwk: Y.publicKeyJwk,
  accountKeyJwk: yAccount.publicKeyJwk, createdAt: yAccount.createdAt, cert: await certBy(Y, yAccount.publicKeyJwk) };
ok(await ak.takeIdentityAccountHello(helloY, "main-of-Y") === "gave", "4: a younger key is answered with the older one");
const gift = sent.find((m) => m.p.kind === "key")?.p;
ok(sent.find((m) => m.p.kind === "key")?.to === "main-of-Y" && gift?.deviceId === Y.deviceId, "4: sealed to exactly that device");
const opened = JSON.parse(await decryptStringFromSender(Y.privateKeyJwk, Y.deviceId, gift.sealed));
ok(canon(opened.publicKeyJwk) === canon(pPub) && !!opened.privateKeyJwk?.d, "4: Y opens it with its key: the identity's account key");
let otherOpens = true;
try { await decryptStringFromSender(K.privateKeyJwk, K.deviceId, gift.sealed); } catch { otherOpens = false; }
ok(!otherOpens, "4: a device that does not carry the identity cannot open it");
ok(sent.some((m) => m.p.kind === "hello" && m.p.reply === true && m.to === "main-of-Y"), "4: and Y hears our hello once");

// 4b. An older key arrives sealed to this device: it replaces the younger one.
sent.length = 0;
const older = await makeAccountKey("2020-01-01T00:00:00Z");
const sealedOlder = await encryptStringForRecipient(P.deviceId, P.publicKeyJwk, JSON.stringify(older));
ok(await ak.takeIdentityAccountKeyGift({ kind: "key", identityId: "profile-P", deviceId: P.deviceId, sealed: sealedOlder }),
  "4: an older key sealed to this device is taken");
ok(canon(accountKey.getAccountPublicKeyJwk(P.deviceId)) === canon(older.publicKeyJwk), "4: it is the profile's key now");
ok(cert.getAccountKeyCertSig(P.deviceId) !== pCert && !!cert.getAccountKeyCertSig(P.deviceId), "4: certified anew");
ok(ak.identitySiblingCerts("profile-P").length === 0, "4: the siblings' certs of the old key no longer count");
ok(sent.some((m) => m.to === "*" && m.p.kind === "hello" && canon(m.p.accountKeyJwk) === canon(older.publicKeyJwk)),
  "4: and the new state is announced");
const younger = await makeAccountKey("2030-01-01T00:00:00Z");
ok(!(await ak.takeIdentityAccountKeyGift({ kind: "key", identityId: "profile-P", deviceId: P.deviceId,
  sealed: await encryptStringForRecipient(P.deviceId, P.publicKeyJwk, JSON.stringify(younger)) })),
  "4: a younger key does not replace it");

// 4c. Hidden: says nothing, takes nothing.
registry.updateIdentity("profile-P", { hidden: true });
sent.length = 0;
ok(!(await ak.announceIdentityAccount("profile-P")) && sent.length === 0, "4: a hidden identity says nothing by itself");
ok(await ak.takeIdentityAccountHello(helloS, "main-of-S") === "ignored", "4: and takes no hello");
registry.updateIdentity("profile-P", { hidden: false });

// 5.
const fp = await accountKeyFingerprint(older.publicKeyJwk);
const found = await accountKey.findOwnAccountKeyByFingerprint(fp);
ok(canon(found?.publicKeyJwk) === canon(older.publicKeyJwk), "5: a grant to the profile's account finds the profile's key");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
