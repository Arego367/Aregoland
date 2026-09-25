// Aufgabe 418n — Smoke-Test für die Ordner-Schlüssel-Nachverteilung bei Beitritt
// (Klein-Raum-Pendant zum MLS-Welcome).
//
// Geprüft wird das ECHTE `redistributeFolderKeysToMember`
// (`src/app/lib/space-cloud-folder-key-sync.ts`) samt echtem Schlüssel-Cache
// (`space-cloud-folder-key-cache.ts`) und echtem Freigabe-Merker
// (`space-cloud-folder-share-policy.ts`):
//
//   1) Jüngste-Generation-pro-Ordner (`loadLatestFolderKeysForSpace`): mehrere
//      keyId-Generationen pro Ordner → nachgereicht wird nur die jüngste.
//   2) DER TRAGENDE RIEGEL (418h): eingeschränkte Ordner (Freigabe-Merker
//      `mode==='restricted'`) werden ÜBERSPRUNGEN — ein Beitritt gewährt sie
//      NICHT automatisch, das bleibt die ausdrückliche Freigabe-Entscheidung
//      des Gründers. Der Namens-Schlüssel (`SPACE_NAME_FOLDER_ID`) ist NIE
//      eingeschränkt und wird immer nachgereicht, auch wenn jemand ihm einen
//      `restricted`-Merker verpasst.
//   3) Kein Schlüssel-Wechsel: der Neue bekommt die BESTEHENDEN Generationen —
//      es wird keine neue keyId gemintet (er soll ja die ALTEN Dateien lesen;
//      das Entziehen rotiert, das Beitreten nicht).
//   4) Der Verteiler reicht sich selbst nichts nach.
//
// 1257k: Bis hierher importierte dieser Test NULL Zeilen App-Code — er
// reimplementierte die Auswahl-Logik von `redistributeFolderKeysToMember` im
// Testfile und prüfte damit nur seine eigene Kopie. Keine Änderung am Modul
// konnte ihn rot machen (S7). Die Kopf-Begründung („IndexedDB-Cache +
// localStorage + libsignal-Sync — in Node nicht nachstellbar") trug nicht:
// `npx tsx` lädt die Module, IndexedDB kommt als UMGEBUNG dazu.
//
// Nachgebaut ist ausschliesslich die Umgebung: localStorage, IndexedDB, DOM.
// Der Live-Push (`sendSpaceSync`) laeuft echt ins Leere — er ist
// fire-and-forget; die AUSWAHL davor ist die geprueffte Arbeit.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-rejoin-key.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => '' });

const { installIndexedDbShim } = await import('./indexeddb-shim.mjs');
installIndexedDbShim();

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

const GRUENDER = 'devFounder';
const NEUER = 'devJoiner';
const SPACE = 's1';

async function keyPaar() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    publicKeyJwk: await crypto.subtle.exportKey('jwk', kp.publicKey),
    privateKeyJwk: await crypto.subtle.exportKey('jwk', kp.privateKey),
  };
}
const neuer = await keyPaar();

store.set('aregoland_identity', JSON.stringify({
  deviceId: GRUENDER, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'Gruender', createdAt: '2026-01-01T00:00:00.000Z',
}));
// Der Schlüssel des Neuen ist gelernt — sonst landete alles in `skippedNoKey`
// und der Riegel, um den es hier geht, käme gar nicht erst zum Zug.
store.set('aregoland_learned_identity_keys', JSON.stringify({
  [NEUER]: { jwk: neuer.publicKeyJwk, name: 'Neuer', ts: 1 },
}));

const {
  redistributeFolderKeysToMember,
} = await import('../src/app/lib/space-cloud-folder-key-sync.ts');
const { SPACE_NAME_FOLDER_ID } = await import('../src/app/lib/space-cloud-folder-key.ts');
const {
  cacheFolderKey,
  loadLatestFolderKeysForSpace,
  loadAllFolderKeyGenerationsForSpace,
} = await import('../src/app/lib/space-cloud-folder-key-cache.ts');

const fk = (keyId, byte) => ({ keyId, keyBytes: new Uint8Array(32).fill(byte) });
const merker = (folderId, mode) => store.set(
  `aregoland_space_folder_share:${SPACE}:${folderId}`,
  JSON.stringify({ mode, roles: [], memberDeviceIds: [], keyId: '', setAt: '2026-01-01T00:00:00.000Z' }),
);

// Bestand des Annehmenden: offener Ordner mit ZWEI Generationen, ein
// eingeschränkter Ordner, und der Namens-Schlüssel.
await cacheFolderKey({ spaceId: SPACE, folderId: 'offen', folderKey: fk('fk-alt', 1), setBy: GRUENDER, setAt: '2026-01-01T00:00:00.000Z' });
await cacheFolderKey({ spaceId: SPACE, folderId: 'offen', folderKey: fk('fk-neu', 2), setBy: GRUENDER, setAt: '2026-06-01T00:00:00.000Z' });
await cacheFolderKey({ spaceId: SPACE, folderId: 'eng', folderKey: fk('fk-eng', 3), setBy: GRUENDER, setAt: '2026-02-01T00:00:00.000Z' });
await cacheFolderKey({ spaceId: SPACE, folderId: SPACE_NAME_FOLDER_ID, folderKey: fk('fk-namen', 4), setBy: GRUENDER, setAt: '2026-02-01T00:00:00.000Z' });
merker('eng', 'restricted');
merker('offen', 'all');
// Auch der Namens-Ordner bekommt einen `restricted`-Merker verpasst — er muss
// TROTZDEM mitgehen, sonst sähe der Neue die Raum-Namen nicht.
merker(SPACE_NAME_FOLDER_ID, 'restricted');

