// Aufgabe 1753 — Frische der großen Elemente (Fotos, Sprachnotizen, Dateien).
//
// Der Befund (Developer 1629aa, gefahren; CEO im Quelltext gegengelesen): welche
// Fassung eines Elements gewinnt, entschied der Zeitstempel IM PFAD — und den setzt
// der Schreiber. Wer ins Schließfach schreiben darf, legte aufgehobene alte Bytes
// unter einem Pfad ab, der `2030` behauptet, und überschrieb damit den neueren
// Stand: ohne Schlüssel, ohne den Knopf, `failed: []`. Und weil die Zahl frei
// wählbar war, gewann die Wiedervorlage gegen jeden ehrlichen späteren Stand.
//
// Was hier festgenagelt ist:
//   1) DER ANGRIFF IST ZU — mit und ohne `force`, in jeder Form, die ein Angreifer
//      ohne Schlüssel bauen kann: das Stück-Format unter einen späteren Pfad
//      verschoben, alte Stücke unter den ehrlichen Pfad getauscht, unversiegelte
//      Bytes unter einem `.bbv1`-Pfad neu abgelegt.
//   2) DIE GEGENRICHTUNG — ein ehrlich neueres Element kommt an: auf einem Gerät,
//      das lange aus war; auf einem frischen Gerät; aus dem Bestand von vor der
//      Grenze; und „zuletzt geändert" schlägt weiter „zuletzt hochgeladen".
//   3) P16 — jede abgewiesene Fassung steht mit ihrem Pfad im Bericht, und kam
//      nichts Neueres an, steht das Element in `failed`.
//   4) DER PREIS UND SEINE HEILUNG — ein Gerät mit alter App-Fassung, das nach der
//      Grenze ein unversiegeltes Element ablegt: laut abgewiesen, und nach dem
//      Aktualisieren legt es sein eigenes spätes Objekt versiegelt neu ab — auch
//      wenn dort die Art abgewählt ist, ohne dafür Neues hochzuladen oder jeden Lauf
//      neu zu listen.
//   5) „Original laden" und die Spiegelbild-Vorbedingung folgen derselben Regel.
//   6) DIE RESTFLÄCHE, gefahren: Löschen plus Zurücklegen einer älteren echten
//      Fassung, eine vor der Grenze gepflanzte falsche Zahl, ein Listing ohne
//      Anbieter-Stempel, ein vor dem Aktualisieren reduziertes Element, ein
//      schreibendes Gerät, das weg ist, bevor es aktualisiert hat.
//
// KRYPTO IST ECHT. Das Siegel ist genau die Frage: mit einer durchsichtigen
// Verschlüsselung könnte der Angreifer im Prüflauf den Stück-Kopf einfach neu
// schreiben, und „zu" hieße nichts. Der Angreifer hier fasst nur Bytes an, die er
// im Schließfach gesehen hat.
//
// Zu jeder verneinenden Zusicherung steht im selben Lauf ein Anker, der belegt,
// dass der Aufbau getragen hat.
//
// KANARIENVOGEL: derselbe Lauf gegen die Fassung VOR 1753 (origin/main 19d356e9,
// nur `isPreElementBindingWindow` als Attrappe dazu) — der Ablauf aus 1629aa kommt
// dort durch: „neu abgelegte Alt-Bytes unter 2030" schreibt BESTAND-ALT über den
// lokalen Stand, ohne `failed`. Teil 3 (die ehrlichen Fälle) war dort schon grün:
// sie halten unverändert, nicht neu.
//
// MUTANTEN (gemessen 17.09.2026 gegen origin/main 6dd9d1cf plus diesen Bau, je
// 1 Lauf; gezählt rote Halte über die vier Läufe cloud-element-frische,
// cloud-backup-engine, cloud-backup-chunks, cloud-rueckspiel-verengung):
//   M1  Siegel-Prüfung im Lader raus (`.bbv1` immer angenommen) → 13
//   M2  Grenze immer offen                                     → 22
//   M3  Grenze immer zu (Bestand abgewiesen)                   → 16 (davon 3 in cloud-backup-engine)
//   M4  kleine Elemente wieder als unversiegeltes `.bbv1`      → 66
//   M5  kein Ausweichen auf den nächsten Kandidaten            → 5
//   M6  Abweisung nicht in `unusedCandidates`                  → 9
//   M7  Abweisung nicht in `failed`                            → 12 (davon 4 in cloud-backup-chunks)
//   M8  Heilung aus                                            → 22
//   M9  Heilung lädt auch den Bestand vor der Grenze neu hoch  → 2
//   M10 Heilungs-Merker nie gesetzt (listet jeden Lauf)        → 1
//   M11 „Original laden" ohne Ausweichen                       → 1
//   M13 Spiegelbild-Vorbedingung zählt spätes `.bbv1` mit      → 1
//   M14 Art-Schalter hält das Versiegeln wieder auf            → 6
//   M15 Art-Schalter ganz wirkungslos (neues Foto geht hoch)   → 3
//   M16 Versiegeln auch für GEÄNDERTE Elemente                 → 2
//   M17 Merker „keine Bytes zum Versiegeln" nie gesetzt        → 1
//   M18 Manifest nicht mehr gegen die Zeit im Pfad gehalten    → 1  (cloud-backup-chunks.ts; seit 3835bf backup_chunks.rs)
//   M19 Stück nicht mehr an den vollen Pfad gebunden           → 2  (cloud-backup-chunks.ts; seit 3835bf backup_chunks.rs)
//   M20 fehlender Pfad im Listing bleibt ungeklärt (listet ewig) → 9
//   M21 Merker „fehlt bei abgewählter Art" nie gesetzt         → 2
//   M22 derselbe Merker hält auch bei wieder eingeschalteter Art → 4
//   M23 fehlender Pfad lädt auch bei abgewählter Art hoch      → 8
//   M24 Merker bleibt, obwohl der Pfad wieder im Listing steht → 1
//   M12 NUR umbenannt: Grenz-Konstante, Kandidaten-Typ und beide Helfer,
//       alle drei Heilungs-Merker-Felder, die Versions-Karte  → 0 (GRÜN, muss es bleiben)
// M18 und M19 sind die zwei Siegel. Gegen die Wiedervorlage trägt jedes allein
// (Prüfer 1753l: erst ohne BEIDE ist der Angriff wieder offen); dass beide stehen,
// ist Absicht — und darum hat jedes seinen eigenen Halt, der nur an ihm stirbt.
// Die Halte fragen nach der FORM der Meldung (nennt sie den Pfad?), nicht nach dem
// Wortlaut des Grundes — darum bleibt M12 grün. Der exportierte Name
// `isPreElementBindingWindow` wird dagegen hier importiert: wer ihn umbenennt,
// benennt ihn hier mit um. Wer einen Halt hinzufügt, misst ALLE neu — fortschreiben
// geht nicht (1629am).
//
// Lauf:  npx tsx tests/cloud-element-frische.smoke.mjs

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
/** Ein Block, der WIRFT, ist ein roter Halt — und nimmt die Blöcke danach nicht mit. */
const guard = async (fn) => {
  try { await fn(); } catch (err) { console.log(`✗ Block warf: ${err instanceof Error ? err.message : String(err)}`); failed = true; }
};

// Das Konto-Geheimnis muss VOR dem Import stehen: der Sicherungs-Schlüssel hängt daran.
lsStore.set('aregoland_eudi_hash', 'eudi-hash-fuer-den-pruefzweck-1753');
lsStore.set('aregoland_account_secret', 'konto-geheimnis-nur-fuer-den-pruefzweck-1753');

const engine = await import('../src/app/lib/cloud-backup-engine.ts');
// 3835ax (card 10): the engine's paths and versions run in the core's cards module (card 0.134.5).
await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const crypt = await import('../src/app/lib/cloud-crypto.ts');
const chunks = await import('../src/app/lib/cloud-backup-chunks.ts');
const {
  runCloudBackup, runCloudRestore, registerBackupBinarySource, __clearBackupBinarySources,
  binaryObjectKey, chunkedBinaryObjectKey, fetchBinaryItemFromCloud, isPreElementBindingWindow,
  listOwnBinaryItemIdsInCloud,
} = engine;
const { encryptBackupBlob, decryptBackupBlob } = crypt;
const { chunkPartKeys } = chunks;

