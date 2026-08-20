// Aufgabe 418e — Smoke-Test für den Ordner-Schlüssel-Pfad der Haus-Wolke.
//
// Geprüft werden die Krypto-Primitive aus dem ECHTEN
// `src/app/lib/space-cloud-folder-key.ts` (additiver Pfad neben dem
// MLS-Exporter-Pfad):
//
//   1) Roundtrip Wrap/Unwrap: Gründer wrappt den Ordner-Schlüssel per ECIES
//      (PWv1) für den Leser; der Leser entpackt mit seinem Private-Key und
//      bekommt keyId + keyBytes byte-identisch zurück.
//   2) Fremder (anderes Keypair) kann den Wrap-Blob NICHT entpacken.
//   3) Datei-Roundtrip SFv1: mit dem Ordner-Schlüssel verschlüsselt → mit dem
//      entpackten Schlüssel entschlüsselt → byte-identischer Klartext.
//   4) Recht entziehen: neuer Ordner-Schlüssel hat eine andere keyId + andere
//      Bytes; alte Datei bleibt mit dem alten Schlüssel lesbar, der neue öffnet
//      sie NICHT.
//   5) 1215a: die mitgedeckten Zusatz-Bytes (`aad`) binden ein Stück an seinen
//      Platz — ein vertauschtes Stück geht nicht auf.
//
// 1257i: Bis hierher baute dieser Test PWv1 und SFv1 im Testfile NACH („direkt
// auf WebCrypto, kein Bundler / kein `@/`-Alias") und prüfte damit nur seine
// eigene Kopie — keine Änderung am Modul konnte ihn rot machen. Ein Test, der
// beim Kaputtmachen des Geprüften grün bleibt, belegt nichts (S7). `npx tsx`
// lädt das Modul samt Alias direkt; nachgebaut bleibt nur die Umgebung.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-folder-key.smoke.mjs

// ── Umgebung ────────────────────────────────────────────────────────────────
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
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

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

const {
  generateFolderKey,
  wrapFolderKeyForRecipient,
  unwrapFolderKey,
  encryptFileWithFolderKey,
  decryptFileWithFolderKey,
  decryptFolderKeyBytes,
  isFolderKeyBlob,
  plaintextSizeFromFolderEncrypted,
} = await import('../src/app/lib/space-cloud-folder-key.ts');

const PW_MAGIC = [0x50, 0x57, 0x76, 0x31]; // "PWv1" — Wrap-Hülle
const SF_MAGIC = [0x53, 0x46, 0x76, 0x31]; // "SFv1" — Datei-Blob

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function b64ToBytes(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function blobBytes(blob) { return new Uint8Array(await blob.arrayBuffer()); }

// Umgebung: eine Aregoland-Identität ist ECDSA-P-256 und wird fürs Wrappen als
// ECDH re-importiert (gleiche Kurve) — das Test-Gerät bringt beides mit.
async function makeIdentity() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    publicKeyJwk: await crypto.subtle.exportKey('jwk', kp.publicKey),
    privateKeyJwk: await crypto.subtle.exportKey('jwk', kp.privateKey),
  };
}

// ── 1) Wrap/Unwrap-Roundtrip ────────────────────────────────────────────────
const reader = await makeIdentity();
const readerDeviceId = 'reader@aregoland';
const folderKey = generateFolderKey();
expect('generateFolderKey liefert 32 Byte (AES-256)', folderKey.keyBytes.length, 32);

const wrapped = await wrapFolderKeyForRecipient(folderKey, readerDeviceId, reader.publicKeyJwk);
expect('Wrap-Blob beginnt mit PWv1-Magic', Array.from(b64ToBytes(wrapped).slice(0, 4)), PW_MAGIC);

const unwrapped = await unwrapFolderKey(wrapped, reader.privateKeyJwk, readerDeviceId);
expect('keyId überlebt das Wrappen', unwrapped.keyId, folderKey.keyId);
expect('keyBytes byte-identisch nach Unwrap', bytesEqual(unwrapped.keyBytes, folderKey.keyBytes), true);

// ── 2) Fremder kann nicht entpacken ─────────────────────────────────────────
const stranger = await makeIdentity();
let strangerFailed = false;
try { await unwrapFolderKey(wrapped, stranger.privateKeyJwk, readerDeviceId); } catch { strangerFailed = true; }
expect('Fremdes Keypair kann den Wrap-Blob nicht öffnen', strangerFailed, true);

// Die Geräte-ID hängt in der Schlüssel-Ableitung mit drin: richtiger Schlüssel,
// falsche ID geht NICHT auf.
let wrongIdFailed = false;
try { await unwrapFolderKey(wrapped, reader.privateKeyJwk, 'jemand-anders@aregoland'); } catch { wrongIdFailed = true; }
expect('falsche Empfänger-ID öffnet den Wrap-Blob nicht', wrongIdFailed, true);

