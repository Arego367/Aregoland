// Aufgabe 524bi — Smoke-Test für den client-seitigen HAUS-Anbieter-Geheimnis-
// Speicher (`src/app/lib/space-cloud-folder-secret-sync.ts`).
//
// Geprüft wird das ECHTE Modul:
//
//   1) Haus-skopierte id `${spaceId}:${folderId}:${position}` — anders als die
//      Nutzer-Wolke, die nur `${folderId}:${position}` nutzt. Zwei Häuser mit
//      gleichem Ordner und gleicher Position kollidieren NICHT.
//   2) Trennung geheim/offen: `extractProviderSecrets` nimmt nur die geheimen
//      Felder, `extractNonSecretConfig` nur den Rest — und beim Zusammensetzen
//      für den Adapter gewinnt das GEHEIMNIS bei Namensgleichheit.
//   3) Brücke oder nicht: ohne lokales Geheimnis gibt es keine volle Config und
//      damit keinen Direkt-Adapter.
//   4) Prune-on-shorten innerhalb des eigenen Hauses und Ordners.
//   5) Der Sicherheits-Kern des Catch-ups (524bw): Wer darf einen
//      Geheimnis-Snapshot anfordern? NUR der Gründer antwortet, und NUR einem
//      Gerät aus seiner eigenen Bevollmächtigten-Liste mit noch GÜLTIGEM Grant.
//
// 1257v: Bis hierher baute dieser Test die id-Bildung, `extractProviderSecrets`
// und einen Mini-Store im Testfile NACH und prüfte damit nur seine eigene Kopie
// — keine Änderung am Modul konnte ihn rot machen. Ein Test, der beim
// Kaputtmachen des Geprüften grün bleibt, belegt nichts (S7). Die Begründung
// („hängt an localStorage + der Haus-Sync-P2P-Verteilung (ECIES) — in Node
// nicht nachstellbar") trägt nicht: die Ablage-Entscheidungen fällt das Modul
// selbst, die Verteilung sendet nur.
//
// Die LWW-/Tombstone-Rechnung selbst steht im gemeinsamen Verteiler und ist seit
// 1257s in `tests/sync-engine.smoke.mjs` gegen echten Code geprüft.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/space-cloud-folder-secret-sync.smoke.mjs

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

const GRUENDER = 'devFounder';
const BRUECKE = 'devBridge';
const FREMD = 'devStranger';
const HAUS_A = 'sA';
const HAUS_B = 'sB';
const JETZT = Date.parse('2026-06-01T00:00:00.000Z');

store.set('aregoland_identity', JSON.stringify({
  deviceId: GRUENDER, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
  keyType: 'jwk', displayName: 'Gruender', createdAt: '2026-01-01T00:00:00.000Z',
}));
store.set('aregoland_spaces', JSON.stringify([
  { id: HAUS_A, name: 'Haus A', founderId: GRUENDER, rooms: [] },
  { id: HAUS_B, name: 'Haus B', founderId: 'jemandAnders', rooms: [] },
]));
store.set(`aregoland_space_delegation:${HAUS_A}`, JSON.stringify({
  roles: ['manager'], issuedDeviceIds: [BRUECKE], lastIssuedAt: '2026-01-01T00:00:00.000Z',
  expiresAt: JETZT + 86_400_000,
}));

const {
  spaceFolderProviderSecretId,
  extractNonSecretConfig,
  setSpaceFolderProviderSecret,
  getSpaceFolderProviderSecret,
  getSpaceFolderProviderFullConfig,
  removeSpaceFolderProviderSecret,
  pruneSpaceFolderProviderSecrets,
  readSpaceFolderProviderSecrets,
  isEligibleBridgeRequester,
} = await import('../src/app/lib/space-cloud-folder-secret-sync.ts');
const { extractProviderSecrets } = await import('../src/app/lib/cloud-folder-secret-sync.ts');

// ── 1) Haus-skopierte id ────────────────────────────────────────────────────
expect('id trägt das Haus mit',
  spaceFolderProviderSecretId(HAUS_A, 'f1', 0), `${HAUS_A}:f1:0`);
expect('zwei Häuser mit gleichem Ordner + Position kollidieren nicht',
  spaceFolderProviderSecretId(HAUS_A, 'f1', 0) !== spaceFolderProviderSecretId(HAUS_B, 'f1', 0), true);

{
  store.delete('aregoland_space_cloud_folder_secrets');
  setSpaceFolderProviderSecret(HAUS_A, 'f1', 0, 'webdav', { url: 'uA', username: 'nA', password: 'A-Passwort' });
  setSpaceFolderProviderSecret(HAUS_B, 'f1', 0, 'webdav', { url: 'uB', username: 'nB', password: 'B-Passwort' });
  expect('Haus A behält sein eigenes Geheimnis',
    getSpaceFolderProviderSecret(HAUS_A, 'f1', 0), { password: 'A-Passwort' });
  expect('Haus B behält sein eigenes Geheimnis',
    getSpaceFolderProviderSecret(HAUS_B, 'f1', 0), { password: 'B-Passwort' });
  expect('beide liegen nebeneinander', readSpaceFolderProviderSecrets().length, 2);
}