// ── Werkzeug ─────────────────────────────────────────────────────────────────

const FOLDER = 'Tagebuch';
const CAT = 'diary';
const VOR_DER_GRENZE = '2026-09-10T00:00:00.000Z';
const NACH_DER_GRENZE = '2026-09-17T00:00:00.000Z';

const enc = (t) => new TextEncoder().encode(t);

function makeSource(initial = {}) {
  const items = new Map(Object.entries(initial)); // id → { updatedAt, text }
  return {
    items,
    list: async () => Array.from(items, ([id, v]) => ({ id, updatedAt: v.updatedAt })),
    read: async (id) => (items.has(id) ? new Blob([items.get(id).text]) : null),
    has: async (id) => items.has(id),
    write: async (item, blob) => { items.set(item.id, { updatedAt: item.updatedAt, text: await blob.text() }); },
  };
}
const useSource = (s) => { __clearBackupBinarySources(); registerBackupBinarySource(CAT, s); };

/**
 * Das Schließfach. Den Zeitstempel eines Objekts vergibt der ANBIETER beim Ablegen
 * (`at`, eine Uhr, die nur vorwärts läuft) — kein Schreiber kann ihn wählen.
 */
function makeCloud(startIso) {
  const objects = new Map();
  let clock = Date.parse(startIso);
  return {
    objects,
    setClock: (iso) => { clock = Math.max(clock, Date.parse(iso)); },
    stamp: () => new Date(clock += 1000).toISOString(),
    lists: 0,
  };
}

function depsFor(cloud, store, deviceId) {
  return {
    store,
    now: () => Date.parse(NACH_DER_GRENZE),
    context: () => ({ deviceId, alId: 'al-1753', signingKey: { keyType: 'jwk' } }),
    ready: () => true,
    encrypt: (plain) => encryptBackupBlob(plain),
    decrypt: (blob, opts) => decryptBackupBlob(blob, opts),
    upload: async (storageKey, blob) => {
      cloud.objects.set(storageKey, { bytes: await blob.arrayBuffer(), lastModified: cloud.stamp() });
    },
    download: async (storageKey) => {
      if (!cloud.objects.has(storageKey)) throw new Error(`not_found: ${storageKey}`);
      return new Blob([new Uint8Array(cloud.objects.get(storageKey).bytes)]);
    },
    list: async (prefix) => {
      cloud.lists++;
      return Array.from(cloud.objects)
        .filter(([k]) => k.startsWith(prefix))
        .map(([storageKey, o]) => ({ storageKey, lastModified: o.lastModified, sizeBytes: o.bytes.byteLength }));
    },
    remove: async (storageKey) => { cloud.objects.delete(storageKey); },
    discover: async () => [],
  };
}

function mapStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); return true; },
    keys: () => Array.from(m.keys()),
  };
}

