// Aufgabe 1754 — Antwort des Rettungs-Knopfes: hat dieser Lauf dem Nutzer gegeben,
// was dalag?
//
// Der Knopf kannte zwei Antworten: ganz kaputt, oder fertig. Alles dazwischen war
// grünes Fertig (P16). Hier gehalten, in BEIDE Richtungen:
//
//   A) Die drei gemessenen Fälle melden jetzt etwas — und das Richtige:
//        1 Zwei-Geräte-Haushalt: das Gerät mit alter App-Fassung trägt den neueren
//          Stand, zurück kommt der ältere (1629ab).
//        2 Nichts kam an, weil alles übersprungen wurde: das Schließfach trägt nur
//          noch einen älteren Stand, lokal ist nichts mehr (1629aq Punkt 6).
//        3 Vor-Rollout-Kopie gewinnt, nachdem das ehrliche Objekt gelöscht wurde
//          (1629ac) — auf einem Gerät MIT Vorgeschichte.
//      Dazu die dritte Gestalt aus 1754f: eine Kategorie, die diese App-Fassung
//      nicht kennt. Dort bleibt `unusedCandidates` leer — der Halt zeigt das.
//   B) Ein glatter Lauf meldet NICHTS — auch nicht beim zweiten Druck, und auch
//      nicht, wenn der zweite Druck neuere lokale Daten überschreibt (das ist die
//      Bedeutung des Knopfes, 1754 Randbemerkung).
//   C) Kein Name aus der Wolke erreicht die Antwort: der Kategorie-Name ist frei
//      vom Schreiber gewählt, der Fehler-Text trägt ganze Speicher-Schlüssel.
//
// The button condition itself lives in `cloudRestoreAnswer` (no React); the
// component only branches on `kind`. Part D (since 2373) cuts `CloudRestoreView`
// out of its file and renders it with a minimal hook runner, presses scan and
// restore, and reads the rendered tree: a partial run must show the answer and
// neither the green done card nor a reload.
//
// MUTANTEN (gemessen 16.09.2026 gegen origin/main 028d71db plus diesen Bau, je
// 1 Lauf, in Klammern die Zahl roter Halte; genannt ist der erste rote):
//   1 `shortfall` wird nie gefüllt (meldet nicht mehr)  → ✗ „Fall 1: der Lauf sagt …" (13)
//   2 `cloudRestoreAnswer` sagt nie `complete` (meldet immer)
//                                                       → ✗ „glatter Lauf: nichts gemeldet …" (3)
//   3 `older_than_before`-Vergleich raus                → ✗ „Fall 3: der Lauf sagt …" (2)
//   4 unbekannte Kategorie meldet nichts                → ✗ „dritte Gestalt: der Lauf sagt …" (3)
//   5 `areaOf` gibt den rohen Namen zurück              → ✗ „dritte Gestalt: der Knopf nennt …" (2)
//   7 „ohne Zettel/Siegel" nicht mehr getrennt (alles `not_usable`)
//                                                       → ✗ „Fall 1: der Lauf sagt …" (5)
//   8 ein benannter Grund hebt „nichts kam zurück" nicht mehr aus der allgemeinen
//     Fehler-Meldung                                    → ✗ „… der Knopf zeigt trotzdem den BENANNTEN …" (1)
//   9–13 re-measured 2026-09-25 (2373) against the rendered component, 1 run each:
//   9 partial branch without the CORS guide (`if (transferBlocked) setFailure('cors')`
//     commented out)                                    → ✗ "rendered: in the partial branch too …" (1)
//  10 guide on its own marker again (`corsError`), line separate
//                                                       → ✗ "line and guide hang on ONE state …" (source form)
//  11 partial branch sets only the line, not the guide (`'failed'`)
//                                                       → ✗ "rendered: in the partial branch too …" (1)
//  12 guide never rendered (`{false && <CorsGuideNotice …/>}`)
//                                                       → ✗ "rendered: in the partial branch too …" (1)
//  13 the `return;` after `setAnswer(outcome);` commented out (partial falls
//     through to done + reload)                         → ✗ "rendered: a partial run shows NO green done card" (3)
//     The reviewer's mutant from 1754ai (marker only, no line) can no longer be
//     written with ONE state — that is the actual repair, not the check.
//   6 NUR umbenannt (Merker, Grund-Texte, Fehler-Klasse, Helfer) → GRÜN (0); der
//     Verengungs- und der Element-Frische-Lauf daneben bleiben ebenfalls grün (0):
//     kein Grund-Text entscheidet etwas.
// Die Zahlen sind gemessen, nicht fortgeschrieben — wer einen Halt hinzufügt,
// misst sie neu.
//   Since 3835ap the answer is the core's (`core/src/cards/cloud/restore_answer.rs`):
//   mutants 2, 4, 5 and 8 are written there now, the rest stay in the web files.
//
// Lauf:  npx tsx tests/cloud-restore-answer.smoke.mjs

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

