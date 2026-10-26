// 3764h — a house copy reaches a member who joined the house under its own
// profile (3301: „Hauptprofil verwenden" off, the default). The house knows
// that member by its house identity's id: the roster lists it, the sender
// addresses it and seals the copy to its key. The member's own cloud belongs
// to the page's identity.
//
//   1. The offer is taken (the house id is a member of the house; before, the
//      check asked for the page's id, found none, and the offer went
//      unanswered — the sender said „nicht erreichbar" after 8 s).
//   2. The copy lands in the own cloud with its name and origin marks.
//   3. The stored bytes open with the PAGE's key (what the cloud screen opens
//      them with) and give the file back — not the house identity's.
//   4. A page that joined as itself (no house identity) works as before.
//
// Runs as:  npx tsx tests/cross-owner-haus-identity.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// The storage stand-in keeps what is PUT, so the stored bytes can be opened.
const puts = [];
globalThis.fetch = async (url, init) => {
  if (init?.method === 'PUT' && init.body) {
    const b = init.body;
    const bytes = b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(await new Response(b).arrayBuffer());
    puts.push({ url: String(url), bytes });
  }
  return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
};

// Replies go out over the house line, which runs into nothing here; each one
// reports its failure — that is the count of answers per target.
const answers = new Map();
{
  const warn = console.warn, err = console.error;
  const count = (next) => (...args) => {
    if (String(args[0]).includes('[space-sync]')) { const t = String(args[1]); answers.set(t, (answers.get(t) ?? 0) + 1); return; }
    next(...args);
  };
  console.warn = count(warn);
  console.error = count(err);
}
const answersTo = (t) => answers.get(t) ?? 0;
async function waitForAnswers(t, atLeast, limitMs = 20000) {
  const until = Date.now() + limitMs;
  while (answersTo(t) < atLeast && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
  return answersTo(t);
}

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import('../src/app/auth/crypto.ts');
const keysStore = await import('../src/app/lib/identities/keys.ts');
const registry = await import('../src/app/lib/identities/registry.ts');
async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const PAGE = await makeKeys(), HOUSE_ME = await makeKeys(), SENDER = await makeKeys();
const ts = '2026-10-26T00:00:00.000Z';
const SPACE = 'space-wolke', PLAIN_SPACE = 'space-plain';

store.set('aregoland_identity', JSON.stringify({
  deviceId: PAGE.deviceId, publicKeyJwk: PAGE.publicKeyJwk, privateKeyJwk: PAGE.privateKeyJwk,
  keyType: 'jwk', displayName: 'Prüf-B', createdAt: ts,
}));
keysStore.writeIdentityKeys({ identityId: 'profile-H', deviceId: HOUSE_ME.deviceId, publicKeyJwk: HOUSE_ME.publicKeyJwk, privateKeyJwk: HOUSE_ME.privateKeyJwk, eudiHash: 'h', profileRoot: HOUSE_ME.deviceId, accountSecret: null });
registry.putIdentity({ id: 'profile-H', deviceIds: [HOUSE_ME.deviceId], alId: null, nickname: 'B im Haus', avatar: null, createdAt: ts, hidden: false });
registry.bindIdentity('profile-H', 'haus', SPACE);
// The house knows this device by its house identity; the plain house by the page.
store.set('aregoland_spaces', JSON.stringify([
  { id: SPACE, name: 'Wolkenhaus', founderId: SENDER.deviceId, members: [{ deviceId: SENDER.deviceId }, { deviceId: HOUSE_ME.deviceId }] },
  { id: PLAIN_SPACE, name: 'Schlichthaus', founderId: SENDER.deviceId, members: [{ deviceId: SENDER.deviceId }, { deviceId: PAGE.deviceId }] },
]));
// The own cloud: a top folder with a resolved direct position.
store.set('aregoland_cloud_index_folders', JSON.stringify([{ id: 'meinTop', name: 'BTop', parentFolderId: null, updatedAt: ts }]));
store.set('aregoland_cloud_index_providers', JSON.stringify([{ id: 'meinTop:0', provider: 'custom-s3', config: { endpoint: 'https://speicher.example', bucket: 'eimer', region: 'eu' }, updatedAt: ts }]));
store.set('aregoland_cloud_folder_secrets', JSON.stringify([{ id: 'meinTop:0', folderId: 'meinTop', position: 0, secrets: { accessKey: 'AK', secretKey: 'SK' }, updatedAt: ts }]));
const indexFiles = () => JSON.parse(store.get('aregoland_cloud_index_files') ?? '[]');

const { applyIncomingCrossOwnerDelivery } = await import('../src/app/lib/cross-owner-delivery.ts');
const { encryptForRecipient, encryptStringForRecipient, decryptFromSender } = await import('../src/app/lib/cross-owner-crypto.ts');

/** What the sender builds: the copy sealed to the id the house knows. */
async function delivery(space, to, deliveryId, text, name) {
  const blob = await encryptForRecipient(to.deviceId, to.publicKeyJwk, new TextEncoder().encode(text).buffer);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const b64 = (u8) => Buffer.from(u8).toString('base64');
  return {
    offer: {
      kind: 'cross-owner-delivery', space_id: space, deliveryId, op: 'offer', sourceSpaceFileId: 'scfile-1',
      encName: await encryptStringForRecipient(to.deviceId, to.publicKeyJwk, name), encSourceSpaceName: '',
      mimeType: 'text/plain', plaintextSize: text.length, totalBytes: bytes.length,
    },
    chunks: [{ kind: 'cross-owner-delivery', space_id: space, deliveryId, op: 'chunk', seq: 0, data: b64(bytes), last: true }],
  };
}
async function opensWithPage(bytes) {
  try { return new TextDecoder().decode(await decryptFromSender(PAGE.privateKeyJwk, PAGE.deviceId, new Blob([bytes]))); } catch { return null; }
}

// ── 1–3: the house identity's copy ───────────────────────────────────────────
{
  const d = await delivery(SPACE, HOUSE_ME, 'd-haus', 'BEFUND IM HAUS', 'befund.txt');
  const before = answersTo(SENDER.deviceId);
  await applyIncomingCrossOwnerDelivery(d.offer, SENDER.deviceId, { spaceId: SPACE });
  await waitForAnswers(SENDER.deviceId, before + 1, 3000);
  ok(answersTo(SENDER.deviceId) === before + 1, '1: the offer to the house identity is answered');
  for (const c of d.chunks) await applyIncomingCrossOwnerDelivery(c, SENDER.deviceId, { spaceId: SPACE });
  await waitForAnswers(SENDER.deviceId, before + 2);
  const files = indexFiles();
  ok(files.length === 1 && files[0].name === 'befund.txt' && files[0].sourceSpaceId === SPACE && files[0].sourceSpaceFileId === 'scfile-1',
    '2: the copy lands in the own cloud with its name and origin marks');
  ok(JSON.stringify(files[0]).includes(PAGE.deviceId) && !JSON.stringify(files[0]).includes(HOUSE_ME.deviceId),
    '2: the copy belongs to the page (the own cloud), not to the house identity');
  const stored = puts.at(-1)?.bytes;
  ok(!!stored && (await opensWithPage(stored)) === 'BEFUND IM HAUS', '3: the stored bytes open with the page key, as the cloud screen opens them');
}

// ── 4: a page that is itself in the house ────────────────────────────────────
{
  const d = await delivery(PLAIN_SPACE, PAGE, 'd-plain', 'BEFUND SCHLICHT', 'schlicht.txt');
  const before = answersTo(SENDER.deviceId);
  await applyIncomingCrossOwnerDelivery(d.offer, SENDER.deviceId, { spaceId: PLAIN_SPACE });
  for (const c of d.chunks) await applyIncomingCrossOwnerDelivery(c, SENDER.deviceId, { spaceId: PLAIN_SPACE });
  await waitForAnswers(SENDER.deviceId, before + 2);
  const files = indexFiles();
  ok(files.length === 2 && files.some((f) => f.name === 'schlicht.txt'), '4: the plain house copy lands as before');
  ok((await opensWithPage(puts.at(-1)?.bytes)) === 'BEFUND SCHLICHT', '4: and opens with the page key');
}

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