/** Alle Objekte eines gestückelten Elements (Marke + Stücke), so wie sie gerade liegen. */
function snapshotChunked(cloud, manifestKey) {
  const out = new Map();
  for (const [k, v] of cloud.objects) {
    if (k === manifestKey || k.startsWith(manifestKey.replace(/^Aregoland-Dateien\//, 'Aregoland-Teile/').slice(0, -'.bcv1'.length) + '/')) {
      out.set(k, v);
    }
  }
  return out;
}

/**
 * Der Angreifer legt aufgehobene Objekte eines gestückelten Elements unter einer
 * ANDEREN Marke ab — dieselben Bytes, nur der Pfad sagt etwas anderes. Er kann
 * dabei nicht entschlüsseln und nicht neu verschlüsseln; der Anbieter stempelt neu.
 */
function replantChunked(cloud, saved, fromManifest, toManifest) {
  const fromParts = fromManifest.replace(/^Aregoland-Dateien\//, 'Aregoland-Teile/').slice(0, -'.bcv1'.length);
  const toParts = toManifest.replace(/^Aregoland-Dateien\//, 'Aregoland-Teile/').slice(0, -'.bcv1'.length);
  for (const [k, v] of saved) {
    const target = k === fromManifest ? toManifest : toParts + k.slice(fromParts.length);
    cloud.objects.set(target, { bytes: v.bytes, lastModified: cloud.stamp() });
  }
}

const namesKey = (res, key) => res.unusedCandidates.some((u) => u.storageKey === key);
const failedFor = (res, id) => res.failed.filter((f) => f.category === `${CAT}/${id}`);

console.log('── Teil 0: die Grenze selbst ──────────────────────────────────────');

ok('vor der Grenze abgelegt: unversiegelt erlaubt', isPreElementBindingWindow(VOR_DER_GRENZE) === true);
ok('eine Millisekunde davor: erlaubt', isPreElementBindingWindow('2026-09-16T18:55:59.999Z') === true);
ok('auf der Grenze: nicht mehr', isPreElementBindingWindow('2026-09-16T18:56:00.000Z') === false);
ok('danach: nicht mehr', isPreElementBindingWindow(NACH_DER_GRENZE) === false);
ok('ohne Stempel: zu', isPreElementBindingWindow('') === false && isPreElementBindingWindow(undefined) === false);
ok('unlesbarer Stempel: zu', isPreElementBindingWindow('irgendwann') === false);

console.log('── Teil 1: der Ablauf aus 1629aa ist zu ───────────────────────────');

// Gerät A sichert Fassung ALT, der Angreifer hebt die Objekte auf; der Nutzer
// ändert das Foto, A sichert NEU und räumt ALT weg.
const T_ALT = '2026-09-17T10:00:00.000Z';
const T_NEU = '2026-09-17T12:00:00.000Z';
const T_LUEGE = '2030-01-01T00:00:00.000Z';

const cloud = makeCloud(NACH_DER_GRENZE);
const storeA = mapStore();
const depsA = depsFor(cloud, storeA, 'GERAET-A');
const srcA = makeSource({ 'dm-a': { updatedAt: T_ALT, text: 'ALTE-FASSUNG' } });
useSource(srcA);
const b1 = await runCloudBackup(depsA, { respectScope: false });
ok('Anker: ALT ist gesichert', b1.failed.length === 0 && b1.binary.uploaded === 1);

const altManifest = chunkedBinaryObjectKey(FOLDER, CAT, 'dm-a', T_ALT, 'GERAET-A');
const saved = snapshotChunked(cloud, altManifest);
expect('Anker: der Angreifer hat Marke und Stück von ALT aufgehoben', saved.size, 2);

srcA.items.set('dm-a', { updatedAt: T_NEU, text: 'NEUE-FASSUNG' });
const b2 = await runCloudBackup(depsA, { respectScope: false });
ok('Anker: NEU ist gesichert', b2.failed.length === 0 && b2.binary.uploaded === 1);
const neuManifest = chunkedBinaryObjectKey(FOLDER, CAT, 'dm-a', T_NEU, 'GERAET-A');
ok('Anker: ALT ist aus der Wolke geräumt', !cloud.objects.has(altManifest) && cloud.objects.has(neuManifest));

// Positiv-Kontrolle VOR dem Angriff: ein frisches Gerät bekommt NEU.
await guard(async () => {
  const fresh = makeSource();
  useSource(fresh);
  const r = await runCloudRestore(depsFor(cloud, mapStore(), 'FRISCH-0'), { respectScope: false, force: true });
  expect('Positiv-Kontrolle: ohne Angriff kommt NEU', fresh.items.get('dm-a')?.text, 'NEUE-FASSUNG');
  ok('Positiv-Kontrolle: nichts abgewiesen, nichts gescheitert', r.failed.length === 0 && r.unusedCandidates.length === 0);
});

// Der Angriff: die alten Objekte unter einen Pfad, der 2030 behauptet.
const luegeManifest = chunkedBinaryObjectKey(FOLDER, CAT, 'dm-a', T_LUEGE, 'GERAET-A');
replantChunked(cloud, saved, altManifest, luegeManifest);
ok('Anker: die Wiedervorlage liegt im Schließfach', cloud.objects.has(luegeManifest));

// a) OHNE force, auf einem Gerät mit dem lokalen Stand NEU.
await guard(async () => {
  const local = makeSource({ 'dm-a': { updatedAt: T_NEU, text: 'NEUE-FASSUNG' } });
  useSource(local);
  const r = await runCloudRestore(depsFor(cloud, mapStore(), 'GERAET-B'), { respectScope: false });
  expect('ohne force: der lokale Stand NEU bleibt', local.items.get('dm-a'), { updatedAt: T_NEU, text: 'NEUE-FASSUNG' });
  expect('ohne force: nichts zurückgeholt', r.binary.restored, 0);
  ok('ohne force: die Wiedervorlage steht mit ihrem Pfad im Bericht', namesKey(r, luegeManifest));
  ok('ohne force: das Element steht in failed — nichts Neueres kam an, obwohl ein Neueres behauptet war',
    failedFor(r, 'dm-a').length === 1 && failedFor(r, 'dm-a')[0].error.includes(luegeManifest));
});

// b) MIT force, auf einem frischen Gerät.
await guard(async () => {
  const fresh = makeSource();
  useSource(fresh);
  const r = await runCloudRestore(depsFor(cloud, mapStore(), 'FRISCH-1'), { respectScope: false, force: true });
  expect('mit force: das frische Gerät bekommt NEU, nicht die Wiedervorlage', fresh.items.get('dm-a'), { updatedAt: T_NEU, text: 'NEUE-FASSUNG' });
  ok('mit force: die Wiedervorlage steht mit ihrem Pfad im Bericht', namesKey(r, luegeManifest));
  expect('mit force: failed bleibt leer — die echte Fassung kam an', failedFor(r, 'dm-a'), []);
});

// c) Ein späterer ehrlicher Stand verliert NICHT gegen die Zahl 2030.
srcA.items.set('dm-a', { updatedAt: '2026-09-18T09:00:00.000Z', text: 'NOCH-NEUER' });
useSource(srcA);
await runCloudBackup(depsA, { respectScope: false });
await guard(async () => {
  const local = makeSource({ 'dm-a': { updatedAt: T_NEU, text: 'NEUE-FASSUNG' } });
  useSource(local);
  await runCloudRestore(depsFor(cloud, mapStore(), 'GERAET-B'), { respectScope: false });
  expect('der nächste ehrliche Stand kommt trotz liegender Wiedervorlage an', local.items.get('dm-a')?.text, 'NOCH-NEUER');
});

console.log('── Teil 2: die anderen Formen der Wiedervorlage ───────────────────');

// d) Alte Stücke unter den EHRLICHEN neuesten Pfad getauscht (Marke bleibt echt).
await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  const s = makeSource({ 'dm-t': { updatedAt: T_ALT, text: 'TAUSCH-ALT' } });
  useSource(s);
  const d = depsFor(c, mapStore(), 'GERAET-A');
  await runCloudBackup(d, { respectScope: false });
  const mAlt = chunkedBinaryObjectKey(FOLDER, CAT, 'dm-t', T_ALT, 'GERAET-A');
  const savedT = snapshotChunked(c, mAlt);
  s.items.set('dm-t', { updatedAt: T_NEU, text: 'TAUSCH-NEU' });
  await runCloudBackup(d, { respectScope: false });
  const mNeu = chunkedBinaryObjectKey(FOLDER, CAT, 'dm-t', T_NEU, 'GERAET-A');
  const partAlt = chunkPartKeys(mAlt, 1)[0];
  const partNeu = chunkPartKeys(mNeu, 1)[0];
  ok('Anker: beide Stück-Pfade sind die erwarteten', savedT.has(partAlt) && c.objects.has(partNeu));
  c.objects.set(partNeu, { bytes: savedT.get(partAlt).bytes, lastModified: c.stamp() });
  const fresh = makeSource();
  useSource(fresh);
  const r = await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-2'), { respectScope: false, force: true });
  ok('getauschte Stücke: die alten Bytes kommen NICHT an', fresh.items.get('dm-t')?.text !== 'TAUSCH-ALT');
  ok('getauschte Stücke: laut, mit Pfad', namesKey(r, mNeu) && failedFor(r, 'dm-t').length === 1);
});

// e) Unversiegelte Bytes aus der Zeit VOR der Grenze, heute unter einem `.bbv1`-Pfad
//    neu abgelegt, der 2030 behauptet. Die Bytes sind echt — nur der Stempel ist neu.
await guard(async () => {
  const c = makeCloud(VOR_DER_GRENZE);
  const altKey = binaryObjectKey(FOLDER, CAT, 'dm-e', '2026-09-09T00:00:00.000Z', 'ALT-APP');
  const altBytes = await (await encryptBackupBlob(enc('BESTAND-ALT').buffer)).arrayBuffer();
  c.objects.set(altKey, { bytes: altBytes, lastModified: c.stamp() });
  const neuKey = binaryObjectKey(FOLDER, CAT, 'dm-e', '2026-09-12T00:00:00.000Z', 'ALT-APP');
  c.objects.set(neuKey, { bytes: await (await encryptBackupBlob(enc('BESTAND-NEU').buffer)).arrayBuffer(), lastModified: c.stamp() });

  // Anker: vor dem Angriff kommt der neuere Bestand an.
  {
    const fresh = makeSource();
    useSource(fresh);
    await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-3'), { respectScope: false, force: true });
    expect('Anker: Bestand von vor der Grenze kommt an (der neuere)', fresh.items.get('dm-e')?.text, 'BESTAND-NEU');
  }

  c.setClock(NACH_DER_GRENZE);
  const luege = binaryObjectKey(FOLDER, CAT, 'dm-e', T_LUEGE, 'ALT-APP');
  c.objects.set(luege, { bytes: altBytes, lastModified: c.stamp() });
  let downloadsOfLie = 0;
  const d = depsFor(c, mapStore(), 'GERAET-B');
  const realDownload = d.download;
  d.download = async (k) => { if (k === luege) downloadsOfLie++; return realDownload(k); };
  const local = makeSource({ 'dm-e': { updatedAt: '2026-09-12T00:00:00.000Z', text: 'BESTAND-NEU' } });
  useSource(local);
  const r = await runCloudRestore(d, { respectScope: false });
  expect('neu abgelegte Alt-Bytes unter 2030: der lokale Stand bleibt', local.items.get('dm-e')?.text, 'BESTAND-NEU');
  ok('… mit Pfad im Bericht und in failed', namesKey(r, luege) && failedFor(r, 'dm-e').length === 1);
  expect('… und sie wurde nicht einmal heruntergeladen', downloadsOfLie, 0);

  const fresh = makeSource();
  useSource(fresh);
  await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-4'), { respectScope: false, force: true });
  expect('… und ein frisches Gerät bekommt den echten neueren Bestand', fresh.items.get('dm-e')?.text, 'BESTAND-NEU');
});

// f) Ein Stück eines versiegelten Elements als unversiegeltes `.bbv1` ausgegeben.
await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  const s = makeSource({ 'dm-f': { updatedAt: T_NEU, text: 'ECHT' } });
  useSource(s);
  await runCloudBackup(depsFor(c, mapStore(), 'GERAET-A'), { respectScope: false });
  const part = chunkPartKeys(chunkedBinaryObjectKey(FOLDER, CAT, 'dm-f', T_NEU, 'GERAET-A'), 1)[0];
  const luege = binaryObjectKey(FOLDER, CAT, 'dm-f', T_LUEGE, 'GERAET-A');
  c.objects.set(luege, { bytes: c.objects.get(part).bytes, lastModified: c.stamp() });
  const fresh = makeSource();
  useSource(fresh);
  const r = await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-5'), { respectScope: false, force: true });
  expect('Stück als .bbv1 unter 2030: es kommt die echte Fassung', fresh.items.get('dm-f'), { updatedAt: T_NEU, text: 'ECHT' });
  ok('… und die Fälschung steht im Bericht', namesKey(r, luege));
});

