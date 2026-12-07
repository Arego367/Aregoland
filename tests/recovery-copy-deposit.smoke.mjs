// The sealed recovery copy deposited by the app (5356ax).
//
// Driven through the REAL deposit path (`depositRecoveryCopyIfStale`: content,
// seal with the record's public half, tag, signed POST) with real keys and the
// real core; only the server answer is a stub that keeps what was sent.
//   1. no record v:2 → nothing deposited
//   2. with a recovery key: one POST; the blob is 16478 bytes (form 2, 5931d),
//      opens with the 7 words to {v:2, account_secret, nest, profile:"main",
//      guardian_ids, account_recovery_jwk, identities} (content 2, 5931e: the
//      separated profile with its cluster and recovery key); the signature
//      covers id, hash, tag, the blob's hash and the time
//   3. nothing changed → no second POST
//   4. other Nest addresses → sealed again, the new addresses inside, same tag
//   5. a rotated account secret → sealed again with it
//   6. a new key → sealed to the new key; the old words no longer open it
//   7. a refused write leaves the memo, so the next try deposits again
//   8. a separated profile active (its own keys under the same names) → its
//      own copy: tag over its key, content `profile` = its id and only its own
//      profile entry, no guardians, no account key; opens with its words; a new key of the profile → a new tag that replaces the old one
//   9. „Rettung entfernen" (5356bu): signed drop of the main tag; quiet
//      deposits then stay off (no post), the page's forced ask hears „off",
//      a new key does not slip past it; „Rettung hinterlegen" (resume) deposits
//
// Runs as:  npx tsx tests/recovery-copy-deposit.smoke.mjs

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

const posts = [];
const drops = [];
const off = new Set(); // the stub server's „removed" tags (5356bu)
let answerOk = true;
globalThis.fetch = async (url, init) => {
  const b = JSON.parse(init.body);
  if (String(url) === "/identity/recovery-copy/drop") {
    drops.push(b); off.add(b.tag);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  }
  if (String(url) === "/identity/recovery-copy") {
    posts.push(b);
    if ((off.has(b.tag) || off.has(b.replaces)) && b.resume !== true) return { ok: false, status: 409, json: async () => ({ error: "copy_off" }) };
    if (b.resume === true) { off.delete(b.tag); off.delete(b.replaces); }
  }
  return { ok: answerOk, status: answerOk ? 200 : 403, json: async () => ({}) };
};

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, verifyAnyIdentitySignature } =
  await import("../src/app/auth/crypto.ts");
const { EUDI_HASH_KEY } = await import("../src/app/auth/identity.ts");
const { setAccountSecret } = await import("../src/app/auth/account-secret.ts");
const { ACCOUNT_PROOF_FP_KEY } = await import("../src/app/auth/account-proof-fp.ts");
const { newRecoveryKey, openRecoveryCopy } = await import("../src/app/lib/crypto/recovery-key.ts");
const { depositRecoveryCopyIfStale, dropRecoveryCopy, mainCopyTag, profileCopyTag, readRecoveryCopyContent } = await import("../src/app/auth/recovery-copy-deposit.ts");
const { writeIdentityKeys } = await import("../src/app/lib/identities/keys.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const pair = await generateIdentityKeyPair();
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
store.set("aregoland_identity", JSON.stringify({ deviceId, publicKeyJwk, privateKeyJwk, keyType: "jwk", displayName: "x", createdAt: "2026-01-01T00:00:00.000Z" }));
const HASH = "e".repeat(64);
store.set(EUDI_HASH_KEY, HASH);
setAccountSecret("secret-one-" + "a".repeat(32));
store.set("aregoland_nest_endpoints", JSON.stringify([{ url: "https://nest.example:8765", deviceId: "nest1" }]));
// 5931e: this device's account recovery key (5713) and one separated profile with its recovery key.
const ecJwk = async () => crypto.subtle.exportKey("jwk", (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])).privateKey);
const accountJwk = await ecJwk();
store.set("aregoland_account_recovery_key", JSON.stringify({ jwk: accountJwk, registered: "" }));
const profJwk = await ecJwk();
const profPair = await exportKeyPairAsJWK(await generateIdentityKeyPair());
ok(writeIdentityKeys({ identityId: "separated-profile-1", deviceId: "dev-prof-1", publicKeyJwk: profPair.publicKeyJwk, privateKeyJwk: profPair.privateKeyJwk,
  eudiHash: "e".repeat(64), profileRoot: "root-prof-1", accountSecret: "secret-prof-" + "d".repeat(32), recoveryPrivateJwk: profJwk }), "setup: a separated profile's keys");

