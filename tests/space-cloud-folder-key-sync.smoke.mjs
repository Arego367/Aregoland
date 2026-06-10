// Aufgabe 418f — Smoke-Test für die Ordner-Schlüssel-Verteilung über die
// Haus-Sync (Wolke-Krypto Schritt 2/5).
//
// Schritt 2 ist Orchestrierung (Live-Push über die 1:1-libsignal-Sync +
// persistente Blob-Ablage + lokaler Cache) — die Netz-/IndexedDB-/libsignal-
// Schichten sind in Node nicht nachstellbar. Dieser Test prüft die NEUE reine
// Logik, die ohne diese Schichten verifizierbar ist, indem er sie (wie der
// 418e-Smoke) direkt auf WebCrypto reimplementiert:
//
//   1) Diskriminator: ein `cloud-folder-key`-Payload wird als solcher erkannt,
//      ein Voll-Sync-Payload NICHT (sonst liefe der Schlüssel durch den
//      Voll-Sync-Merge und der Ordner-Schlüssel durch den Schlüssel-Pfad).
//   2) Pro-Empfänger-Nachricht: der Gründer wrappt denselben Ordner-Schlüssel
//      einzeln für zwei Leser; jeder entpackt NUR seine eigene Nachricht, der
//      jeweils andere Blob lässt sich mit dem falschen Private-Key nicht öffnen.
//   3) Recht entziehen + jüngste Generation: nach einer Rotation (neue keyId,
//      späteres set_at) wählt die „loadLatestFolderKey"-Logik die neue
//      Generation; ein Entzogener behält nur die alte und liest damit nur die
//      alten Dateien.
//
// Lauf:  node tests/space-cloud-folder-key-sync.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const enc = new TextEncoder();
const dec = new TextDecoder();

// ── PWv1-Wrap (cross-owner-crypto.ts) ───────────────────────────────────────
const PW_MAGIC = new Uint8Array([0x50, 0x57, 0x76, 0x31]); // "PWv1"
const PW_EPHEMERAL_PK_BYTES = 65;
const PW_IV_BYTES = 12;
const PW_HEADER_LEN = PW_MAGIC.length + PW_EPHEMERAL_PK_BYTES + PW_IV_BYTES;
const HKDF_INFO_PREFIX = 'aregoland/cross-owner/pwcv1';
const FOLDER_KEY_BYTES = 32;

async function deriveWrapKey(shared, recipientDeviceId) {
  const sharedKey = await crypto.subtle.importKey('raw', shared, { name: 'HKDF' }, false, ['deriveKey']);
  const info = enc.encode(`${HKDF_INFO_PREFIX}|${recipientDeviceId}`);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info },
    sharedKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function encryptForRecipient(recipientDeviceId, recipientPub, plaintext) {
  const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sharedBits = await crypto.subtle.deriveBits({ name: 'ECDH', public: recipientPub }, ephemeral.privateKey, 256);
  const aesKey = await deriveWrapKey(sharedBits, recipientDeviceId);
  const iv = crypto.getRandomValues(new Uint8Array(PW_IV_BYTES));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext));
  const ephPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const out = new Uint8Array(PW_HEADER_LEN + ct.length);
  let off = 0;
  out.set(PW_MAGIC, off); off += PW_MAGIC.length;
  out.set(ephPubRaw, off); off += PW_EPHEMERAL_PK_BYTES;
  out.set(iv, off); off += PW_IV_BYTES;
  out.set(ct, off);
  return out;
}

async function decryptFromSender(myPriv, myDeviceId, blob) {
  let off = PW_MAGIC.length;
  const ephPubRaw = blob.slice(off, off + PW_EPHEMERAL_PK_BYTES); off += PW_EPHEMERAL_PK_BYTES;
  const iv = blob.slice(off, off + PW_IV_BYTES); off += PW_IV_BYTES;
  const ct = blob.slice(off);
  const ephPub = await crypto.subtle.importKey('raw', ephPubRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const sharedBits = await crypto.subtle.deriveBits({ name: 'ECDH', public: ephPub }, myPriv, 256);
  const aesKey = await deriveWrapKey(sharedBits, myDeviceId);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct));
}

function generateFolderKey() {
  const keyBytes = crypto.getRandomValues(new Uint8Array(FOLDER_KEY_BYTES));
  const idBytes = crypto.getRandomValues(new Uint8Array(12));
  return { keyId: `fk-${Buffer.from(idBytes).toString('base64url')}`, keyBytes };
}

function packPayload(fk) {
  const idBytes = enc.encode(fk.keyId);
  const out = new Uint8Array(1 + idBytes.length + FOLDER_KEY_BYTES);
  out[0] = idBytes.length;
  out.set(idBytes, 1);
  out.set(fk.keyBytes, 1 + idBytes.length);
  return out.buffer;
}

function unpackPayload(buf) {
  const bytes = new Uint8Array(buf);
  const idLen = bytes[0];
  return { keyId: dec.decode(bytes.slice(1, 1 + idLen)), keyBytes: bytes.slice(1 + idLen) };
}

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));

