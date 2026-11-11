// Task 2949 (H4 + D6) — smoke for the cross-owner delivery gates.
//
// Runs the REAL src/app/lib/cross-owner-delivery.ts (with the real crypto,
// member gate, local store and cloud-api storage path). Only the environment is
// faked: localStorage, DOM bits, fetch, and (for D6) a tiny in-memory IndexedDB.
//
// H4 — who may put a file into my own cloud:
//   * a stranger (not in any house I share) gets nothing stored;
//   * a removed member (tombstone) gets nothing stored;
//   * a member of ANOTHER house claiming my house gets nothing stored;
//   * a house I am not in gets nothing stored;
//   * envelope house != body house gets nothing stored;
//   * a missing sender gets nothing stored;
//   * an offer above the size cap, chunks beyond the announced size, and a
//     sender over its 24 h quota get nothing stored;
//   * a real member's copy lands, and its origin label is MY record of the
//     house name, not the name the sender sent along;
//   * on the sender side, a reply from a device other than the recipient is
//     ignored.
// D6 — the outbox never loses a file silently:
//   * above the per-file cap, sendCrossOwnerCopy throws (nothing queued);
//   * without IndexedDB and with localStorage refusing the blob,
//     sendCrossOwnerCopy throws `cross_owner_outbox_full` and nothing is queued;
//   * with IndexedDB the blob goes there, localStorage keeps only metadata, and
//     a later flush still reads the bytes back.
//
// Measuring "nothing stored": `applyIncomingCrossOwnerDelivery(chunk)` awaits
// `finalizeReceive`, which stores before it returns — so after the last chunk
// the index is final, whatever the machine speed (same fence as
// space-cloud-cross-owner.smoke.mjs).
//
// Run:  npx tsx tests/cross-owner-sender-gate.smoke.mjs

// ── Environment ──────────────────────────────────────────────────────────────
const store = new Map();
let refuseAbove = Infinity; // simulate a full localStorage for big values
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    const s = String(v);
    if (s.length > refuseAbove) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
    store.set(k, s);
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) });
// The libsignal sends fail here (no session) and log via console.warn — mute them.
{
  const warn = console.warn, err = console.error;
  const quiet = (next) => (...a) => { if (String(a[0]).includes('[space-sync]') || String(a[0]).includes('[Cross-Owner')) return; next(...a); };
  console.warn = quiet(warn);
  console.error = quiet(err);
}

/** Minimal in-memory IndexedDB: one database, object stores with put/get/delete. */
function installFakeIdb() {
  const dbs = new Map();
  globalThis.indexedDB = {
    open(name) {
      const req = {};
      setTimeout(() => {
        let fresh = false;
        if (!dbs.has(name)) { dbs.set(name, new Map()); fresh = true; }
        const stores = dbs.get(name);
        const db = {
          objectStoreNames: { contains: (n) => stores.has(n) },
          createObjectStore: (n) => { stores.set(n, new Map()); },
          close() {},
          transaction(n) {
            const tx = {};
            const data = stores.get(n);
            const done = () => setTimeout(() => tx.oncomplete && tx.oncomplete(), 0);
            tx.objectStore = () => ({
              put(v, k) { const r = {}; data.set(k, v); r.result = k; done(); return r; },
              get(k) { const r = { result: data.get(k) }; done(); return r; },
              delete(k) { const r = {}; data.delete(k); done(); return r; },
            });
            return tx;
          },
        };
        req.result = db;
        if (fresh && req.onupgradeneeded) req.onupgradeneeded();
        req.onsuccess && req.onsuccess();
      }, 0);
      return req;
    },
  };
  return dbs;
}

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.error(`X ${label}\n  expected: ${e}\n  got:      ${a}`); failed = true; }
  else console.log(`OK ${label}`);
};

const ME = 'devMember';
const HOUSE_DEV = 'devHouse';
const STRANGER = 'devStranger';
const REMOVED = 'devRemoved';
const OTHER_HOUSE_DEV = 'devOtherHouse';
const SPACE = 's1';
const ts = '2026-01-01T00:00:00.000Z';