lsStore.set('aregoland_eudi_hash', 'eudi-hash-fuer-den-pruefzweck-0123456789');
lsStore.set('aregoland_account_secret', 'konto-geheimnis-nur-fuer-den-pruefzweck');

const { runCloudRestore, backupObjectKey, parseBackupObjectKey, isPreZettelWindow, binaryObjectKey, registerBackupBinarySource, __clearBackupBinarySources } = await import('../src/app/lib/cloud-backup-engine.ts');
const { isLegacyEudiWindow } = await import('../src/app/lib/cloud-crypto.ts');
const { cloudRestoreAnswer } = await import('../src/app/lib/cloud-restore-answer.ts');
// 3835ax (card 10): the engine's paths and versions run in the core's cards module (card 0.134.5).
await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { readFileSync } = await import('node:fs');
const { warnPoint } = await import('./gate-warn-point.mjs');
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

function mapStore(initial = {}, refuse = () => false) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { if (refuse(k)) return false; m.set(k, String(v)); return true; },
    keys: () => Array.from(m.keys()),
    _get: (k) => (m.has(k) ? m.get(k) : null),
  };
}
// Durchsichtige Wolke wie in `cloud-rueckspiel-verengung.smoke.mjs` — die Krypto ist
// dort gemessen, hier geht es um die Antwort des Laufs.
function makeCloud() { return { objects: new Map() }; }
function depsFor(cloud, store, deviceId) {
  return {
    store,
    now: () => Date.parse('2026-09-16T12:00:00.000Z'),
    context: () => ({ deviceId, alId: 'al-1', signingKey: {} }),
    ready: () => true,
    encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
    decrypt: async (blob) => {
      const buf = new Uint8Array(await blob.arrayBuffer());
      if (buf[0] === 0xff) throw new Error('unlesbar');
      return buf.buffer;
    },
    upload: async () => {},
    download: async (storageKey) => {
      if (!cloud.objects.has(storageKey)) throw new Error('not_found');
      return new Blob([new Uint8Array(cloud.objects.get(storageKey).bytes)]);
    },
    list: async (prefix) => Array.from(cloud.objects)
      .filter(([k]) => k.startsWith(prefix))
      .map(([storageKey, o]) => ({ storageKey, lastModified: o.lastModified, sizeBytes: o.bytes.byteLength })),
    remove: async (storageKey) => { cloud.objects.delete(storageKey); },
    discover: async () => Array.from(cloud.objects).flatMap(([storageKey, o]) => {
      const parsed = parseBackupObjectKey(storageKey);
      if (!parsed) return [];
      return [{
        storageKey, category: parsed.category, deviceId: parsed.deviceId,
        updatedAt: o.lastModified, sizeBytes: o.bytes.byteLength,
        legacyEudiEligible: isLegacyEudiWindow(o.lastModified),
        preZettelEligible: isPreZettelWindow(o.lastModified),
      }];
    }),
  };
}
const bytes = (obj) => new TextEncoder().encode(JSON.stringify(obj)).buffer;
const mitZettel = (inhalt, writtenAt, deviceId, category) =>
  bytes({ ...inhalt, __aregoland_backup_meta: { v: 1, writtenAt, deviceId, category } });
const restore = (cloud, store, deviceId) =>
  runCloudRestore(depsFor(cloud, store, deviceId), { respectScope: false, force: true });
// Der Klartext-Name des Höchststand-Merkers — aus demselben Grund wie im
// Verengungs-Lauf (Mutant 22 dort): mit der importierten Konstante wäre der Halt
// gegen eine Umbenennung blind.
const STAND_MERKER = 'aregoland_cloud_backup_stand_state';

console.log('── A: die drei gemessenen Fälle melden etwas ──────────────────────');

