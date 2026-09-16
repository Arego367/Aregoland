// Aufgabe 935 — Sicherung großer Binär-Elemente: Verschlüsselung PRO STÜCK.
//
// Geprüft wird der Kern, der ohne echten Cloud-Bucket testbar ist:
//   • Ein großes Element geht GESTÜCKELT hoch — und wird dabei NIE am Stück in
//     den Speicher gelesen. Die Quelle liefert dafür ein Blob, dessen
//     `arrayBuffer()` wirft: genau der Aufruf, der das ganze Problem war.
//   • Die MARKE (`.bcv1`) kommt zuletzt. Ein abgebrochener Upload gilt NICHT als
//     „liegt in der Cloud" — sonst würfe die Speicher-Reduktion das einzige
//     vollständige lokale Exemplar weg.
//   • Wiederaufnahme: der nächste Lauf lädt nur die noch fehlenden Stücke.
//   • Rundlauf: ein leeres Gerät bekommt Byte für Byte dasselbe zurück — auch
//     über „Original laden" (`fetchBinaryItemFromCloud`).
//   • Seit 1753 geht auch ein KLEINES Element in diesem Format hoch (ein Stück):
//     nur hier ist der Pfad-Stempel versiegelt. Das EINE `.bbv1`-Objekt aus der
//     Zeit davor bleibt rückparsebar; ob es angenommen wird, misst
//     `cloud-element-frische.smoke.mjs`.
//   • Die Stück-Pfade kommen der Entdeckung nicht in die Quere (eigener
//     Wurzel-Ordner, eigene Endung, für beide Parser unsichtbar).
//   • Reste räumen: geänderte/gelöschte Elemente nehmen ihre Stücke mit, und ein
//     abgebrochener Upload lässt keine Waisen zurück.
//   • Vertauschte/fehlende Stücke fallen auf, statt still zu Datenmüll zu werden.
//
// Lauf:  npx tsx tests/cloud-backup-chunks.smoke.mjs

// ── Browser-Globals (vor dem Import setzen) ──────────────────────────────────
const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  clear: () => lsStore.clear(),
  key: (i) => Array.from(lsStore.keys())[i] ?? null,
  get length() { return lsStore.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.log(`✗ ${label}  (erwartet ${e}, war ${a})`); failed = true; }
  else console.log(`✓ ${label}`);
};
const ok = (label, cond) => { if (!cond) { console.log(`✗ ${label}`); failed = true; } else console.log(`✓ ${label}`); };

const engine = await import('../src/app/lib/cloud-backup-engine.ts');
const chunks = await import('../src/app/lib/cloud-backup-chunks.ts');
const {
  runCloudBackup, runCloudRestore, registerBackupBinarySource, __clearBackupBinarySources,
  binaryObjectKey, chunkedBinaryObjectKey, parseBinaryObjectKey, parseBackupObjectKey,
  fetchBinaryItemFromCloud, listOwnBinaryItemIdsInCloud,
} = engine;
const { BINARY_CHUNK_SIZE, BINARY_PARTS_ROOT_FOLDER_NAME, chunkPartKey, chunkPartKeys } = chunks;

// ── Werkzeug ─────────────────────────────────────────────────────────────────

/** 17 MiB → 3 Stücke à 8 MiB (das letzte ist ein Rest-Stück). */
const BIG_SIZE = 17 * 1024 * 1024;

function makeBytes(size, seed) {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) out[i] = (i * 7 + seed) % 251;
  return out;
}

function sameBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Ein Blob, das sich NICHT am Stück lesen lässt — steht für die Riesen-Datei,
 * an der `deps.encrypt(await blob.arrayBuffer())` gescheitert ist. Ausschnitte
 * (`slice`) liefert es sehr wohl: genau so muss der Motor damit umgehen.
 */
function unreadableWholeBlob(bytes) {
  return {
    size: bytes.length,
    slice: (start, end) => new Blob([bytes.subarray(start, end ?? bytes.length)]),
    arrayBuffer: () => { throw new Error('am_stueck_gelesen'); },
    text: () => { throw new Error('am_stueck_gelesen'); },
  };
}

