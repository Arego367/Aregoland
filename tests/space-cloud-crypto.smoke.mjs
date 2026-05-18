// Aufgabe 1224a — Smoke-Test für die Haus-Wolke-E2E-Krypto.
//
// Verifiziert den Krypto-Pfad, den `src/app/lib/space-cloud-crypto.ts` im
// Browser fährt — aber direkt auf den ts-mls-API-Calls + WebCrypto, ohne
// die IndexedDB-Persistenz (Node hat keine IDB; der `cloud-exporter-cache`
// ist eine triviale put/get-Schicht und durch sich selbst abgedeckt).
//
//   1) Bootstrap + Welcome: Alice (Gründer) und Bob (Joiner) sind in
//      derselben MLS-Epoch.
//   2) Beide leiten mit `mlsExporter` denselben 32-Byte-Schlüssel aus dem
//      Exporter-Secret ihrer Epoch ab (Label `aregoland/space-cloud/
//      file-key/v1`, Context `space=…|epoch=…`).
//   3) Alice verschlüsselt eine Datei (Blob-Layout `SCv1` Magic + IV +
//      Ciphertext mit GCM-Tag). Bob entschlüsselt sie und bekommt die
//      Klartext-Bytes byte-identisch zurück.
//   4) Charlie (nicht in der Gruppe) hat keinen Exporter und kann nichts
//      ableiten — die Datei bleibt für ihn Daten-Brei (verifiziert per
//      Random-Key-Ableitung, der den Decrypt mit `OperationError`
//      scheitern lässt).
//
// Lauf:  node tests/space-cloud-crypto.smoke.mjs

import {
  createGroup,
  joinGroup,
  createCommit,
  getCiphersuiteImpl,
  getCiphersuiteFromName,
  defaultCapabilities,
  defaultLifetime,
  emptyPskIndex,
  generateKeyPackage,
  mlsExporter,
} from 'ts-mls';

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

const KEY_LABEL = 'aregoland/space-cloud/file-key/v1';
const MAGIC = new Uint8Array([0x53, 0x43, 0x76, 0x31]); // "SCv1"
const IV_BYTES = 12;
const HEADER_LEN = MAGIC.length + IV_BYTES;

const enc = new TextEncoder();

function exporterContext(spaceId, epoch) {
  return enc.encode(`space=${spaceId}|epoch=${epoch}`);
}

