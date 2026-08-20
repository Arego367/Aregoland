// Aufgabe 548g — Smoke-Test für die client-direkte Anbieter-Wallet
// (`cloud-provider-api.ts` + `cloud-folder-secret-sync.ts`).
//
// Geprüft wird der ECHTE Modul-Code:
//
//   1) Anlegen: die Secret-Felder wandern in den Geheimnis-Store, der Rest
//      (non-secret) in den `providerAccountRef`-Index. Beim NextCloud-Konto
//      gilt das Passwort als Secret. Im Index darf das Geheimnis NICHT stehen —
//      der Index reist P2P zwischen den eigenen Geräten.
//   2) `account_id`-Deref: eine Ordner-Ketten-Position, die nur ein Konto
//      referenziert, hydratisiert die volle Adapter-Config aus Konto-Config +
//      Konto-Geheimnis.
//   3) „Genutzt in Ordnern" + Belegt: Ketten-Positionen, die ein Konto per
//      `account_id` referenzieren, ergeben die Ordner-Liste; Belegt = Summe der
//      Datei-Größen in diesen Ordnern UND ihren Unterordnern (vererbte Kette).
//   4) Löschen: Index-Record UND Geheimnis verschwinden — ein zurückbleibendes
//      Geheimnis wäre ein Zugang ohne sichtbares Konto.
//
// 1257w: Bis hierher baute dieser Test die Trennung und die Belegt-Rechnung im
// Testfile NACH und prüfte damit nur seine eigene Kopie — keine Änderung am
// Modul konnte ihn rot machen. Ein Test, der beim Kaputtmachen des Geprüften
// grün bleibt, belegt nichts (S7). Die Begründung („hängt an localStorage +
// device-sync-P2P — in Node nicht nachstellbar") trägt nicht.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/cloud-wallet-accounts.smoke.mjs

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
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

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

store.set('aregoland_identity', JSON.stringify({
  deviceId: 'devMe', publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'Ich', createdAt: '2026-01-01T00:00:00.000Z',
}));

const {
  createNextcloudAccount,
  createCredProviderAccount,
  listProviderAccounts,
  deleteProviderAccount,
} = await import('../src/app/lib/cloud-provider-api.ts');
const { getWalletAccountSecret } = await import('../src/app/lib/cloud-folder-secret-sync.ts');
const { readRecord, readRecords, saveAndBroadcastRecord, stampUpdatedAt } = await import(
  '../src/app/lib/cloud-index-sync.ts'
);

const key = { keyType: 'jwk', privateKeyJwk: { kty: 'EC', crv: 'P-256', d: 'd', x: 'x', y: 'y' } };
const ME = 'devMe';

// ── 1) Anlegen: Geheimnis getrennt vom Index ────────────────────────────────
const konto = await createNextcloudAccount(key, ME, {
  label: 'Meine Wolke', url: 'https://wolke.example', username: 'anna', password: 'geheim',
});
{
  const rec = readRecord('providerAccountRef', konto.id);
  expect('Konto liegt im Index', !!rec, true);
  expect('das NextCloud-Passwort gilt als Geheimnis',
    getWalletAccountSecret(konto.id), { password: 'geheim' });
  expect('im Index steht KEIN Passwort',
    Object.prototype.hasOwnProperty.call(rec?.config ?? {}, 'password'), false);
  expect('der offene Teil steht vollständig im Index',
    { url: rec?.config?.url, username: rec?.config?.username },
    { url: 'https://wolke.example', username: 'anna' });
  // Der Index reist P2P — sein serialisierter Inhalt darf das Passwort nirgends tragen.
  expect('das Passwort steht nirgends im Index-Speicher',
    String(localStorage.getItem('aregoland_cloud_index_providers')).includes('geheim'), false);
}

// ── 2) account_id-Deref: Konto-Config + Konto-Geheimnis = volle Adapter-Config ─
{
  const rec = readRecord('providerAccountRef', konto.id);
  const voll = { ...(rec?.config ?? {}), ...(getWalletAccountSecret(konto.id) ?? {}) };
  expect('volle Config trägt Zugang UND Geheimnis',
    voll, { url: 'https://wolke.example', username: 'anna', password: 'geheim' });
}

// ── 3) „Genutzt in Ordnern" + Belegt (inkl. Unterordner) ────────────────────
{
  saveAndBroadcastRecord('folder', stampUpdatedAt({
    id: 'fTop', updatedAt: '', name: 'Oben', parentFolderId: null,
  }));
  // Eine Ketten-POSITION ist ein eigener Record `folderId:position`, der das
  // Konto nur per `account_id` referenziert — das Geheimnis liegt beim Konto.
  saveAndBroadcastRecord('providerAccountRef', stampUpdatedAt({
    id: 'fTop:0', updatedAt: '', provider: 'nextcloud', config: { account_id: konto.id },
  }));
  saveAndBroadcastRecord('folder', stampUpdatedAt({
    id: 'fSub', updatedAt: '', name: 'Unten', parentFolderId: 'fTop',
  }));
  saveAndBroadcastRecord('folder', stampUpdatedAt({
    id: 'fFremd', updatedAt: '', name: 'Ohne Konto', parentFolderId: null,
  }));
  saveAndBroadcastRecord('file', stampUpdatedAt({
    id: 'd1', updatedAt: '', folderId: 'fTop', name: 'a.bin', sizeBytes: 100,
  }));
  saveAndBroadcastRecord('file', stampUpdatedAt({
    id: 'd2', updatedAt: '', folderId: 'fSub', name: 'b.bin', sizeBytes: 200,
  }));
  saveAndBroadcastRecord('file', stampUpdatedAt({
    id: 'd3', updatedAt: '', folderId: 'fFremd', name: 'c.bin', sizeBytes: 999,
  }));

  const liste = await listProviderAccounts(ME);
  const eintrag = liste.accounts.find((a) => a.id === konto.id);
  expect('das Konto steht in der Liste', !!eintrag, true);
  expect('genutzt in genau dem einen Ordner',
    (eintrag?.folders ?? []).map((f) => f.folder_id), ['fTop']);
  expect('Belegt zählt den Unterordner mit, den fremden Ordner nicht',
    eintrag?.used_bytes, 300);
}

// ── 4) Löschen räumt BEIDES ab ──────────────────────────────────────────────
{
  await deleteProviderAccount(key, ME, konto.id);
  expect('Index-Record ist weg', readRecord('providerAccountRef', konto.id), undefined);
  expect('Geheimnis ist weg', getWalletAccountSecret(konto.id), null);
  const liste = await listProviderAccounts(ME);
  expect('und das Konto steht nicht mehr in der Liste',
    liste.accounts.some((a) => a.id === konto.id), false);
}

// ── 5) Auch ein S3-Konto trennt sauber ──────────────────────────────────────
{
  const s3 = await createCredProviderAccount(key, ME, 'custom-s3', {
    label: 'S3', config: { endpoint: 'https://s3.example', bucket: 'b', accessKey: 'AK', secretKey: 'SK' },
  });
  const rec = readRecord('providerAccountRef', s3.id);
  expect('S3: secretKey liegt im Geheimnis-Store', getWalletAccountSecret(s3.id), { secretKey: 'SK' });
  expect('S3: accessKey bleibt im Index (kein Geheimnis)', rec?.config?.accessKey, 'AK');
  expect('S3: secretKey steht NICHT im Index',
    Object.prototype.hasOwnProperty.call(rec?.config ?? {}, 'secretKey'), false);
}

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Wallet-Konten-Checks bestanden.');