function makeSource(initial = {}) {
  const items = new Map(Object.entries(initial)); // id → { updatedAt, bytes }
  return {
    items,
    list: async () => Array.from(items, ([id, v]) => ({ id, updatedAt: v.updatedAt })),
    read: async (id) => {
      if (!items.has(id)) return null;
      const { bytes } = items.get(id);
      // Große Elemente bekommt der Motor nur als Ausschnitte zu sehen.
      return bytes.length > BINARY_CHUNK_SIZE ? unreadableWholeBlob(bytes) : new Blob([bytes]);
    },
    has: async (id) => items.has(id),
    write: async (item, blob) => {
      items.set(item.id, { updatedAt: item.updatedAt, bytes: new Uint8Array(await blob.arrayBuffer()) });
    },
  };
}

function makeCloud() {
  const objects = new Map();
  let clock = Date.parse('2026-08-01T00:00:00Z');
  return { objects, tick: () => new Date(clock += 1000).toISOString() };
}

function mapStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    keys: () => Array.from(m.keys()),
  };
}

/** Die Verschlüsselung ist hier die Identität — der Test prüft den Motor, nicht AES. */
function depsFor(cloud, store, ctx) {
  return {
    store,
    now: () => Date.parse('2026-08-01T08:00:00Z'),
    context: () => ctx,
    ready: () => true,
    encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
    decrypt: async (blob) => await blob.arrayBuffer(),
    upload: async (storageKey, blob) => {
      cloud.objects.set(storageKey, { bytes: await blob.arrayBuffer(), updatedAt: cloud.tick() });
    },
    download: async (storageKey) => {
      if (!cloud.objects.has(storageKey)) throw new Error(`not_found: ${storageKey}`);
      return new Blob([new Uint8Array(cloud.objects.get(storageKey).bytes)]);
    },
    list: async (prefix) => {
      const out = [];
      for (const [storageKey, obj] of cloud.objects) {
        if (!storageKey.startsWith(prefix)) continue;
        out.push({ storageKey, lastModified: obj.updatedAt, sizeBytes: obj.bytes.byteLength });
      }
      return out;
    },
    remove: async (storageKey) => { cloud.objects.delete(storageKey); },
    discover: async () => [],
  };
}

const keysWith = (cloud, suffix) => [...cloud.objects.keys()].filter((k) => k.endsWith(suffix));
const useSource = (s) => { __clearBackupBinarySources(); registerBackupBinarySource('diary', s); };

// ── 1) Ein großes Element geht gestückelt hoch — ohne Voll-Lesen ─────────────

const bigBytes = makeBytes(BIG_SIZE, 13);
const smallBytes = makeBytes(4096, 29);
const cloud = makeCloud();
const ctx = { deviceId: 'PC-1', alId: 'al-xyz', signingKey: { keyType: 'jwk' } };
const source = makeSource({
  'dm-big': { updatedAt: '2026-08-01T10:00:00Z', bytes: bigBytes },
  'dm-small': { updatedAt: '2026-08-01T10:00:00Z', bytes: smallBytes },
});
useSource(source);
const deps = depsFor(cloud, mapStore(), ctx);

const backup = await runCloudBackup(deps, { respectScope: false });
ok('Sicherung lief ohne Fehler', backup.ran && backup.failed.length === 0);
expect('beide Elemente gesichert', backup.binary.uploaded, 2);

const manifestKey = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-big', '2026-08-01T10:00:00Z', 'PC-1');
const smallManifest = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-small', '2026-08-01T10:00:00Z', 'PC-1');
const smallKey = binaryObjectKey('Tagebuch', 'diary', 'dm-small', '2026-08-01T10:00:00Z', 'PC-1');
expect('jedes Element hat genau EINE Marke', keysWith(cloud, '.bcv1').sort(), [manifestKey, smallManifest].sort());
expect('auch das kleine Element liegt NICHT mehr als unversiegeltes Einzel-Objekt (1753)', keysWith(cloud, '.bbv1'), []);
expect('das große Element liegt in 3 Stücken, das kleine in einem', keysWith(cloud, '.bpv1').length, 4);
expect('die Stück-Pfade leiten sich aus der Marke ab',
  keysWith(cloud, '.bpv1').sort(), [...chunkPartKeys(manifestKey, 3), ...chunkPartKeys(smallManifest, 1)].sort());