// ── 3) Datei-Roundtrip mit dem Ordner-Schlüssel (SFv1) ──────────────────────
const plaintext = enc.encode(
  'Eingeschränkter Ordner: nur die freigegebene Rolle liest diese Datei. ' +
  'Der Server hält nur SFv1-Ciphertext.',
);
const fileBlob = await encryptFileWithFolderKey(folderKey, plaintext.buffer.slice(plaintext.byteOffset, plaintext.byteOffset + plaintext.byteLength));
const fileBytes = await blobBytes(fileBlob);
expect('Datei-Blob beginnt mit SFv1-Magic', Array.from(fileBytes.slice(0, 4)), SF_MAGIC);
expect('isFolderKeyBlob erkennt den eigenen Blob', isFolderKeyBlob(fileBytes), true);
expect('isFolderKeyBlob weist fremde Bytes ab', isFolderKeyBlob(new Uint8Array([1, 2, 3, 4, 5])), false);
// Ein Blob OHNE das SFv1-Magic darf gar nicht erst in die Entschluesselung gehen.
// Ohne diesen Fall bliebe der Magic-Riegel in `decryptFolderKeyBytes` ungeprueft
// (die Gegenprobe lief gruen durch) — er ist der Diskriminator gegen den
// MLS-Pfad, nicht bloss eine Formalitaet.
{
  const fremd = new Uint8Array(64);
  fremd.set([0x53, 0x43, 0x76, 0x31], 0); // "SCv1" = MLS-Exporter-Pfad
  let magicRejected = false;
  try { await decryptFolderKeyBytes(folderKey, fremd); } catch (e) { magicRejected = String(e?.message ?? e).includes('bad_magic'); }
  expect('Blob ohne SFv1-Magic wird am Magic abgewiesen', magicRejected, true);
}
expect('Der Ciphertext enthält den Klartext nicht',
  new TextDecoder().decode(fileBytes).includes('Eingeschränkter Ordner'), false);

const decoded = new Uint8Array(await decryptFileWithFolderKey(unwrapped, fileBlob));
expect('Leser entschlüsselt die Datei byte-identisch', bytesEqual(decoded, plaintext), true);

expect('plaintextSizeFromFolderEncrypted rechnet Hülle + Tag heraus',
  plaintextSizeFromFolderEncrypted(fileBytes.length), plaintext.length);

// Ab Bytes statt ab Blob (1215a) — derselbe Weg.
const decodedBytes = new Uint8Array(await decryptFolderKeyBytes(unwrapped, fileBytes));
expect('decryptFolderKeyBytes liefert dasselbe', bytesEqual(decodedBytes, plaintext), true);

// ── 4) Recht entziehen → neuer Ordner-Schlüssel ─────────────────────────────
const rotated = generateFolderKey();
expect('Rotation: neue keyId', rotated.keyId !== folderKey.keyId, true);
expect('Rotation: andere keyBytes', bytesEqual(rotated.keyBytes, folderKey.keyBytes), false);
const stillReadable = new Uint8Array(await decryptFileWithFolderKey(folderKey, fileBlob));
expect('Alte Datei bleibt mit dem alten Schlüssel lesbar', bytesEqual(stillReadable, plaintext), true);
let newKeyFails = false;
try { await decryptFileWithFolderKey(rotated, fileBlob); } catch { newKeyFails = true; }
expect('Neuer Schlüssel öffnet die alte Datei NICHT', newKeyFails, true);

// ── 5) 1215a: mitgedeckte Zusatz-Bytes binden das Stück an seinen Platz ─────
{
  const buf = enc.encode('Stück 2 von 5');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const aad = enc.encode('eintrag-7|2|5');
  const sealed = await encryptFileWithFolderKey(folderKey, ab, aad);

  let back = null;
  try { back = new Uint8Array(await decryptFileWithFolderKey(folderKey, sealed, aad)); } catch { /* meldet die Zeile darunter */ }
  expect('aad: mit denselben Zusatz-Bytes geht es auf', !!back && bytesEqual(back, buf), true);

  let wrongAad = false;
  try { await decryptFileWithFolderKey(folderKey, sealed, enc.encode('eintrag-7|3|5')); } catch { wrongAad = true; }
  expect('aad: vertauschtes Stück geht NICHT auf', wrongAad, true);

  let noAad = false;
  try { await decryptFileWithFolderKey(folderKey, sealed); } catch { noAad = true; }
  expect('aad: ohne die Zusatz-Bytes geht es NICHT auf', noAad, true);
}

if (failed) {
  console.log('\n— space-cloud-folder-key-Smoke (418e) fehlgeschlagen —');
  process.exit(1);
} else {
  console.log('\n— space-cloud-folder-key-Smoke (418e) OK —');
}