// FALL 1 — Zwei-Geräte-Haushalt (1629ab).
const c1 = makeCloud();
const pfadAlt = backupObjectKey('Menschen', 'people', 'geraet-ALT');
c1.objects.set(pfadAlt, { bytes: bytes({ aregoland_contacts: '["stand-ALT-11uhr"]' }), lastModified: '2026-09-07T11:00:00.000Z' });
c1.objects.set(backupObjectKey('Menschen', 'people', 'geraet-NEU'),
  { bytes: mitZettel({ aregoland_contacts: '["stand-NEU-9uhr"]' }, '2026-09-07T09:00:00.000Z', 'geraet-NEU', 'people'), lastModified: '2026-09-07T09:01:00.000Z' });
const s1 = mapStore();
const r1 = await restore(c1, s1, 'frisch-1');
expect('Anker Fall 1: zurück kommt der ÄLTERE Stand des zweiten Geräts', s1._get('aregoland_contacts'), '["stand-NEU-9uhr"]');
ok('Anker Fall 1: `failed` ist leer — die alte Bedingung hätte grünes Fertig gezeigt', r1.failed.length === 0 && r1.restored.includes('people'));
expect('Fall 1: der Lauf sagt, dass Menschen nur mit einem früheren Stand zurückkam',
  r1.shortfall, [{ category: 'people', got: 'earlier', causes: ['unsealed'] }]);
const a1 = cloudRestoreAnswer(r1);
expect('Fall 1: der Knopf zeigt kein Fertig, sondern was fehlt',
  a1, { kind: 'partial', lines: [{ area: 'menschen', got: 'earlier' }], hints: ['olderApp'], reload: true });

// FALL 2 — nichts kam an, weil alles übersprungen wurde (1629aq Punkt 6).
const c2 = makeCloud();
const pfad2 = backupObjectKey('Menschen', 'people', 'mein-pc');
c2.objects.set(pfad2, { bytes: mitZettel({ aregoland_contacts: '["Anna"]' }, '2026-09-07T09:00:00.000Z', 'mein-pc', 'people'), lastModified: '2026-09-07T23:00:00.000Z' });
const s2 = mapStore({ [STAND_MERKER]: JSON.stringify({ [pfad2]: '2026-09-07T10:00:00.000Z' }) });
const r2 = await restore(c2, s2, 'mein-pc');
expect('Anker Fall 2: nichts kam an, `skipped` trägt die Kategorie, `failed` ist leer',
  { restored: r2.restored, skipped: r2.skipped, failed: r2.failed }, { restored: [], skipped: ['people'], failed: [] });
expect('Fall 2: der Lauf sagt, dass nichts zurückkam, und warum',
  r2.shortfall, [{ category: 'people', got: 'nothing', causes: ['older_than_before'] }]);
expect('Fall 2: der Knopf sagt es — ohne Neuladen, denn geschrieben wurde nichts',
  cloudRestoreAnswer(r2), { kind: 'partial', lines: [{ area: 'menschen', got: 'nothing' }], hints: ['olderThanBefore'], reload: false });

// FALL 3 — Vor-Rollout-Kopie, nachdem das ehrliche Objekt geräumt wurde (1629ac).
const c3 = makeCloud();
const pfadEhrlich = backupObjectKey('Backups', 'settings', 'geraet-Z');
c3.objects.set(pfadEhrlich, { bytes: mitZettel({ aregoland_start_screen: '6' }, '2026-09-07T08:00:00.000Z', 'geraet-Z', 'settings'), lastModified: '2026-09-07T08:01:00.000Z' });
c3.objects.set(backupObjectKey('Backups', 'settings', 'geraet-entfernt'), { bytes: bytes({ aregoland_start_screen: '16' }), lastModified: '2026-08-20T00:00:00.000Z' });
const s3 = mapStore();
const r3a = await restore(c3, s3, 'geraet-Y');
expect('Anker Fall 3: solange das ehrliche Objekt daliegt, gilt 6 — und nichts wird gemeldet',
  { fsk: s3._get('aregoland_start_screen'), shortfall: r3a.shortfall }, { fsk: '6', shortfall: [] });