ok('die Stücke liegen im eigenen Wurzel-Ordner',
  keysWith(cloud, '.bpv1').every((k) => k.startsWith(`${BINARY_PARTS_ROOT_FOLDER_NAME}/`)));

// Entdeckung: weder die Paket- noch die Element-Erkennung darf ein Stück für
// etwas anderes halten — genau die Falle, die zu eigenen Endungen geführt hat.
ok('die Paket-Entdeckung ignoriert Marke und Stücke',
  [manifestKey, ...keysWith(cloud, '.bpv1')].every((k) => parseBackupObjectKey(k) === null));
ok('die Element-Entdeckung ignoriert die Stücke',
  keysWith(cloud, '.bpv1').every((k) => parseBinaryObjectKey(k) === null));
expect('die Marke ist als gestückeltes Element rückparsebar',
  parseBinaryObjectKey(manifestKey),
  { itemId: 'dm-big', updatedAt: '2026-08-01T10:00:00.000Z', deviceId: 'PC-1', chunked: true });
expect('ein Ein-Objekt-Element aus der Zeit davor bleibt rückparsebar',
  parseBinaryObjectKey(smallKey),
  { itemId: 'dm-small', updatedAt: '2026-08-01T10:00:00.000Z', deviceId: 'PC-1' });

// Das eigentliche Versprechen: der Motor hat die Riesen-Datei NIE am Stück
// gelesen — sonst hätte `arrayBuffer()` geworfen und der Lauf hätte gemeldet.
ok('die Riesen-Datei wurde nie am Stück in den Speicher gelesen',
  !backup.failed.some((f) => String(f.error).includes('am_stueck_gelesen')));

const own = await listOwnBinaryItemIdsInCloud('diary', deps);
ok('beide Elemente gelten als in der eigenen Cloud liegend', own.has('dm-big') && own.has('dm-small'));

// Inkrementell: nichts geht erneut hoch.
const backup2 = await runCloudBackup(deps, { respectScope: false });
expect('zweiter Lauf lädt nichts erneut hoch', backup2.binary.uploaded, 0);
expect('zweiter Lauf erkennt beide als unverändert', backup2.binary.unchanged, 2);

// ── 2) Rundlauf: leeres Gerät bekommt Byte für Byte dasselbe zurück ──────────

const freshSource = makeSource();
useSource(freshSource);
const freshDeps = depsFor(cloud, mapStore(), { deviceId: 'NEU-9', alId: 'al-xyz', signingKey: { keyType: 'jwk' } });
const restore = await runCloudRestore(freshDeps, { respectScope: false, force: true });
ok('Wiederherstellung lief ohne Fehler', restore.failed.length === 0);
expect('beide Elemente zurückgeholt', restore.binary.restored, 2);
ok('die große Datei ist Byte für Byte dieselbe', sameBytes(freshSource.items.get('dm-big')?.bytes, bigBytes));
ok('die kleine Datei ist Byte für Byte dieselbe', sameBytes(freshSource.items.get('dm-small')?.bytes, smallBytes));
expect('der echte Änderungs-Zeitstempel kommt zurück',
  freshSource.items.get('dm-big')?.updatedAt, '2026-08-01T10:00:00.000Z');

// „Original laden" auf einem Vorschau-Gerät (851) — derselbe Weg, ein Element.
const fetched = await fetchBinaryItemFromCloud('diary', 'dm-big', freshDeps);
ok('„Original laden" liefert die große Datei vollständig',
  sameBytes(new Uint8Array(await fetched.arrayBuffer()), bigBytes));