// ── 2) Trennung geheim/offen + Zusammensetzen ───────────────────────────────
{
  const config = { url: 'https://wolke.example', username: 'anna', password: 'geheim' };
  expect('extractNonSecretConfig lässt das Passwort weg',
    extractNonSecretConfig('webdav', config), { url: 'https://wolke.example', username: 'anna' });
  expect('extractProviderSecrets nimmt nur das Passwort',
    extractProviderSecrets('webdav', config), { password: 'geheim' });

  store.delete('aregoland_space_cloud_folder_secrets');
  setSpaceFolderProviderSecret(HAUS_A, 'f9', 0, 'webdav', config);
  expect('volle Config = offen + geheim zusammengesetzt',
    getSpaceFolderProviderFullConfig(HAUS_A, 'f9', 0),
    { url: 'https://wolke.example', username: 'anna', password: 'geheim' });
}

// Bei Namensgleichheit gewinnt das GEHEIMNIS — sonst überschriebe eine
// (verteilte, unverschlüsselte) offene Config den echten Zugang mit einem
// Platzhalter, und der Zugriff schlüge lautlos fehl.
{
  store.set('aregoland_space_cloud_folder_secrets', JSON.stringify([{
    id: `${HAUS_A}:fk:0`, spaceId: HAUS_A, folderId: 'fk', position: 0, provider: 'webdav',
    config: { url: 'u', password: 'PLATZHALTER' },
    secrets: { password: 'echt' },
    updatedAt: '2026-01-01T00:00:00.000Z',
  }]));
  expect('bei Kollision gewinnt das Geheimnis',
    getSpaceFolderProviderFullConfig(HAUS_A, 'fk', 0)?.password, 'echt');
}

// ── 3) Ohne Geheimnis keine Brücke ──────────────────────────────────────────
{
  store.delete('aregoland_space_cloud_folder_secrets');
  expect('kein Record → keine volle Config (dieses Gerät ist keine Brücke)',
    getSpaceFolderProviderFullConfig(HAUS_A, 'fX', 0), null);
  expect('kein Record → kein Geheimnis', getSpaceFolderProviderSecret(HAUS_A, 'fX', 0), null);
}

// ── 4) Prune-on-shorten, haus- und ordner-genau ─────────────────────────────
{
  store.delete('aregoland_space_cloud_folder_secrets');
  setSpaceFolderProviderSecret(HAUS_A, 'f1', 0, 'custom-s3', { endpoint: 'e', accessKey: 'a', secretKey: 'S0' });
  setSpaceFolderProviderSecret(HAUS_A, 'f1', 1, 'webdav', { url: 'u', username: 'n', password: 'P1' });
  setSpaceFolderProviderSecret(HAUS_A, 'f2', 0, 'webdav', { url: 'u', username: 'n', password: 'PX' });
  setSpaceFolderProviderSecret(HAUS_B, 'f1', 1, 'webdav', { url: 'u', username: 'n', password: 'PB' });

  pruneSpaceFolderProviderSecrets(HAUS_A, 'f1', new Set([`${HAUS_A}:f1:0`]));
  expect('Prune: gekürzte Position entfernt', getSpaceFolderProviderSecret(HAUS_A, 'f1', 1), null);
  expect('Prune: erhaltene Position bleibt', getSpaceFolderProviderSecret(HAUS_A, 'f1', 0), { secretKey: 'S0' });
  expect('Prune: anderer Ordner im selben Haus unberührt',
    getSpaceFolderProviderSecret(HAUS_A, 'f2', 0), { password: 'PX' });
  expect('Prune: gleicher Ordner in einem ANDEREN Haus unberührt',
    getSpaceFolderProviderSecret(HAUS_B, 'f1', 1), { password: 'PB' });

  removeSpaceFolderProviderSecret(HAUS_A, 'f1', 0);
  expect('Entfernen wirkt', getSpaceFolderProviderSecret(HAUS_A, 'f1', 0), null);
}

// ── 5) Wer darf einen Geheimnis-Snapshot anfordern? (524bw) ─────────────────
expect('bevollmächtigte Brücke mit gültigem Grant darf fragen',
  isEligibleBridgeRequester(HAUS_A, BRUECKE, GRUENDER, JETZT), true);
expect('ein normales Mitglied darf NICHT fragen',
  isEligibleBridgeRequester(HAUS_A, FREMD, GRUENDER, JETZT), false);
expect('abgelaufener Grant → nein',
  isEligibleBridgeRequester(HAUS_A, BRUECKE, GRUENDER, JETZT + 2 * 86_400_000), false);
expect('nur der Gründer antwortet (ich bin es nicht)',
  isEligibleBridgeRequester(HAUS_A, BRUECKE, 'irgendwer', JETZT), false);
expect('fremdes Haus (ich bin dort nicht Gründer) → nein',
  isEligibleBridgeRequester(HAUS_B, BRUECKE, GRUENDER, JETZT), false);
expect('an sich selbst antwortet niemand',
  isEligibleBridgeRequester(HAUS_A, GRUENDER, GRUENDER, JETZT), false);
expect('der Server („aregoland") fragt nie',
  isEligibleBridgeRequester(HAUS_A, 'aregoland', GRUENDER, JETZT), false);

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Haus-Geheimnis-Speicher-Checks bestanden.');
