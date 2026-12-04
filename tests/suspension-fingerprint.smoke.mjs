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
// And the recovery key, form v:2 (5356o):
//   7. the holder of the v:1 proof steps to the key; a suspension with the
//      key's fingerprint locks with the key's record, the typed words or the
//      QR text open it, the old fingerprint and the old proof no longer count
//   8. a new key is taken only when the old key signed it
//  10. the mark v:2 (5356aw) is part of the signed string
//   9. a new key without the old one (5356ah): waits 7 days, one at a time,
//      device signatures checked against the roster, a stop holds, the key
//      comes into force after this device's own 7 days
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
const { isDeviceLocked, clearDeviceLock, getDeviceLock } = await import("../src/app/auth/device-lock.ts");
const { newRecoveryKey, openRecoveryKey, signRecoverySuccessor } = await import("../src/app/lib/crypto/recovery-key.ts");
const {
  ACCOUNT_PROOF_PENDING_KEY, ACCOUNT_PROOF_PENDING_SEEN_KEY, getPendingRecord, makePendingKey, mayTakePending,
  pendingState, promotePendingKey, stopPendingKey, takePending, withdrawPendingKey,
} = await import("../src/app/auth/account-proof-pending.ts");
const { eudiProofFingerprint, generateSelfEudiProofValue } = await import("../src/app/auth/eudi-recovery.ts");
const {
  ACCOUNT_PROOF_FP_KEY, adoptOwnProof, getAccountProofRecord, mayReplaceAccountProof,
  takeIncomingAccountProof, suspensionFingerprintVerdict, adoptRecoveryKey,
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
async function signedFlag(fp, { v = 1, signV = v } = {}) {
  const issuedAt = new Date(Date.UTC(2026, 9, 7, 10, 0, n++)).toISOString();
  const signature = await signData(
    getSigningKey(asJwkIdentity(issuer)),
    `${target.deviceId}device-suspend${issuer.deviceId}${issuedAt}${fp}${signV === 2 ? "v2" : ""}`,
  );
  return { target_device_id: target.deviceId, issuer_device_id: issuer.deviceId, action: "suspend", issued_at: issuedAt, proof_fingerprint: fp, signature, ...(v === 1 ? {} : { proof_v: v }) };
}

// Each check is its own wire nudge: step the clock past the forced-check
// floor (2943 C12, 3 s) so a check is never folded into a trailing run.
const realNow = Date.now;
let clockSkew = 0;
Date.now = () => realNow() + clockSkew;

async function runCheck(fp, mark) {
  clockSkew += 4_000;
  clearDeviceLock();
  flag = await signedFlag(fp, mark);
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

// ── 7: the step from v:1 to the recovery key (5356o) ─────────────────────────
store.delete(ACCOUNT_PROOF_FP_KEY);
ok(await adoptOwnProof(accountProof, null) === "stored", "7. start: the v:1 proof is the account's");
const k1 = await newRecoveryKey();
ok(adoptRecoveryKey(k1, null, null) === "kept", "7. a key without the v:1 proof does not replace the v:1 record");
ok(adoptRecoveryKey(k1, null, proof()) === "kept", "7. …nor with another proof");
ok(adoptRecoveryKey(k1, null, accountProof) === "stored", "7. the holder of the v:1 proof steps to the key");
const v2 = getAccountProofRecord();
ok(v2.v === 2 && v2.fp === k1.fingerprint && v2.pub === k1.publicKey && typeof v2.v1 === "string", "7. the record holds the public half, its fingerprint and the v:1 reveal");
ok(!JSON.stringify(v2).includes(k1.words[0]) || k1.words[0].length < 4, "7. no word of the key in the record");
ok(await runCheck(k1.fingerprint) === true, "7. a suspension with the key's fingerprint locks");
const lock = getDeviceLock();
ok(lock?.kdf?.salt === k1.record.salt && lock?.proofFingerprint === k1.fingerprint, "7. the lock carries the key's record");
ok((await openRecoveryKey(k1.words.join(" "), lock.kdf)).fingerprint === lock.proofFingerprint, "7. the typed words open it");
ok((await openRecoveryKey(k1.qr, lock.kdf)).fingerprint === lock.proofFingerprint, "7. the QR text opens it");
const strange = await newRecoveryKey();
ok((await openRecoveryKey(strange.words.join(" "), lock.kdf)).fingerprint !== lock.proofFingerprint, "7. another key's words do not");
ok(await runCheck(accountFp) === false, "7. the old v:1 fingerprint no longer locks");
// 10 (5356aw): the mark v:2 is signed with the flag.
ok(await runCheck(k1.fingerprint, { v: 2 }) === true, "10. a flag marked v:2 and signed with the mark locks");
ok(await runCheck(k1.fingerprint, { v: 2, signV: 1 }) === false, "10. marked v:2 but signed without → refused");
ok(await runCheck(k1.fingerprint, { v: 1, signV: 2 }) === false, "10. signed with v:2 but sent unmarked → refused");
ok(await adoptOwnProof(accountProof, null) === "kept", "7. never back to the written-down proof");

// ── 8: renewal signed by the old key ─────────────────────────────────────────
const k2 = await newRecoveryKey();
ok(adoptRecoveryKey(k2, null, null) === "kept", "8. a new key without the old one's signature is kept aside");
const typedOld = k1.words.map((w) => w.slice(0, 4)).join("-");
const link = await signRecoverySuccessor(typedOld, v2.kdf, k2.fingerprint);
ok(link.fingerprint === k1.fingerprint, "8. the old key typed with 4 letters per word is the account's");
const foreign = await signRecoverySuccessor(strange.qr, strange.record, k2.fingerprint);
ok(adoptRecoveryKey(k2, { pub: foreign.pub, sig: foreign.sig }, null) === "kept", "8. a link by another key is refused");
ok(adoptRecoveryKey(k2, { pub: link.pub, sig: link.sig }, null) === "stored", "8. signed by the old key: stored");
const v2b = getAccountProofRecord();
ok(v2b.fp === k2.fingerprint && v2b.links.length === 1 && v2b.v1 === v2.v1, "8. the record continues the chain and keeps the v:1 reveal");
ok(await mayReplaceAccountProof(v2, v2b) === true, "8. a device on the old key takes it");
ok(await mayReplaceAccountProof(v2, { ...v2b, links: [{ pub: foreign.pub, sig: foreign.sig }] }) === false, "8. …but not with a forged link");
ok(await mayReplaceAccountProof(v2b, v2) === false, "8. never back to the old key");

// ── 9: a new key without the old one (5356ah) ───────────────────────────────
const DAY = 24 * 3600 * 1000;
const k3 = await newRecoveryKey();
ok(await makePendingKey(k3) === true, "9. a key without the old one is made pending");
let st = await pendingState();
ok(st.state === "waiting" && st.mine === true && st.fp === k3.fingerprint, "9. this device shows it waiting, as its own");
ok(st.state === "waiting" && Math.abs(st.until - (Date.now() + 7 * DAY)) < 60_000, "9. it waits 7 days");
ok(getAccountProofRecord().fp === k2.fingerprint, "9. the account record stays meanwhile");
ok(await makePendingKey(await newRecoveryKey()) === false, "9. one pending key at a time");
ok(await promotePendingKey() === false, "9. not in force before its 7 days");
ok(await withdrawPendingKey() === true && (await pendingState()).state === "none", "9. the maker takes it back");
// A record made by the other own device, with its real signature.
store.delete(ACCOUNT_PROOF_PENDING_KEY); store.delete(ACCOUNT_PROOF_PENDING_SEEN_KEY);
const k4 = await newRecoveryKey();
const base = getAccountProofRecord().fp;
const bySig = await signData(getSigningKey(asJwkIdentity(issuer)), `aregoland/recovery-pending/v1|${k4.fingerprint}|${base}`);
const fromIssuer = { v: 1, fp: k4.fingerprint, pub: k4.publicKey, kdf: k4.record, base, by: issuer.deviceId, sig: bySig };
ok(await mayTakePending({ ...fromIssuer, sig: bySig.slice(0, -4) + "AAAA" }) === false, "9. a broken device signature is refused");
const stranger = await newDevice();
const strangerSig = await signData(getSigningKey(asJwkIdentity(stranger)), `aregoland/recovery-pending/v1|${k4.fingerprint}|${base}`);
ok(await mayTakePending({ ...fromIssuer, by: stranger.deviceId, sig: strangerSig }) === false, "9. a device not of this account is refused");
ok(await takePending(fromIssuer) === true, "9. the other own device's pending key is taken");
st = await pendingState();
ok(st.state === "waiting" && st.mine === false, "9. shown as made elsewhere (warst du das?)");
ok(await stopPendingKey() === true && (await pendingState()).state === "stopped", "9. „Nein“ stops it");
const stopped = await getPendingRecord();
ok(typeof stopped.stop?.sig === "string" && stopped.stop.by === target.deviceId, "9. the stop carries this device's signature");
clockSkew += 8 * DAY;
ok(await promotePendingKey() === false, "9. a stopped key never comes into force");
ok(await makePendingKey(await newRecoveryKey()) === false, "9. no new pending key while the stop holds");
// Its own 7 days, then in force.
store.delete(ACCOUNT_PROOF_PENDING_KEY); store.delete(ACCOUNT_PROOF_PENDING_SEEN_KEY);
const k5 = await newRecoveryKey();
ok(await makePendingKey(k5) === true, "9. (fresh) pending again");
clockSkew += 7 * DAY - 60_000;
ok(await promotePendingKey() === false, "9. one minute before the 7 days: not yet");
clockSkew += 60_000;
ok(await promotePendingKey() === true, "9. after this device's 7 days it comes into force");
ok(getAccountProofRecord().fp === k5.fingerprint && getAccountProofRecord().links.length === 0, "9. the account record is the new key, without links");
ok((await pendingState()).state === "none", "9. nothing pending afterwards");

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log("\nAll checks passed.");