// ── 3) Abbruch mitten drin: kein halbes Element gilt als gesichert ───────────

const halfCloud = makeCloud();
const halfSource = makeSource({ 'dm-half': { updatedAt: '2026-08-02T10:00:00Z', bytes: bigBytes } });
useSource(halfSource);
const halfDeps = depsFor(halfCloud, mapStore(), ctx);
const halfManifest = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-half', '2026-08-02T10:00:00Z', 'PC-1');

const uploadedKeys = [];
const realUpload = halfDeps.upload;
halfDeps.upload = async (key, blob) => {
  if (key === chunkPartKey(halfManifest, 1)) throw new Error('netz_weg');
  uploadedKeys.push(key);
  return realUpload(key, blob);
};
const halfBackup = await runCloudBackup(halfDeps, { respectScope: false });
ok('der Abbruch wird als Fehler gemeldet, nicht verschluckt',
  halfBackup.failed.some((f) => f.category === 'diary/dm-half'));
expect('nur das erste Stück liegt oben', keysWith(halfCloud, '.bpv1').length, 1);
expect('KEINE Marke — das halbe Element gilt nicht als gesichert', keysWith(halfCloud, '.bcv1'), []);
const halfOwn = await listOwnBinaryItemIdsInCloud('diary', halfDeps);
ok('ein halb hochgeladenes Element zählt NICHT als in der Cloud liegend', !halfOwn.has('dm-half'));

// Ein leeres Gerät findet davon nichts — was gut ist: es gäbe nur Bruchstücke.
const halfFresh = makeSource();
useSource(halfFresh);
const halfFreshDeps = depsFor(halfCloud, mapStore(), { deviceId: 'NEU-8', alId: 'al-xyz', signingKey: { keyType: 'jwk' } });
const halfRestore = await runCloudRestore(halfFreshDeps, { respectScope: false, force: true });
expect('ein leeres Gerät holt aus einem halben Upload nichts', halfRestore.binary.restored, 0);

// Netz wieder da: der nächste Lauf setzt fort, statt von vorn zu beginnen.
useSource(halfSource);
halfDeps.upload = async (key, blob) => { uploadedKeys.push(key); return realUpload(key, blob); };
uploadedKeys.length = 0;
const resumeBackup = await runCloudBackup(halfDeps, { respectScope: false });
ok('der Fortsetz-Lauf läuft sauber durch', resumeBackup.failed.length === 0);
ok('das schon bestätigte Stück geht NICHT erneut hoch',
  !uploadedKeys.includes(chunkPartKey(halfManifest, 0)));
ok('die fehlenden Stücke gehen hoch',
  uploadedKeys.includes(chunkPartKey(halfManifest, 1)) && uploadedKeys.includes(chunkPartKey(halfManifest, 2)));
expect('jetzt steht die Marke', keysWith(halfCloud, '.bcv1'), [halfManifest]);
const halfOwn2 = await listOwnBinaryItemIdsInCloud('diary', halfDeps);
ok('erst jetzt gilt das Element als in der Cloud liegend', halfOwn2.has('dm-half'));

const resumeFresh = makeSource();
useSource(resumeFresh);
const resumeRestore = await runCloudRestore(
  depsFor(halfCloud, mapStore(), { deviceId: 'NEU-7', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }),
  { respectScope: false, force: true },
);
ok('das fortgesetzte Element kommt vollständig zurück',
  resumeRestore.failed.length === 0 && sameBytes(resumeFresh.items.get('dm-half')?.bytes, bigBytes));

// ── 4) Reste räumen: geändert und gelöscht nehmen ihre Stücke mit ────────────

useSource(halfSource);
const changedBytes = makeBytes(BIG_SIZE, 77);
halfSource.items.set('dm-half', { updatedAt: '2026-08-03T10:00:00Z', bytes: changedBytes });
await runCloudBackup(halfDeps, { respectScope: false });
const newManifest = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-half', '2026-08-03T10:00:00Z', 'PC-1');
expect('nach der Änderung liegt nur noch die neue Marke', keysWith(halfCloud, '.bcv1'), [newManifest]);
expect('die Stücke der alten Fassung sind weg — keine Waisen',
  keysWith(halfCloud, '.bpv1').sort(), chunkPartKeys(newManifest, 3));