async function keyPair() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { publicKeyJwk: await crypto.subtle.exportKey('jwk', kp.publicKey), privateKeyJwk: await crypto.subtle.exportKey('jwk', kp.privateKey) };
}
const me = await keyPair();
store.set('aregoland_identity', JSON.stringify({
  deviceId: ME, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
  keyType: 'jwk', displayName: 'Mitglied', createdAt: ts,
}));
store.set('aregoland_spaces', JSON.stringify([
  { id: SPACE, name: 'Praxis', founderId: HOUSE_DEV, members: [{ deviceId: ME }], removedMembers: [{ deviceId: REMOVED }] },
  { id: 's2', name: 'Anderes Haus', founderId: OTHER_HOUSE_DEV, members: [] },          // I am not in s2
  { id: 's3', name: 'Ohne mich', founderId: HOUSE_DEV, members: [{ deviceId: STRANGER }] }, // nor in s3
]));
// Own cloud on (see space-cloud-cross-owner.smoke.mjs).
store.set('aregoland_cloud_index_folders', JSON.stringify([{ id: 'myTop', name: 'Meine Wolke', parentFolderId: null, updatedAt: ts }]));
store.set('aregoland_cloud_index_providers', JSON.stringify([{ id: 'myTop:0', provider: 'custom-s3', config: { endpoint: 'https://speicher.example', bucket: 'eimer', region: 'eu' }, updatedAt: ts }]));
store.set('aregoland_cloud_folder_secrets', JSON.stringify([{ id: 'myTop:0', folderId: 'myTop', position: 0, secrets: { accessKey: 'AK', secretKey: 'SK' }, updatedAt: ts }]));
const indexFiles = () => JSON.parse(store.get('aregoland_cloud_index_files') ?? '[]');
const resetIndex = () => { store.set('aregoland_cloud_index_files', '[]'); store.set('aregoland_cross_owner_received', '[]'); };

const {
  sendCrossOwnerCopy, applyIncomingCrossOwnerDelivery, listCrossOwnerOutbox, flushCrossOwnerOutbox,
} = await import('../src/app/lib/cross-owner-delivery.ts');
// 3835cb: the size limit is the core's (`cross_owner_outbox.rs` MAX_FILE_BYTES), 100 MiB a file.
const CROSS_OWNER_MAX_FILE_BYTES = 100 * 1024 * 1024;
const { encryptStringForRecipient, encryptForRecipient } = await import('../src/app/lib/cross-owner-crypto.ts');

const b64 = (u8) => Buffer.from(u8).toString('base64');
async function offerFor(deliveryId, plaintext, { space = SPACE, claimedName = 'Fake Bank' } = {}) {
  const blob = await encryptForRecipient(ME, me.publicKeyJwk, new TextEncoder().encode(plaintext));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    bytes,
    offer: {
      kind: 'cross-owner-delivery', space_id: space, deliveryId, op: 'offer', sourceSpaceFileId: 'xown-1',
      encName: await encryptStringForRecipient(ME, me.publicKeyJwk, 'befund.pdf'),
      encSourceSpaceName: await encryptStringForRecipient(ME, me.publicKeyJwk, claimedName),
      mimeType: 'application/pdf', plaintextSize: plaintext.length, totalBytes: bytes.length,
    },
    chunks: [{ kind: 'cross-owner-delivery', space_id: space, deliveryId, op: 'chunk', seq: 0, data: b64(bytes), last: true }],
  };
}
async function deliver(sender, deliveryId, opts = {}, envelope) {
  resetIndex();
  const { offer, chunks } = await offerFor(deliveryId, 'GEHEIMER BEFUND', opts);
  await applyIncomingCrossOwnerDelivery(offer, sender, envelope);
  for (const c of chunks) await applyIncomingCrossOwnerDelivery(c, sender, envelope);
  return indexFiles();
}

// ── H4: receiver gate ────────────────────────────────────────────────────────
expect('stranger (no shared house): nothing stored', (await deliver(STRANGER, 'h-stranger')).length, 0);
expect('removed member (tombstone): nothing stored', (await deliver(REMOVED, 'h-removed')).length, 0);
expect('member of another house claiming mine: nothing stored', (await deliver(OTHER_HOUSE_DEV, 'h-other')).length, 0);
expect('house I am not in (sender is member there): nothing stored', (await deliver(STRANGER, 'h-s3', { space: 's3' })).length, 0);
expect('missing authenticated sender: nothing stored', (await deliver('', 'h-nosender')).length, 0);
expect('envelope house differs from body house: nothing stored',
  (await deliver(HOUSE_DEV, 'h-env', {}, { spaceId: 's2' })).length, 0);