// g) Das ZWEITE Siegel: das Manifest wird gegen die Zeit im Pfad gehalten. Gegen die
//    Wiedervorlage trägt schon die Stück-Bindung allein (die Stücke decken den vollen
//    Pfad) — dieser Riegel ist bewusst doppelt, und nur dieser Halt stirbt, wenn er
//    fällt. Unter den ehrlichen neuesten Pfad wird die Marke einer ANDEREN Fassung
//    gelegt (gleich groß, damit die Größen-Prüfung nichts verrät); die Stücke bleiben
//    die echten.
await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  const s = makeSource({ 'dm-m': { updatedAt: T_ALT, text: 'MARKE-EINS' } });
  useSource(s);
  const d = depsFor(c, mapStore(), 'GERAET-A');
  await runCloudBackup(d, { respectScope: false });
  const mAlt = chunkedBinaryObjectKey(FOLDER, CAT, 'dm-m', T_ALT, 'GERAET-A');
  const savedManifest = c.objects.get(mAlt).bytes;
  s.items.set('dm-m', { updatedAt: T_NEU, text: 'MARKE-ZWEI' });
  await runCloudBackup(d, { respectScope: false });
  const mNeu = chunkedBinaryObjectKey(FOLDER, CAT, 'dm-m', T_NEU, 'GERAET-A');
  ok('Anker: die neue Marke liegt da, die alte ist geräumt', c.objects.has(mNeu) && !c.objects.has(mAlt));
  c.objects.set(mNeu, { bytes: savedManifest, lastModified: c.stamp() });
  const fresh = makeSource();
  useSource(fresh);
  const r = await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-M'), { respectScope: false, force: true });
  ok('fremde Marke unter dem ehrlichen Pfad: abgewiesen, mit Pfad', namesKey(r, mNeu) && !fresh.items.has('dm-m'));
});

console.log('── Teil 3: die Gegenrichtung — ehrlich Neueres kommt an ───────────');

// g) Ein Gerät, das lange aus war: lokal eine alte Fassung, inzwischen zwei neuere.
await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  const s = makeSource({ 'dm-g': { updatedAt: '2026-09-17T01:00:00.000Z', text: 'V1' } });
  useSource(s);
  const d = depsFor(c, mapStore(), 'GERAET-A');
  await runCloudBackup(d, { respectScope: false });
  s.items.set('dm-g', { updatedAt: '2026-10-01T01:00:00.000Z', text: 'V2' });
  c.setClock('2026-10-01T02:00:00.000Z');
  await runCloudBackup(d, { respectScope: false });
  s.items.set('dm-g', { updatedAt: '2027-03-01T01:00:00.000Z', text: 'V3' });
  c.setClock('2027-03-01T02:00:00.000Z');
  await runCloudBackup(d, { respectScope: false });

  const sleeper = makeSource({ 'dm-g': { updatedAt: '2026-09-17T01:00:00.000Z', text: 'V1' } });
  useSource(sleeper);
  const r = await runCloudRestore(depsFor(c, mapStore(), 'SCHLAEFER'), { respectScope: false });
  expect('lange aus: das Gerät bekommt den inzwischen neuesten Stand', sleeper.items.get('dm-g'), { updatedAt: '2027-03-01T01:00:00.000Z', text: 'V3' });
  ok('lange aus: sauber — nichts abgewiesen, nichts gescheitert', r.failed.length === 0 && r.unusedCandidates.length === 0);
});

// h) Lange aus UND die neueren Fassungen liegen gemischt: Bestand von vor der Grenze
//    (unversiegelt) und neu Versiegeltes von einem zweiten Gerät.
await guard(async () => {
  const c = makeCloud(VOR_DER_GRENZE);
  c.objects.set(binaryObjectKey(FOLDER, CAT, 'dm-h', '2026-09-08T00:00:00.000Z', 'ALT-APP'),
    { bytes: await (await encryptBackupBlob(enc('H-BESTAND').buffer)).arrayBuffer(), lastModified: c.stamp() });
  c.objects.set(binaryObjectKey(FOLDER, CAT, 'dm-k', '2026-09-09T00:00:00.000Z', 'ALT-APP'),
    { bytes: await (await encryptBackupBlob(enc('K-BESTAND-NEUER').buffer)).arrayBuffer(), lastModified: c.stamp() });
  c.setClock(NACH_DER_GRENZE);
  const s = makeSource({
    'dm-h': { updatedAt: '2026-09-20T00:00:00.000Z', text: 'H-VERSIEGELT-NEUER' },
    'dm-k': { updatedAt: '2026-09-01T00:00:00.000Z', text: 'K-VERSIEGELT-AELTER' },
  });
  useSource(s);
  await runCloudBackup(depsFor(c, mapStore(), 'GERAET-B'), { respectScope: false });

  const sleeper = makeSource({
    'dm-h': { updatedAt: '2026-08-01T00:00:00.000Z', text: 'H-URALT' },
    'dm-k': { updatedAt: '2026-08-01T00:00:00.000Z', text: 'K-URALT' },
  });
  useSource(sleeper);
  const r = await runCloudRestore(depsFor(c, mapStore(), 'SCHLAEFER-2'), { respectScope: false });
  expect('gemischt: das versiegelte Neuere schlägt den Bestand', sleeper.items.get('dm-h')?.text, 'H-VERSIEGELT-NEUER');
  expect('gemischt: der NEUERE Bestand schlägt das ältere Versiegelte', sleeper.items.get('dm-k')?.text, 'K-BESTAND-NEUER');
  ok('gemischt: sauber', r.failed.length === 0 && r.unusedCandidates.length === 0);

  const fresh = makeSource();
  useSource(fresh);
  const rf = await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-6'), { respectScope: false, force: true });
  expect('frisches Gerät: beide Elemente kommen', [fresh.items.get('dm-h')?.text, fresh.items.get('dm-k')?.text], ['H-VERSIEGELT-NEUER', 'K-BESTAND-NEUER']);
  ok('frisches Gerät: sauber', rf.failed.length === 0 && rf.unusedCandidates.length === 0);
});

// i) „Zuletzt geändert" schlägt weiter „zuletzt hochgeladen" — auch versiegelt.
await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  const a = makeSource({ 'dm-i': { updatedAt: '2026-09-20T00:00:00.000Z', text: 'NEU-FRUEH-HOCH' } });
  useSource(a);
  await runCloudBackup(depsFor(c, mapStore(), 'GERAET-A'), { respectScope: false });
  c.setClock('2026-10-05T00:00:00.000Z');
  const b = makeSource({ 'dm-i': { updatedAt: '2026-09-18T00:00:00.000Z', text: 'ALT-SPAET-HOCH' } });
  useSource(b);
  await runCloudBackup(depsFor(c, mapStore(), 'GERAET-B'), { respectScope: false });
  const fresh = makeSource();
  useSource(fresh);
  await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-7'), { respectScope: false, force: true });
  expect('zuletzt GEÄNDERT gewinnt, nicht zuletzt hochgeladen', fresh.items.get('dm-i')?.text, 'NEU-FRUEH-HOCH');
});

// j) Nichts Neueres da: übersprungen, nicht gescheitert.
await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  const a = makeSource({ 'dm-j': { updatedAt: T_ALT, text: 'J' } });
  useSource(a);
  await runCloudBackup(depsFor(c, mapStore(), 'GERAET-A'), { respectScope: false });
  const local = makeSource({ 'dm-j': { updatedAt: T_NEU, text: 'J-LOKAL-NEUER' } });
  useSource(local);
  const r = await runCloudRestore(depsFor(c, mapStore(), 'GERAET-B'), { respectScope: false });
  ok('nichts Neueres: übersprungen, nicht in failed', r.binary.skipped === 1 && r.failed.length === 0 && r.unusedCandidates.length === 0);
});