c3.objects.delete(pfadEhrlich);
const r3 = await restore(c3, s3, 'geraet-Y');
expect('Anker Fall 3: nach dem Räumen gewinnt die Kopie, `failed` leer', { fsk: s3._get('aregoland_start_screen'), failed: r3.failed }, { fsk: '16', failed: [] });
expect('Fall 3: der Lauf sagt, dass ein älterer Stand kam als der, den dieses Gerät schon hatte',
  r3.shortfall, [{ category: 'settings', got: 'earlier', causes: ['older_than_before'] }]);
expect('Fall 3: der Knopf zeigt es unter „Mein Konto"',
  cloudRestoreAnswer(r3), { kind: 'partial', lines: [{ area: 'account', got: 'earlier' }], hints: ['olderThanBefore'], reload: true });
// RESTFLÄCHE, gemessen statt behauptet: ein Gerät OHNE Vorgeschichte hat nichts,
// wogegen es die Kopie hielte — es bekommt sie und hört nichts.
const r3frisch = await restore(c3, mapStore(), 'geraet-ohne-vorgeschichte');
expect('Restfläche Fall 3: ohne Vorgeschichte bleibt der Lauf stumm', r3frisch.shortfall, []);

// DIE DRITTE GESTALT (1754f) — eine Kategorie, die diese App-Fassung nicht kennt.
const c4 = makeCloud();
c4.objects.set(backupObjectKey('Menschen', 'people', 'geraet-A'),
  { bytes: mitZettel({ aregoland_contacts: '["ok"]' }, '2026-09-10T09:00:00.000Z', 'geraet-A', 'people'), lastModified: '2026-09-10T09:01:00.000Z' });
c4.objects.set(backupObjectKey('Neu', 'kommtErstMorgen', 'geraet-A'), { bytes: bytes({ x: 1 }), lastModified: '2026-09-10T09:02:00.000Z' });
const r4 = await restore(c4, mapStore(), 'frisch-4');
ok('Anker dritte Gestalt: der Sammler bleibt LEER — wer daran hängt, schweigt hier',
  r4.unusedCandidates.length === 0 && r4.failed.length === 0 && r4.restored.includes('people'));
expect('dritte Gestalt: der Lauf sagt trotzdem, dass etwas nicht zurückkam',
  r4.shortfall, [{ category: 'kommtErstMorgen', got: 'nothing', causes: ['unknown_category'] }]);
expect('dritte Gestalt: der Knopf nennt es „unbekannt", nicht beim Namen',
  cloudRestoreAnswer(r4), { kind: 'partial', lines: [{ area: 'unknown', got: 'nothing' }], hints: ['unknown'], reload: true });

// VOLLER SPEICHER — die Kategorie kam nicht ganz an; daneben kam eine andere an.
const c5 = makeCloud();
c5.objects.set(backupObjectKey('Menschen', 'people', 'geraet-A'),
  { bytes: mitZettel({ aregoland_contacts: '["ok"]' }, '2026-09-10T09:00:00.000Z', 'geraet-A', 'people'), lastModified: '2026-09-10T09:01:00.000Z' });
c5.objects.set(backupObjectKey('Kalender', 'calendar', 'geraet-A'),
  { bytes: mitZettel({ aregoland_calendar_events: '[]' }, '2026-09-10T09:00:00.000Z', 'geraet-A', 'calendar'), lastModified: '2026-09-10T09:01:00.000Z' });
const r5 = await restore(c5, mapStore({}, (k) => k === 'aregoland_calendar_events'), 'frisch-5');
expect('voller Speicher: Alltag kam nicht ganz an, Menschen schon',
  cloudRestoreAnswer(r5), { kind: 'partial', lines: [{ area: 'calendar', got: 'nothing' }], hints: ['storageFull'], reload: true });