async function deriveAesKey(state, spaceId, epoch, impl) {
  const raw = await mlsExporter(
    state.keySchedule.exporterSecret,
    KEY_LABEL,
    exporterContext(spaceId, epoch),
    32,
    impl,
  );
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function encryptSpaceFile(state, spaceId, plaintext, impl) {
  const epoch = Number(state.groupContext.epoch);
  const key = await deriveAesKey(state, spaceId, epoch, impl);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  const ct = new Uint8Array(ctBuf);
  const out = new Uint8Array(HEADER_LEN + ct.length);
  let off = 0;
  out.set(MAGIC, off); off += MAGIC.length;
  out.set(iv, off); off += IV_BYTES;
  out.set(ct, off);
  return { blob: out, epoch };
}

async function decryptSpaceFile(state, spaceId, blob, epoch, impl) {
  for (let i = 0; i < MAGIC.length; i++) {
    if (blob[i] !== MAGIC[i]) throw new Error('bad_magic');
  }
  const iv = blob.slice(MAGIC.length, MAGIC.length + IV_BYTES);
  const ct = blob.slice(HEADER_LEN);
  const key = await deriveAesKey(state, spaceId, epoch, impl);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const impl = await getCiphersuiteImpl(
  getCiphersuiteFromName('MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519'),
);
const SPACE_ID = 'space-cloud-crypto-smoke';
const groupId = enc.encode(`aregoland-space:${SPACE_ID}`);

// ── 1) Bootstrap + Welcome ───────────────────────────────────────────────────
const alice = await generateKeyPackage(
  { credentialType: 'basic', identity: enc.encode('alice@aregoland') },
  defaultCapabilities(),
  defaultLifetime,
  [],
  impl,
);
let aliceState = await createGroup(groupId, alice.publicPackage, alice.privatePackage, [], impl);

const bob = await generateKeyPackage(
  { credentialType: 'basic', identity: enc.encode('bob@aregoland') },
  defaultCapabilities(),
  defaultLifetime,
  [],
  impl,
);

const commitForBob = await createCommit(
  { state: aliceState, cipherSuite: impl },
  { extraProposals: [{ proposalType: 'add', add: { keyPackage: bob.publicPackage } }] },
);
aliceState = commitForBob.newState;
let bobState = await joinGroup(
  commitForBob.welcome,
  bob.publicPackage,
  bob.privatePackage,
  emptyPskIndex,
  impl,
  aliceState.ratchetTree,
);
expect(
  'Alice + Bob teilen die MLS-Epoch nach Welcome',
  String(bobState.groupContext.epoch),
  String(aliceState.groupContext.epoch),
);

// ── 2) Beide leiten denselben Datei-Schlüssel ab ─────────────────────────────
const aliceRaw = await mlsExporter(
  aliceState.keySchedule.exporterSecret, KEY_LABEL,
  exporterContext(SPACE_ID, Number(aliceState.groupContext.epoch)), 32, impl,
);
const bobRaw = await mlsExporter(
  bobState.keySchedule.exporterSecret, KEY_LABEL,
  exporterContext(SPACE_ID, Number(bobState.groupContext.epoch)), 32, impl,
);
expect('Datei-Schlüssel byte-identisch (Alice vs. Bob)',
  Array.from(aliceRaw),
  Array.from(bobRaw),
);
expect('Datei-Schlüssel hat 32 Byte (AES-256)', aliceRaw.length, 32);

// ── 3) Roundtrip: Alice encrypt → Bob decrypt ────────────────────────────────
const plaintext = enc.encode(
  'Akte 2026-05-18: MLS-E2E ist im Aregoland-Haus-Wolke-Pfad live. ' +
  'Dieser Inhalt soll für Bob lesbar sein, für jeden Nicht-Member nicht.',
);
const { blob: cipherBlob, epoch } = await encryptSpaceFile(aliceState, SPACE_ID, plaintext, impl);
expect('Blob beginnt mit SCv1-Magic', Array.from(cipherBlob.slice(0, 4)), Array.from(MAGIC));
expect('Blob ist größer als Klartext (Header + Tag)',
  cipherBlob.length > plaintext.length, true);

const decoded = await decryptSpaceFile(bobState, SPACE_ID, cipherBlob, epoch, impl);
expect('Bob entschlüsselt zu byte-identischem Klartext',
  bytesEqual(decoded, plaintext), true);

// ── 4) Charlie (nicht in der Gruppe) ─────────────────────────────────────────
// Charlie hat keinen MLS-State zu dieser Gruppe — er kann den Exporter
// nicht berechnen. Wir simulieren das, indem wir einen Zufalls-Schlüssel
// nehmen und beweisen, dass AES-GCM fail-closed ist.
const fakeKey = await crypto.subtle.importKey(
  'raw', crypto.getRandomValues(new Uint8Array(32)),
  { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
);
const iv = cipherBlob.slice(MAGIC.length, MAGIC.length + IV_BYTES);
const ct = cipherBlob.slice(HEADER_LEN);
let charlieFailed = false;
try {
  await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, fakeKey, ct);
} catch {
  charlieFailed = true;
}
expect('Nicht-Member kann die Datei nicht entschlüsseln', charlieFailed, true);

// ── 5) Forward Secrecy: nach Commit (neue Epoch) ändert sich der Schlüssel ──
// Neue Epoch → Exporter rotiert. Old-Epoch-Files bleiben mit dem alten
// Schlüssel lesbar (so wie wir das hier oben gezeigt haben), aber der neue
// Schlüssel ist ein anderer.
const oldRaw = aliceRaw;
const updateCommit = await createCommit(
  { state: aliceState, cipherSuite: impl },
  { extraProposals: [] },
);
aliceState = updateCommit.newState;
const newRaw = await mlsExporter(
  aliceState.keySchedule.exporterSecret, KEY_LABEL,
  exporterContext(SPACE_ID, Number(aliceState.groupContext.epoch)), 32, impl,
);
let rotated = false;
for (let i = 0; i < oldRaw.length; i++) if (oldRaw[i] !== newRaw[i]) { rotated = true; break; }
expect('Forward Secrecy: neuer Epoch → neuer Schlüssel', rotated, true);

if (failed) {
  console.log('\n— space-cloud-crypto-Smoke (1224a) fehlgeschlagen —');
  process.exit(1);
} else {
  console.log('\n— space-cloud-crypto-Smoke (1224a) OK —');
}