halfSource.items.delete('dm-half');
const delBackup = await runCloudBackup(halfDeps, { respectScope: false });
expect('das Löschen wird gezählt', delBackup.binary.removed, 1);
expect('nach dem Löschen ist keine Marke mehr da', keysWith(halfCloud, '.bcv1'), []);
expect('nach dem Löschen ist kein Stück mehr da', keysWith(halfCloud, '.bpv1'), []);

// Und der harte Fall: ein ABGEBROCHENER Upload (Stücke ohne Marke) darf nicht
// als Waise liegen bleiben, wenn der Nutzer das Element danach löscht.
const orphCloud = makeCloud();
const orphSource = makeSource({ 'dm-o': { updatedAt: '2026-08-04T10:00:00Z', bytes: bigBytes } });
useSource(orphSource);
const orphDeps = depsFor(orphCloud, mapStore(), ctx);
const orphManifest = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-o', '2026-08-04T10:00:00Z', 'PC-1');
const orphUpload = orphDeps.upload;
orphDeps.upload = async (key, blob) => {
  if (key === chunkPartKey(orphManifest, 2)) throw new Error('netz_weg');
  return orphUpload(key, blob);
};
await runCloudBackup(orphDeps, { respectScope: false });
expect('der abgebrochene Upload hat Stücke hinterlassen', keysWith(orphCloud, '.bpv1').length, 2);
orphDeps.upload = orphUpload;
orphSource.items.delete('dm-o');
await runCloudBackup(orphDeps, { respectScope: false });
expect('das Löschen räumt auch die Stücke ohne Marke weg', keysWith(orphCloud, '.bpv1'), []);

// Und der schmalste Fall: dasselbe Element SCHRUMPFT, ohne dass sich sein Pfad
// ändert. Das passiert real, weil der Pfad den Zeitstempel nur in Millisekunden
// trägt: ein zurückgeholtes Element bekommt ihn in der Normalform
// (`…T12:00:00.000Z`) zurück, während die Quelle ihn vorher anders geschrieben
// hatte (`…T12:00:00Z`) — gleicher Pfad, anderer Text. Dann werden die vorderen
// Stücke überschrieben, die hinteren NICHT: die blieben sonst für immer in der
// Cloud des Nutzers liegen, ohne dass sie noch jemand kennt.
const shrinkCloud = makeCloud();
const shrinkSource = makeSource({ 'dm-shrink': { updatedAt: '2026-08-04T12:00:00Z', bytes: bigBytes } });
useSource(shrinkSource);
const shrinkDeps = depsFor(shrinkCloud, mapStore(), ctx);
const shrinkManifest = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-shrink', '2026-08-04T12:00:00Z', 'PC-1');
await runCloudBackup(shrinkDeps, { respectScope: false });
expect('die große Fassung liegt in 3 Stücken oben',
  keysWith(shrinkCloud, '.bpv1').sort(), chunkPartKeys(shrinkManifest, 3));
shrinkSource.items.set('dm-shrink', {
  updatedAt: '2026-08-04T12:00:00.000Z', // gleicher Zeitpunkt, andere Schreibweise
  bytes: makeBytes(9 * 1024 * 1024, 41), // nur noch 2 Stücke
});
const shrinkBackup = await runCloudBackup(shrinkDeps, { respectScope: false });
ok('die geschrumpfte Fassung geht sauber hoch',
  shrinkBackup.failed.length === 0 && shrinkBackup.binary.uploaded === 1);
expect('sie liegt unter demselben Pfad', keysWith(shrinkCloud, '.bcv1'), [shrinkManifest]);
expect('das überzählige Stück der alten Fassung ist weg',
  keysWith(shrinkCloud, '.bpv1').sort(), chunkPartKeys(shrinkManifest, 2));