{
  const files = await deliver(HOUSE_DEV, 'h-ok', {}, { spaceId: SPACE });
  expect('real house member: exactly one file stored', files.length, 1);
  expect('… origin house id is the checked house', files[0]?.sourceSpaceId, SPACE);
  expect('… origin label is MY house name, not the sent one', files[0]?.sourceSpaceName, 'Praxis');
}

{
  // Size cap: an offer announcing more than the cap is refused before any byte.
  resetIndex();
  const { offer, chunks } = await offerFor('h-big', 'GEHEIMER BEFUND');
  await applyIncomingCrossOwnerDelivery({ ...offer, totalBytes: CROSS_OWNER_MAX_FILE_BYTES + 10 * 1024 * 1024 }, HOUSE_DEV);
  for (const c of chunks) await applyIncomingCrossOwnerDelivery(c, HOUSE_DEV);
  expect('offer above the size cap: nothing stored', indexFiles().length, 0);
}
{
  // Chunks beyond the announced size abort the transfer.
  resetIndex();
  const { offer, bytes } = await offerFor('h-overflow', 'GEHEIMER BEFUND');
  await applyIncomingCrossOwnerDelivery({ ...offer, totalBytes: bytes.length - 10 }, HOUSE_DEV);
  await applyIncomingCrossOwnerDelivery({ kind: 'cross-owner-delivery', space_id: SPACE, deliveryId: 'h-overflow', op: 'chunk', seq: 0, data: b64(bytes), last: true }, HOUSE_DEV);
  expect('more bytes than announced: nothing stored', indexFiles().length, 0);
}
{
  // Quota: 50 files per sender device in 24 h.
  const now = Date.now();
  const full = Array.from({ length: 50 }, (_, i) => ({ s: HOUSE_DEV, d: `q-${i}`, b: 10, at: now - 1000 }));
  store.set('aregoland_cross_owner_quota', JSON.stringify(full));
  expect('sender over its 24 h file quota: nothing stored', (await deliver(HOUSE_DEV, 'h-quota')).length, 0);
  // Entries older than 24 h no longer count.
  store.set('aregoland_cross_owner_quota', JSON.stringify(full.map((e) => ({ ...e, at: now - 25 * 60 * 60 * 1000 }))));
  expect('quota window rolls over after 24 h: stored again', (await deliver(HOUSE_DEV, 'h-quota2')).length, 1);
}

// ── H4: sender side — only the recipient may answer ──────────────────────────
const recipient = await keyPair();
const sendArgs = (bytes) => ({
  recipientDeviceId: 'devPatient', recipientName: 'Patient', recipientPublicKeyJwk: recipient.publicKeyJwk,
  spaceId: SPACE, spaceName: 'Praxis', sourceSpaceFileId: 'hausdatei-1', fileName: 'befund.pdf', mimeType: 'application/pdf', plaintext: bytes,
});
async function waitOutbox(n = 1, ms = 4000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (listCrossOwnerOutbox().length >= n) break; await new Promise((r) => setTimeout(r, 10)); }
  return listCrossOwnerOutbox();
}
{
  store.set('aregoland_cross_owner_outbox', '[]');
  const run = sendCrossOwnerCopy(sendArgs(new TextEncoder().encode('BEFUND').buffer));
  const [item] = await waitOutbox();
  await applyIncomingCrossOwnerDelivery({ kind: 'cross-owner-delivery', space_id: SPACE, deliveryId: item.deliveryId, op: 'ack' }, 'devEvil');
  await applyIncomingCrossOwnerDelivery({ kind: 'cross-owner-delivery', space_id: SPACE, deliveryId: item.deliveryId, op: 'reject', reason: 'no_cloud' }, 'devPatient');
  expect('sender: an ack from a foreign device is ignored (recipient answer wins)', await run, 'no_cloud');
  expect('… and the job stays in the outbox', listCrossOwnerOutbox().length, 1);
}