// wrapFolderKeyForRecipient → Base64-Blob, wie im echten Modul.
async function wrapFolderKeyForRecipient(fk, recipientDeviceId, recipientPub) {
  return b64(await encryptForRecipient(recipientDeviceId, recipientPub, packPayload(fk)));
}
async function unwrapFolderKey(blobB64, myPriv, myDeviceId) {
  const plain = await decryptFromSender(myPriv, myDeviceId, unb64(blobB64));
  return unpackPayload(plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength));
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function makeIdentity(deviceId) {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  return { deviceId, pub: kp.publicKey, priv: kp.privateKey };
}

// ── Logik unter Test (space-cloud-folder-key-sync.ts) ───────────────────────
// Diskriminator (isCloudFolderKeyMessage).
function isCloudFolderKeyMessage(payload) {
  return !!payload && typeof payload === 'object' && payload.kind === 'cloud-folder-key';
}

// „jüngste Generation"-Auswahl (loadLatestFolderKey: Sort nach set_at, neuste zuerst).
function pickLatest(cached) {
  if (cached.length === 0) return null;
  return [...cached].sort((a, b) => (a.setAt < b.setAt ? 1 : a.setAt > b.setAt ? -1 : 0))[0];
}

// Gründer baut die Pro-Empfänger-Nachricht (distributeFolderKey).
async function buildMessage(spaceId, folderId, folderKey, recipient, founderId, setAt) {
  const wrapped = await wrapFolderKeyForRecipient(folderKey, recipient.deviceId, recipient.pub);
  return {
    kind: 'cloud-folder-key',
    space_id: spaceId, folder_id: folderId, key_id: folderKey.keyId,
    wrapped_blob: wrapped, recipient_device_id: recipient.deviceId,
    set_by: founderId, set_at: setAt,
  };
}

// ── 1) Diskriminator ────────────────────────────────────────────────────────
const founder = await makeIdentity('founder@aregoland');
const alice = await makeIdentity('alice@aregoland');
const bob = await makeIdentity('bob@aregoland');

const spaceId = 'space-1';
const folderId = 'folder-A';
const gen1 = generateFolderKey();

const msgAlice = await buildMessage(spaceId, folderId, gen1, alice, founder.deviceId, '2026-06-10T10:00:00.000Z');
expect('cloud-folder-key wird als Schlüssel-Nachricht erkannt', isCloudFolderKeyMessage(msgAlice), true);
expect('Voll-Sync (kein kind) ist KEINE Schlüssel-Nachricht',
  isCloudFolderKeyMessage({ space_id: spaceId, name: 'Haus', members: [] }), false);

// ── 2) Pro-Empfänger-Wrapping ───────────────────────────────────────────────
const msgBob = await buildMessage(spaceId, folderId, gen1, bob, founder.deviceId, '2026-06-10T10:00:00.000Z');

const aliceGot = await unwrapFolderKey(msgAlice.wrapped_blob, alice.priv, alice.deviceId);
expect('Alice entpackt ihren Blob → selber Ordner-Schlüssel', bytesEqual(aliceGot.keyBytes, gen1.keyBytes), true);
expect('Alice bekommt dieselbe keyId', aliceGot.keyId, gen1.keyId);

let bobBlobAliceFails = false;
try {
  await unwrapFolderKey(msgBob.wrapped_blob, alice.priv, bob.deviceId);
} catch { bobBlobAliceFails = true; }
expect('Alice kann Bobs Blob NICHT öffnen', bobBlobAliceFails, true);

// ── 3) Recht entziehen + jüngste Generation ─────────────────────────────────
// Gründer entzieht Bob, erzeugt gen2 und verteilt nur an Alice (späteres set_at).
const gen2 = generateFolderKey();
expect('Rotation: neue keyId', gen2.keyId !== gen1.keyId, true);

const msgAlice2 = await buildMessage(spaceId, folderId, gen2, alice, founder.deviceId, '2026-06-10T12:00:00.000Z');
const aliceGen2 = await unwrapFolderKey(msgAlice2.wrapped_blob, alice.priv, alice.deviceId);

// Alices lokaler Cache: zwei Generationen → jüngste ist gen2.
const aliceCache = [
  { keyId: aliceGot.keyId, keyBytes: aliceGot.keyBytes, setAt: '2026-06-10T10:00:00.000Z' },
  { keyId: aliceGen2.keyId, keyBytes: aliceGen2.keyBytes, setAt: '2026-06-10T12:00:00.000Z' },
];
expect('Alice: jüngste Generation = gen2', pickLatest(aliceCache).keyId, gen2.keyId);

// Bob bekam gen2 nie → sein Cache hat nur gen1, er liest neue Dateien nicht.
const bobGot = await unwrapFolderKey(msgBob.wrapped_blob, bob.priv, bob.deviceId);
const bobCache = [{ keyId: bobGot.keyId, keyBytes: bobGot.keyBytes, setAt: '2026-06-10T10:00:00.000Z' }];
expect('Bob (entzogen): jüngste bekannte Generation bleibt gen1', pickLatest(bobCache).keyId, gen1.keyId);
expect('Bob hat gen2 nicht', bobCache.some((c) => c.keyId === gen2.keyId), false);

if (failed) {
  console.log('\n— space-cloud-folder-key-sync-Smoke (418f) fehlgeschlagen —');
  process.exit(1);
} else {
  console.log('\n— space-cloud-folder-key-sync-Smoke (418f) OK —');
}
