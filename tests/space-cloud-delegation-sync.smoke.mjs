// Aufgabe 418w — Smoke-Test für die Delegations-Nachweis-Verteilung über die
// Haus-Sync (Delegation Teil 2 / Schritt 2 von 4).
//
// Schritt 2 ist Orchestrierung (Live-Push über die 1:1-libsignal-Sync +
// persistente Blob-Ablage + lokaler Cache) — die Netz-/IndexedDB-/libsignal-
// Schichten sind in Node nicht nachstellbar. Dieser Test prüft die NEUE reine
// Logik, die ohne diese Schichten verifizierbar ist, indem er sie (wie die
// 418f-/418v-Smokes) direkt auf WebCrypto reimplementiert:
//
//   1) Diskriminator: ein `cloud-delegation`-Payload wird als solcher erkannt,
//      ein Voll-Sync- und ein Ordner-Schlüssel-Payload NICHT.
//   2) Pro-Empfänger-Grant: der Gründer stellt für zwei Mitglieder je einen
//      EIGENEN Grant aus (`grantee_device_id` == der jeweilige Empfänger) und
//      wrappt ihn einzeln; jeder entpackt NUR seine Nachricht, der jeweils
//      andere Blob lässt sich mit dem falschen Private-Key nicht öffnen.
//   3) Roundtrip wrap → unwrap → cache → load: nach dem Entpacken liegt der
//      Grant im (simulierten) Cache und `loadDelegation` liefert ihn zurück; eine
//      Erneuerung (jüngeres issued_at) ersetzt ihn, ein verspäteter alter NICHT.
//   4) skippedNoKey: ein Empfänger ohne gelernten Schlüssel landet in
//      `skippedNoKey`, ohne die Verteilung an die anderen abzubrechen.
//
// Lauf:  node tests/space-cloud-delegation-sync.smoke.mjs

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

const CAP_MANAGE = 'manage';
const DAY_MS = 86_400_000;
const DEFAULT_TTL_DAYS = 30;

// ── PWCv1-Wrap (cross-owner-crypto.ts) ──────────────────────────────────────
const PW_MAGIC = new Uint8Array([0x50, 0x57, 0x76, 0x31]); // "PWv1"
const PW_EPHEMERAL_PK_BYTES = 65;
const PW_IV_BYTES = 12;
const PW_HEADER_LEN = PW_MAGIC.length + PW_EPHEMERAL_PK_BYTES + PW_IV_BYTES;
const HKDF_INFO_PREFIX = 'aregoland/cross-owner/pwcv1';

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

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));

// ── Grant-Erstellung (gespiegelt aus space-cloud-delegation.ts) ─────────────
function grantCanonical(grant) {
  const capsCsv = [...grant.capabilities].sort().join(',');
  return `space-cloud-delegation|${grant.space_id}|${grant.grantee_device_id}|${capsCsv}|${grant.issued_at}|${grant.expires_at}`;
}

async function signData(privateKeyJwk, data) {
  const key = await crypto.subtle.importKey('jwk', privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(data));
  return b64(new Uint8Array(sig));
}

async function createDelegationGrant(args) {
  const ttlDays = args.ttlDays && args.ttlDays > 0 ? args.ttlDays : DEFAULT_TTL_DAYS;
  const issued_at = typeof args.now === 'number' ? args.now : Date.now();
  const expires_at = issued_at + ttlDays * DAY_MS;
  const caps = args.capabilities.length > 0 ? args.capabilities : [CAP_MANAGE];
  const base = { space_id: args.spaceId, grantee_device_id: args.granteeDeviceId, capabilities: caps, issued_at, expires_at };
  const signature = await signData(args.signingPrivateJwk, grantCanonical(base));
  return { v: 1, ...base, founder_id: args.founderDeviceId, founder_public_key_jwk: args.founderPublicKeyJwk, signature };
}

// ── Logik unter Test (space-cloud-delegation-sync.ts) ───────────────────────
// Diskriminator (isCloudDelegationMessage).
function isCloudDelegationMessage(payload) {
  return !!payload && typeof payload === 'object' && payload.kind === 'cloud-delegation';
}

// wrapGrantForRecipient / unwrapGrant → Base64-JSON-Blob, wie im echten Modul.
async function wrapGrant(grant, recipientDeviceId, recipientPub) {
  return b64(await encryptForRecipient(recipientDeviceId, recipientPub, enc.encode(JSON.stringify(grant)).buffer));
}
async function unwrapGrant(blobB64, myPriv, myDeviceId) {
  const plain = await decryptFromSender(myPriv, myDeviceId, unb64(blobB64));
  return JSON.parse(dec.decode(plain));
}

// cacheDelegation/loadDelegation-Kernlogik: ein Eintrag pro (space, grantee);
// jüngeres issued_at gewinnt, ein verspäteter älterer überschreibt nicht.
function makeCache() {
  const store = new Map();
  return {
    cache(grant) {
      const key = `${grant.space_id}::${grant.grantee_device_id}`;
      const existing = store.get(key);
      if (existing && existing.issued_at >= grant.issued_at) return;
      store.set(key, grant);
    },
    load(spaceId, deviceId) {
      return store.get(`${spaceId}::${deviceId}`) ?? null;
    },
  };
}

