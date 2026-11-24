// 3534d — the Olm sessions (`src/app/lib/olm/sessions.ts`) on the real
// WebAssembly core, with real account-signed bundles from the key manager.
// The Olm trust rule — what signal-identity-trust and signal-prekey-forgery held for the Signal port (gone, 3534g).
//
// What it holds down:
//   1. The trust rule (`decideOlmTrust`, 2943's rule): a bundle decides when
//      there is one; else a key bound before; else only a first-use grant.
//   2. Alice → Bob → Alice on real bundles: the first message is a pre-key
//      message, the answer a normal one; both read.
//   3. A forged pre-key message from Mallory under Alice's id is refused
//      (Alice's bundle names another key) — and nothing is stored for it.
//      Without a bundle and without a bound key it is refused too; a
//      first-use grant names one peer and is spent by the session it opened.
//   4. A new page reads on from the stored state (pickles), no new session.
//   5. Re-anchor: Alice's account publishes a new Olm identity (a re-keyed
//      device) — Bob accepts it on the bundle and drops her old sessions.
//   7. The data channel's binary frame carries Olm as its own type bytes
//      (0x10 pre-key, 0x11 normal) — never Signal's 1 or 3.
//   8. 4703v/5269c: a fresh start opens a new session first and KEEPS the
//      old ones — a late frame of the peer on one of them still opens.
//   6. Fallback rotation: a peer on the bundle before the last rotation
//      still gets through; one on a key two rotations old gets
//      `OlmStaleKeyError` (the sender needs a fresh bundle), not silence.
//
// Runs as:  npx tsx tests/olm-sessions.smoke.mjs
// Mutant:   tests/mutants/tests/olm-sessions.smoke.mjs.patch (bundle branch trusts any key)

const env = await import("./olm-test-env.mjs");
const { ok, rejects, row, finish, makeAccount } = env;