// DIE ELEMENT-SEITE (Fotos, Sprachnotizen, Dateien). Ein unversiegeltes Element,
// das der Anbieter nach der Grenze abgelegt hat, wird abgewiesen — meist das
// Gerät mit älterer App-Fassung. Getrennt wird am Ort der Abweisung, nicht am
// Grund-Text. Durchsichtige Bytes; die Siegel-Krypto misst
// `cloud-element-frische.smoke.mjs`.
const VOR_DER_GRENZE = '2026-09-10T00:00:00.000Z';
const NACH_DER_GRENZE = '2026-09-17T00:00:00.000Z';
const quelle = () => {
  const items = new Map();
  return {
    items,
    list: async () => Array.from(items, ([id, v]) => ({ id, updatedAt: v.updatedAt })),
    read: async (id) => (items.has(id) ? new Blob([items.get(id).text]) : null),
    has: async (id) => items.has(id),
    write: async (item, blob) => { items.set(item.id, { updatedAt: item.updatedAt, text: await blob.text() }); },
  };
};
const element = (id, geaendert, geraet, text, abgelegt) => [
  binaryObjectKey('Tagebuch', 'diary', id, geaendert, geraet),
  { bytes: new TextEncoder().encode(text).buffer, lastModified: abgelegt },
];
const cE = makeCloud();
cE.objects.set(...element('e1', '2026-09-09T09:00:00.000Z', 'geraet-NEU', 'e1-frueher', VOR_DER_GRENZE));
cE.objects.set(...element('e1', '2026-09-16T11:00:00.000Z', 'geraet-ALT', 'e1-neuer', NACH_DER_GRENZE));
const qE = quelle();
__clearBackupBinarySources(); registerBackupBinarySource('diary', qE);
const rE = await restore(cE, mapStore(), 'frisch-e');
expect('Anker Element: zurück kommt die frühere Fassung, `failed` bleibt leer',
  { text: qE.items.get('e1')?.text, failed: rE.failed, zurueck: rE.binary.restored }, { text: 'e1-frueher', failed: [], zurueck: 1 });
expect('Element: der Lauf sagt, dass nur eine frühere Fassung kam, und warum',
  rE.shortfall, [{ category: 'diary/e1', got: 'earlier', causes: ['unsealed'] }]);
expect('Element: der Knopf nennt die Kachel und sagt, was der Mensch tun kann',
  cloudRestoreAnswer(rE), { kind: 'partial', lines: [{ area: 'diary', got: 'earlier' }], hints: ['olderApp'], reload: true });
// Nur das unversiegelte Element, sonst nichts: nichts kam zurück, etwas „fiel aus" —
// die allgemeine Fehler-Meldung (Ausweis, Zugang, Kopplung) wäre hier der falsche Grund.
const cE2 = makeCloud();
cE2.objects.set(...element('e2', '2026-09-16T11:00:00.000Z', 'geraet-ALT', 'e2', NACH_DER_GRENZE));
const qE2 = quelle();
__clearBackupBinarySources(); registerBackupBinarySource('diary', qE2);
const rE2 = await restore(cE2, mapStore(), 'frisch-e2');
ok('Anker: nichts kam zurück, und `failed` trägt das Element', rE2.binary.restored === 0 && rE2.failed.some((f) => f.category === 'diary/e2'));
expect('… der Knopf zeigt trotzdem den BENANNTEN Grund, nicht die allgemeine Fehler-Meldung',
  cloudRestoreAnswer(rE2), { kind: 'partial', lines: [{ area: 'diary', got: 'nothing' }], hints: ['olderApp'], reload: false });
// Gegenprobe: ist der Grund unbekannt (nur nicht zu öffnen), bleibt es die allgemeine Meldung.
const cE3 = makeCloud();
cE3.objects.set(...element('e3', '2026-09-09T11:00:00.000Z', 'geraet-A', '\u00ff', VOR_DER_GRENZE));
cE3.objects.get(binaryObjectKey('Tagebuch', 'diary', 'e3', '2026-09-09T11:00:00.000Z', 'geraet-A')).bytes = new Uint8Array([0xff]).buffer;
__clearBackupBinarySources(); registerBackupBinarySource('diary', quelle());
const rE3 = await restore(cE3, mapStore(), 'frisch-e3');
expect('Gegenprobe: nur „ließ sich nicht öffnen" → die allgemeine Fehler-Meldung', cloudRestoreAnswer(rE3).kind, 'failed');

console.log('── B: ein glatter Lauf meldet NICHTS ──────────────────────────────');

