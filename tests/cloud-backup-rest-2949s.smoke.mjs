// Smoke: the backup engine repairs of 2949s.
//
//   1. A category this device HAD uploaded and that is empty now goes up empty
//      — its last full package no longer stays „the newest"; a device that
//      never uploaded it does not write an empty one.
//   2. The age level (`aregoland_fsk`, a mirror of the server) is neither
//      backed up any more nor restored from an old package.
//   3. A chunked upload stops before the next piece when it should pause
//      (mobile data): pieces up so far stay, no marker; resuming finishes it.
//   4. The S3 listing never comes back silently cut: a provider that keeps
//      handing out continuation tokens ends in `backup_transfer_s3_list_truncated`.
//
// Mutant (tests/mutants/tests/cloud-backup-rest-2949s.smoke.mjs.patch): the
// emptied category is skipped again — 1 goes red.
//
// Runs as:  npx tsx tests/cloud-backup-rest-2949s.smoke.mjs

const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  clear: () => lsStore.clear(),
  key: (i) => Array.from(lsStore.keys())[i] ?? null,
  get length() { return lsStore.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.log(`✗ ${label}  (expected ${e}, got ${a})`); failed = true; }
  else console.log(`✓ ${label}`);
};

// 3835j (card 10): the storage rules run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { runCloudBackup, backupObjectKey, applyCategory } = await import('../src/app/lib/cloud-backup-engine.ts');
const { uploadChunkedBinary, chunkPartKey, BINARY_CHUNK_SIZE } = await import('../src/app/lib/cloud-backup-chunks.ts');
const { listBackupObjects } = await import('../src/app/lib/cloud-backup-transfer.ts');

function mapStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); return true; },
    removeItem: (k) => { m.delete(k); },
    keys: () => Array.from(m.keys()),
    _get: (k) => (m.has(k) ? m.get(k) : null),
  };
}

function deps(cloud, store, deviceId) {
  let clock = Date.parse('2026-10-14T08:00:00Z');
  return {
    store,
    now: () => (clock += 1000),
    context: () => ({ deviceId, alId: 'al-1', signingKey: { keyType: 'jwk' } }),
    ready: () => true,
    encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
    decrypt: async (blob) => await blob.arrayBuffer(),
    upload: async (k, blob) => { cloud.set(k, new Uint8Array(await blob.arrayBuffer())); },
    download: async (k) => new Blob([cloud.get(k)]),
    list: async (prefix) => [...cloud.keys()].filter((k) => k.startsWith(prefix)).map((storageKey) => ({ storageKey, lastModified: new Date().toISOString(), sizeBytes: 1 })),
    remove: async (k) => { cloud.delete(k); },
    discover: async () => [],
  };
}
const read = (cloud, key) => JSON.parse(new TextDecoder().decode(cloud.get(key)));

// ── 1 + 2 ─────────────────────────────────────────────────────────────────────
{
  const cloud = new Map();
  const store = mapStore({ aregoland_contacts: '[{"id":"c1"}]', aregoland_fsk: '16', aregoland_language: 'de' });
  const d = deps(cloud, store, 'dev-A');
  await runCloudBackup(d, { respectScope: false });
  const peopleKey = backupObjectKey('Menschen', 'people', 'dev-A');
  expect('1 the full package went up', read(cloud, peopleKey).aregoland_contacts, '[{"id":"c1"}]');
  const settingsPkt = [...cloud.keys()].find((k) => k.includes('/settings.'));
  expect('2 the age level is not backed up', settingsPkt ? read(cloud, settingsPkt).aregoland_fsk ?? null : null, null);

  store.removeItem('aregoland_contacts');
  const r = await runCloudBackup(d, { respectScope: false });
  expect('1 the emptied category goes up empty', read(cloud, peopleKey).aregoland_contacts ?? null, null);
  expect('1 … and counts as uploaded', r.uploaded.includes('people'), true);

  const cloud2 = new Map();
  await runCloudBackup(deps(cloud2, mapStore({ aregoland_language: 'de' }), 'dev-B'), { respectScope: false });
  expect('1 a device that never had the category writes no empty package', cloud2.has(backupObjectKey('Menschen', 'people', 'dev-B')), false);

  const restored = mapStore({ aregoland_fsk: '6' });
  applyCategory(restored, { aregoland_language: 'de', aregoland_fsk: '18' });
  expect('2 an old package does not set the age level', restored._get('aregoland_fsk'), '6');
}

// ── 3 ─────────────────────────────────────────────────────────────────────────
{
  localStorage.setItem('aregoland_account_secret', 'secret-2949s');
  const cloud = new Map();
  const cdeps = {
    encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
    decrypt: async (b) => await b.arrayBuffer(),
    upload: async (k, b) => { cloud.set(k, b.size); },
    download: async () => new Blob([]),
    remove: async (k) => { cloud.delete(k); },
  };
  const blob = new Blob([new Uint8Array(BINARY_CHUNK_SIZE * 2 + 10)]);
  const meta = { itemId: 'v1', updatedAt: '2026-10-14T08:00:00Z', deviceId: 'dev-A' };
  let parts = 0;
  let err = null;
  try {
    await uploadChunkedBinary(cdeps, 'Aregoland-Dateien/video/v1.bcv1', blob, meta, {
      onPart: (n) => { parts = n; },
      shouldPause: () => parts >= 2,
    });
  } catch (e) { err = e; }
  expect('3 paused with chunk_deferred', err?.message ?? null, 'chunk_deferred');
  expect('3 two pieces up, no marker', [cloud.has(chunkPartKey('Aregoland-Dateien/video/v1.bcv1', 0)), cloud.has(chunkPartKey('Aregoland-Dateien/video/v1.bcv1', 1)), cloud.has('Aregoland-Dateien/video/v1.bcv1')], [true, true, false]);
  const done = await uploadChunkedBinary(cdeps, 'Aregoland-Dateien/video/v1.bcv1', blob, meta, { startAt: parts });
  expect('3 resuming finishes it with its marker', [done.parts, cloud.has('Aregoland-Dateien/video/v1.bcv1')], [3, true]);
}

// ── 4 ─────────────────────────────────────────────────────────────────────────
{
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(`<ListBucketResult><Contents><Key>Aregoland/x${calls}</Key><LastModified>2026-10-14T08:00:00Z</LastModified><Size>1</Size></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>t${calls}</NextContinuationToken></ListBucketResult>`, { status: 200 });
  };
  let err = null;
  try {
    await listBackupObjects('Aregoland/', { provider: 'custom-s3', config: { endpoint: 'https://s3.example', bucket: 'b', accessKey: 'a', secretKey: 's', region: 'us-east-1' } });
  } catch (e) { err = e; }
  expect('4 a listing without end is a failure, not a cut list', err?.message ?? null, 'backup_transfer_s3_list_truncated');
}

console.log(failed ? '\nES GIBT ROTE PRUEFUNGEN' : '\ncloud-backup-rest-2949s: all green');
process.exit(failed ? 1 : 0);
