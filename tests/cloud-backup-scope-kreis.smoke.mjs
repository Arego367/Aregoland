// Kreis-Medien-Schalter im Sicherungs-Umfang (Fotos & Videos der Kreis-Momente).
// Default AN = heutiges Verhalten; ein gespeichertes `photos:false` aus der Zeit
// vor dem Schalter (Default-Rest, nie gewählt) bleibt AN; erst eine echte Wahl
// (photosChosen) schaltet aus.
// Lauf:  npx tsx tests/cloud-backup-scope-kreis.smoke.mjs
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
globalThis.document = { addEventListener() {}, removeEventListener() {} };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let failed = false;
const expect = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  (erwartet ${JSON.stringify(expected)}, war ${JSON.stringify(actual)})`}`);
  if (!ok) failed = true;
};

const m = await import('../src/app/lib/cloud-backup-scope.ts');
// 3835ai (card 10): the scope's rules run in the core's cards module (card 0.134.5).
await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const KEY = 'aregoland_cloud_backup_scope';

expect('Default: Kreis-Fotos an', m.getCloudBackupScope().kreis.photos, true);
expect('Default: Kreis hat den Schalter', m.CLOUD_BACKUP_TILES.find((t) => t.id === 'kreis').hasPhotos, true);
expect('Default: Medien gehen mit', m.shouldSyncMediaKind('kreis', 'photo'), true);

// Alt-Stand: der Default von damals stand als photos:false gespeichert.
localStorage.setItem(KEY, JSON.stringify({ kreis: { backup: true, load: true, photos: false, voice: false } }));
expect('Alt-Stand photos:false (nie gewählt) liest sich als an', m.getCloudBackupScope().kreis.photos, true);
expect('Alt-Stand: Medien gehen weiter hoch', m.shouldSyncMediaKind('kreis', 'photo'), true);

// Eine andere Kachel ändern lässt den Kreis-Alt-Stand an.
m.setCloudBackupTile('diary', { photos: false });
expect('Nach Änderung anderer Kachel: Kreis weiter an', m.getCloudBackupScope().kreis.photos, true);

// Echte Wahl: aus.
m.setCloudBackupTile('kreis', { photos: false });
expect('Gewählt aus: Kreis-Fotos aus', m.getCloudBackupScope().kreis.photos, false);
expect('Gewählt aus: Medien gehen nicht mit', m.shouldSyncMediaKind('kreis', 'photo'), false);
expect('Gewählt aus: Archiv (file) und Feed gehen weiter', [m.shouldSyncMediaKind('kreis', 'file'), m.shouldBackupCategory('kreis')], [true, true]);
// Die Wahl überlebt eine Änderung an einer anderen Kachel.
m.setCloudBackupTile('menschen', { backup: false });
expect('Wahl aus überlebt andere Änderung', m.getCloudBackupScope().kreis.photos, false);
m.setCloudBackupTile('kreis', { photos: true });
expect('Gewählt an', [m.getCloudBackupScope().kreis.photos, m.shouldSyncMediaKind('kreis', 'photo')], [true, true]);

// Alt-Schnitt (Kategorie-Ids): Kreis-Medien bleiben an.
localStorage.setItem(KEY, JSON.stringify({ kreis: { backup: true, load: true }, people: { backup: true, load: true }, chats: { backup: false, load: false } }));
expect('Kategorie-Alt-Schnitt: Kreis-Fotos an', m.getCloudBackupScope().kreis.photos, true);

console.log(failed ? '\nFEHLGESCHLAGEN.' : '\nAlle Tests bestanden.');
process.exit(failed ? 1 : 0);
