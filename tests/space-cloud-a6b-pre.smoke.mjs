// Aufgabe 524ck — Smoke-Test für das client-seitige Seeding der Haus-Wolke-
// Schreibwege (A6b-pre).
//
// Geprüft wird der ECHTE Code aus `src/app/lib/space-cloud-api.ts` und
// `src/app/lib/cloud-storage-adapter.ts`:
//
//   1) DER TRAGENDE RIEGEL — das Brücken-Gate: nur ein Gerät, das die
//      Speicher-Geheimnisse des Ordners hält (eine BRÜCKE), seedet die
//      Kandidaten-Kette. Ein normales Mitglied bekommt KEINE Kette — es mintet
//      nur die IDs lokal und relayt die Bytes über die Brücke. Fällt das Gate,
//      baut ein Mitglied eine Kandidaten-Kette aus Geheimnissen, die es nicht
//      hat, und schiebt die Bytes an einer Brücke vorbei.
//   2) Nur DIREKT-FÄHIGE Slots kommen in die Kette, in Positions-Reihenfolge.
//      Und ein Slot, der zwar DA ist, dessen Adapter sich aber nicht auflösen
//      lässt (Geheimnis noch nicht angekommen), zählt NICHT — sonst entstünde
//      eine Kette, die niemand bedienen kann. Das ist die zweite Hälfte des
//      Brücken-Gates; die erste („Mitglied hat gar keine Slots") allein misst
//      den Adapter-Riegel nicht.
//   3) `storage_key` folgt dem Server-Muster (`space-cloud/<spaceId>/<fileId>`)
//      und ist für ALLE Kandidaten derselbe — eine Datei an mehreren Orten,
//      nicht mehrere Dateien.
//   4) commit-Diskriminator: ein client-seitiger Anbieter schreibt index-only
//      (KEIN Server-Aufruf); onedrive geht weiter über den Server.
//
// Der Test benutzt `fetch` — das ist die UMGEBUNG (die Speicher-Gegenstelle und
// der Server), nicht der Beweis. Beobachtet wird, WELCHE Adresse angefasst wird:
// ein Server-Aufruf an /space-cloud-file/commit heisst „nicht index-only".
//
// 1257ac: Bis hierher importierte dieser Test NULL Zeilen App-Code — er baute
// die Entscheidungs-Logik im Testfile nach und prüfte damit nur seine eigene
// Kopie. Keine Änderung am Modul konnte ihn rot machen (S7). Die Kopf-Begründung
// („hängt an localStorage, crypto, libsignal-Haus-Sync und dem Geheimnis-Store —
// in Node nicht nachstellbar") trug nicht: `npx tsx` lädt das Modul, und der
// Geheimnis-Store IST localStorage.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-a6b-pre.smoke.mjs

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