// Gegenprobe, dass die geschrumpfte Fassung auch wirklich ankommt (und nicht
// etwa aus alten und neuen Stücken zusammengesetzt wird).
const shrinkFresh = makeSource();
useSource(shrinkFresh);
await runCloudRestore(
  depsFor(shrinkCloud, mapStore(), { deviceId: 'NEU-2', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }),
  { respectScope: false, force: true },
);
ok('das geschrumpfte Element kommt genau so zurück',
  sameBytes(shrinkFresh.items.get('dm-shrink')?.bytes, makeBytes(9 * 1024 * 1024, 41)));

// Springt der Zeitstempel ZURÜCK (Modul-Fehler, eingespielter Alt-Stand), gilt
// das Element wieder als unverändert — der angefangene Upload der Zwischen-
// Fassung kommt dann nie wieder dran. Seine Stücke müssen trotzdem weg.
const backCloud = makeCloud();
const backSource = makeSource({ 'dm-back': { updatedAt: '2026-08-07T10:00:00Z', bytes: bigBytes } });
useSource(backSource);
const backDeps = depsFor(backCloud, mapStore(), ctx);
const backKey1 = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-back', '2026-08-07T10:00:00Z', 'PC-1');
const backKey2 = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-back', '2026-08-08T10:00:00Z', 'PC-1');
await runCloudBackup(backDeps, { respectScope: false }); // Fassung 1 vollständig
const backUpload = backDeps.upload;
backDeps.upload = async (key, blob) => {
  if (key === chunkPartKey(backKey2, 1)) throw new Error('netz_weg');
  return backUpload(key, blob);
};
backSource.items.set('dm-back', { updatedAt: '2026-08-08T10:00:00Z', bytes: makeBytes(BIG_SIZE, 91) });
await runCloudBackup(backDeps, { respectScope: false }); // Fassung 2 bricht ab
backDeps.upload = backUpload;
ok('der abgebrochene Upload der zweiten Fassung liegt herum',
  backCloud.objects.has(chunkPartKey(backKey2, 0)));
backSource.items.set('dm-back', { updatedAt: '2026-08-07T10:00:00Z', bytes: bigBytes }); // Rücksprung
const backBackup = await runCloudBackup(backDeps, { respectScope: false });
expect('das Element gilt wieder als unverändert', backBackup.binary.unchanged, 1);
expect('nur die erste Fassung liegt noch da', keysWith(backCloud, '.bcv1'), [backKey1]);
expect('die Stücke des abgebrochenen Uploads sind weg',
  keysWith(backCloud, '.bpv1').sort(), chunkPartKeys(backKey1, 3));

// ── 5) Vertauschte/fehlende Stücke fallen auf ────────────────────────────────

const tamperCloud = makeCloud();
const tamperSource = makeSource({ 'dm-t': { updatedAt: '2026-08-05T10:00:00Z', bytes: bigBytes } });
useSource(tamperSource);
const tamperDeps = depsFor(tamperCloud, mapStore(), ctx);
await runCloudBackup(tamperDeps, { respectScope: false });
const tamperManifest = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-t', '2026-08-05T10:00:00Z', 'PC-1');

// Zwei Stücke vertauschen (jemand mit Schreib-Zugriff auf den Speicher, aber
// ohne den Schlüssel). Die Stück-Nummer steckt im versiegelten Klartext.
const p0 = tamperCloud.objects.get(chunkPartKey(tamperManifest, 0));
const p1 = tamperCloud.objects.get(chunkPartKey(tamperManifest, 1));
tamperCloud.objects.set(chunkPartKey(tamperManifest, 0), p1);
tamperCloud.objects.set(chunkPartKey(tamperManifest, 1), p0);
const tamperFresh = makeSource();
useSource(tamperFresh);
const tamperRestore = await runCloudRestore(
  depsFor(tamperCloud, mapStore(), { deviceId: 'NEU-6', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }),
  { respectScope: false, force: true },
);
ok('vertauschte Stücke werden erkannt, statt Datenmüll zu ergeben',
  tamperRestore.binary.restored === 0 && tamperRestore.failed.some((f) => String(f.error).includes('chunk_part_wrong_index')));
