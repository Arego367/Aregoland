// 3534d — the Olm part of the own bundle (`LocalSignalBundle.olm`) and its
// check (`verifyPeerBundle`). The Olm side of signal-bundle-device-id.
//
// What it holds down:
//   1. The key manager publishes the Olm identity key and the current
//      fallback key, signed by the account (`olm.sig` over
//      `canonicalOlmBundleString`), beside the unchanged v1 fields: the v1
//      `accountSig` still verifies exactly as an older device checks it.
//   2. A restart reuses the cached bundle; a cached bundle WITHOUT the Olm part
//      (from before 3534d) is made again with it.
//   3. `verifyPeerBundle` refuses: a forged `olm.sig`, a swapped Olm identity
//      key, a swapped fallback key, an Olm part moved onto another bundle of the
//      same account, a broken Olm part. A bundle without one (an older device)
//      still passes.
//   4. A new device id over the same stores (2958in) carries the Olm part,
//      signed for the new id.
//   5. After a week the fallback key rotates with the signed pre-key; the
//      Olm identity key stays.
//
// Runs as:  npx tsx tests/olm-bundle.smoke.mjs
// Mutant:   tests/mutants/tests/olm-bundle.smoke.mjs.patch (the Olm signature is not checked)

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
ok(!!b?.olm && typeof b.olm.identityKey === "string" && typeof b.olm.fallbackKey === "string" && typeof b.olm.sig === "string",
  "1: the bundle carries an Olm part");
ok(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, b), "1: the bundle with its Olm part verifies");
const { accountSig, olm, ...v1 } = b;
ok(await verifyAnyIdentitySignature(acc.publicKeyJwk, accountSig, KM.canonicalBundleString(v1)),
  "1: the v1 accountSig verifies as an older device checks it (Olm part ignored)");
ok(await verifyAnyIdentitySignature(acc.publicKeyJwk, olm.sig, KM.canonicalOlmBundleString(v1, olm)),
  "1: olm.sig signs the Olm keys bound to device id, Signal key and registration id");
ok(row("aregoland-olm", "account", "account")?.pickle?.length > 0, "1: the Olm account lies in aregoland-olm");

// ── 2 ──
const again = await KM.initializeKeyManager(acc.deviceId, acc.signingKey);
ok(again.bundle.olm.sig === b.olm.sig && again.bundle.signedPreKeyId === b.signedPreKeyId, "2: a restart reuses the cached bundle");
const metaRow = row("aregoland-signal-meta", "meta", "keyManagerMeta");
delete metaRow.bundle.olm; // a bundle cached before 3534d
const upgraded = await KM.initializeKeyManager(acc.deviceId, acc.signingKey);
ok(upgraded.bundle.olm?.identityKey === b.olm.identityKey, "2: a cached bundle without the Olm part is made again with it (same Olm identity)");
ok(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, upgraded.bundle), "2: and verifies");

// ── 3 ──
const good = upgraded.bundle;
const variant = (f) => { const c = structuredClone(good); f(c); return c; };
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.olm.sig = good.accountSig; }))), "3: a forged olm.sig is refused");
const mallory = new (await import("../src/app/lib/olm/index.ts").then((m) => m.loadOlm())).OlmAccount();
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.olm.identityKey = mallory.curve25519Key(); }))),
  "3: a swapped Olm identity key is refused");
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.olm.fallbackKey = mallory.generateFallbackKey(); }))),
  "3: a swapped fallback key is refused");
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.olm = { identityKey: 1 }; }))), "3: a broken Olm part is refused");
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.olm = null; }))), "3: a null Olm part is refused");
// The same account's other identity (a profile): its Olm part moved onto this bundle.
const prof = await KM.initializeKeyManager(acc.deviceId, acc.signingKey, "profil");
ok(prof.bundle.olm.identityKey !== good.olm.identityKey, "3: setup — another identity of the account has its own Olm key");
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { c.olm = prof.bundle.olm; }))),
  "3: an Olm part moved onto another bundle of the same account is refused");
ok(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, variant((c) => { delete c.olm; })), "3: a bundle without an Olm part (older device) passes");
// A part signed by another account for this device id.
const foreign = variant((c) => { c.olm.sig = "x"; });
foreign.olm.sig = await signData(other.signingKey, KM.canonicalOlmBundleString(v1, good.olm));
ok(!(await verifyPeerBundle(acc.deviceId, acc.publicKeyJwk, foreign)), "3: an Olm part signed by another account is refused");

// ── 4 ──
const linked = await makeAccount();
const after = structuredClone(await KM.initializeKeyManager(linked.deviceId, linked.signingKey));
ok(after.bundle.deviceId === linked.deviceId && after.bundle.olm?.identityKey === good.olm.identityKey,
  "4: a new device id carries the same Olm identity");
ok(await verifyPeerBundle(linked.deviceId, linked.publicKeyJwk, after.bundle), "4: signed for the new id");
ok(!(await verifyPeerBundle(linked.deviceId, linked.publicKeyJwk, good)), "4: the old bundle fails for the new id");

// ── 5 ──
const meta = row("aregoland-signal-meta", "meta", "keyManagerMeta");
meta.signedPreKeyCreatedAt -= KM.SIGNED_PRE_KEY_ROTATION_MS + 1;
const acct = row("aregoland-olm", "account", "account");
acct.fallbackCreatedAt -= KM.SIGNED_PRE_KEY_ROTATION_MS + 1;
const week = await KM.initializeKeyManager(linked.deviceId, linked.signingKey);
ok(week.bundle.signedPreKeyId === after.bundle.signedPreKeyId + 1, "5: after a week the signed pre-key rotates");
ok(week.bundle.olm.fallbackKey !== after.bundle.olm.fallbackKey, "5: and the fallback key with it");
ok(week.bundle.olm.identityKey === after.bundle.olm.identityKey, "5: the Olm identity key stays");
ok(await verifyPeerBundle(linked.deviceId, linked.publicKeyJwk, week.bundle), "5: the rotated bundle verifies");

finish();
