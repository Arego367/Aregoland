// Smoke: the PC side of the desktop-cloud relay rejects an upload whose bytes
// do not match the hash the requester stated (3041k, review 3040 T5; the check
// came in with commit 55411edf, task 2949am).
//
// `src/app/lib/desktop-cloud-relay.ts`, PC side: this process plays the PC that
// holds the cloud folder (fake Tauri desktop shell, fake disk), a scripted phone
// sends `upload-offer` (with `sha256`) and the pieces through the real dispatcher
// (`applyIncomingDesktopCloudRelay`). The device channel is a recorder. Held:
//
//   1. Matching hash → the file is written to disk byte for byte, the answer is
//      `upload-result ok:true` with the storage key (anchor).
//   2. One byte flipped on the way (stated hash is the true one) → nothing is
//      written, the answer is `upload-result ok:false,
//      error:'desktop_relay_hash_mismatch'`.
//   3. Bytes intact but a wrong stated hash → same reject, nothing written.
//
// Mutant (tests/mutants/tests/desktop-relay-hash-reject.smoke.mjs.patch): the
// PC drops the hash check in `finishInboundUpload` — 2 and 3 go red.
//
// Runs as:  npx tsx tests/desktop-relay-hash-reject.smoke.mjs

import { createHash, randomBytes } from 'node:crypto';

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
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: 'visible' };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

// This process is the PC; the phone is the requester.
const PC = 'AC-0000-0000-0000-0000-0000-0002';
const PHONE = 'AC-0000-0000-0000-0000-0000-0001';
const FOLDER = 'folder-3041';
store.set('aregoland_identity', JSON.stringify({ deviceId: PC, publicKeyJwk: {}, privateKeyJwk: {} }));
store.set('aregoland_device_sync_known_devices', JSON.stringify([PC, PHONE]));
// The folder's chain holds "own PC", bound to THIS device.
store.set('aregoland_cloud_index_providers', JSON.stringify([
  { id: `${FOLDER}:0`, provider: 'aregoland-desktop', config: { desktop_device_id: PC }, updatedAt: new Date().toISOString() },
]));

// Fake Tauri desktop shell with a fake disk (the commands the bridge invokes).
const disk = new Map();
const writes = [];
globalThis.__TAURI_INTERNALS__ = {
  invoke: async (cmd, args) => {
    if (cmd === 'desktop_write_chunk') {
      writes.push(args.storageKey);
      const part = Buffer.from(args.dataB64, 'base64');
      const prev = args.append ? (disk.get(args.storageKey) ?? Buffer.alloc(0)) : Buffer.alloc(0);
      disk.set(args.storageKey, Buffer.concat([prev, part]));
      return null;
    }
    if (cmd === 'desktop_stat_file') return disk.has(args.storageKey) ? disk.get(args.storageKey).length : null;
    throw new Error(`unknown command ${cmd}`);
  },
  transformCallback: () => 0,
};

const { getDeviceSync } = await import('../src/app/lib/device-sync.ts');
const relay = await import('../src/app/lib/desktop-cloud-relay.ts');
// 3642 (card 10): the cloud index and the folder view mode run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

// ── The channel: record what the PC answers ──────────────────────────────────
const sent = [];
const ds = getDeviceSync();
ds.sendEventTo = (peer, ev) => { sent.push({ peer, msg: ev.payload }); };
ds.sendEventToPaced = async (peer, ev) => { sent.push({ peer, msg: ev.payload }); return true; };
const fromPhone = (msg) => relay.applyIncomingDesktopCloudRelay(msg, PHONE);
const sha = (b) => createHash('sha256').update(b).digest('hex');

let passed = 0;
let failed = 0;
function ok(cond, label) {
  if (cond) { passed++; console.log(`ok   ${label}`); }
  else { failed++; console.log(`FAIL ${label}`); }
}

async function waitFor(pred, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = pred();
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 5));
  }
  return null;
}

/** The phone uploads `bytes` stating `statedHash`; `flip` changes one byte of piece 1 on the way. */
async function phoneUploads(key, bytes, { statedHash = sha(bytes), flip = false } = {}) {
  sent.length = 0;
  writes.length = 0;
  const requestId = `req-${key}`;
  fromPhone({
    kind: 'desktop-cloud-relay', requestId, op: 'upload-offer',
    folderId: FOLDER, storageKey: key, contentType: 'application/octet-stream',
    totalBytes: bytes.length, sha256: statedHash,
  });
  const accepted = sent.some((s) => s.peer === PHONE && s.msg.requestId === requestId && s.msg.op === 'accept');
  const n = Math.ceil(bytes.length / 24_000);
  for (let i = 0; i < n; i++) {
    const piece = Buffer.from(bytes.subarray(i * 24_000, (i + 1) * 24_000));
    if (flip && i === 1) piece[7] ^= 0x01;
    fromPhone({
      kind: 'desktop-cloud-relay', requestId, op: 'upload-chunk',
      seq: i, data: piece.toString('base64'), last: i === n - 1,
    });
  }
  const result = await waitFor(() => sent.find((s) => s.msg.requestId === requestId && s.msg.op === 'upload-result'));
  // Let any write that might still be in flight land before judging the disk.
  await new Promise((r) => setTimeout(r, 50));
  return { accepted, result: result?.msg ?? null };
}

const file = randomBytes(24_000 * 3 + 500); // four pieces

// 1. Anchor: matching hash → stored, ok answer.
{
  const { accepted, result } = await phoneUploads('k-good', file);
  ok(accepted, '1 the PC accepts the offer (it holds the folder)');
  ok(result?.ok === true, '1 matching hash → upload-result ok:true');
  ok(result?.storage_key === 'k-good', '1 the answer names the storage key');
  ok(disk.has('k-good') && disk.get('k-good').equals(file), '1 the file is on disk, byte for byte');
}

// 2. One byte flipped on the way → rejected, nothing written.
{
  const { accepted, result } = await phoneUploads('k-flip', file, { flip: true });
  ok(accepted, '2 the PC accepts the offer');
  ok(result !== null, '2 the PC answers');
  ok(result?.ok === false, '2 flipped byte → upload-result ok:false');
  ok(result?.error === 'desktop_relay_hash_mismatch', `2 the answer says desktop_relay_hash_mismatch (got ${result?.error})`);
  ok(!disk.has('k-flip') && !writes.includes('k-flip'), '2 nothing is written to disk');
}

// 3. Intact bytes, wrong stated hash → rejected, nothing written.
{
  const wrong = sha(Buffer.from('not the file'));
  const { result } = await phoneUploads('k-wrong', file, { statedHash: wrong });
  ok(result?.ok === false, '3 wrong stated hash → upload-result ok:false');
  ok(result?.error === 'desktop_relay_hash_mismatch', `3 the answer says desktop_relay_hash_mismatch (got ${result?.error})`);
  ok(!disk.has('k-wrong') && !writes.includes('k-wrong'), '3 nothing is written to disk');
}

console.log(`\ndesktop-relay-hash-reject: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