console.log('── Teil 4: der Preis — alte App-Fassung nach der Grenze — und die Heilung ─');

await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  // Das Gerät mit der alten App-Fassung hat nach der Grenze ein Element als EIN
  // unversiegeltes Objekt abgelegt und sich das in seinem Zustand gemerkt — genau
  // so, wie die Fassung vor 1753 es tat.
  const T_P = '2026-09-17T08:00:00.000Z';
  const lateKey = binaryObjectKey(FOLDER, CAT, 'dm-p', T_P, 'ALT-APP-GERAET');
  c.objects.set(lateKey, { bytes: await (await encryptBackupBlob(enc('P-ECHT').buffer)).arrayBuffer(), lastModified: c.stamp() });
  // Und ein zweites Element, das es schon VOR der Grenze so abgelegt hatte.
  const earlyKey = binaryObjectKey(FOLDER, CAT, 'dm-q', '2026-09-01T00:00:00.000Z', 'ALT-APP-GERAET');
  c.objects.set(earlyKey, { bytes: await (await encryptBackupBlob(enc('Q-ECHT').buffer)).arrayBuffer(), lastModified: VOR_DER_GRENZE });
  const oldState = {
    [CAT]: {
      'dm-p': { updatedAt: T_P, storageKey: lateKey },
      'dm-q': { updatedAt: '2026-09-01T00:00:00Z', storageKey: earlyKey },
    },
  };
  const oldStore = mapStore({ aregoland_cloud_backup_binary_state: JSON.stringify(oldState) });

  // Solange es nicht aktualisiert hat: laut abgewiesen, nicht still.
  {
    const fresh = makeSource();
    useSource(fresh);
    const r = await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-8'), { respectScope: false, force: true });
    ok('Preis: das späte unversiegelte Element kommt nicht an', !fresh.items.has('dm-p'));
    ok('Preis: es ist LAUT — in failed, mit Pfad', failedFor(r, 'dm-p').length === 1 && namesKey(r, lateKey));
    expect('Anker: das frühe unversiegelte Element kommt sehr wohl', fresh.items.get('dm-q')?.text, 'Q-ECHT');
  }

  // Die Vorbedingung fürs Reduzieren aufs Spiegelbild darf das späte Objekt nicht
  // als „liegt sicher in der Wolke" zählen — sonst würfe das Gerät ein Original weg,
  // dessen einzige Wolken-Kopie kein Gerät annimmt.
  const ownBefore = await listOwnBinaryItemIdsInCloud(CAT, depsFor(c, oldStore, 'ALT-APP-GERAET'));
  expect('Spiegelbild-Vorbedingung: das späte unversiegelte zählt NICHT, das frühe schon',
    [ownBefore.has('dm-p'), ownBefore.has('dm-q')], [false, true]);

  // Das Gerät aktualisiert und sichert wieder.
  const src = makeSource({
    'dm-p': { updatedAt: T_P, text: 'P-ECHT' },
    'dm-q': { updatedAt: '2026-09-01T00:00:00Z', text: 'Q-ECHT' },
  });
  useSource(src);
  const d = depsFor(c, oldStore, 'ALT-APP-GERAET');
  const listsBefore = c.lists;
  const heal = await runCloudBackup(d, { respectScope: false });
  ok('Heilung: der Lauf ist sauber', heal.failed.length === 0);
  expect('Heilung: GENAU das späte Element geht neu hoch, das frühe nicht', heal.binary.uploaded, 1);
  ok('Heilung: versiegelt abgelegt, das späte .bbv1 weggeräumt',
    c.objects.has(chunkedBinaryObjectKey(FOLDER, CAT, 'dm-p', T_P, 'ALT-APP-GERAET')) && !c.objects.has(lateKey));
  ok('Heilung: das frühe .bbv1 bleibt liegen', c.objects.has(earlyKey));
  expect('Heilung: dafür wurde einmal gelistet', c.lists - listsBefore, 1);

  const listsMid = c.lists;
  const again = await runCloudBackup(d, { respectScope: false });
  expect('Heilung: der nächste Lauf lädt nichts mehr hoch', again.binary.uploaded, 0);
  expect('Heilung: und listet dafür nicht erneut', c.lists - listsMid, 0);

  const fresh = makeSource();
  useSource(fresh);
  const r = await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-9'), { respectScope: false, force: true });
  const ownAfter = await listOwnBinaryItemIdsInCloud(CAT, depsFor(c, oldStore, 'ALT-APP-GERAET'));
  expect('Spiegelbild-Vorbedingung nach der Heilung: beide zählen', [ownAfter.has('dm-p'), ownAfter.has('dm-q')], [true, true]);
  expect('nach der Heilung: beide Elemente kommen an', [fresh.items.get('dm-p')?.text, fresh.items.get('dm-q')?.text], ['P-ECHT', 'Q-ECHT']);
  ok('nach der Heilung: sauber', r.failed.length === 0 && r.unusedCandidates.length === 0);
});

// Der Art-Schalter gilt nur für DIESES Gerät. Ist „Fotos" beim schreibenden Gerät
// aus und beim lesenden an, muss das späte Foto trotzdem versiegelt nachkommen: das
// Versiegeln ist keine neue Sicherung, das Objekt liegt schon in der Wolke. Und der
// Schalter muss für alles ANDERE weiter gelten — kein neues, kein geändertes Foto.
await guard(async () => {
  const SCOPE_KEY = 'aregoland_cloud_backup_scope';
  const c = makeCloud(NACH_DER_GRENZE);
  const T_K = '2026-09-17T08:30:00.000Z';
  const lateKey = binaryObjectKey(FOLDER, CAT, 'dm-k', T_K, 'HANDY', 'photo');
  c.objects.set(lateKey, { bytes: await (await encryptBackupBlob(enc('K-FOTO').buffer)).arrayBuffer(), lastModified: c.stamp() });
  const changedOldKey = binaryObjectKey(FOLDER, CAT, 'dm-g2', '2026-09-17T08:00:00.000Z', 'HANDY', 'photo');
  c.objects.set(changedOldKey, { bytes: await (await encryptBackupBlob(enc('G2-ALT').buffer)).arrayBuffer(), lastModified: c.stamp() });
  const store = mapStore({ aregoland_cloud_backup_binary_state: JSON.stringify({ [CAT]: {
    'dm-k': { updatedAt: T_K, storageKey: lateKey },
    'dm-g2': { updatedAt: '2026-09-17T08:00:00.000Z', storageKey: changedOldKey },
  } }) });
  const items = new Map([
    ['dm-k', { updatedAt: T_K, text: 'K-FOTO', kind: 'photo' }],
    ['dm-neu', { updatedAt: '2026-09-17T10:00:00.000Z', text: 'NEUES-FOTO', kind: 'photo' }],
    ['dm-g2', { updatedAt: '2026-09-17T11:00:00.000Z', text: 'G2-GEAENDERT', kind: 'photo' }],
  ]);
  const src = {
    list: async () => Array.from(items, ([id, v]) => ({ id, updatedAt: v.updatedAt, kind: v.kind })),
    read: async (id) => (items.has(id) ? new Blob([items.get(id).text]) : null),
    has: async (id) => items.has(id),
    write: async () => { throw new Error('nicht_erwartet'); },
  };
  useSource(src);
  localStorage.setItem(SCOPE_KEY, JSON.stringify({ diary: { backup: true, load: true, photos: false, voice: true } }));
  const d = depsFor(c, store, 'HANDY');
  let b1, b2, listsFirst, listsSecond;
  try {
    const l0 = c.lists;
    b1 = await runCloudBackup(d, { respectScope: true });
    listsFirst = c.lists - l0;
    const l1 = c.lists;
    b2 = await runCloudBackup(d, { respectScope: true });
    listsSecond = c.lists - l1;
  } finally {
    localStorage.removeItem(SCOPE_KEY);
  }
  ok('Art aus: der Lauf ist sauber', b1.failed.length === 0);
  expect('Art aus: GENAU das späte Foto geht versiegelt neu hoch — kein neues, kein geändertes', b1.binary.uploaded, 1);
  ok('Art aus: versiegelt abgelegt, das späte .bbv1 erst danach weggeräumt',
    c.objects.has(chunkedBinaryObjectKey(FOLDER, CAT, 'dm-k', T_K, 'HANDY', 'photo')) && !c.objects.has(lateKey));
  ok('Art aus: das neue Foto geht NICHT hoch',
    ![...c.objects.keys()].some((k) => k.startsWith('Aregoland-Dateien/') && k.includes(Buffer.from('dm-neu').toString('base64url'))));
  ok('Art aus: das geänderte Foto geht NICHT hoch, seine alte Fassung bleibt liegen',
    c.objects.has(changedOldKey)
    && ![...c.objects.keys()].some((k) => k.endsWith('.bcv1') && k.includes(Buffer.from('dm-g2').toString('base64url'))));
  expect('Art aus: dafür einmal gelistet', listsFirst, 1);
  expect('Art aus: der nächste Lauf lädt nichts hoch', b2.binary.uploaded, 0);
  expect('Art aus: und listet NICHT erneut', listsSecond, 0);

  const reader = makeSource();
  useSource(reader);
  const r = await runCloudRestore(depsFor(c, mapStore(), 'TABLET'), { respectScope: true });
  expect('Art aus beim Schreiber, an beim Leser: das Foto kommt an', reader.items.get('dm-k')?.text, 'K-FOTO');
  expect('… ohne Fehler für dieses Foto', failedFor(r, 'dm-k'), []);
});

