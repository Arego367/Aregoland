// 3764j — a house subfolder writes with its top folder's storage chain (card
// 10.5: only top folders carry a chain, subfolders inherit it). Since the
// client-side seeding (524ck, A6b) every lookup asked for the subfolder's OWN
// slot, which never exists: on the bridge „Datei hochladen" in a subfolder had
// no candidate, and a member's upload there was refused by every bridge
// („Gerade ist kein Verwalter-Gerät online …").
//
//   1. `spaceChainFolderId` answers the top ancestor (deep, unknown, circle).
//   2. On the bridge, seeding an upload in the subfolder gives the top folder's
//      chain — not the member's empty mint.
//   3. A member's relayed upload into the subfolder is taken by the bridge and
//      its bytes reach the storage; the same offer into the top folder is the
//      control that the harness sees a PUT at all.
//
// Runs as:  npx tsx tests/space-cloud-subfolder-chain.smoke.mjs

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
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// The storage stand-in: every PUT is noted with its URL.
const puts = [];
globalThis.fetch = async (url, init) => {
  if (init?.method === 'PUT') puts.push(String(url));
  return { ok: true, status: 200, headers: new Headers({ etag: '"e"' }), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
};
// The bridge's answers go out over the house line, which runs into nothing here.
for (const k of ['warn', 'error']) { const orig = console[k]; console[k] = (...a) => { if (!String(a[0]).includes('[space-sync]')) orig(...a); }; }

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const ts = '2026-10-26T00:00:00.000Z';
const SPACE = 'space-sub', ME = 'devBridge', MEMBER = 'devMember';
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
store.set('aregoland_identity', JSON.stringify({
  deviceId: ME, publicKeyJwk: await crypto.subtle.exportKey('jwk', pair.publicKey), privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
  keyType: 'jwk', displayName: 'Prüf-A', createdAt: ts,
}));
store.set('aregoland_spaces', JSON.stringify([{
  id: SPACE, name: 'Wolkenhaus', founderId: ME,
  members: [{ deviceId: ME, role: 'founder' }, { deviceId: MEMBER, role: 'admin' }],
}]));

// The S3 config rules run in the core's cards module (card 0.134.5).
await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const idx = await import('../src/app/lib/space-cloud-index-sync.ts');
const secrets = await import('../src/app/lib/space-cloud-folder-secret-sync.ts');
const api = await import('../src/app/lib/space-cloud-api.ts');
const relay = await import('../src/app/lib/space-cloud-relay.ts');

const folder = (id, parentFolderId) => idx.internalSaveSpaceRecord('folder', {
  id, spaceId: SPACE, parentFolderId, name: id, createdByDeviceId: ME, createdAt: ts, updatedAt: ts,
});
folder('top', null); folder('sub', 'top'); folder('deep', 'sub');
folder('ring-a', 'ring-b'); folder('ring-b', 'ring-a');
const stored = secrets.setSpaceFolderProviderSecret(SPACE, 'top', 0, 'custom-s3', {
  endpoint: 'https://speicher.example', bucket: 'haus', region: 'eu', accessKeyId: 'AK', secretAccessKey: 'SK', accessKey: 'AK', secretKey: 'SK',
});
ok(!!stored, 'setup: the top folder carries an S3 slot on this bridge');

// ── 1 ────────────────────────────────────────────────────────────────────────
ok(idx.spaceChainFolderId(SPACE, 'sub') === 'top', '1: a subfolder resolves to its top folder');
ok(idx.spaceChainFolderId(SPACE, 'deep') === 'top', '1: two levels down as well');
ok(idx.spaceChainFolderId(SPACE, 'top') === 'top', '1: a top folder is its own');
ok(idx.spaceChainFolderId(SPACE, 'nirgends') === 'nirgends', '1: an unknown folder answers itself');
ok(['ring-a', 'ring-b'].includes(idx.spaceChainFolderId(SPACE, 'ring-a')), '1: parents in a circle end, they do not loop');

// ── 2 ────────────────────────────────────────────────────────────────────────
for (const f of ['top', 'sub', 'deep']) {
  const seeded = await api.getSpaceUploadUrl(null, ME, SPACE, f);
  ok(seeded.candidates.length === 1 && seeded.candidates[0].provider === 'custom-s3',
    `2: the bridge seeds an upload in „${f}" with the top folder's chain`);
}

// ── 3 ────────────────────────────────────────────────────────────────────────
async function memberUpload(folderId, requestId) {
  const storageKey = `space-cloud/${SPACE}/scfile-${requestId}`;
  const bytes = new TextEncoder().encode(`Datei ${requestId}`);
  const env = { spaceId: SPACE, senderDeviceId: MEMBER };
  const before = puts.length;
  await relay.applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-offer',
    folderId, storageKey, contentType: 'application/octet-stream', totalBytes: bytes.length,
  }, env);
  await relay.applyIncomingSpaceCloudRelay({
    kind: 'space-cloud-relay', space_id: SPACE, requestId, op: 'upload-chunk',
    seq: 0, data: Buffer.from(bytes).toString('base64'), last: true,
  }, env);
  for (let i = 0; i < 200 && puts.length === before; i++) await new Promise((r) => setTimeout(r, 10));
  return puts.slice(before).some((u) => u.includes(storageKey));
}
ok(await memberUpload('top', 'r-top'), '3: control — a member upload into the top folder reaches the storage');
ok(await memberUpload('sub', 'r-sub'), '3: a member upload into the subfolder reaches the storage');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
