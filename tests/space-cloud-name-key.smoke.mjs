// Aufgabe 418m — Smoke-Test für die Namens-Verschlüsselung kleiner Räume mit
// dem Space-Namens-Schlüssel (Ordner-Schlüssel, Format `enc:fn1:<keyId>:…`).
//
// Räume unter der MLS-Schwelle hatten keinen Gruppen-Schlüssel und liefen darum
// für Datei-/Ordner-Namen auf Klartext zurück — der Server sah sie. 418m
// schließt dieses letzte Klartext-Loch: die Namen werden mit dem Ordner-
// Schlüssel verschlüsselt, die `keyId` reist im Klartext-Präfix mit (analog der
// `epoch` beim MLS-Namen `enc:sn1:`).
//
// Geprüft wird das ECHTE `src/app/lib/space-cloud-folder-key.ts`:
//
//   1) Roundtrip: Name → `enc:fn1:<keyId>:<base64>` → zurück byte-identisch.
//   2) Diskriminator: ein fn1-Name wird als solcher erkannt, ein sn1-Name (MLS)
//      und ein Klartext-Name NICHT; `folderKeyIdFromName` liest die keyId.
//   3) Falscher Schlüssel: ein anderer Ordner-Schlüssel entschlüsselt nicht.
//   4) Bindung: die keyId im Präfix ist die des verschlüsselnden Schlüssels,
//      der Klartext steht nirgends im Speicherstring.
//
// 1257l: Bis hierher baute dieser Test das fn1-Format im Testfile NACH („direkt
// auf WebCrypto, kein Bundler / kein `@/`-Alias") und prüfte damit nur seine
// eigene Kopie — keine Änderung am Modul konnte ihn rot machen. Ein Test, der
// beim Kaputtmachen des Geprüften grün bleibt, belegt nichts (S7).
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-name-key.smoke.mjs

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
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const NAME_PREFIX_FN1 = 'enc:fn1:';

function b64Decode(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const {
  generateFolderKey,
  encryptNameWithFolderKey,
  decryptNameWithFolderKey,
  isFolderKeyName,
  folderKeyIdFromName,
  SPACE_NAME_FOLDER_ID,
} = await import('../src/app/lib/space-cloud-folder-key.ts');

const nameKey = generateFolderKey();
const original = 'Geburtstagsfotos 2026.zip';

// ── 1) Roundtrip ────────────────────────────────────────────────────────────
const stored = await encryptNameWithFolderKey(nameKey, original);
expect('1a fn1-Präfix', stored.startsWith(NAME_PREFIX_FN1), true);
expect('1b Roundtrip byte-identisch', await decryptNameWithFolderKey(nameKey, stored), original);

// Zwei Verschlüsselungen desselben Namens sehen verschieden aus (frischer IV) —
// sonst erkennt der Server gleiche Namen an gleichen Bytes wieder.
expect('1c zweimal derselbe Name ergibt verschiedene Speicherstrings',
  (await encryptNameWithFolderKey(nameKey, original)) !== stored, true);

// ── 2) Diskriminator ────────────────────────────────────────────────────────
expect('2a fn1 erkannt', isFolderKeyName(stored), true);
expect('2b sn1 (MLS) ist kein fn1', isFolderKeyName('enc:sn1:7:AAAA'), false);
expect('2c Klartext ist kein fn1', isFolderKeyName('Urlaub.pdf'), false);
expect('2d keyId aus Präfix gelesen', folderKeyIdFromName(stored), nameKey.keyId);
expect('2e keyId bei Klartext null', folderKeyIdFromName('Urlaub.pdf'), null);
expect('2f keyId bei fn1 ohne Trenner null', folderKeyIdFromName('enc:fn1:'), null);

// ── 3) Falscher Schlüssel scheitert ─────────────────────────────────────────
const otherKey = generateFolderKey();
let rejected = false;
try { await decryptNameWithFolderKey(otherKey, stored); } catch { rejected = true; }
expect('3 anderer Ordner-Schlüssel entschlüsselt nicht', rejected, true);

// ── 4) Bindung + kein Klartext im Speicherstring ────────────────────────────
expect('4a Klartext nicht im Speicherstring', stored.includes(original), false);
const overhead = NAME_PREFIX_FN1.length + nameKey.keyId.length + 1; // Präfix + keyId + ':'
expect('4b Blob = IV + ct + GCM-Tag',
  b64Decode(stored.slice(overhead)).length,
  IV_BYTES + enc.encode(original).length + GCM_TAG_BYTES);

// ── 5) Der Sentinel für den Raum-Namens-Schlüssel ───────────────────────────
// Echte Ordner tragen server-vergebene IDs; dieser Wert darf nie mit einer
// kollidieren, sonst liefe der Raum-Namens-Schlüssel in einen echten Ordner.
expect('5 Sentinel-Ordner-Id für den Raum-Namens-Schlüssel', SPACE_NAME_FOLDER_ID, '__space-names__');

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Checks ok');
process.exit(failed ? 1 : 0);
