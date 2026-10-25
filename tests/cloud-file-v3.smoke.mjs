// Smoke: the web path of `WCv3` refuses what the core refuses (3835d, CEO
// 3835w; card 10 10.37). Files are sealed here chunk by chunk with WebCrypto
// on the core's head and nonces — once as the writer does, then with a bad
// tag, with chunks in the wrong order, with the last chunk not sealed as the
// last, with a middle chunk sealed as the last — and opened by the app's
// `decryptDownload` and `openCloudFileStream`:
//
//   1. the writer's file opens, whole and as a stream, and `encryptForUpload`'s own too;
//   2. a flipped tag bit, swapped chunks, a missing or misplaced last-chunk flag → refused;
//   3. the stream hands out the chunks before a bad one, then fails — never a later one;
//   4. a file of a newer app (`WCv4`) → `cloud_crypto_newer_format`.
//
// Mutant (tests/mutants/tests/cloud-file-v3.smoke.mjs.patch): the stream skips
// a chunk that does not open instead of failing — 2 and 3 go red.
//
// Runs as:  npx tsx tests/cloud-file-v3.smoke.mjs

import assert from 'node:assert';

// Storage, IndexedDB (the master key's store) and window as the vector writers have them.
const { installEnv } = await import('../scripts/native-shared/vectors/env.ts');
installEnv('cloud-file-v3-smoke');

const DEVICE = 'AL-SMOKE-V3-0001';
const MASTER = crypto.getRandomValues(new Uint8Array(32));
localStorage.setItem('aregoland_account_secret', 'smoke-account-secret-3835d');
localStorage.setItem(`aregoland.cloud.masterKey.v1.${DEVICE}`, Buffer.from(MASTER).toString('base64'));

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards();
const wasm = await core.cardsWasm();
const cc = await import('../src/app/lib/cloud-crypto.ts');

const CHUNK = wasm.cloud_file_v3_chunk();
const AES = { name: 'AES-GCM', length: 256 };
const plain = Uint8Array.from({ length: 2 * CHUNK + 300 }, (_, i) => (i * 7) % 251);

/** A file sealed here; `flag(i, n)` is the last-chunk flag chunk i is sealed with. */
async function seal(flag = (i, n) => i === n - 1) {
  const fileKey = await crypto.subtle.generateKey(AES, true, ['encrypt', 'decrypt']);
  const masterKey = await crypto.subtle.importKey('raw', MASTER, AES, false, ['wrapKey']);
  const iv1 = crypto.getRandomValues(new Uint8Array(12));
  const iv3 = crypto.getRandomValues(new Uint8Array(12));
  const prefix = crypto.getRandomValues(new Uint8Array(7));
  const wrapD = new Uint8Array(await crypto.subtle.wrapKey('raw', fileKey, masterKey, { name: 'AES-GCM', iv: iv1 }));
  const wrapA = new Uint8Array(48); // not used on this device
  const head = new Uint8Array(wasm.cloud_file_v3_head(iv1, wrapD, iv3, wrapA, prefix));
  const n = Math.ceil(plain.length / CHUNK);
  const chunks = [];
  for (let i = 0; i < n; i++) {
    const iv = new Uint8Array(wasm.cloud_file_v3_nonce(prefix, i, flag(i, n)));
    chunks.push(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, fileKey, plain.subarray(i * CHUNK, (i + 1) * CHUNK))));
  }
  return { head, chunks };
}
const join = (parts) => new Blob(parts);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

async function refusal(blob) {
  try {
    await cc.decryptDownload(DEVICE, blob);
    return null;
  } catch (e) {
    return e.message;
  }
}

async function streamed(blob) {
  const got = [];
  try {
    const reader = (await cc.openCloudFileStream(DEVICE, blob)).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { got, error: null };
      got.push(value);
    }
  } catch (e) {
    return { got, error: e.message };
  }
}

// ── 1 ──
const good = await seal();
assert.ok(same(new Uint8Array(await cc.decryptDownload(DEVICE, join([good.head, ...good.chunks]))), plain), 'the writer\'s file opens');
const s = await streamed(join([good.head, ...good.chunks]));
assert.strictEqual(s.error, null);
assert.strictEqual(s.got.length, 3, 'three chunks in the stream');
const own = await cc.encryptForUpload(DEVICE, plain.slice().buffer);
assert.ok(same(new Uint8Array(await cc.decryptDownload(DEVICE, own)), plain), 'encryptForUpload\'s file opens');
console.log('  ok  1. the writer\'s file opens, whole and as a stream');

// ── 2 ──
const flipped = good.chunks.map((c) => c.slice());
flipped[1][flipped[1].length - 1] ^= 1;
const cases = {
  'bad tag': join([good.head, ...flipped]),
  'wrong index': join([good.head, good.chunks[1], good.chunks[0], good.chunks[2]]),
  'cut at a chunk border': join([good.head, good.chunks[0], good.chunks[1]]),
};
const noFlag = await seal(() => false);
cases['missing last-chunk flag'] = join([noFlag.head, ...noFlag.chunks]);
const midFlag = await seal((i) => i === 1);
cases['last-chunk flag in the middle'] = join([midFlag.head, ...midFlag.chunks]);
for (const [name, blob] of Object.entries(cases)) {
  const r = await refusal(blob);
  assert.ok(r !== null, `${name}: decryptDownload opened it`);
  const st = await streamed(blob);
  assert.ok(st.error !== null, `${name}: the stream ended without an error`);
}
console.log('  ok  2. bad tag, wrong index, missing or misplaced last-chunk flag, cut file → refused');

// ── 3 ──
const st = await streamed(cases['bad tag']);
assert.strictEqual(st.got.length, 1, 'only the chunk before the bad one came out');
assert.strictEqual(st.error, 'cloud_crypto_chunk');
console.log('  ok  3. the stream stops at the bad chunk');

// ── 4 ──
const newer = new Uint8Array([0x57, 0x43, 0x76, 0x34, ...new Uint8Array(200)]);
assert.strictEqual(await refusal(new Blob([newer])), 'cloud_crypto_newer_format');
console.log('  ok  4. a newer app\'s file is named as such');

console.log('cloud-file-v3: ALL PASS');