// distributeDelegation-Kern: pro Empfänger ein eigener Grant; fehlt der Schlüssel
// (lookup wirft), landet er in skippedNoKey statt abzubrechen.
async function distributeDelegation(args) {
  const delivered = [];
  const skippedNoKey = [];
  const messages = [];
  for (const recipient of args.recipients) {
    let pub;
    try {
      pub = args.lookup(recipient);
      if (!pub) throw new Error('no_key');
    } catch {
      skippedNoKey.push(recipient.deviceId);
      continue;
    }
    const grant = await createDelegationGrant({
      spaceId: args.spaceId, granteeDeviceId: recipient.deviceId, capabilities: [CAP_MANAGE],
      signingPrivateJwk: args.founder.signPriv, founderDeviceId: args.founder.deviceId,
      founderPublicKeyJwk: args.founder.signPub, now: args.now,
    });
    const wrapped = await wrapGrant(grant, recipient.deviceId, recipient.pub);
    messages.push({
      kind: 'cloud-delegation', space_id: args.spaceId, grantee_device_id: recipient.deviceId,
      wrapped_blob: wrapped, set_by: args.founder.deviceId, set_at: '2026-06-10T10:00:00.000Z',
    });
    delivered.push(recipient.deviceId);
  }
  return { delivered, skippedNoKey, messages };
}

async function makeMember(deviceId) {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  return { deviceId, pub: kp.publicKey, priv: kp.privateKey };
}
async function makeFounder(deviceId) {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    deviceId,
    signPriv: await crypto.subtle.exportKey('jwk', kp.privateKey),
    signPub: await crypto.subtle.exportKey('jwk', kp.publicKey),
  };
}

const SPACE = 'space-1';
const T0 = 1_700_000_000_000;

const run = async () => {
  const founder = await makeFounder('founder@aregoland');
  const alice = await makeMember('alice@aregoland');
  const bob = await makeMember('bob@aregoland');
  const carol = await makeMember('carol@aregoland'); // ohne gelernten Schlüssel

  // ── 1) Diskriminator ──────────────────────────────────────────────────────
  const sampleMsg = {
    kind: 'cloud-delegation', space_id: SPACE, grantee_device_id: alice.deviceId,
    wrapped_blob: 'x', set_by: founder.deviceId, set_at: '2026-06-10T10:00:00.000Z',
  };
  expect('cloud-delegation wird als Delegations-Nachricht erkannt', isCloudDelegationMessage(sampleMsg), true);
  expect('Voll-Sync (kein kind) ist KEINE Delegations-Nachricht',
    isCloudDelegationMessage({ space_id: SPACE, name: 'Haus', members: [] }), false);
  expect('Ordner-Schlüssel ist KEINE Delegations-Nachricht',
    isCloudDelegationMessage({ kind: 'cloud-folder-key', space_id: SPACE }), false);

  // ── 2/4) Verteilung — Pro-Empfänger-Grant + skippedNoKey ──────────────────
  const lookup = (r) => (r.deviceId === carol.deviceId ? null : r.pub); // Carol: kein Schlüssel
  const dist = await distributeDelegation({
    spaceId: SPACE, recipients: [alice, bob, carol], founder, lookup, now: T0,
  });
  expect('delivered = Alice + Bob', dist.delivered.sort(), [alice.deviceId, bob.deviceId].sort());
  expect('skippedNoKey = Carol (kein Schlüssel, kein Abbruch)', dist.skippedNoKey, [carol.deviceId]);

  const msgAlice = dist.messages.find((m) => m.grantee_device_id === alice.deviceId);
  const msgBob = dist.messages.find((m) => m.grantee_device_id === bob.deviceId);

  const aliceGrant = await unwrapGrant(msgAlice.wrapped_blob, alice.priv, alice.deviceId);
  expect('Alice entpackt ihren Grant → grantee == Alice', aliceGrant.grantee_device_id, alice.deviceId);
  expect('Alice-Grant trägt manage', aliceGrant.capabilities.includes(CAP_MANAGE), true);

  const bobGrant = await unwrapGrant(msgBob.wrapped_blob, bob.priv, bob.deviceId);
  expect('Bob bekam EINEN EIGENEN Grant (grantee == Bob)', bobGrant.grantee_device_id, bob.deviceId);

  let aliceCantOpenBob = false;
  try { await unwrapGrant(msgBob.wrapped_blob, alice.priv, bob.deviceId); } catch { aliceCantOpenBob = true; }
  expect('Alice kann Bobs Grant-Blob NICHT öffnen', aliceCantOpenBob, true);

  // ── 3) Roundtrip wrap → unwrap → cache → load + Erneuerung ─────────────────
  const cache = makeCache();
  cache.cache(aliceGrant);
  expect('loadDelegation liefert Alices gecachten Grant', cache.load(SPACE, alice.deviceId).issued_at, T0);

  // Erneuerung: jüngeres issued_at ersetzt.
  const renewed = await createDelegationGrant({
    spaceId: SPACE, granteeDeviceId: alice.deviceId, capabilities: [CAP_MANAGE],
    signingPrivateJwk: founder.signPriv, founderDeviceId: founder.deviceId,
    founderPublicKeyJwk: founder.signPub, now: T0 + 20 * DAY_MS,
  });
  cache.cache(renewed);
  expect('Erneuerung (jüngeres issued_at) ersetzt den Cache', cache.load(SPACE, alice.deviceId).issued_at, T0 + 20 * DAY_MS);

  // Verspäteter alter Grant darf den jüngeren NICHT überschreiben.
  cache.cache(aliceGrant);
  expect('verspäteter alter Grant überschreibt den jüngeren NICHT', cache.load(SPACE, alice.deviceId).issued_at, T0 + 20 * DAY_MS);

  if (failed) {
    console.error('\n— space-cloud-delegation-sync-Smoke (418w) FEHLGESCHLAGEN —');
    process.exit(1);
  }
  console.log('\n— space-cloud-delegation-sync-Smoke (418w) OK —');
};

run().catch((err) => { console.error(err); process.exit(1); });