// Das Objekt eines Eintrags steht NICHT im Listing (von außen weggeräumt, anderer
// Speicher mit altem Zustand, oder das Listing ist am Seiten-Deckel abgeschnitten).
// Vorher listete dann jeder Lauf die Kategorie erneut, für immer (Prüfer 1753s).
await guard(async () => {
  const SCOPE_KEY = 'aregoland_cloud_backup_scope';
  const T_A = '2026-09-17T06:00:00.000Z';
  const photoSource = (id, text) => {
    const items = new Map([[id, { updatedAt: T_A, text, kind: 'photo' }]]);
    return {
      list: async () => Array.from(items, ([k, v]) => ({ id: k, updatedAt: v.updatedAt, kind: v.kind })),
      read: async (k) => (items.has(k) ? new Blob([items.get(k).text]) : null),
      has: async (k) => items.has(k),
      write: async () => { throw new Error('nicht_erwartet'); },
    };
  };
  const runs = async (d, n, respectScope) => {
    const lists = [], uploads = [];
    for (let i = 0; i < n; i++) {
      const l0 = d.__cloud.lists;
      const b = await runCloudBackup(d, { respectScope });
      lists.push(d.__cloud.lists - l0); uploads.push(b.binary.uploaded);
    }
    return { lists, uploads };
  };
  const setup = (id) => {
    const c = makeCloud(NACH_DER_GRENZE);
    const goneKey = binaryObjectKey(FOLDER, CAT, id, T_A, 'HANDY', 'photo');
    const store = mapStore({ aregoland_cloud_backup_binary_state: JSON.stringify({ [CAT]: { [id]: { updatedAt: T_A, storageKey: goneKey } } }) });
    const d = depsFor(c, store, 'HANDY');
    d.__cloud = c;
    return { c, d, goneKey };
  };

  // a) Art an: das fehlende Objekt geht versiegelt neu hoch, danach wird nicht mehr gelistet.
  {
    const { c, d } = setup('dm-fehlt-an');
    useSource(photoSource('dm-fehlt-an', 'FEHLT-AN'));
    const r = await runs(d, 4, true);
    expect('Objekt fehlt, Art an: gelistet [1,0,0,0]', r.lists, [1, 0, 0, 0]);
    expect('… und einmal versiegelt neu hoch', r.uploads, [1, 0, 0, 0]);
    const reader = makeSource();
    useSource(reader);
    await runCloudRestore(depsFor(c, mapStore(), 'TABLET'), { respectScope: false, force: true });
    expect('… und ein anderes Gerät bekommt das Element wieder', reader.items.get('dm-fehlt-an')?.text, 'FEHLT-AN');
  }

  // b) Art aus: nichts hoch (das wäre neuer Inhalt), und nicht jeden Lauf listen.
  //    Wird die Art wieder eingeschaltet, wird der Eintrag erneut gefragt.
  {
    const { c, d } = setup('dm-fehlt-aus');
    useSource(photoSource('dm-fehlt-aus', 'FEHLT-AUS'));
    let off, on;
    try {
      localStorage.setItem(SCOPE_KEY, JSON.stringify({ diary: { backup: true, load: true, photos: false, voice: true } }));
      off = await runs(d, 4, true);
    } finally {
      localStorage.removeItem(SCOPE_KEY);
    }
    expect('Objekt fehlt, Art aus: gelistet [1,0,0,0]', off.lists, [1, 0, 0, 0]);
    expect('… nichts hochgeladen', off.uploads, [0, 0, 0, 0]);
    ok('… und die Wolke bleibt leer', ![...c.objects.keys()].some((k) => k.startsWith('Aregoland-Dateien/')));
    on = await runs(d, 3, true);
    expect('Art wieder an: einmal gelistet, einmal hoch, dann Ruhe', [on.lists, on.uploads], [[1, 0, 0], [1, 0, 0]]);
  }

  // c) Das Listing ist nur ABGESCHNITTEN: das späte Objekt liegt da, fehlt aber in der
  //    Antwort. Neu versiegeln ist dann dieselbe Heilung — derselbe Inhalt, und das
  //    alte Objekt geht erst nach dem geglückten Upload weg.
  {
    const c = makeCloud(NACH_DER_GRENZE);
    const lateKey = binaryObjectKey(FOLDER, CAT, 'dm-abgeschnitten', T_A, 'HANDY', 'photo');
    c.objects.set(lateKey, { bytes: await (await encryptBackupBlob(enc('ABGESCHNITTEN').buffer)).arrayBuffer(), lastModified: c.stamp() });
    const store = mapStore({ aregoland_cloud_backup_binary_state: JSON.stringify({ [CAT]: { 'dm-abgeschnitten': { updatedAt: T_A, storageKey: lateKey } } }) });
    const d = depsFor(c, store, 'HANDY');
    const fullList = d.list;
    d.list = async (prefix) => (await fullList(prefix)).filter((o) => o.storageKey !== lateKey);
    useSource(photoSource('dm-abgeschnitten', 'ABGESCHNITTEN'));
    const b = await runCloudBackup(d, { respectScope: true });
    ok('abgeschnittenes Listing: versiegelt hoch, das alte Objekt erst danach weg',
      b.binary.uploaded === 1 && c.objects.has(chunkedBinaryObjectKey(FOLDER, CAT, 'dm-abgeschnitten', T_A, 'HANDY', 'photo')) && !c.objects.has(lateKey));
    const reader = makeSource();
    useSource(reader);
    const r = await runCloudRestore(depsFor(c, mapStore(), 'TABLET'), { respectScope: false, force: true });
    ok('… und das Element kommt überall an', reader.items.get('dm-abgeschnitten')?.text === 'ABGESCHNITTEN' && failedFor(r, 'dm-abgeschnitten').length === 0);
  }

  // e) Der Merker muss GEHEN, sobald der Pfad wieder im Listing steht. Sonst hält ein
  //    einziger gescheiterter Versiegel-Upload das Element dauerhaft aus der Heilung,
  //    sobald die Art danach wieder aus ist (Prüfer 1753y) — obwohl das Versiegeln
  //    gerade bei abgewählter Art gelten soll.
  {
    const c = makeCloud(NACH_DER_GRENZE);
    const lateKey = binaryObjectKey(FOLDER, CAT, 'dm-merker', T_A, 'HANDY', 'photo');
    c.objects.set(lateKey, { bytes: await (await encryptBackupBlob(enc('MERKER').buffer)).arrayBuffer(), lastModified: c.stamp() });
    const store = mapStore({ aregoland_cloud_backup_binary_state: JSON.stringify({ [CAT]: { 'dm-merker': { updatedAt: T_A, storageKey: lateKey } } }) });
    const d = depsFor(c, store, 'HANDY');
    const fullList = d.list;
    const realUpload = d.upload;
    useSource(photoSource('dm-merker', 'MERKER'));
    const off = JSON.stringify({ diary: { backup: true, load: true, photos: false, voice: true } });

    // 1) Art aus, Pfad fehlt im Listing → Merker.
    d.list = async (prefix) => (await fullList(prefix)).filter((o) => o.storageKey !== lateKey);
    let listsAfter;
    try {
      localStorage.setItem(SCOPE_KEY, off);
      await runCloudBackup(d, { respectScope: true });
      const l0 = c.lists;
      await runCloudBackup(d, { respectScope: true });
      listsAfter = c.lists - l0;
    } finally { localStorage.removeItem(SCOPE_KEY); }
    expect('Anker: der Merker hält — mit Art aus wird nicht erneut gelistet', listsAfter, 0);

    // 2) Pfad wieder da, Art an — aber der Upload scheitert (Netz weg).
    d.list = fullList;
    d.upload = async () => { throw new Error('netz_weg'); };
    const b2 = await runCloudBackup(d, { respectScope: true });
    ok('Anker: der Versiegel-Upload scheiterte, laut, und das .bbv1 liegt weiter da', failedFor(b2, 'dm-merker').length === 1 && c.objects.has(lateKey));

    // 3) Netz wieder da, die Art inzwischen wieder aus → die Heilung läuft trotzdem.
    d.upload = realUpload;
    let b3;
    try { localStorage.setItem(SCOPE_KEY, off); b3 = await runCloudBackup(d, { respectScope: true }); }
    finally { localStorage.removeItem(SCOPE_KEY); }
    ok('Merker ging mit dem Pfad im Listing: danach, mit Art aus, geht es versiegelt hoch',
      b3.binary.uploaded === 1 && c.objects.has(chunkedBinaryObjectKey(FOLDER, CAT, 'dm-merker', T_A, 'HANDY', 'photo')) && !c.objects.has(lateKey));
  }

  // d) Restfläche: abgeschnittenes Listing UND Art aus. Das späte Objekt liegt da, wird
  //    aber gemerkt statt versiegelt — es bleibt abgewiesen, bis die Art an ist. Nichts
  //    wird gelöscht.
  {
    const c = makeCloud(NACH_DER_GRENZE);
    const lateKey = binaryObjectKey(FOLDER, CAT, 'dm-abg-aus', T_A, 'HANDY', 'photo');
    c.objects.set(lateKey, { bytes: await (await encryptBackupBlob(enc('ABG-AUS').buffer)).arrayBuffer(), lastModified: c.stamp() });
    const store = mapStore({ aregoland_cloud_backup_binary_state: JSON.stringify({ [CAT]: { 'dm-abg-aus': { updatedAt: T_A, storageKey: lateKey } } }) });
    const d = depsFor(c, store, 'HANDY');
    const fullList = d.list;
    d.list = async (prefix) => (await fullList(prefix)).filter((o) => o.storageKey !== lateKey);
    useSource(photoSource('dm-abg-aus', 'ABG-AUS'));
    let b;
    try {
      localStorage.setItem(SCOPE_KEY, JSON.stringify({ diary: { backup: true, load: true, photos: false, voice: true } }));
      b = await runCloudBackup(d, { respectScope: true });
    } finally {
      localStorage.removeItem(SCOPE_KEY);
    }
    expect('Restfläche abgeschnitten + Art aus: nichts hoch, nichts gelöscht', [b.binary.uploaded, c.objects.has(lateKey)], [0, true]);
    const reader = makeSource();
    useSource(reader);
    const r = await runCloudRestore(depsFor(c, mapStore(), 'TABLET'), { respectScope: false, force: true });
    ok('… und das Element bleibt abgewiesen, laut', !reader.items.has('dm-abg-aus') && failedFor(r, 'dm-abg-aus').length === 1);
    useSource(photoSource('dm-abg-aus', 'ABG-AUS'));
    const b2 = await runCloudBackup(d, { respectScope: true });
    ok('… bis die Art an ist: dann versiegelt hoch', b2.binary.uploaded === 1 && !c.objects.has(lateKey));
  }
});

