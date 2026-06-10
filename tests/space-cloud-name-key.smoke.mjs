// Aufgabe 418m — Smoke-Test für die Namens-Verschlüsselung kleiner Räume mit
// dem Space-Namens-Schlüssel (Ordner-Schlüssel, Format `enc:fn1:<keyId>:…`).
//
// Räume unter der MLS-Schwelle hatten keinen Gruppen-Schlüssel und liefen darum
// für Datei-/Ordner-Namen auf Klartext zurück — der Server sah sie. 418m
// schließt dieses letzte Klartext-Loch: die Namen werden mit dem Ordner-
// Schlüssel verschlüsselt, die `keyId` reist im Klartext-Präfix mit (analog der
// `epoch` beim MLS-Namen `enc:sn1:`).
//
// Wie die anderen Wolke-Smokes reimplementiert dieser Test das Format direkt auf
// WebCrypto (kein Bundler / kein `@/`-Alias) und prüft dasselbe Verhalten wie
// `src/app/lib/space-cloud-folder-key.ts`:
//
//   1) Roundtrip: Name → `enc:fn1:<keyId>:<base64>` → zurück byte-identisch.
//   2) Diskriminator: ein fn1-Name wird als solcher erkannt, ein sn1-Name (MLS)
//      und ein Klartext-Name NICHT; `folderKeyIdFromName` liest die keyId.
//   3) Falscher Schlüssel: ein anderer Ordner-Schlüssel entschlüsselt nicht.
//   4) Bindung: die keyId im Präfix ist die des verschlüsselnden Schlüssels.
//
// Lauf:  node tests/space-cloud-name-key.smoke.mjs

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
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const NAME_PREFIX_FN1 = 'enc:fn1:';

function b64Encode(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function b64Decode(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function generateFolderKey() {
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const idBytes = crypto.getRandomValues(new Uint8Array(12));
  const keyId = `fk-${b64Encode(idBytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  return { keyId, keyBytes };
}

function importAesKey(folderKey, usages) {
  return crypto.subtle.importKey('raw', folderKey.keyBytes, { name: 'AES-GCM', length: 256 }, false, usages);
}

// ── Spiegel von space-cloud-folder-key.ts (fn1-Namen) ───────────────────────
function isFolderKeyName(stored) {
  return typeof stored === 'string' && stored.startsWith(NAME_PREFIX_FN1);
}
function folderKeyIdFromName(stored) {
  if (!isFolderKeyName(stored)) return null;
  const rest = stored.slice(NAME_PREFIX_FN1.length);
  const sep = rest.indexOf(':');
  if (sep <= 0) return null;
  return rest.slice(0, sep);
}
async function encryptNameWithFolderKey(folderKey, name) {
  const key = await importAesKey(folderKey, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(name)));
  const out = new Uint8Array(IV_BYTES + ct.length);
  out.set(iv, 0);
  out.set(ct, IV_BYTES);
  return `${NAME_PREFIX_FN1}${folderKey.keyId}:${b64Encode(out)}`;
}
async function decryptNameWithFolderKey(folderKey, stored) {
  const rest = stored.slice(NAME_PREFIX_FN1.length);
  const sep = rest.indexOf(':');
  const raw = b64Decode(rest.slice(sep + 1));
  const key = await importAesKey(folderKey, ['decrypt']);
  const iv = raw.slice(0, IV_BYTES);
  const ct = raw.slice(IV_BYTES);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return dec.decode(pt);
}

const run = async () => {
  const nameKey = generateFolderKey();
  const original = 'Geburtstagsfotos 2026.zip';

  // 1) Roundtrip
  const stored = await encryptNameWithFolderKey(nameKey, original);
  expect('1a fn1-Präfix', stored.startsWith(NAME_PREFIX_FN1), true);
  const back = await decryptNameWithFolderKey(nameKey, stored);
  expect('1b Roundtrip byte-identisch', back, original);

  // 2) Diskriminator
  expect('2a fn1 erkannt', isFolderKeyName(stored), true);
  expect('2b sn1 (MLS) ist kein fn1', isFolderKeyName('enc:sn1:7:AAAA'), false);
  expect('2c Klartext ist kein fn1', isFolderKeyName('Urlaub.pdf'), false);
  expect('2d keyId aus Präfix gelesen', folderKeyIdFromName(stored), nameKey.keyId);
  expect('2e keyId bei Klartext null', folderKeyIdFromName('Urlaub.pdf'), null);

  // 3) Falscher Schlüssel scheitert
  const otherKey = generateFolderKey();
  let rejected = false;
  try { await decryptNameWithFolderKey(otherKey, stored); } catch { rejected = true; }
  expect('3 anderer Ordner-Schlüssel entschlüsselt nicht', rejected, true);

  // 4) Bindung: Der Server sieht im Präfix nur die opake keyId, der Klartext
  //    steckt nicht im Speicherstring.
  expect('4a Klartext nicht im Speicherstring', stored.includes(original), false);
  const overhead = NAME_PREFIX_FN1.length + nameKey.keyId.length + 1; // Präfix + keyId + ':'
  const blobLen = b64Decode(stored.slice(overhead)).length;
  expect('4b Blob = IV + ct + GCM-Tag', blobLen, IV_BYTES + enc.encode(original).length + GCM_TAG_BYTES);
};

run().then(() => {
  console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Checks ok');
  process.exit(failed ? 1 : 0);
}).catch((err) => {
  console.error('Test-Lauf abgebrochen:', err);
  process.exit(1);
});