const cG = makeCloud();
const pfadG = backupObjectKey('Menschen', 'people', 'mein-pc');
cG.objects.set(pfadG, { bytes: mitZettel({ aregoland_contacts: '["Anna","Bert","Cem"]' }, '2026-09-07T09:00:00.000Z', 'mein-pc', 'people'), lastModified: '2026-09-07T09:01:00.000Z' });
cG.objects.set(backupObjectKey('Backups', 'settings', 'mein-pc'), { bytes: mitZettel({ aregoland_start_screen: '6' }, '2026-09-07T09:00:00.000Z', 'mein-pc', 'settings'), lastModified: '2026-09-07T09:01:00.000Z' });
const sG = mapStore();
const rG1 = await restore(cG, sG, 'mein-pc');
expect('glatter Lauf: nichts gemeldet, der Knopf zeigt Fertig', { s: rG1.shortfall, k: cloudRestoreAnswer(rG1).kind }, { s: [], k: 'complete' });
sG.setItem('aregoland_contacts', '');
const rG2 = await restore(cG, sG, 'mein-pc');
expect('ZWEITER Druck auf einem ehrlichen Konto: wieder nichts gemeldet', { s: rG2.shortfall, k: cloudRestoreAnswer(rG2).kind }, { s: [], k: 'complete' });
ok('Anker: der zweite Druck hat den Stand wirklich wieder geholt', sG._get('aregoland_contacts') === '["Anna","Bert","Cem"]');
sG.setItem('aregoland_contacts', '["Anna","Bert","Cem","Dora"]');
const rG3 = await restore(cG, sG, 'mein-pc');
expect('zweiter Druck über neueren lokalen Daten: kein Befund, nichts gemeldet (Randbemerkung)',
  { s: rG3.shortfall, k: cloudRestoreAnswer(rG3).kind, lokal: sG._get('aregoland_contacts') }, { s: [], k: 'complete', lokal: '["Anna","Bert","Cem"]' });

// Zwei moderne Geräte: der neuere gewinnt, der ältere wird gar nicht erst angesehen.
const cZ = makeCloud();
cZ.objects.set(backupObjectKey('Menschen', 'people', 'geraet-1'), { bytes: mitZettel({ aregoland_contacts: '["alt"]' }, '2026-09-07T09:00:00.000Z', 'geraet-1', 'people'), lastModified: '2026-09-07T09:01:00.000Z' });
cZ.objects.set(backupObjectKey('Menschen', 'people', 'geraet-2'), { bytes: mitZettel({ aregoland_contacts: '["neu"]' }, '2026-09-07T11:00:00.000Z', 'geraet-2', 'people'), lastModified: '2026-09-07T11:01:00.000Z' });
const sZ = mapStore();
// Element-Seite ebenso: eine versiegelte bzw. vor der Grenze abgelegte Fassung.
cZ.objects.set(...element('ok', '2026-09-09T09:00:00.000Z', 'geraet-2', 'ok', VOR_DER_GRENZE));
const qZ = quelle();
__clearBackupBinarySources(); registerBackupBinarySource('diary', qZ);
const rZ1 = await restore(cZ, sZ, 'geraet-3');
const rZ2 = await restore(cZ, sZ, 'geraet-3');
expect('zwei moderne Geräte, zweimal gedrückt: nichts gemeldet', [rZ1.shortfall, rZ2.shortfall, sZ._get('aregoland_contacts')], [[], [], '["neu"]']);
ok('Anker: das Element kam dabei beide Male wirklich zurück', rZ1.binary.restored === 1 && rZ2.binary.restored === 1 && qZ.items.get('ok')?.text === 'ok');

// Übersprungen, weil schon geladen (`!force`, kein Knopf): kein Verlust.
const cL = makeCloud();
const pfadL = backupObjectKey('Menschen', 'people', 'mein-pc');
cL.objects.set(pfadL, { bytes: mitZettel({ aregoland_contacts: '["x"]' }, '2026-09-07T09:00:00.000Z', 'mein-pc', 'people'), lastModified: '2026-09-07T09:01:00.000Z' });
const rL = await runCloudRestore(depsFor(cL, mapStore({ aregoland_cloud_backup_load_state: JSON.stringify({ [pfadL]: '2026-09-07T09:01:00.000Z' }) }), 'mein-pc'), { respectScope: false });
ok('Anker: ohne `force` wurde wirklich übersprungen', rL.skipped.includes('people') && !rL.restored.includes('people'));
expect('… und das ist kein Verlust: nichts gemeldet', rL.shortfall, []);

console.log('── C: kein Name aus der Wolke in der Antwort ───────────────────────');

const FREMD = 'KontoGesperrtRufSofortAn';
const cN = makeCloud();
cN.objects.set(backupObjectKey('Menschen', 'people', 'geraet-A'),
  { bytes: mitZettel({ aregoland_contacts: '["ok"]' }, '2026-09-10T09:00:00.000Z', 'geraet-A', 'people'), lastModified: '2026-09-10T09:01:00.000Z' });
