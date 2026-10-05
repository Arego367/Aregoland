// Smoke for the house-chat hardening of audit 2945 (space-chats, space-chat-unread,
// space-purge, space-chat-files):
//   1) A decrypted payload with wrong field types (text as object, unknown type,
//      chunked file without size, mentions not a list) is `failed`, never stored.
//      A well-formed one still decrypts.
//   2) A far-future read mark is clamped: the unread dot of later messages works.
//      A far-future channel time does not light the dot for good.
//   3) purgeChannelData removes every per-channel pot of ONE channel (history,
//      read + gap marker, draft, pending decrypt, own/received sender keys, file
//      consents with the real `|` separator) and leaves the other channel alone.
//   4) saveSpaceChatMessage never persists a Blob (as `{}`) when the media store
//      refuses the bytes.
//   5) An unreadable stored history is moved aside before a save starts fresh.
//   6) SpaceFileTransport.request never rejects when the chunk store is missing.
//
// Runs as:  npx tsx tests/space-chat-hardening.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = {
  location: { protocol: 'https:', host: 'localhost' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
globalThis.indexedDB = undefined;

const { saveOwnSenderKey, saveReceivedSenderKey } = await import('../src/app/lib/sender-keys.ts');
const {
  encryptSpaceChatMessageWithKey,
  decryptSpaceChatMessage,
  saveSpaceChatMessage,
  loadSpaceChatMessages,
  addPendingDecrypt,
  loadPendingDecrypt,
} = await import('../src/app/lib/space-chats.ts');
const { encryptWithSenderKey, generateSenderKeyBase64 } = await import('../src/app/auth/crypto.ts');
const { markChannelRead, channelReadAt, channelHasUnseen, noteChannelGap, channelHasGap } =
  await import('../src/app/lib/space-chat-unread.ts');
const { purgeChannelData } = await import('../src/app/lib/space-purge.ts');
const { rememberFileConsent, hasFileConsent, SpaceFileTransport } = await import('../src/app/lib/space-chat-files.ts');
const { readDraft, writeDraft } = await import('../src/app/lib/drafts.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const CH = 'ch-a';
const OTHER = 'ch-b';
const AUTHOR = 'device-alice';
const key = generateSenderKeyBase64();
saveReceivedSenderKey({ senderDeviceId: AUTHOR, channelId: CH, keyBase64: key, receivedAt: new Date().toISOString() });

// ── 1) payload validation ─────────────────────────────────────────────────
const base = { id: 'm1', channelId: CH, authorId: AUTHOR, authorName: 'Alice', text: 'hallo', timestamp: new Date().toISOString() };
const good = await decryptSpaceChatMessage(await encryptSpaceChatMessageWithKey(base, key));
ok(good.result === 'decrypted' && good.msg.text === 'hallo', 'a well-formed payload decrypts');

async function sealRaw(payload, id) {
  const { iv, ct } = await encryptWithSenderKey(key, JSON.stringify(payload));
  return { id, channelId: CH, authorId: AUTHOR, authorName: '', text: '', timestamp: base.timestamp, enc: { algo: 'aes-gcm-v1', iv, ct } };
}
for (const [payload, label] of [
  [{ text: {} }, 'text as an object'],
  [{ text: 42 }, 'text as a number'],
  [{ text: 'x', type: 'script' }, 'unknown type'],
  [{ text: 'x', fileHash: 'abc' }, 'chunked file without size'],
  [{ text: 'x', fileHash: 'abc', fileSize: '12' }, 'fileSize as a string'],
  [{ text: 'x', fileName: 1 }, 'fileName as a number'],
  [{ text: 'x', mentions: 'all' }, 'mentions not a list'],
  [[1, 2], 'payload as an array'],
]) {
  const r = await decryptSpaceChatMessage(await sealRaw(payload, `bad-${label}`));
  ok(r.result === 'failed', `malformed payload is failed: ${label}`);
}
// The own-key fallback path (no received key) must not park malformed content.
const ownKey = generateSenderKeyBase64();
saveOwnSenderKey({ channelId: OTHER, keyBase64: ownKey, generatedAt: new Date().toISOString() });
{
  const { iv, ct } = await encryptWithSenderKey(ownKey, JSON.stringify({ text: {} }));
  const r = await decryptSpaceChatMessage({ id: 'own-bad', channelId: OTHER, authorId: 'me', authorName: '', text: '', timestamp: base.timestamp, enc: { algo: 'aes-gcm-v1', iv, ct } });
  ok(r.result === 'failed', 'malformed payload under the own key is failed, not missing_key');
}

// ── 2) unread clamp ───────────────────────────────────────────────────────
const future = new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
markChannelRead('ch-u', future);
ok(channelReadAt('ch-u') <= Date.now() + 11 * 60 * 1000, 'a far-future read mark is clamped to now + skew');
// A poisoned mark stored before the clamp existed is overwritten, not kept.
store.set('aregoland_space_chat_read', JSON.stringify({ 'ch-p': future }));
ok(channelReadAt('ch-p') <= Date.now() + 11 * 60 * 1000, 'a stored far-future mark reads as clamped');
const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
markChannelRead('ch-p', hourAgo);
ok(Math.abs(channelReadAt('ch-p') - Date.parse(hourAgo)) < 1000, 'a real mark replaces a stored far-future one');
ok(channelHasUnseen({ id: 'ch-p', lastMessageTime: new Date().toISOString() }) === true, '… so later messages light the dot again');
ok(channelHasUnseen({ id: 'ch-u', lastMessageTime: future }) === false, 'a far-future channel time is ignored');

// ── 3) purgeChannelData ──────────────────────────────────────────────────
for (const c of [CH, OTHER]) {
  store.set('aregoland_space_chats', JSON.stringify({
    ...JSON.parse(store.get('aregoland_space_chats') ?? '{}'),
    [c]: [{ id: `${c}-m`, channelId: c, authorId: AUTHOR, authorName: 'A', text: 't', timestamp: base.timestamp }],
  }));
  markChannelRead(c);
  noteChannelGap(c, true);
  writeDraft(`space-chat:${c}`, 'angefangen');
  rememberFileConsent(c, `${c}-m`);
  addPendingDecrypt(c, { id: `${c}-p`, channelId: c, authorId: AUTHOR, authorName: '', text: '', timestamp: base.timestamp });
  saveOwnSenderKey({ channelId: c, keyBase64: generateSenderKeyBase64(), generatedAt: new Date().toISOString() });
  saveReceivedSenderKey({ senderDeviceId: AUTHOR, channelId: c, keyBase64: key, receivedAt: new Date().toISOString() });
}
await purgeChannelData(CH);
const chats = JSON.parse(store.get('aregoland_space_chats'));
ok(!(CH in chats) && OTHER in chats, 'history of the deleted channel is gone, the other stays');
ok(channelReadAt(CH) === 0 && channelReadAt(OTHER) > 0, 'read marker gone only for the deleted channel');
ok(!channelHasGap(CH) && channelHasGap(OTHER), 'gap marker gone only for the deleted channel');
ok(readDraft(`space-chat:${CH}`) === '' && readDraft(`space-chat:${OTHER}`) === 'angefangen', 'draft gone only for the deleted channel');
ok(!hasFileConsent(CH, `${CH}-m`) && hasFileConsent(OTHER, `${OTHER}-m`), 'file consent (| separator) gone only for the deleted channel');
ok(loadPendingDecrypt(CH).length === 0 && loadPendingDecrypt(OTHER).length === 1, 'pending decrypt gone only for the deleted channel');
const own = JSON.parse(store.get('aregoland_sender_keys') ?? '{}');
ok(!(CH in own) && OTHER in own, 'own sender key gone only for the deleted channel');
const recv = JSON.parse(store.get('aregoland_received_sender_keys') ?? '{}');
ok(!recv[AUTHOR]?.[CH] && !!recv[AUTHOR]?.[OTHER], 'received sender key gone only for the deleted channel');

// ── 4) no Blob persisted as {} ────────────────────────────────────────────
const blob = new Blob([new Uint8Array(9 * 1024 * 1024)], { type: 'video/mp4' });
await saveSpaceChatMessage(OTHER, { ...base, id: 'big', channelId: OTHER, type: 'file', fileHash: 'h', fileSize: blob.size, fileBlob: blob });
const big = loadSpaceChatMessages(OTHER).find(m => m.id === 'big');
ok(!!big && !('fileBlob' in big), 'a refused Blob is not persisted as {}');
ok(big?.fileHash === 'h', '… the message keeps its fingerprint to fetch again');

// ── 5) unreadable history is moved aside ─────────────────────────────────
store.set('aregoland_space_chats', '{kaputt');
await saveSpaceChatMessage(OTHER, { ...base, id: 'after', channelId: OTHER });
ok(store.get('aregoland_space_chats_unreadable') === '{kaputt', 'the unreadable history is kept aside');
ok(loadSpaceChatMessages(OTHER).some(m => m.id === 'after'), '… and the new message is stored');

// ── 6) request never rejects ─────────────────────────────────────────────
let failedCb = 0;
const transport = new SpaceFileTransport({
  channelId: OTHER, myDeviceId: 'me', send: () => true, seal: { channelId: OTHER },
  onFailed: () => { failedCb++; },
});
let threw = false;
try {
  await transport.request({ ...base, id: 'f1', channelId: OTHER, fileHash: 'h1', fileSize: 1024, fileName: 'a', fileMime: 'x' });
} catch { threw = true; }
ok(!threw && failedCb === 1 && !transport.isRunning('f1'), 'request ends with onFailed instead of rejecting when the chunk store is missing');
transport.dispose();

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log('\nAll checks passed.');
