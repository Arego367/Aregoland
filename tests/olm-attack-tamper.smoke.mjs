// 3534f attack test — TAMPERED BODY / MAC (Native-Umbau.md §6). Someone on
// the way flips bits of a message, or cuts it, before it arrives.
//
//   1. A normal message with one flipped byte (body or the MAC at its end) or
//      cut short is refused.
//   2. The refusal costs the line nothing: the untouched message, arriving
//      after the tampered copy, is still read — the glue does not throw the
//      session away on a failed decrypt.
//   3. A tampered FIRST message opens no session and binds no key.
//
// Runs as:  npx tsx tests/olm-attack-tamper.smoke.mjs
// Mutant:   tests/mutants/tests/olm-attack-tamper.smoke.mjs.patch (a failed decrypt drops the session)

const kit = await import("./olm-attack-kit.mjs");
const { ok, rejects, finish, S, enc, dec, BOB, ALICE, bobRows, openLine, makeAccount } = kit;

await openLine();
const genuine = await S.olmEncrypt(BOB, enc("echt"), "alice");
const flip = (body, at) => { const b = Uint8Array.from(body); b[at] ^= 1; return b; };
ok(await rejects(S.olmDecrypt(ALICE, { type: 1, body: flip(genuine.body, genuine.body.length - 1) }, null)), "1: a flipped MAC byte is refused");
ok(await rejects(S.olmDecrypt(ALICE, { type: 1, body: flip(genuine.body, 8) }, null)), "1: a flipped body byte is refused");
ok(await rejects(S.olmDecrypt(ALICE, { type: 1, body: genuine.body.slice(0, genuine.body.length - 4) }, null)), "1: a cut message is refused");
let read = null;
try { read = dec(await S.olmDecrypt(ALICE, genuine, null)); } catch (e) { read = `refused: ${e?.name}`; }
ok(read === "echt", `2: the untouched message after them is still read (${read})`);

// 3: a fresh peer whose first message is tampered.
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { verifyAndStoreLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");
const carolAcc = await makeAccount();
const carol = await initializeKeyManager(carolAcc.deviceId, carolAcc.signingKey, "carol");
await verifyAndStoreLearnedBundle(carolAcc.deviceId, carolAcc.publicKeyJwk, carol.bundle);
const carolFirst = await S.olmEncrypt(BOB, enc("hallo"), "carol");
ok(await rejects(S.olmDecrypt(carolAcc.deviceId, { type: 0, body: flip(carolFirst.body, carolFirst.body.length - 1) }, null)),
  "3: a tampered first message is refused");
ok(bobRows(carolAcc.deviceId).sessions === undefined && bobRows(carolAcc.deviceId).trusted === undefined,
  "3: it opened no session and bound no key");

finish();