// ── D6: the outbox never loses a file silently ───────────────────────────────
{
  let err = null;
  try { await sendCrossOwnerCopy(sendArgs(new ArrayBuffer(CROSS_OWNER_MAX_FILE_BYTES + 1))); } catch (e) { err = e?.message; }
  expect('file above the cap: sendCrossOwnerCopy throws', err, 'cross_owner_file_too_large');
}
{
  // No IndexedDB here; localStorage refuses anything above 1 MB.
  store.set('aregoland_cross_owner_outbox', '[]');
  refuseAbove = 1024 * 1024;
  let err = null;
  try { await sendCrossOwnerCopy(sendArgs(new Uint8Array(1536 * 1024).buffer)); } catch (e) { err = e?.message; }
  refuseAbove = Infinity;
  expect('no IndexedDB + storage refuses: throws instead of "queued"', err, 'cross_owner_outbox_full');
  expect('… and nothing pretends to be queued', listCrossOwnerOutbox().length, 0);
}
{
  const dbs = installFakeIdb();
  store.set('aregoland_cross_owner_outbox', '[]');
  refuseAbove = 1024 * 1024;
  const run = sendCrossOwnerCopy(sendArgs(new Uint8Array(1536 * 1024).buffer));
  const [item] = await waitOutbox();
  expect('with IndexedDB: the job is queued', !!item, true);
  expect('… the blob lives in IndexedDB, not in localStorage', [item?.blobInIdb, item?.blobB64], [true, undefined]);
  const idbBlob = dbs.get('aregoland-cross-owner-outbox')?.get('blobs')?.get(item?.deliveryId);
  expect('… IndexedDB holds the full encrypted blob', idbBlob?.length, item?.totalBytes);
  await applyIncomingCrossOwnerDelivery({ kind: 'cross-owner-delivery', space_id: SPACE, deliveryId: item.deliveryId, op: 'reject', reason: 'no_cloud' }, 'devPatient');
  expect('… first attempt: recipient has no cloud yet', await run, 'no_cloud');

  // Later flush: the bytes come back from IndexedDB, and an ack removes job + blob.
  // The ack only counts once the flush has its transfer running — answer until
  // the job is gone (state, not a fixed wait).
  const flush = flushCrossOwnerOutbox('devPatient');
  const queued = () => listCrossOwnerOutbox().some((i) => i.deliveryId === item.deliveryId);
  for (const until = Date.now() + 20000; queued() && Date.now() < until;) {
    await applyIncomingCrossOwnerDelivery({ kind: 'cross-owner-delivery', space_id: SPACE, deliveryId: item.deliveryId, op: 'ack' }, 'devPatient');
    await new Promise((r) => setTimeout(r, 5));
  }
  await flush;
  refuseAbove = Infinity;
  expect('flush + ack: the job leaves the outbox', listCrossOwnerOutbox().filter((i) => i.deliveryId === item.deliveryId).length, 0);
  const blobThere = () => dbs.get('aregoland-cross-owner-outbox')?.get('blobs')?.has(item.deliveryId);
  for (const until = Date.now() + 20000; blobThere() && Date.now() < until;) await new Promise((r) => setTimeout(r, 5));
  expect('… and its blob leaves IndexedDB', blobThere(), false);
}