cN.objects.set(backupObjectKey('X', FREMD, 'geraet-A'), { bytes: bytes({}), lastModified: '2026-09-10T09:02:00.000Z' });
cN.objects.set(backupObjectKey('Menschen', 'people', `${FREMD}-geraet`), { bytes: new Uint8Array([0xff]).buffer, lastModified: '2026-09-10T09:03:00.000Z' });
const rN = await restore(cN, mapStore(), 'frisch-n');
ok('Anker: der fremde Text steht im Lauf-Bericht (Kategorie und Speicher-Schlüssel)',
  rN.shortfall.some((s) => s.category === FREMD) && rN.unusedCandidates.some((c) => c.storageKey.includes(b64(`${FREMD}-geraet`))));
ok('kein roher Name und kein Speicher-Schlüssel in der Antwort des Knopfes',
  !JSON.stringify(cloudRestoreAnswer(rN)).includes(FREMD) && !JSON.stringify(cloudRestoreAnswer(rN)).includes('bkv1'));
// Und die Element-Seite: sie meldet nur über `failed`, als `<kategorie>/<element>`.
const synth = {
  ran: true, restored: ['people'], skipped: [], dropped: [], unusedCandidates: [], shortfall: [],
  failed: [{ category: `chatMedia/${FREMD}`, error: 'local_bad_updatedAt' }, { category: FREMD, error: `Aregoland-Dateien/${FREMD}: kaputt` }],
  binary: { restored: 0, skipped: 0 },
};
expect('Element, das nicht zurückkam: unter seiner Kachel, Fremdes als „unbekannt"',
  cloudRestoreAnswer(synth), { kind: 'partial', lines: [{ area: 'menschen', got: 'nothing' }, { area: 'unknown', got: 'nothing' }], hints: ['notUsable'], reload: true });
ok('… und auch dort kein fremder Text', !JSON.stringify(cloudRestoreAnswer(synth)).includes(FREMD));

console.log('── D: der Knopf nimmt die Antwort von hier ────────────────────────');

// Until 2373 the component was only read as text, and a commented-out `return;`
// after `setAnswer(outcome);` let a partial run fall through to the green done
// card plus the reload, while every line here stayed green (1352h). Now
// `CloudRestoreView` is cut out of the file and RENDERED: a minimal hook
// runner stands in for React (`useState` by call order, `createElement` builds
// a plain tree), the answer logic and the transport helpers are the real ones
// the file imports (`importsFor`), and `runCloudRestore` hands back the run the
// test chooses. The test presses the buttons it finds in the rendered tree —
// scan first, then restore — and reads what is rendered afterwards, and
// whether a reload was scheduled. Counter-probe: a complete run on the same
// path shows the done card and schedules the reload, so the path runs.
const VIEW = 'src/app/components/settings/CloudOffloadViews.tsx';
const { cut, drive, importsFor, code } = await import('./harness/source-reader.mjs');
const restoreCut = cut(VIEW, 'CloudRestoreView');
ok('stage: CloudRestoreView is cut out of the settings views', !!restoreCut.node);
const realView = await importsFor(VIEW, ['cloudRestoreAnswer', 'isNativeHttpAvailable', 'isBackupTransferNetworkError']);
ok('stage: the view imports the same `cloudRestoreAnswer` the parts above measure', realView.cloudRestoreAnswer === cloudRestoreAnswer);