ok('und nichts Kaputtes wird an seinen Platz geschrieben', !tamperFresh.items.has('dm-t'));

// Zurücktauschen und stattdessen das letzte Stück wegnehmen: auch das muss
// auffallen (sonst käme eine abgeschnittene Datei still durch).
tamperCloud.objects.set(chunkPartKey(tamperManifest, 0), p0);
tamperCloud.objects.set(chunkPartKey(tamperManifest, 1), p1);
tamperCloud.objects.delete(chunkPartKey(tamperManifest, 2));
const truncFresh = makeSource();
useSource(truncFresh);
const truncRestore = await runCloudRestore(
  depsFor(tamperCloud, mapStore(), { deviceId: 'NEU-5', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }),
  { respectScope: false, force: true },
);
ok('ein fehlendes Stück fällt auf', truncRestore.binary.restored === 0 && truncRestore.failed.length === 1);
ok('und die abgeschnittene Datei wird nicht geschrieben', !truncFresh.items.has('dm-t'));

// Ein Manifest, das eine andere Größe behauptet, als die Stücke hergeben, darf
// nicht durchgehen — sonst käme eine unvollständige Datei still als „ganz" an.
// (Die Verschlüsselung ist hier die Identität, das Manifest also direkt baubar.)
const sizeCloud = makeCloud();
const sizeSource = makeSource({ 'dm-s': { updatedAt: '2026-08-06T10:00:00Z', bytes: bigBytes } });
useSource(sizeSource);
const sizeDeps = depsFor(sizeCloud, mapStore(), ctx);
await runCloudBackup(sizeDeps, { respectScope: false });
const sizeManifest = chunkedBinaryObjectKey('Tagebuch', 'diary', 'dm-s', '2026-08-06T10:00:00Z', 'PC-1');
const writeManifest = (key, patch) => {
  const cur = JSON.parse(new TextDecoder().decode(sizeCloud.objects.get(key).bytes));
  sizeCloud.objects.set(key, {
    bytes: new TextEncoder().encode(JSON.stringify({ ...cur, ...patch })).buffer,
    updatedAt: sizeCloud.tick(),
  });
};
writeManifest(sizeManifest, { size: BIG_SIZE - 1024 });
const sizeFresh = makeSource();
useSource(sizeFresh);
const sizeRestore = await runCloudRestore(
  depsFor(sizeCloud, mapStore(), { deviceId: 'NEU-4', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }),
  { respectScope: false, force: true },
);
ok('ein Manifest mit falscher Größe fällt auf',
  sizeRestore.binary.restored === 0 && sizeRestore.failed.some((f) => String(f.error).includes('chunk_size_mismatch')));
ok('und nichts Unvollständiges wird geschrieben', !sizeFresh.items.has('dm-s'));

// Ebenso ein Manifest, das an einem fremden Pfad liegt: es beschreibt dann ein
// ANDERES Element, als der Pfad verspricht (verschoben/untergeschoben).
writeManifest(sizeManifest, { size: BIG_SIZE, itemId: 'dm-fremd' });
const movedFresh = makeSource();
useSource(movedFresh);
const movedRestore = await runCloudRestore(
  depsFor(sizeCloud, mapStore(), { deviceId: 'NEU-3', alId: 'al-xyz', signingKey: { keyType: 'jwk' } }),
  { respectScope: false, force: true },
);
ok('ein an einen fremden Pfad gelegtes Manifest fällt auf',
  movedRestore.binary.restored === 0 && movedRestore.failed.some((f) => String(f.error).includes('chunk_manifest_wrong_item')));
ok('und das fremde Element wird nicht geschrieben', movedFresh.items.size === 0);

__clearBackupBinarySources();

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE TESTS GRÜN');
process.exit(failed ? 1 : 0);
