// The account's proof fingerprint on every device (2941cq, decision B of 2941cj).
//
// A remote suspension carries the fingerprint of the proof that opens the
// target again. Since 2941cq the target keeps the account's fingerprint itself
// and refuses a suspension with another one — a confirmed device in the wrong
// hands could otherwise lock it for good with a made-up value.
//
// Driven through the REAL target path (`maybeCheckSuspension`: signed flag,
// roster check, lock) with real keys; only the server answer is a stub.
//   1. matching fingerprint → the device suspends
//   2. differing fingerprint → refused, the device stays open
//   3. no local fingerprint → accepted as before 2941cq
// And the record's replacement rule (`mayReplaceAccountProof`):
//   4. a renewal by the holder of the old proof replaces it, a made-up one does not
//   5. a device that slept through two renewals still takes the latest
//   6. a pairing anchor record is taken on a fresh device, not over a stored one
//
// Runs as:  npx tsx tests/suspension-fingerprint.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

let flag = null;
globalThis.fetch = async () => ({
  ok: true,
  status: 200,
  json: async () => ({ suspension: flag }),
});

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } =
  await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
const { maybeCheckSuspension } = await import("../src/app/auth/device-suspension.ts");
const { isDeviceLocked, clearDeviceLock } = await import("../src/app/auth/device-lock.ts");
const { eudiProofFingerprint, generateSelfEudiProofValue } = await import("../src/app/auth/eudi-recovery.ts");
const {
  ACCOUNT_PROOF_FP_KEY, adoptOwnProof, getAccountProofRecord, mayReplaceAccountProof,
  takeIncomingAccountProof, suspensionFingerprintVerdict,
} = await import("../src/app/auth/account-proof-fp.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const proof = () => ({ source: "self", value: generateSelfEudiProofValue() });

const target = await newDevice();
const issuer = await newDevice();
const asJwkIdentity = (d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk, keyType: "jwk", displayName: "x", createdAt: "2026-01-01T00:00:00.000Z" });
store.set("aregoland_identity", JSON.stringify(asJwkIdentity(target)));
store.set("aregoland_account_devices", JSON.stringify({
  [issuer.deviceId]: { deviceId: issuer.deviceId, publicKeyJwk: issuer.publicKeyJwk, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" },
}));

let n = 0;
/** A real, signed flag from `issuer`, carrying `fp`. */
async function signedFlag(fp) {
  const issuedAt = new Date(Date.UTC(2026, 9, 7, 10, 0, n++)).toISOString();
  const signature = await signData(
    getSigningKey(asJwkIdentity(issuer)),
    `${target.deviceId}device-suspend${issuer.deviceId}${issuedAt}${fp}`,
  );
  return { target_device_id: target.deviceId, issuer_device_id: issuer.deviceId, action: "suspend", issued_at: issuedAt, proof_fingerprint: fp, signature };
}

// Each check is its own wire nudge: step the clock past the forced-check
// floor (2943 C12, 3 s) so a check is never folded into a trailing run.
const realNow = Date.now;
let clockSkew = 0;
Date.now = () => realNow() + clockSkew;

async function runCheck(fp) {
  clockSkew += 4_000;
  clearDeviceLock();
  flag = await signedFlag(fp);
  await maybeCheckSuspension({ force: true });
  return isDeviceLocked();
}

const accountProof = proof();
const accountFp = await eudiProofFingerprint(accountProof);
const otherFp = await eudiProofFingerprint(proof());

// ── 3 first: no local fingerprint → as before ────────────────────────────────
ok(getAccountProofRecord() === null, "start: no fingerprint on the target");
ok(suspensionFingerprintVerdict(otherFp) === "missing", "verdict without a record is 'missing'");
ok(await runCheck(otherFp) === true, "3. no local fingerprint: a suspension is accepted as before");

// ── the target learns the account's fingerprint (pairing anchor) ──────────────
const issuerSide = new Map(store);
store.delete(ACCOUNT_PROOF_FP_KEY);
ok(await adoptOwnProof(accountProof, null) === "stored", "issuer side: own proof becomes the account record");
const anchorRecord = { ...getAccountProofRecord(), reveals: [] };
store.delete(ACCOUNT_PROOF_FP_KEY);
ok(await takeIncomingAccountProof(anchorRecord) === true, "6. a fresh device takes the record from the anchor");
ok(getAccountProofRecord()?.fp === accountFp, "the stored fingerprint is the account's");

// ── 1 and 2 ──────────────────────────────────────────────────────────────────
ok(await runCheck(accountFp) === true, "1. matching fingerprint: the device suspends");
ok(await runCheck(otherFp) === false, "2. differing fingerprint: refused, the device stays open");
clearDeviceLock();
void issuerSide;

// ── 6 counter-probe: an anchor does not overwrite a stored record ────────────
const forged = { v: 1, fp: otherFp, commit: "0".repeat(64), reveals: [] };
ok(await takeIncomingAccountProof(forged) === false, "6. an anchor record with another fingerprint does not replace a stored one");
ok(getAccountProofRecord()?.fp === accountFp, "…and the account's stays");

// ── 4: renewal by the holder of the old proof ────────────────────────────────
const stored = getAccountProofRecord();
const renewed = proof();
// The renewing device: held `accountProof`, now holds `renewed`.
ok(await adoptOwnProof(renewed, accountProof) === "stored", "4. renewal with the old proof in hand is stored");
const renewedRec = getAccountProofRecord();
ok(renewedRec.fp === await eudiProofFingerprint(renewed), "4. …with the new fingerprint");
ok(await mayReplaceAccountProof(stored, renewedRec) === true, "4. another device holding the old record takes the renewal");
ok(await mayReplaceAccountProof(stored, { ...renewedRec, reveals: [] }) === false, "4. the same record without the reveal is refused");
const madeUp = proof();
store.set(ACCOUNT_PROOF_FP_KEY, JSON.stringify(stored));
ok(await adoptOwnProof(madeUp, null) === "kept", "4. a different own proof without the old one does not replace the account's");
ok(await adoptOwnProof(madeUp, proof()) === "kept", "4. …nor with a wrong 'old' proof");
ok(getAccountProofRecord().fp === accountFp, "4. the account's fingerprint stays");

// ── 5: two renewals while a device slept ─────────────────────────────────────
store.set(ACCOUNT_PROOF_FP_KEY, JSON.stringify(stored));
await adoptOwnProof(renewed, accountProof);
const third = proof();
await adoptOwnProof(third, renewed);
const latest = getAccountProofRecord();
ok(latest.reveals.length === 2, "5. the record keeps both reveals");
ok(await mayReplaceAccountProof(stored, latest) === true, "5. a device still on the first record takes the latest");

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nAll checks passed.");