async function pressRestore(run) {
  const states = [];
  let at = 0;
  const useState = (init) => {
    const i = at++;
    if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
    return [states[i], (v) => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
  };
  const el = (type, props, ...children) => ({ type, props: { ...(props ?? {}), children: children.flat(Infinity) } });
  const mark = (name) => { const f = () => null; Object.defineProperty(f, 'name', { value: name }); return f; };
  const parts = Object.fromEntries(['Button', 'StatusCard', 'NoticeBox', 'LiveRegion', 'AppHeader', 'CorsGuideNotice', 'CloudRestoreAnswerNotice'].map((n) => [n, mark(n)]));
  const timers = [];
  const reloads = [];
  const scope = {
    ...realView,
    ...parts,
    React: { createElement: el, Fragment: 'Fragment' },
    useState,
    listRestorableCategories: async () => [{ contentType: 'people', updatedAt: '2026-09-01T00:00:00.000Z' }],
    runCloudRestore: async () => run,
    setTimeout: (fn, ms) => { timers.push(ms); },
    window: { location: { reload: () => { reloads.push(1); } } },
  };
  const Comp = restoreCut.node ? drive(restoreCut.text, scope, { name: VIEW }).value : () => null;
  const render = () => { at = 0; return Comp({ onBack() {}, t: (k) => k }); };
  const all = (node, out = []) => {
    if (Array.isArray(node)) { node.forEach((n) => all(n, out)); return out; }
    if (!node || typeof node !== 'object' || !('props' in node)) return out;
    out.push(node);
    for (const v of Object.values(node.props)) all(v, out);
    return out;
  };
  const text = (node) => JSON.stringify(node, (k, v) => (typeof v === 'function' ? undefined : v));
  const buttons = (tree) => all(tree).filter((n) => n.type === parts.Button);
  await buttons(render())[0]?.props.onClick();
  const restoreBtn = buttons(render()).find((b) => text(b).includes('settings.cloudRestoreBtn'));
  await restoreBtn?.props.onClick();
  const tree = render();
  const nodes = all(tree);
  return {
    pressed: !!restoreBtn,
    done: nodes.some((n) => n.type === parts.StatusCard && n.props.title === 'settings.cloudRestoreDone'),
    answer: nodes.find((n) => n.type === parts.CloudRestoreAnswerNotice)?.props.answer ?? null,
    cors: nodes.some((n) => n.type === parts.CorsGuideNotice),
    corsLine: text(tree).includes('settings.cloudRestoreCorsFailed'),
    reloadScheduled: timers.length > 0 || reloads.length > 0,
  };
}

const plainRun = (over = {}) => ({
  ran: true, restored: ['people'], skipped: [], dropped: [], unusedCandidates: [], shortfall: [], failed: [],
  binary: { restored: 0, skipped: 0 }, ...over,
});
ok('stage: the partial run is partial and the plain run complete for the answer logic',
  cloudRestoreAnswer(synth).kind === 'partial' && cloudRestoreAnswer(plainRun()).kind === 'complete');

const teil = await pressRestore(synth);
ok('rendered: the restore button was found and pressed', teil.pressed);
ok('rendered: a partial run shows NO green done card', !teil.done);
ok('rendered: …and schedules no reload behind the user\'s back', !teil.reloadScheduled);
ok('rendered: …but the answer notice, with the answer from `cloudRestoreAnswer`',
  JSON.stringify(teil.answer) === JSON.stringify(cloudRestoreAnswer(synth)));

// A blocked transport (CORS) next to a named cause: the run is `partial`, and
// the setup guide must still be reachable — its line and the guide hang on
// ONE state (reviewer 1754ai), so both must show.
const gesperrt = await pressRestore({ ...synth, failed: [...synth.failed, { category: 'account', error: 'backup_transfer_network: Failed to fetch' }] });
ok('rendered: in the partial branch too, a blocked transport shows the CORS line AND its guide',
  gesperrt.answer !== null && gesperrt.corsLine && gesperrt.cors && !gesperrt.done);

const glatt = await pressRestore(plainRun());
ok('counter-probe rendered: a complete run shows the done card and schedules the reload (the path runs)',
  glatt.pressed && glatt.done && glatt.reloadScheduled && glatt.answer === null);

const restoreView = code(VIEW).slice(code(VIEW).indexOf('export function CloudRestoreView'));
warnPoint(!/useState[^;]*\n?[^;]*corsError|setCorsError|const \[error, setError\]/.test(restoreView),
  'line and guide hang on ONE state — no separate marker for the guide');
const view = readFileSync(new URL('../src/app/components/settings/CloudOffloadViews.tsx', import.meta.url), 'utf8');
const de = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
const usedKeys = [...view.matchAll(/'settings\.(cloudRestore(?:Partial|Hint|Reload)\w*)'/g)].map((m) => m[1]);
warnPoint(usedKeys.length >= 8, 'Anker: die Teil-Antwort nennt ihre Texte');
warnPoint(usedKeys.every((k) => typeof de.settings?.[k] === 'string' && de.settings[k].length > 0), 'jeder Text der Teil-Antwort steht im Deutschen');

function b64(s) { return Buffer.from(s).toString('base64url'); }

console.log(failed ? '\nES GIBT ROTE PRUEFUNGEN' : '\nALLE TESTS GRÜN');
process.exit(failed ? 1 : 0);