// ── Outbox expiry: unanswered jobs do not block the outbox forever ───────────
{
  const day = 24 * 60 * 60 * 1000;
  const stuck = (i, age) => ({
    deliveryId: `stuck-${i}`, recipientDeviceId: 'devGone', recipientName: 'Gone', spaceId: SPACE,
    sourceSpaceFileId: `xown-s${i}`, encName: 'x', encSourceSpaceName: '', mimeType: 'application/pdf',
    plaintextSize: 1, blobB64: 'AA==', totalBytes: 1, queuedAt: Date.now() - age, status: 'pending',
  });
  // 50 fresh unanswered jobs: still full (2949 D6 — the NEW job is refused).
  store.set('aregoland_cross_owner_outbox', JSON.stringify(Array.from({ length: 50 }, (_, i) => stuck(i, day))));
  let err = null;
  try { await sendCrossOwnerCopy(sendArgs(new TextEncoder().encode('BEFUND').buffer)); } catch (e) { err = e?.message; }
  expect('50 fresh unanswered jobs: the outbox is full', err, 'cross_owner_outbox_full');

  // 50 jobs nobody answered for over 30 days: they go, the new one is queued.
  store.set('aregoland_cross_owner_outbox', JSON.stringify(Array.from({ length: 50 }, (_, i) => stuck(i, 31 * day))));
  err = null;
  const run = sendCrossOwnerCopy(sendArgs(new TextEncoder().encode('BEFUND').buffer)).catch((e) => { err = e?.message; });
  let item;
  for (const until = Date.now() + 4000; !item && Date.now() < until;) {
    item = listCrossOwnerOutbox().find((i) => i.recipientDeviceId === 'devPatient');
    if (!item) await new Promise((r) => setTimeout(r, 10));
  }
  if (item) await applyIncomingCrossOwnerDelivery({ kind: 'cross-owner-delivery', space_id: SPACE, deliveryId: item.deliveryId, op: 'reject', reason: 'no_cloud' }, 'devPatient');
  await run;
  expect('30+ days unanswered: the new job is accepted', err, null);
  expect('… and the expired jobs left the outbox', listCrossOwnerOutbox().map((i) => i.recipientDeviceId), ['devPatient']);

  // A flush clears expired jobs too (nobody sends a new one).
  store.set('aregoland_cross_owner_outbox', JSON.stringify([stuck(0, 31 * day)]));
  await flushCrossOwnerOutbox('devSomeoneElse');
  expect('flush: an expired job leaves the outbox', listCrossOwnerOutbox().length, 0);

  // A job to a device removed from the house (tombstone) is never answered: it
  // goes at once, a fresh one to a member stays.
  store.set('aregoland_cross_owner_outbox', JSON.stringify([
    { ...stuck(0, day), recipientDeviceId: REMOVED },
    { ...stuck(1, day), recipientDeviceId: 'devPatient' },
  ]));
  await flushCrossOwnerOutbox('devSomeoneElse');
  expect('flush: a job to a removed member leaves, the other stays',
    listCrossOwnerOutbox().map((i) => i.deliveryId), ['stuck-1']);
}

// ── 4350g: the parked copy travels to the own devices without its bytes ─────
// A sister device rebuilds the sealed copy from the house file the entry names;
// where it cannot (file not readable here, an entry from before 4350g), the
// entry stays for its author — removing it would end it on every own device.
{
  const m = await import('../src/app/lib/cross-owner-delivery.ts');
  const parked = {
    deliveryId: 't-4350g', recipientDeviceId: 'devPatient', recipientName: 'Patient', spaceId: SPACE,
    sourceSpaceFileId: 'hausdatei-9', sourceFolderId: 'ordner-9', encName: 'x', encSourceSpaceName: '',
    mimeType: 'application/pdf', plaintextSize: 6, blobB64: 'AAAA', totalBytes: 3, queuedAt: Date.now(), status: 'pending',
  };
  const t = m.travellingCopy(parked);
  expect('4350g: the travelling copy carries no bytes', ('blobB64' in t) || ('blobInIdb' in t), false);
  expect('… but the house file it is rebuilt from', [t.sourceSpaceFileId, t.sourceFolderId].join(), 'hausdatei-9,ordner-9');
  store.set('aregoland_cross_owner_outbox', JSON.stringify([t]));
  await flushCrossOwnerOutbox('devPatient');
  expect('4350g: a travelled copy this device cannot rebuild stays for its author', listCrossOwnerOutbox().map((i) => i.deliveryId), ['t-4350g']);
  expect('4350g: an entry from before 4350g (no folder) is not rebuilt here', await m.rebuildCopyBytes({ ...t, sourceFolderId: undefined }), null);
  const a = await encryptForRecipient('devPatient', recipient.publicKeyJwk, new TextEncoder().encode('BEFUND'));
  const b = await encryptForRecipient('devPatient', recipient.publicKeyJwk, new TextEncoder().encode('BEFUND'));
  expect('4350g: a copy sealed again from the same plaintext has the announced size', a.size, b.size);
  store.set('aregoland_cross_owner_outbox', '[]');
}

console.log(failed ? '\nFAILED' : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
