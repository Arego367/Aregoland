// Smoke: flow control and integrity of the desktop-cloud relay (2949am).
//
// `src/app/lib/desktop-cloud-relay.ts`, requester side, against a scripted PC
// that answers through the real dispatcher (`applyIncomingDesktopCloudRelay`).
// The device channel is replaced by a recorder (`sendEventTo` /
// `sendEventToPaced` on the device-sync singleton). Checked:
//
//   1. Upload: every piece goes through the PACED send, in order, and the
//      offer carries the SHA-256 of the whole file.
//   2. Upload: a piece that does not leave ends the transfer with
//      `desktop_relay_send_failed` — nothing after it is sent.
//   3. Download: the PC's hash on the last piece matches → the bytes.
//   4. Download: a piece changed on the way → `desktop_relay_hash_mismatch`.
//   5. Download from an older PC (no hash) → the bytes, as before.
//
// Mutant (tests/mutants/tests/desktop-relay-flow.smoke.mjs.patch): the
// download takes the bytes without comparing the hash — 4 goes red.
//
// Runs as:  npx tsx tests/desktop-relay-flow.smoke.mjs

import assert from 'node:assert';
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

const ME = 'AC-0000-0000-0000-0000-0000-0001';
const PC = 'AC-0000-0000-0000-0000-0000-0002';
store.set('aregoland_identity', JSON.stringify({ deviceId: ME, publicKeyJwk: {}, privateKeyJwk: {} }));
store.set('aregoland_device_sync_known_devices', JSON.stringify([ME, PC]));

const { getDeviceSync } = await import('../src/app/lib/device-sync.ts');
const relay = await import('../src/app/lib/desktop-cloud-relay.ts');

// ── The channel: record, and let the scripted PC answer ──────────────────────
const sent = [];        // { paced, msg }
let pcScript = null;    // (msg) => void, the PC's reaction to what reaches it
let failPacedAfter = Infinity;
const ds = getDeviceSync();
ds.sendEventTo = (peer, ev) => {
  sent.push({ paced: false, peer, msg: ev.payload });
  if (peer === PC && pcScript) queueMicrotask(() => pcScript(ev.payload));
};
ds.sendEventToPaced = async (peer, ev) => {
  if (sent.filter((s) => s.paced).length >= failPacedAfter) return false;
  sent.push({ paced: true, peer, msg: ev.payload });
  if (peer === PC && pcScript) queueMicrotask(() => pcScript(ev.payload));
  return true;
};
const fromPc = (msg) => relay.applyIncomingDesktopCloudRelay(msg, PC);
const sha = (b) => createHash('sha256').update(b).digest('hex');

let failures = 0;
async function check(name, fn) {
  sent.length = 0;
  pcScript = null;
  failPacedAfter = Infinity;
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const file = randomBytes(24_000 * 3 + 500); // four pieces

await check('1 upload: paced, in order, offer carries the hash', async () => {
  pcScript = (msg) => {
    if (msg.op === 'upload-offer') fromPc({ kind: 'desktop-cloud-relay', requestId: msg.requestId, op: 'accept' });
    if (msg.op === 'upload-chunk' && msg.last) {
      fromPc({ kind: 'desktop-cloud-relay', requestId: msg.requestId, op: 'upload-result', ok: true, storage_key: 'k1' });
    }
  };
  const res = await relay.uploadToDesktopCloud({ folderId: 'f', storageKey: 'k1', blob: new Blob([file]), contentType: 'application/octet-stream' });
  assert.equal(res.storage_key, 'k1');
  const offer = sent.find((s) => s.msg.op === 'upload-offer');
  assert.equal(offer.msg.sha256, sha(file));
  const pieces = sent.filter((s) => s.msg.op === 'upload-chunk');
  assert.equal(pieces.length, 4);
  assert.ok(pieces.every((p) => p.paced), 'every piece paced');
  assert.deepEqual(pieces.map((p) => p.msg.seq), [0, 1, 2, 3]);
  const joined = Buffer.concat(pieces.map((p) => Buffer.from(p.msg.data, 'base64')));
  assert.ok(joined.equals(file));
});

await check('2 upload: a piece that does not leave ends it', async () => {
  pcScript = (msg) => {
    if (msg.op === 'upload-offer') fromPc({ kind: 'desktop-cloud-relay', requestId: msg.requestId, op: 'accept' });
  };
  failPacedAfter = 2;
  await assert.rejects(
    relay.uploadToDesktopCloud({ folderId: 'f', storageKey: 'k2', blob: new Blob([file]), contentType: 'x' }),
    /desktop_relay_send_failed/,
  );
  assert.equal(sent.filter((s) => s.msg.op === 'upload-chunk').length, 2);
});

function pcServes(bytes, { hash = sha(bytes), corrupt = false } = {}) {
  return (msg) => {
    if (msg.op === 'download-request') fromPc({ kind: 'desktop-cloud-relay', requestId: msg.requestId, op: 'accept' });
    if (msg.op !== 'download-go') return;
    const n = Math.ceil(bytes.length / 24_000);
    for (let i = 0; i < n; i++) {
      const piece = Buffer.from(bytes.subarray(i * 24_000, (i + 1) * 24_000));
      if (corrupt && i === 1) piece[0] ^= 0xff;
      const last = i === n - 1;
      fromPc({
        kind: 'desktop-cloud-relay', requestId: msg.requestId, op: 'download-chunk',
        seq: i, data: piece.toString('base64'), last, ...(last && hash ? { sha256: hash } : {}),
      });
    }
  };
}

await check('3 download: hash matches → the bytes', async () => {
  pcScript = pcServes(file);
  const blob = await relay.downloadFromDesktopCloud({ folderId: 'f', storageKey: 'k', mimeType: 'x' });
  assert.ok(Buffer.from(await blob.arrayBuffer()).equals(file));
});

await check('4 download: a changed piece → hash mismatch', async () => {
  pcScript = pcServes(file, { corrupt: true });
  await assert.rejects(
    relay.downloadFromDesktopCloud({ folderId: 'f', storageKey: 'k', mimeType: 'x' }),
    /desktop_relay_hash_mismatch/,
  );
});

await check('5 download from an older PC (no hash) → the bytes', async () => {
  pcScript = pcServes(file, { hash: null });
  const blob = await relay.downloadFromDesktopCloud({ folderId: 'f', storageKey: 'k', mimeType: 'x' });
  assert.ok(Buffer.from(await blob.arrayBuffer()).equals(file));
});

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log('\ndesktop-relay-flow: all green');
process.exit(0);
