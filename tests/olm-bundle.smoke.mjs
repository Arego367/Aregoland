// 3534d/3534g — the own bundle (`LocalSignalBundle`, v2) and its check
// (`verifyPeerBundle`). The Olm side of signal-bundle-device-id.
//
// What it holds down:
//   1. The key manager publishes a v2 bundle: device id, registration id, the
//      Olm identity key and the current fallback key, one account signature
//      (`accountSig` over `canonicalBundleString`) over all of it. No field of
//      the Signal port is in it any more (3534g).
//   2. A restart reuses the cached bundle; a cached v1 bundle (the Signal
//      port's) is not reused — a v2 one is made instead.
//   3. `verifyPeerBundle` refuses: a forged signature, a swapped Olm identity
//      key, a swapped fallback key, another registration id, a broken or
//      missing Olm part, a signature of another account, the same account's
//      other identity's Olm part moved onto this bundle, and a v1 bundle.
//   4. A new device id over the same stores (2958in) gets a bundle signed for
//      the new id; the old one fails for it.
//   5. After a week the fallback key rotates; the Olm identity key stays.
//
// Runs as:  npx tsx tests/olm-bundle.smoke.mjs
// Mutant:   tests/mutants/tests/olm-bundle.smoke.mjs.patch (the signature is not checked)

const env = await import("./olm-test-env.mjs");
const { ok, row, finish, makeAccount } = env;

const KM = await import("../src/app/lib/signal/key-manager.ts");
const { verifyPeerBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { verifyAnyIdentitySignature, signData } = await import("../src/app/auth/crypto.ts");

const acc = await makeAccount();
const other = await makeAccount();

// ── 1 ──
const first = await KM.initializeKeyManager(acc.deviceId, acc.signingKey);
// (the stand-in keeps rows by reference — work on a copy)
const b = structuredClone(first.bundle);
ok(b?.v === 2 && typeof b.olm?.identityKey === "string" && typeof b.olm?.fallbackKey === "string" && Number.isInteger(b.registrationId),
  "1: a v2 bundle with registration id and Olm keys");
ok(!("signalIdentityKey" in b) && !("signedPreKey" in b) && !("signedPreKeyId" in b) && !("signedPreKeySignature" in b) && !("sig" in b.olm),
  "1: no field of the Signal port, no second signature");
ok(b.registrationId === first.registrationId, "1: the registration id is the identity's");
const { accountSig, ...unsigned } = b;
ok(await verifyAnyIdentitySignature(acc.publicKeyJwk, accountSig, KM.canonicalBundleString(unsigned)), "1: accountSig signs every other field");
ok(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, b), "1: the bundle verifies");
ok(row("aregoland-olm", "account", "account")?.pickle?.length > 0, "1: the Olm account lies in aregoland-olm");

// ── 2 ──
const again = await KM.initializeKeyManager(acc.deviceId, acc.signingKey);
ok(again.bundle.accountSig === b.accountSig, "2: a restart reuses the cached bundle");
const metaRow = row("aregoland-signal-meta", "meta", "keyManagerMeta");
metaRow.bundle = { ...metaRow.bundle, v: 1 }; // a bundle cached by the Signal port
const remade = await KM.initializeKeyManager(acc.deviceId, acc.signingKey);
ok(remade.bundle.v === 2 && remade.bundle.olm.identityKey === b.olm.identityKey, "2: a cached v1 bundle is made again as v2 (same Olm identity)");
ok(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, remade.bundle), "2: and verifies");

// ── 3 ──
const good = structuredClone(remade.bundle);
const variant = (f) => { const c = structuredClone(good); f(c); return c; };
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.accountSig = good.accountSig.slice(0, -4) + "AAAA"; }))), "3: a forged signature is refused");
const mallory = new (await import("../src/app/lib/olm/index.ts").then((m) => m.loadOlm())).OlmAccount();
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.olm.identityKey = mallory.curve25519Key(); }))),
  "3: a swapped Olm identity key is refused");
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.olm.fallbackKey = mallory.generateFallbackKey(); }))),
  "3: a swapped fallback key is refused");
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.registrationId += 1; }))), "3: another registration id is refused");
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.olm = { identityKey: 1 }; }))), "3: a broken Olm part is refused");
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { delete c.olm; }))), "3: a bundle without Olm part is refused");
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.v = 1; }))), "3: a v1 bundle (the Signal port's) is refused");
// The same account's other identity (a profile): its Olm part moved onto this bundle.
const prof = await KM.initializeKeyManager(acc.deviceId, acc.signingKey, "profil");
ok(prof.bundle.olm.identityKey !== good.olm.identityKey, "3: setup — another identity of the account has its own Olm key");
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.olm = prof.bundle.olm; }))),
  "3: an Olm part moved onto another bundle of the same account is refused");
const foreign = variant(() => {});
foreign.accountSig = await signData(other.signingKey, KM.canonicalBundleString({ ...foreign, accountSig: undefined }));
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, foreign)), "3: a bundle signed by another account is refused");

// ── 4 ──
const linked = await makeAccount();
const after = structuredClone(await KM.initializeKeyManager(linked.deviceId, linked.signingKey));
ok(after.bundle.deviceId === linked.deviceId && after.bundle.olm?.identityKey === good.olm.identityKey,
  "4: a new device id carries the same Olm identity");
ok(await verifyPeerBundle(linked.deviceId, linked.publicKeyJwk, after.bundle), "4: signed for the new id");
ok(!(await verifyPeerBundle(linked.deviceId, linked.publicKeyJwk, good)), "4: the old bundle fails for the new id");

// ── 5 ──
const acct = row("aregoland-olm", "account", "account");
acct.fallbackCreatedAt -= KM.FALLBACK_KEY_ROTATION_MS + 1;
const week = await KM.initializeKeyManager(linked.deviceId, linked.signingKey);
ok(week.bundle.olm.fallbackKey !== after.bundle.olm.fallbackKey, "5: after a week the fallback key rotates");
ok(week.bundle.olm.identityKey === after.bundle.olm.identityKey, "5: the Olm identity key stays");
ok(await verifyPeerBundle(linked.deviceId, linked.publicKeyJwk, week.bundle), "5: the rotated bundle verifies");

finish();
