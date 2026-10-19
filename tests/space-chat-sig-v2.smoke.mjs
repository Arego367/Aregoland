// 2957 D1 — the author name of a house chat message is under the signature.
//
// Until 2957 `canonicalContent` covered text, type, file and task fields, but
// not `authorName`: any relaying peer could rename a signed message. New
// messages carry a second signature `sig2` over the v2 form, which adds the
// name; `sig` stays over the old form so old clients (which drop `sig2`) keep
// verifying new messages.
//
//  1. A freshly signed message carries `sig` + `sig2` and verifies.
//  2. A changed `authorName` fails while `sig2` is present.
//  3. 2957g (second stage): without `sig2` only a message written before
//     `SPACE_CHAT_SIG2_REQUIRED_FROM` verifies (stored history); a newer one
//     with `sig2` stripped is refused, and its time is under `sig`.
//  4. An old-client message (v1 only) still verifies; a forged `sig2` on it fails.
//  5. `sig2` travels as a wire field; a non-string is refused at the door.
//  6. Through encrypt → wire → decrypt the message stays valid, and a name
//     forged into the plaintext wire copy is overruled by the sealed one.
//
// Run: npx tsx tests/space-chat-sig-v2.smoke.mjs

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

const {
  signSpaceChatMessage,
  verifySpaceChatMessage,
  acceptIncomingWire,
  encryptSpaceChatMessageWithKey,
  decryptSpaceChatMessage,
  SPACE_CHAT_SIG_VERSION,
  SPACE_CHAT_SIG2_REQUIRED_FROM,
} = await import('../src/app/lib/space-chats.ts');
const { saveReceivedSenderKey } = await import('../src/app/lib/sender-keys.ts');
const { generateSenderKeyBase64, deriveDeviceIdFromJwk, signData } = await import('../src/app/auth/crypto.ts');

let failures = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { failures++; console.error(`✗ ${label}`); }
}

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
const AUTHOR = await deriveDeviceIdFromJwk(publicKeyJwk);
const signingKey = { keyType: 'jwk', privateKeyJwk };
const CHANNEL = 'chan-sig-v2';

const base = {
  id: 'm-1', channelId: CHANNEL, authorId: AUTHOR, authorName: 'Alice Beispiel',
  text: 'hallo haus', timestamp: '2026-10-05T10:00:00.000Z',
};

// ── 1. sign + verify ────────────────────────────────────────────────────────
ok(SPACE_CHAT_SIG_VERSION === 2, 'the v2 canonical carries version 2');
const signed = await signSpaceChatMessage(base, signingKey, publicKeyJwk);
ok(typeof signed.sig === 'string' && typeof signed.sig2 === 'string' && signed.sig !== signed.sig2,
  'a new message carries both signatures');
ok(await verifySpaceChatMessage(signed) === 'valid', 'the new message verifies');

// ── 2. tampered authorName ──────────────────────────────────────────────────
ok(await verifySpaceChatMessage({ ...signed, authorName: 'Mallory' }) === 'invalid',
  'a changed authorName fails while sig2 is present');
ok(await verifySpaceChatMessage({ ...signed, authorName: '' }) === 'invalid',
  'an emptied authorName fails');
ok(await verifySpaceChatMessage({ ...signed, text: 'anders' }) === 'invalid',
  'the text is still covered');
ok(await verifySpaceChatMessage({ ...signed, sig2: signed.sig }) === 'invalid',
  'the v1 signature does not pass as sig2 (version tag in the v2 form)');

// ── 3. sig2 required from the cut-off on (2957g) ────────────────────────────
const { sig2: _drop, ...asOldClientSees } = signed;
ok(await verifySpaceChatMessage(asOldClientSees) === 'valid',
  'a message from before the cut-off without sig2 still verifies over the v1 form (history)');
const fresh = await signSpaceChatMessage({ ...base, id: 'm-new', timestamp: new Date(SPACE_CHAT_SIG2_REQUIRED_FROM + 60_000).toISOString() }, signingKey, publicKeyJwk);
ok(await verifySpaceChatMessage(fresh) === 'valid', 'a message after the cut-off with sig2 verifies');
const { sig2: _drop2, ...freshStripped } = fresh;
ok(await verifySpaceChatMessage(freshStripped) === 'invalid', 'after the cut-off a message without sig2 is refused');
ok(await verifySpaceChatMessage({ ...freshStripped, timestamp: base.timestamp }) === 'invalid',
  'backdating a stripped message breaks sig (the time is signed)');

// ── 4. old (v1-only) message still verifies ─────────────────────────────────
async function sha256Hex(s) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}
// The v1 form exactly as old clients built it (five fixed fields, no name).
const v1Content = JSON.stringify({ text: base.text, type: 'text', fileData: '', fileName: '', fileMime: '' });
const v1Payload = JSON.stringify({
  senderDeviceId: AUTHOR, channelId: CHANNEL, timestamp: base.timestamp, contentHash: await sha256Hex(v1Content),
});
const oldMsg = { ...base, id: 'm-old', sig: await signData(signingKey, v1Payload), senderPublicKeyJwk: publicKeyJwk };
ok(await verifySpaceChatMessage(oldMsg) === 'valid', 'an old-client message still verifies (v1 form)');
ok(await verifySpaceChatMessage({ ...oldMsg, authorName: 'Anderer Name' }) === 'valid',
  'v1 never covered the name — an old message keeps verifying with any name (unchanged behaviour)');
ok(await verifySpaceChatMessage({ ...oldMsg, sig2: oldMsg.sig }) === 'invalid',
  'a forged sig2 on an old message fails');
ok(await verifySpaceChatMessage({ ...base, id: 'm-unsigned' }) === 'unsigned', 'an unsigned message stays unsigned');

// ── 5. sig2 on the wire ─────────────────────────────────────────────────────
const wire = acceptIncomingWire(signed, CHANNEL);
ok(wire && wire.sig2 === signed.sig2, 'acceptIncomingWire keeps sig2 (wire field)');
ok(acceptIncomingWire({ ...signed, sig2: 7 }, CHANNEL) === null, 'a non-string sig2 is refused at the door');
ok(await verifySpaceChatMessage({ ...signed, sig2: 7 }) === 'invalid', 'the verifier refuses a non-string sig2');

// ── 6. through the sealed path ──────────────────────────────────────────────
const key = generateSenderKeyBase64();
saveReceivedSenderKey({ senderDeviceId: AUTHOR, channelId: CHANNEL, keyBase64: key, receivedAt: '2026-10-05T10:00:00.000Z' });
const sealed = await encryptSpaceChatMessageWithKey(signed, key);
ok(typeof sealed.sig2 === 'string' && sealed.authorName === '', 'the sealed wire form carries sig2 and no plaintext name');
const arrived = acceptIncomingWire({ ...sealed, authorName: 'Mallory' }, CHANNEL);
const dec = await decryptSpaceChatMessage(arrived);
ok(dec.result === 'decrypted' && dec.msg.authorName === 'Alice Beispiel',
  'the sealed name overrules a name forged into the wire copy');
ok(await verifySpaceChatMessage(dec.msg) === 'valid', 'the decrypted message verifies');

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nAll checks passed.');