// ── 1) Jüngste Generation pro Ordner ────────────────────────────────────────
{
  const jetzt = await loadLatestFolderKeysForSpace(SPACE);
  expect('jüngste Generation pro Ordner gewählt',
    jetzt.get('offen')?.keyId, 'fk-neu');
  expect('jeder Ordner genau einmal',
    [...jetzt.keys()].sort(), ['eng', 'offen', SPACE_NAME_FOLDER_ID].sort());
}

const vorher = (await loadAllFolderKeyGenerationsForSpace(SPACE)).map((g) => g.folderKey.keyId).sort();

// ── 2) Der tragende Riegel: eingeschränkt bleibt eingeschränkt ──────────────
const res = await redistributeFolderKeysToMember({
  spaceId: SPACE, newMemberDeviceId: NEUER, founderDeviceId: GRUENDER,
});
expect('eingeschränkter Ordner wird NICHT nachgereicht',
  res.folderIds.includes('eng'), false);
expect('… und ist als übersprungen ausgewiesen',
  res.skippedRestricted, ['eng']);
expect('offener Ordner wird nachgereicht',
  res.folderIds.includes('offen'), true);
expect('Namens-Schlüssel geht IMMER mit, auch mit restricted-Merker',
  res.folderIds.includes(SPACE_NAME_FOLDER_ID), true);
expect('der Schlüssel des Neuen war gelernt — nichts zurückgehalten',
  res.skippedNoKey, false);

// ── 3) Kein Schlüssel-Wechsel beim Beitritt ─────────────────────────────────
{
  const nachher = (await loadAllFolderKeyGenerationsForSpace(SPACE)).map((g) => g.folderKey.keyId).sort();
  expect('Beitritt mintet KEINE neue Generation (der Neue soll alte Dateien lesen)',
    nachher, vorher);
}

// ── 4) Der Verteiler reicht sich selbst nichts nach ─────────────────────────
{
  const selbst = await redistributeFolderKeysToMember({
    spaceId: SPACE, newMemberDeviceId: GRUENDER, founderDeviceId: GRUENDER,
  });
  expect('an sich selbst wird nichts nachgereicht', selbst.folderIds, []);
}

// ── 5) What reaches the wire (2373c) ────────────────────────────────────────
// Section 2 judges the restricted rule by the REPORT the function returns. A
// key sent anyway (a `distributeFolderKey(...)` in front of the
// `skippedRestricted.push`) keeps that report intact. So here both real
// functions are cut out of the module and driven together, with the file's
// own imports; only `sendSpaceSync` — the live push — is a recorder. What it
// receives is what the joiner gets.
{
  const { cut, drive, importsFor } = await import('./harness/source-reader.mjs');
  const SYNC = 'src/app/lib/space-cloud-folder-key-sync.ts';
  const real = await importsFor(SYNC, [
    'wrapFolderKeyForRecipient', 'SPACE_NAME_FOLDER_ID', 'cacheFolderKey', 'loadLatestFolderKeysForSpace',
    'lookupRecipientPublicKey', 'loadFolderSharePolicy',
  ]);
  const wire = [];
  const sendSpaceSync = async (recipient, message) => { wire.push({ recipient, message }); };
  const distCut = cut(SYNC, 'distributeFolderKey');
  const redisCut = cut(SYNC, 'redistributeFolderKeysToMember');
  expect('5-0 both functions are cut from the module', [!!distCut.node, !!redisCut.node], [true, true]);
  if (distCut.node && redisCut.node) {
    const dist = drive(distCut.text, { ...real, sendSpaceSync }, { strict: true, name: SYNC });
    const redis = drive(redisCut.text, { ...real, distributeFolderKey: dist.value }, { strict: true, name: SYNC });
    let err = null;
    try { await redis.value({ spaceId: SPACE, newMemberDeviceId: NEUER, founderDeviceId: GRUENDER }); } catch (e) { err = String(e); }
    expect('5a the driven join runs through without error', err, null);
    const sent = wire.filter((w) => w.recipient === NEUER).map((w) => w.message);
    // Counter-probe: the driven path really pushes — open folder and name key arrive.
    expect('5b open folder and name key reach the joiner on the wire (the path runs)',
      [`offen:fk-neu`, `${SPACE_NAME_FOLDER_ID}:fk-namen`].every((k) => sent.some((m) => `${m.folder_id}:${m.key_id}` === k)),
      true);
    expect('5c the restricted folder key never reaches the joiner',
      sent.filter((m) => m.folder_id === 'eng' || m.key_id === 'fk-eng').length, 0);
    expect('5d nothing is pushed to anyone but the joiner',
      wire.filter((w) => w.recipient !== NEUER).length, 0);
  }
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Prüfungen bestanden.');
process.exit(failed ? 1 : 0);