// Ein Gerät, das nur Versiegeltes kennt, listet beim Sichern gar nicht.
await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  const s = makeSource({ 'dm-l': { updatedAt: T_ALT, text: 'L' } });
  useSource(s);
  const d = depsFor(c, mapStore(), 'GERAET-A');
  await runCloudBackup(d, { respectScope: false });
  await runCloudBackup(d, { respectScope: false });
  expect('nur Versiegeltes: das Sichern listet nie', c.lists, 0);
});

console.log('── Teil 5: „Original laden" folgt derselben Regel ─────────────────');

await guard(async () => {
  // Dasselbe Schließfach wie Teil 1: dort liegt die Wiedervorlage unter 2030 und
  // daneben der ehrliche Stand.
  const blob = await fetchBinaryItemFromCloud(CAT, 'dm-a', depsFor(cloud, mapStore(), 'VORSCHAU'));
  expect('Original laden: zeigt den ehrlichen Stand, nicht die Wiedervorlage', await blob?.text(), 'NOCH-NEUER');
  const nothing = await fetchBinaryItemFromCloud(CAT, 'gibt-es-nicht', depsFor(cloud, mapStore(), 'VORSCHAU'));
  expect('Original laden: nichts dort → null', nothing, null);
  const c = makeCloud(NACH_DER_GRENZE);
  c.objects.set(luegeManifest, { bytes: saved.get(altManifest).bytes, lastModified: c.stamp() });
  let threw = false;
  try { await fetchBinaryItemFromCloud(CAT, 'dm-a', depsFor(c, mapStore(), 'VORSCHAU')); } catch { threw = true; }
  ok('Original laden: nur eine Wiedervorlage dort → kein Bild, sondern ein Fehler', threw);
});

console.log('── Teil 6: die Restfläche — gefahren, damit sie nicht größer geschrieben wird ─');

// Diese Halte halten fest, was OFFEN bleibt. Wer eine davon schließt, schreibt sie
// bewusst um — sie dürfen nicht still stehenbleiben.

// r1) LÖSCHEN. Der Angreifer räumt die neueste versiegelte Fassung weg und legt die
//     aufgehobene ältere unter ihren EIGENEN ursprünglichen Pfad zurück.
await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  const s = makeSource({ 'dm-r': { updatedAt: T_ALT, text: 'R-ALT' } });
  useSource(s);
  const d = depsFor(c, mapStore(), 'GERAET-A');
  await runCloudBackup(d, { respectScope: false });
  const mAlt = chunkedBinaryObjectKey(FOLDER, CAT, 'dm-r', T_ALT, 'GERAET-A');
  const savedR = snapshotChunked(c, mAlt);
  s.items.set('dm-r', { updatedAt: T_NEU, text: 'R-NEU' });
  await runCloudBackup(d, { respectScope: false });
  const mNeu = chunkedBinaryObjectKey(FOLDER, CAT, 'dm-r', T_NEU, 'GERAET-A');
  for (const k of snapshotChunked(c, mNeu).keys()) c.objects.delete(k);
  replantChunked(c, savedR, mAlt, mAlt);
  ok('Anker: nur noch die alte Fassung liegt da', c.objects.has(mAlt) && !c.objects.has(mNeu));

  const fresh = makeSource();
  useSource(fresh);
  const rf = await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-R'), { respectScope: false, force: true });
  expect('Restfläche Löschen: ein frisches Gerät bekommt die ältere echte Fassung', fresh.items.get('dm-r')?.text, 'R-ALT');
  ok('Restfläche Löschen: und der Lauf sagt nichts — es gibt nichts Abgewiesenes zu nennen',
    rf.failed.length === 0 && rf.unusedCandidates.length === 0);

  const older = makeSource({ 'dm-r': { updatedAt: '2026-09-17T08:00:00.000Z', text: 'R-URALT' } });
  useSource(older);
  const ro = await runCloudRestore(depsFor(c, mapStore(), 'SCHLAEFER-R'), { respectScope: false });
  expect('Restfläche Löschen: ein Gerät mit noch älterem Stand bekommt sie ebenso, still', [older.items.get('dm-r')?.text, ro.failed.length, ro.unusedCandidates.length], ['R-ALT', 0, 0]);

  const newer = makeSource({ 'dm-r': { updatedAt: T_NEU, text: 'R-NEU' } });
  useSource(newer);
  await runCloudRestore(depsFor(c, mapStore(), 'GERAET-B'), { respectScope: false });
  expect('Grenze der Restfläche: wer NEU lokal hat, behält es', newer.items.get('dm-r')?.text, 'R-NEU');
});