const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { verifyAndStoreLearnedBundle, storeLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const { loadOlm } = await import("../src/app/lib/olm/index.ts");
const S = await import("../src/app/lib/olm/sessions.ts");

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const olm = await loadOlm();

// ── 1. the rule ──
ok(S.decideOlmTrust("A", null, null, false) === false, "1: no bundle, no bound key, no grant → refused");
ok(S.decideOlmTrust("A", null, null, true) === true, "1: a first-use grant admits a first key");
ok(S.decideOlmTrust("A", "A", null) === true && S.decideOlmTrust("B", "A", null) === false, "1: a bundle decides");
ok(S.decideOlmTrust("B", "A", null, true) === false, "1: a grant never beats the bundle");
ok(S.decideOlmTrust("A", null, "A") === true && S.decideOlmTrust("B", null, "A") === false, "1: without a bundle the bound key decides");
ok(S.decideOlmTrust("B", null, "A", true) === false, "1: a grant never replaces a bound key");
ok(S.decideOlmTrust("B", "B", "A") === true, "1: a new bundle re-anchors over a bound key");

// ── the people ──
const bobAcc = await makeAccount();
const aliceAcc = await makeAccount();
const BOB = bobAcc.deviceId;
const ALICE = aliceAcc.deviceId;
const bob = await initializeKeyManager(BOB, bobAcc.signingKey, null);
const alice = await initializeKeyManager(ALICE, aliceAcc.signingKey, "alice");
ok(!!bob.bundle?.olm && !!alice.bundle?.olm, "setup: both bundles carry an Olm part");
ok(!!(await verifyAndStoreLearnedBundle(BOB, bobAcc.publicKeyJwk, bob.bundle)), "setup: Bob's bundle verified and learned");
ok(!!(await verifyAndStoreLearnedBundle(ALICE, aliceAcc.publicKeyJwk, alice.bundle)), "setup: Alice's bundle verified and learned");

// ── 3a. Mallory under Alice's id, Alice's bundle known ──
const mallory = new olm.OlmAccount();
const forge = () => mallory.createOutboundSession(bob.bundle.olm.identityKey, bob.bundle.olm.fallbackKey).encrypt(enc("ich bin Alice"));
const forged = forge();
ok(await rejects(S.olmDecrypt(ALICE, { type: forged.messageType, body: forged.body }, null), "OlmUntrustedError"),
  "3: Mallory's pre-key message under Alice's id is refused");
ok(row("aregoland-olm", "sessions", ALICE) === undefined && row("aregoland-olm", "trusted", ALICE) === undefined,
  "3: and nothing was stored for it");

// ── 2. Alice ↔ Bob ──
const first = await S.olmEncrypt(BOB, enc("Hallo Bob"), "alice");
ok(first.type === 0, "2: Alice's first message is a pre-key message");
ok(dec(await S.olmDecrypt(ALICE, first, null)) === "Hallo Bob", "2: Bob reads it");
ok(row("aregoland-olm", "trusted", ALICE) === alice.bundle.olm.identityKey, "2: Bob bound Alice's Olm key");
const reply = await S.olmEncrypt(ALICE, enc("Hallo Alice"), null);
ok(reply.type === 1, "2: Bob's answer is a normal message on the same session");
ok(dec(await S.olmDecrypt(BOB, reply, "alice")) === "Hallo Alice", "2: Alice reads it");
const text = await S.olmEncryptText(BOB, "als Text", "alice");
ok(S.isOlmMessage(text) && text.t === "olm" && (await S.olmDecryptText(ALICE, text, null)) === "als Text", "2: the text envelope {t:'olm'} round-trips");
ok(await S.hasOlmSession(ALICE, null) && !(await S.hasOlmSession("AC-NOBODY", null)), "2: hasOlmSession knows who has one");

// ── 3b. no bundle, no bound key ──
const CAROL = "AC-CAROL-0000000000000";
const forged2 = forge();
ok(await rejects(S.olmDecrypt(CAROL, { type: 0, body: forged2.body }, null), "OlmUntrustedError"),
  "3: under an id with no bundle and no bound key: refused (no blind first use)");
const DAVE = "AC-DAVE-00000000000000";
S.allowOlmFirstUseFor(DAVE, null);
const forged3 = forge();
ok(await rejects(S.olmDecrypt(CAROL, { type: 0, body: forged3.body }, null), "OlmUntrustedError"),
  "3: a grant for Dave does not admit Carol");
const daveMsg = forge();
ok(dec(await S.olmDecrypt(DAVE, { type: 0, body: daveMsg.body }, null)) === "ich bin Alice", "3: the granted first use opens one session");
const mallory2 = new olm.OlmAccount();
const m2 = mallory2.createOutboundSession(bob.bundle.olm.identityKey, bob.bundle.olm.fallbackKey).encrypt(enc("x"));
ok(await rejects(S.olmDecrypt(DAVE, { type: 0, body: m2.body }, null), "OlmUntrustedError"),
  "3: the grant was spent — another key under Dave is refused");

// ── 4. a new page reads on ──
const page2 = await import("../src/app/lib/olm/sessions.ts?page=2");
const next = await S.olmEncrypt(BOB, enc("nach dem Neuladen"), "alice");
ok(next.type === 1, "4: Alice is still on the session (normal message)");
ok(dec(await page2.olmDecrypt(ALICE, next, null)) === "nach dem Neuladen", "4: a fresh page opens Bob's stored state and reads it");

// ── 5. re-anchor ──
const aliceNew = await initializeKeyManager(ALICE, aliceAcc.signingKey, "alice-rekeyed");
ok(aliceNew.bundle.olm.identityKey !== alice.bundle.olm.identityKey, "5: the re-keyed device has a new Olm identity");
ok(!!(await verifyAndStoreLearnedBundle(ALICE, aliceAcc.publicKeyJwk, aliceNew.bundle)), "5: its bundle is learned");
const fromNew = await S.olmEncrypt(BOB, enc("neu hier"), "alice-rekeyed");
ok(dec(await page2.olmDecrypt(ALICE, fromNew, null)) === "neu hier", "5: Bob accepts the new key on the bundle");
ok(row("aregoland-olm", "trusted", ALICE) === aliceNew.bundle.olm.identityKey, "5: and binds it");
ok(row("aregoland-olm", "sessions", ALICE)?.sessions.length === 1, "5: the old identity's sessions are gone");
const oldOne = await S.olmEncrypt(BOB, enc("alt"), "alice");
ok(await rejects(page2.olmDecrypt(ALICE, oldOne, null), "OlmNoSessionError"), "5: a message on the dead session is not read");

// ── 6. fallback rotation ──
const oldBundle = structuredClone(bob.bundle);
await page2.rotateOlmFallbackKey(null);
const frankAcc = await makeAccount();
const frank = await initializeKeyManager(frankAcc.deviceId, frankAcc.signingKey, "frank");
await verifyAndStoreLearnedBundle(frankAcc.deviceId, frankAcc.publicKeyJwk, frank.bundle);
await storeLearnedBundle(BOB, oldBundle); // Frank still holds last week's bundle
const fromFrank = await S.olmEncrypt(BOB, enc("letzte Woche"), "frank");
ok(dec(await page2.olmDecrypt(frankAcc.deviceId, fromFrank, null)) === "letzte Woche", "6: one rotation later the old key still opens a session");
await page2.rotateOlmFallbackKey(null);
const erinAcc = await makeAccount();
const erin = await initializeKeyManager(erinAcc.deviceId, erinAcc.signingKey, "erin");
await verifyAndStoreLearnedBundle(erinAcc.deviceId, erinAcc.publicKeyJwk, erin.bundle);
const fromErin = await S.olmEncrypt(BOB, enc("vorletzte Woche"), "erin");
ok(await rejects(page2.olmDecrypt(erinAcc.deviceId, fromErin, null), "OlmStaleKeyError"),
  "6: two rotations later: OlmStaleKeyError, the sender needs a fresh bundle");

// ── 7. the frame ──
const W = await import("../src/app/lib/wire-frame.ts");
ok(W.olmFrameType(0) === 0x10 && W.olmFrameType(1) === 0x11, "7: Olm frame types 0x10 / 0x11");
ok(W.olmTypeOfFrame(1) === null && W.olmTypeOfFrame(3) === null, "7: Signal's frame types are not Olm");
const framed = W.decodeFrame(W.encodeFrame(W.olmFrameType(next.type), next.body));
ok(W.olmTypeOfFrame(framed.type) === next.type && framed.body.length === next.body.length, "7: an Olm message round-trips through the frame");
let threw = false;
try { W.olmFrameType(2); } catch { threw = true; }
ok(threw, "7: no frame for an unknown Olm type");

// ── 8. 4703v: a fresh session when the line is wedged ──
// A fresh pair (sections 5/6 rotated Alice's fallback key). Carol and Dan talk,
// then Carol drops her sessions with Dan (the bound key stays) and opens a new
// one from his bundle: her next message is a pre-key message he reads on his
// own key, whatever sessions either side held before; his answer comes back on it.
const carolAcc = await makeAccount();
const danAcc = await makeAccount();
const carol = await initializeKeyManager(carolAcc.deviceId, carolAcc.signingKey, "carol");
const dan = await initializeKeyManager(danAcc.deviceId, danAcc.signingKey, "dan");
ok(!!(await verifyAndStoreLearnedBundle(carolAcc.deviceId, carolAcc.publicKeyJwk, carol.bundle)), "8: Carol's bundle learned");
ok(!!(await verifyAndStoreLearnedBundle(danAcc.deviceId, danAcc.publicKeyJwk, dan.bundle)), "8: Dan's bundle learned");
const c1 = await S.olmEncrypt(danAcc.deviceId, enc("eins"), "carol");
ok(dec(await S.olmDecrypt(carolAcc.deviceId, c1, "dan")) === "eins", "8: Dan reads Carol's first message");
const d1 = await S.olmEncrypt(carolAcc.deviceId, enc("zwei"), "dan");
ok(d1.type === 1 && dec(await S.olmDecrypt(danAcc.deviceId, d1, "carol")) === "zwei", "8: an established session both ways");
ok(await S.olmStartFresh(danAcc.deviceId, "carol") === true, "8: Carol has Dan's Olm bundle — fresh start done");
ok((await S.olmPeerState(danAcc.deviceId, "carol")).sessions === 2, "8: Carol keeps her old session with Dan beside the fresh one (5269c)");
// 5269c: a frame Dan sealed on the old session crosses Carol's fresh start
// (the relay and the data channel are not ordered) — it still opens.
const late = await S.olmEncrypt(carolAcc.deviceId, enc("unterwegs"), "dan");
ok(late.type === 1 && dec(await S.olmDecrypt(danAcc.deviceId, late, "carol")) === "unterwegs", "8: Dan's late frame on the old session still opens after Carol's fresh start");
ok(await S.olmStartFresh(danAcc.deviceId, "carol") === true, "8: a second fresh start (the late frame put the old session first)");
const restart = await S.olmEncrypt(danAcc.deviceId, enc("neu angefangen"), "carol");
ok(restart.type === 0, "8: Carol's next message opens a new session (pre-key)");
const restartInfo = {};
ok(dec(await S.olmDecrypt(carolAcc.deviceId, restart, "dan", null, restartInfo)) === "neu angefangen", "8: Dan reads it");
ok(restartInfo.restarted === true, "8: Dan learns Carol started over (beside his standing session)");
const d2 = await S.olmEncrypt(carolAcc.deviceId, enc("weiter"), "dan");
ok(dec(await S.olmDecrypt(danAcc.deviceId, d2, "carol")) === "weiter", "8: Dan's answer goes on the new session and Carol reads it");
ok(await S.olmStartFresh("AC-NOBODY", "carol") === false, "8: no bundle — nothing dropped, nothing to start");

finish();
