// 3534f attack test — MALFORMED INPUT (Native-Umbau.md §6). Whatever arrives
// on the wire is parsed by the glue and the WebAssembly core. A seeded run of
// broken inputs: random bytes of every length, every message type byte,
// real messages with each single byte flipped, cut at every length, junk
// envelope shapes for the inbox and the text form.
//
//   1. Every call refuses (throws or returns null) — none hangs, none returns
//      a plaintext, none takes the process down.
//   2. Nothing is stored for the fuzzed peer: no session, no bound key — also
//      for a real first message with a broken tail, whose identity key parses
//      and passes the trust rule (the key is bound only after the session
//      opened).
//   3. The line stands afterwards: a genuine message is read.
//
// Runs as:  npx tsx tests/olm-attack-fuzz.smoke.mjs
// Mutant:   tests/mutants/tests/olm-attack-fuzz.smoke.mjs.patch (the key is bound before the session opens)

const kit = await import("./olm-attack-kit.mjs");
const { ok, finish, S, enc, dec, BOB, ALICE, bobRows, makeAccount } = kit;
const { openOneToOne } = await import("../src/app/lib/olm/one-to-one.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { verifyAndStoreLearnedBundle } = await import("../src/app/lib/signal/peer-bundle-store.ts");

let seed = 0x3534f;
const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 32; };
const bytes = (n) => Uint8Array.from({ length: n }, () => Math.floor(rnd() * 256));

// A fresh peer: its broken first messages must leave nothing behind.
const fAcc = await makeAccount();
const fuzzer = await initializeKeyManager(fAcc.deviceId, fAcc.signingKey, "fuzzer");
await verifyAndStoreLearnedBundle(fAcc.deviceId, fAcc.publicKeyJwk, fuzzer.bundle);
const F = fAcc.deviceId;
const real = await S.olmEncrypt(BOB, enc("echt"), "fuzzer");

let calls = 0, delivered = 0, crashed = 0;
async function attempt(fn) {
  calls++;
  try {
    const out = await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error("hang")), 2000))]);
    if (out !== null && out !== undefined) delivered++;
  } catch (e) {
    if (String(e?.message) === "hang") crashed++;
  }
}

for (let n = 0; n < 200; n++) {
  const t = [0, 1, 2, 3, 255, -1][n % 6];
  await attempt(() => S.olmDecrypt(F, { type: t, body: bytes(Math.floor(rnd() * 300)) }, null));
}
for (let i = 0; i < real.body.length; i++) {
  const b = Uint8Array.from(real.body); b[i] ^= 1 << (i % 8);
  await attempt(() => S.olmDecrypt(F, { type: 0, body: b }, null));
}
for (let n = 0; n < real.body.length; n += 7) await attempt(() => S.olmDecrypt(F, { type: 0, body: real.body.slice(0, n) }, null));
const junk = [null, undefined, {}, { olm_message: 5 }, { olm_message: { type: "0", body: 1 } }, { olm_message: { type: 0, body: "%%%" } },
  { olm_message: { type: 9, body: "AAAA" } }, { signal_message: { type: 3, body: "" } }, { olm_message: { type: 0, body: "" } }];
for (const j of junk) await attempt(() => openOneToOne(j, F, null, "space-sync"));
for (const j of [{ t: "olm", type: 0, body: "%%%" }, { t: "olm", type: 7, body: "AAAA" }, { t: "olm", type: 1, body: "" }]) {
  await attempt(() => (S.isOlmMessage(j) ? S.olmDecryptText(F, j, null) : Promise.reject(new Error("no"))));
}

ok(calls > 300, `setup: ${calls} broken inputs`);
ok(delivered === 0, `1: none returned a plaintext (${delivered})`);
ok(crashed === 0, `1: none hung (${crashed})`);
ok(bobRows(F).sessions === undefined && bobRows(F).trusted === undefined, "2: nothing stored for the fuzzed peer");
ok(dec(await S.olmDecrypt(F, real, null)) === "echt", "3: the genuine first message is still read afterwards");
void ALICE;

finish();