const recordOf = (k) => JSON.stringify({ v: 2, fp: k.fingerprint, pub: k.publicKey, kdf: k.record, links: [] });
const raw = (b64) => Buffer.from(b64, "base64url");
const sha = async (bytes) => Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");

// ── 1 ──
ok(await depositRecoveryCopyIfStale() === "nothing" && posts.length === 0, "1. no record v:2: nothing deposited");

// ── 2 ──
const k1 = await newRecoveryKey();
store.set(ACCOUNT_PROOF_FP_KEY, recordOf(k1));
ok(await depositRecoveryCopyIfStale() === "deposited" && posts.length === 1, "2. with a recovery key: one deposit");
const p1 = posts[0];
ok(raw(p1.blob).length === 16478 && raw(p1.blob)[0] === 2, "2. the blob is 16478 bytes, form 2");
const t1 = await openRecoveryCopy(k1.words.join(" "), k1.record, p1.blob);
const c1 = JSON.parse(t1);
ok(c1.v === 2 && c1.account_secret === "secret-one-" + "a".repeat(32) && c1.profile === "main"
  && JSON.stringify(c1.nest) === JSON.stringify(["https://nest.example:8765"]), "2. it opens with the words to secret, Nest address, main");
ok(Array.isArray(c1.guardian_ids) && c1.guardian_ids.length === 0, "2. guardians listed (none: no child account)");
ok(c1.account_recovery_jwk?.d === accountJwk.d && c1.account_recovery_jwk.x === accountJwk.x && !("key_ops" in c1.account_recovery_jwk), "2. this device's account recovery key, cut to what signs");
ok(c1.identities?.length === 1 && c1.identities[0].id === "separated-profile-1" && c1.identities[0].profile_root === "root-prof-1"
  && c1.identities[0].account_secret.startsWith("secret-prof-") && c1.identities[0].recovery_jwk.d === profJwk.d, "2. the separated profile with cluster, secret and recovery key");
const read1 = await readRecoveryCopyContent(t1);
ok(read1?.v === 2 && read1.identities?.[0]?.id === "separated-profile-1" && read1.account_recovery_jwk?.d === accountJwk.d, "2. the opened copy reads back");
ok(await readRecoveryCopyContent('{"v":1,"account_secret":"s","nest":[],"profile":"main"}').then((r) => r?.v === 2 && r.guardian_ids.length === 0), "2. a content-1 copy still reads");
ok(await readRecoveryCopyContent("{}") === null, "2. a foreign content reads as nothing");
ok(p1.tag === await mainCopyTag(HASH) && /^[A-Za-z0-9_-]{16,64}$/.test(p1.tag) && !p1.tag.includes(HASH.slice(0, 16)), "2. the tag is the main copy's, opaque");
ok(await verifyAnyIdentitySignature(publicKeyJwk, p1.signature, deviceId + "recovery_copy" + HASH + p1.tag + await sha(raw(p1.blob)) + p1.timestamp),
  "2. the signature covers id, hash, tag, the blob's hash and the time");

// ── 3 ──
ok(await depositRecoveryCopyIfStale() === "current" && posts.length === 1, "3. nothing changed: no second deposit");

// ── 4 ──
store.set("aregoland_nest_endpoints", JSON.stringify([{ url: "https://nest.example:8765", deviceId: "nest1" }, { url: "https://b.example:8765", deviceId: "nest2" }]));
ok(await depositRecoveryCopyIfStale() === "deposited" && posts.length === 2, "4. other Nest addresses: sealed again");
const c2 = JSON.parse(await openRecoveryCopy(k1.qr, k1.record, posts[1].blob));
ok(c2.nest.length === 2 && posts[1].tag === p1.tag, "4. the new addresses inside, the same tag");

// ── 5 ──
setAccountSecret("secret-two-" + "b".repeat(32));
ok(await depositRecoveryCopyIfStale() === "deposited" && posts.length === 3, "5. a rotated secret: sealed again");
ok(JSON.parse(await openRecoveryCopy(k1.words.join(" "), k1.record, posts[2].blob)).account_secret.startsWith("secret-two-"), "5. with the new secret");