// UMGEBUNG, nicht Beweis: jede angefasste Adresse wird mitgeschrieben.
const netz = [];
globalThis.fetch = async (url) => {
  netz.push(String(url));
  // Antwort-Form wie der Server sie gibt — sonst braeche der Server-Weg schon am
  // Auswerten ab, und der Diskriminator-Fall unten maesse „kein Server" aus dem
  // falschen Grund.
  const body = { file: {
    id: 'f-server', owner_space_id: 's1', folder_id: 'ordnerA', name: 'b.pdf',
    mime_type: 'application/pdf', size_bytes: 4, storage_provider: 'onedrive',
    storage_key: '', created_by_device_id: '', created_at: '2026-01-01T00:00:00.000Z',
    mls_epoch: null, folder_key_id: null, deletable_after: null,
    recipient_device_id: null, recipient_user_file_id: null,
  } };
  return {
    ok: true, status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body, text: async () => JSON.stringify(body),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
};
const serverCommits = () => netz.filter((u) => u.includes('/space-cloud-file/commit')).length;
const netzLeeren = () => { netz.length = 0; };

// IndexedDB als UMGEBUNG: der Server-Commit-Pfad verschluesselt den Namen und
// greift dafuer auf den libsignal-/MLS-Speicher zu. Ohne IndexedDB bricht er ab,
// bevor er den Server ueberhaupt anfasst — der Test liefe an der Sache vorbei.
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

const SPACE = 's1';
const ORDNER = 'ordnerA';
const ICH = 'devMe';
const ts = '2026-01-01T00:00:00.000Z';

store.set('aregoland_identity', JSON.stringify({
  deviceId: ICH, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'Ich', createdAt: ts,
}));
store.set('aregoland_spaces', JSON.stringify([{ id: SPACE, name: 'Haus', founderId: ICH, rooms: [] }]));
store.set('aregoland_space_index_files', '[]');

const s3 = (position, provider = 'custom-s3') => ({
  id: `${SPACE}:${ORDNER}:${position}`, spaceId: SPACE, folderId: ORDNER, position, provider,
  config: { endpoint: 'https://speicher.example', bucket: 'eimer', region: 'eu' },
  secrets: { accessKey: 'AK', secretKey: 'SK' },
  updatedAt: ts,
});
/** Brücke = dieses Gerät hält die Geheimnis-Slots des Ordners. */
const bruecke = (slots) => store.set('aregoland_space_cloud_folder_secrets', JSON.stringify(slots));

// Echter Signier-Schluessel: der SERVER-Weg unterschreibt den Commit. Ein
// Platzhalter braeche schon beim Import ab — der Test haette dann geglaubt,
// der Server werde nicht angefasst, obwohl er nur nie so weit kam.
const signierPaar = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const signierSchluessel = {
  keyType: 'jwk',
  privateKeyJwk: await crypto.subtle.exportKey('jwk', signierPaar.privateKey),
};

const {
  getSpaceUploadUrl,
  commitSpaceFile,
  buildSpaceDirectAdapterByProvider,
} = await import('../src/app/lib/space-cloud-api.ts');

// UMGEBUNG: der SERVER-Weg verschluesselt den Datei-Namen, bevor er ihn abgibt,
// und braucht dafuer den Namens-Schluessel des Hauses. Ohne ihn braeche er ab,
// bevor er den Server anfasst — und der Diskriminator-Fall unten wuerde das
// Falsche messen (kein Server-Aufruf, aber aus dem falschen Grund).
{
  const { generateFolderKey, SPACE_NAME_FOLDER_ID } = await import('../src/app/lib/space-cloud-folder-key.ts');
  const { cacheFolderKey } = await import('../src/app/lib/space-cloud-folder-key-cache.ts');
  await cacheFolderKey({
    spaceId: SPACE, folderId: SPACE_NAME_FOLDER_ID, folderKey: generateFolderKey(),
    setBy: ICH, setAt: ts,
  });
}

// ── 1) Das Brücken-Gate ─────────────────────────────────────────────────────
{
  // a) BRÜCKE: hält den Geheimnis-Slot → volle Kandidaten-Kette.
  bruecke([s3(0)]);
  const alsBruecke = await getSpaceUploadUrl(signierSchluessel, ICH, SPACE, ORDNER);
  expect('Brücke seedet eine Kandidaten-Kette',
    alsBruecke.candidates.map((c) => c.provider), ['custom-s3']);
  expect('Brücke nennt den Anbieter', alsBruecke.storage_provider, 'custom-s3');
  expect('storage_key folgt dem Server-Muster',
    alsBruecke.storage_key, `space-cloud/${SPACE}/${alsBruecke.file_id}`);
  expect('alle Kandidaten tragen denselben storage_key',
    alsBruecke.candidates.every((c) => c.storage_key === alsBruecke.storage_key), true);
  expect('Brücke: Adapter für den Anbieter auflösbar',
    buildSpaceDirectAdapterByProvider(SPACE, ORDNER, 'custom-s3') !== null, true);

  // b) MITGLIED: kein Geheimnis → KEINE Kette, nur lokal gemintete IDs.
  bruecke([]);
  const alsMitglied = await getSpaceUploadUrl(signierSchluessel, ICH, SPACE, ORDNER);
  expect('Mitglied bekommt KEINEN Anbieter', alsMitglied.storage_provider, '');
  expect('Mitglied bekommt KEINE Anbieter-Kette',
    alsMitglied.candidates.map((c) => c.provider), ['']);
  expect('Mitglied mintet den storage_key trotzdem nach Server-Muster',
    alsMitglied.storage_key, `space-cloud/${SPACE}/${alsMitglied.file_id}`);
  expect('Mitglied: kein Adapter auflösbar',
    buildSpaceDirectAdapterByProvider(SPACE, ORDNER, 'custom-s3'), null);
  expect('… und es geht dabei KEIN Server-Aufruf raus', netz.length, 0);
}

// ── 1c) Slot vorhanden, aber unbrauchbar → trotzdem keine Kette ────────────
// Der Riegel aus (b) haengt daran, dass ein Mitglied GAR KEINE Geheimnis-Slots
// hat. Das ist nur die eine Haelfte. Die andere: ein Slot IST da, aber der
// Adapter laesst sich nicht aufloesen (Geheimnis noch nicht angekommen, Config
// unvollstaendig). Ohne die Adapter-Pruefung entstuende hier eine Kandidaten-
// Kette, die niemand bedienen kann — die Bytes gingen ins Leere, statt sauber
// ueber die Bruecke zu relayen.
{
  bruecke([{
    id: `${SPACE}:${ORDNER}:0`, spaceId: SPACE, folderId: ORDNER, position: 0,
    provider: 'custom-s3', config: {}, secrets: {}, updatedAt: ts,
  }]);
  const seed = await getSpaceUploadUrl(signierSchluessel, ICH, SPACE, ORDNER);
  expect('Slot ohne auflösbaren Adapter ergibt KEINE Kette',
    seed.candidates.map((c) => c.provider), ['']);
  expect('… und keinen Anbieter', seed.storage_provider, '');
}

// ── 2) Nur direkt-fähige Slots, nach Position ───────────────────────────────
{
  // Position 1 ist onedrive (nicht direkt-fähig), 2 und 0 sind S3.
  bruecke([s3(2), s3(1, 'onedrive'), s3(0)]);
  const seed = await getSpaceUploadUrl(signierSchluessel, ICH, SPACE, ORDNER);
  expect('onedrive-Slot fällt aus der Kette',
    seed.candidates.map((c) => c.provider), ['custom-s3', 'custom-s3']);
  expect('… und die Kette steht in Positions-Reihenfolge',
    seed.candidates.map((c) => c.position), [0, 2]);
}

// ── 3) commit-Diskriminator ─────────────────────────────────────────────────
{
  const dateien = () => JSON.parse(store.get('aregoland_space_index_files') ?? '[]');

  netzLeeren();
  store.set('aregoland_space_index_files', '[]');
  await commitSpaceFile(signierSchluessel, ICH, SPACE, {
    file_id: 'f-direkt', folder_id: ORDNER, name: 'a.pdf', mime_type: 'application/pdf',
    size_bytes: 4, storage_key: `space-cloud/${SPACE}/f-direkt`, storage_provider: 'custom-s3',
  });
  expect('client-seitiger Anbieter: KEIN Server-Commit', serverCommits(), 0);
  expect('client-seitiger Anbieter: die Zeile steht im Index',
    dateien().map((f) => f.id), ['f-direkt']);

  netzLeeren();
  store.set('aregoland_space_index_files', '[]');
  await commitSpaceFile(signierSchluessel, ICH, SPACE, {
    file_id: 'f-onedrive', folder_id: ORDNER, name: 'b.pdf', mime_type: 'application/pdf',
    size_bytes: 4, storage_key: `space-cloud/${SPACE}/f-onedrive`, storage_provider: 'onedrive',
  });
  expect('onedrive: geht über den Server', serverCommits() > 0, true);
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlle Prüfungen bestanden.');
process.exit(failed ? 1 : 0);