// r2) Ein unversiegeltes Objekt, das VOR der Grenze mit falscher Zahl abgelegt wurde,
//     gewinnt weiter — neue kann niemand mehr ablegen.
await guard(async () => {
  const c = makeCloud(VOR_DER_GRENZE);
  const planted = binaryObjectKey(FOLDER, CAT, 'dm-v', T_LUEGE, 'ALT-APP');
  c.objects.set(planted, { bytes: await (await encryptBackupBlob(enc('V-ALT-GEPFLANZT').buffer)).arrayBuffer(), lastModified: c.stamp() });
  c.setClock(NACH_DER_GRENZE);
  const s = makeSource({ 'dm-v': { updatedAt: '2026-09-20T00:00:00.000Z', text: 'V-EHRLICH-NEU' } });
  useSource(s);
  await runCloudBackup(depsFor(c, mapStore(), 'GERAET-A'), { respectScope: false });
  const fresh = makeSource();
  useSource(fresh);
  await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-V'), { respectScope: false, force: true });
  expect('Restfläche vor der Grenze gepflanzt: die falsche Zahl gewinnt weiter', fresh.items.get('dm-v')?.text, 'V-ALT-GEPFLANZT');
});

// r3) Liefert das Listing keinen Anbieter-Stempel, bleibt die Tür zu — auch für ein
//     ehrliches Alt-Objekt.
await guard(async () => {
  const c = makeCloud(VOR_DER_GRENZE);
  const key = binaryObjectKey(FOLDER, CAT, 'dm-s', '2026-09-01T00:00:00.000Z', 'ALT-APP');
  c.objects.set(key, { bytes: await (await encryptBackupBlob(enc('S-EHRLICH').buffer)).arrayBuffer(), lastModified: '' });
  const fresh = makeSource();
  useSource(fresh);
  const r = await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-S'), { respectScope: false, force: true });
  ok('Restfläche ohne Stempel: das ehrliche Alt-Objekt kommt NICHT, laut', !fresh.items.has('dm-s') && namesKey(r, key) && failedFor(r, 'dm-s').length === 1);
});

// r4) Was die Heilung NICHT erreicht: die alte App-Fassung hat das Element nach der
//     Grenze gesichert UND es vor dem Aktualisieren aufs Spiegelbild reduziert. Dann
//     liefert `read()` `null`, es gibt keine Original-Bytes mehr zum Versiegeln.
await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  const T_W = '2026-09-17T09:00:00.000Z';
  const lateKey = binaryObjectKey(FOLDER, CAT, 'dm-w', T_W, 'ALT-APP-GERAET');
  c.objects.set(lateKey, { bytes: await (await encryptBackupBlob(enc('W-ECHT').buffer)).arrayBuffer(), lastModified: c.stamp() });
  const store = mapStore({ aregoland_cloud_backup_binary_state: JSON.stringify({ [CAT]: { 'dm-w': { updatedAt: T_W, storageKey: lateKey } } }) });
  const reduced = makeSource({ 'dm-w': { updatedAt: T_W, text: 'VORSCHAU' } });
  reduced.read = async () => null;
  useSource(reduced);
  const dW = depsFor(c, store, 'ALT-APP-GERAET');
  const lw0 = c.lists;
  const b = await runCloudBackup(dW, { respectScope: false });
  expect('Restfläche reduziert: die Heilung lädt nichts hoch', b.binary.uploaded, 0);
  ok('Restfläche reduziert: und löscht nichts — das .bbv1 liegt weiter da', c.objects.has(lateKey));
  expect('Anker: für die Frage wurde einmal gelistet', c.lists - lw0, 1);
  const lw1 = c.lists;
  await runCloudBackup(dW, { respectScope: false });
  expect('Restfläche reduziert: der nächste Lauf listet NICHT erneut, nur um wieder nichts hochzuladen', c.lists - lw1, 0);
  ok('… und das .bbv1 liegt immer noch da', c.objects.has(lateKey));
  const fresh = makeSource();
  useSource(fresh);
  const r = await runCloudRestore(depsFor(c, mapStore(), 'FRISCH-W'), { respectScope: false, force: true });
  ok('Restfläche reduziert: das Element bleibt abgewiesen, laut', !fresh.items.has('dm-w') && failedFor(r, 'dm-w').length === 1);
});

// r5) Das schreibende Gerät ist WEG (verloren, kaputt), bevor es aktualisiert hat.
//     Dann versiegelt niemand sein spätes Objekt — es bleibt draußen. Unversiegelt
//     sind ehrlich-alte und wiedervorgelegte Bytes dieselben Bytes; wer so ein Objekt
//     übernähme, übernähme eine Wiedervorlage genauso. Beißt nur, wo dieses Gerät
//     der einzige Halter war.
await guard(async () => {
  const c = makeCloud(NACH_DER_GRENZE);
  const T_X = '2026-09-17T07:00:00.000Z';
  const lateKey = binaryObjectKey(FOLDER, CAT, 'dm-x', T_X, 'ALTES-HANDY');
  c.objects.set(lateKey, { bytes: await (await encryptBackupBlob(enc('X-NUR-DORT').buffer)).arrayBuffer(), lastModified: c.stamp() });
  const opened = new TextDecoder().decode(await decryptBackupBlob(new Blob([new Uint8Array(c.objects.get(lateKey).bytes)])));
  expect('Anker: die Bytes sind echt und gehen mit dem Konto-Geheimnis auf', opened, 'X-NUR-DORT');
  const fresh = makeSource();
  useSource(fresh);
  const r1 = await runCloudRestore(depsFor(c, mapStore(), 'NEUES-GERAET'), { respectScope: false, force: true });
  const r2 = await runCloudRestore(depsFor(c, mapStore(), 'NEUES-GERAET'), { respectScope: false, force: true });
  ok('Restfläche Gerät weg: das Element kommt nicht, auch beim zweiten Lauf nicht', !fresh.items.has('dm-x'));
  ok('… laut, mit Pfad, beide Male', failedFor(r1, 'dm-x').length === 1 && failedFor(r2, 'dm-x').length === 1 && namesKey(r2, lateKey));
  ok('… und gelöscht wird nichts', c.objects.has(lateKey));

  // Die Grenze der Restfläche: ein ANDERES Gerät hält das Element noch lokal.
  const other = makeSource({ 'dm-x': { updatedAt: T_X, text: 'X-NUR-DORT' } });
  useSource(other);
  await runCloudBackup(depsFor(c, mapStore(), 'ZWEITES-GERAET'), { respectScope: false });
  const fresh2 = makeSource();
  useSource(fresh2);
  await runCloudRestore(depsFor(c, mapStore(), 'NEUES-GERAET-2'), { respectScope: false, force: true });
  expect('Grenze: hält ein anderes Gerät es lokal, kommt es über dessen Sicherung', fresh2.items.get('dm-x')?.text, 'X-NUR-DORT');
});

__clearBackupBinarySources();
console.log(failed ? '\nFEHLGESCHLAGEN' : '\nALLE TESTS GRÜN');
process.exit(failed ? 1 : 0);