// ── 6 ──
const k2 = await newRecoveryKey();
store.set(ACCOUNT_PROOF_FP_KEY, recordOf(k2));
ok(await depositRecoveryCopyIfStale() === "deposited" && posts.length === 4, "6. a new key: sealed again");
ok(JSON.parse(await openRecoveryCopy(k2.words.join(" "), k2.record, posts[3].blob)).account_secret.startsWith("secret-two-"), "6. the new words open it");
let oldOpens = true;
try { await openRecoveryCopy(k1.words.join(" "), k1.record, posts[3].blob); } catch { oldOpens = false; }
ok(!oldOpens, "6. the old words no longer do");

// ── 7 ──
answerOk = false;
store.set("aregoland_nest_endpoints", JSON.stringify([{ url: "https://c.example:8765", deviceId: "nest3" }]));
ok(await depositRecoveryCopyIfStale() === "failed" && posts.length === 5, "7. a refused write: failed");
answerOk = true;
ok(await depositRecoveryCopyIfStale() === "deposited" && posts.length === 6, "7. the next try deposits again");

// ── 8 ── the profile switch swaps every aregoland_* key: own record, secret, Nest, memo
store.set("aregoland_active_profile_id", "separated-profile-1");
store.set("aregoland_profiles", JSON.stringify([{ id: "separated-profile-1", isSeparated: true }]));
store.delete("aregoland_recovery_copy_deposited");
setAccountSecret("secret-prof-" + "d".repeat(32));
store.set("aregoland_nest_endpoints", JSON.stringify([{ url: "https://d.example:8765", deviceId: "nest4" }]));
const kp = await newRecoveryKey();
store.set(ACCOUNT_PROOF_FP_KEY, recordOf(kp));
ok(await depositRecoveryCopyIfStale() === "deposited" && posts.length === 7, "8. a separated profile: its own copy");
const p8 = posts[6];
ok(p8.tag === await profileCopyTag(kp.publicKey) && p8.tag !== await mainCopyTag(HASH) && !p8.replaces, "8. under a tag over its own key, not the main one");
const c8 = JSON.parse(await openRecoveryCopy(kp.words.join(" "), kp.record, p8.blob));
ok(c8.profile === "separated-profile-1" && c8.account_secret.startsWith("secret-prof-") && c8.nest[0] === "https://d.example:8765", "8. it opens with the profile's words to its secret, Nest, id");
ok(c8.identities?.length === 1 && c8.identities[0].id === "separated-profile-1" && c8.identities[0].recovery_jwk.d === profJwk.d
  && !("guardian_ids" in c8) && !("account_recovery_jwk" in c8), "8. only its own profile entry, none of the account's parts");
ok(await depositRecoveryCopyIfStale() === "current" && posts.length === 7, "8. nothing changed: no second deposit");
const kp2 = await newRecoveryKey();
store.set(ACCOUNT_PROOF_FP_KEY, recordOf(kp2));
ok(await depositRecoveryCopyIfStale() === "deposited" && posts.length === 8, "8. a new key of the profile: sealed again");
ok(posts[7].tag === await profileCopyTag(kp2.publicKey) && posts[7].replaces === p8.tag, "8. a new tag that replaces the old one");
store.delete("aregoland_active_profile_id");

// ── 9 ── back on the main profile
const pagesBefore = posts.length;
ok(await depositRecoveryCopyIfStale() === "deposited", "9. main again: deposited");
const mainTag = await mainCopyTag(HASH);
ok(await dropRecoveryCopy() === true && drops.length === 1 && drops[0].tag === mainTag, "9. „Entfernen\": the main tag is dropped");
ok(await verifyAnyIdentitySignature(publicKeyJwk, drops[0].signature, deviceId + "recovery_copy_drop" + HASH + mainTag + drops[0].timestamp), "9. signed over id, hash, tag and time");
const n9 = posts.length;
ok(await depositRecoveryCopyIfStale() === "off" && posts.length === n9, "9. a quiet deposit then stays off, without a post");
ok(await depositRecoveryCopyIfStale({ force: true }) === "off" && posts.length === n9 + 1, "9. the page's forced ask hears „off\"");
setAccountSecret("secret-three-" + "e".repeat(32));
ok(await depositRecoveryCopyIfStale() === "off", "9. a change on this device does not slip past it");
ok(await depositRecoveryCopyIfStale({ resume: true }) === "deposited" && posts.at(-1).resume === true && !off.size, "9. „Rettung hinterlegen\" resumes");
ok(await depositRecoveryCopyIfStale() === "current" && pagesBefore < posts.length, "9. then current again");

if (failed) { console.error(`\n${failed} check(s) FAILED`); process.exit(1); }
console.log("\nAll checks passed.");
