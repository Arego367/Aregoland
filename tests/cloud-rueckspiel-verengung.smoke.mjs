// Aufgabe 1629 — Das Rückspiel aus der Wolke: was ein Paket noch setzen darf.
//
// Der Befund (Tester 1628e/1629g, vom CEO im Quelltext gegengelesen): wer EIN Paket
// in das Cloud-Schließfach des Nutzers legen kann, setzte damit fast jeden lokalen
// Zustand seines Geräts. Drei Stellen prüften weniger, als man erwartet — jede
// einzeln harmlos, zusammen die ganze Tür.
//
// Hier festgenagelt sind die drei Verengungen daraus:
//
//   a) ERLAUBNIS-LISTE statt Namensliste (`isRestorableBackupKey`). Zurück kommt nur,
//      was dieses Gerät selbst in ein Paket legt. 662 hat die allgemeine Eigenschaft
//      „steht in keiner Quelle" mit drei Namen beantwortet, 1606 mit einem vierten —
//      der fünfte wäre die dritte Reparatur an derselben Stelle gewesen (A20/S12).
//   b) ENDE DES 662-ÜBERGANGS (`isLegacyEudiWindow`). Der eudi_hash-Schlüssel ist aus
//      einem Wert ableitbar, den der Server im Klartext kennt und jedes entfernte
//      Gerät behält. Er öffnet nur noch, was der ANBIETER vor dem Ende des Übergangs
//      abgelegt hat — und das kann kein Schreiber nachträglich herstellen.
//   c) FRISCHE (Beipackzettel im Paket + Höchststand je Pfad). „Das neueste gewinnt"
//      entschied allein der Anbieter-Zeitstempel, und den bekommt jeder neu Abgelegte
//      geschenkt: ein altes, echt verschlüsseltes Paket wieder abzulegen machte es zum
//      neuesten, ganz ohne Schlüssel (gemessen, 1629g).
//
// KRYPTO IST ECHT, wo es um Krypto geht: Teil 2 leitet den Übergangs-Schlüssel mit
// derselben HKDF-Linie ab wie die App und misst gegen `decryptBackupBlob` selbst.
// Teil 1 und 3 messen den Rückspiel-Lauf über eingesetzte Ports — dort ist die
// Verschlüsselung nicht die Frage.
//
// Zu JEDER verneinenden Zusicherung steht in demselben Lauf ein Anker, der belegt,
// dass der Aufbau überhaupt getragen hat: „X wurde nicht geschrieben" ist an einem
// leeren Speicher trivial wahr.
//
// MUTANTEN (gemessen 06.09.2026 gegen origin/main b5fba02a, je 1 Lauf; jeder stirbt
// an einem ANDEREN Halt, sonst wäre der Rest unbelegt):
//   1 `isRestorableBackupKey` gibt immer true      → ✗ „kategorie-fremde Schlüssel …"
//   2 `applyCategory` meldet `dropped` nicht mehr  → ✗ „der Lauf sagt, was er verworfen hat"
//   3 Legacy-Rückfall wieder unbedingt             → ✗ „ohne Erlaubnis: geht NICHT auf"
//   4 `isLegacyEudiWindow` gibt immer true         → ✗ „frisch abgelegtes Legacy-Paket …"
//   5 Bindungs-Prüfung (Pfad ↔ Beipackzettel) raus → ✗ „an fremdem Pfad abgewiesen"
//   6 Höchststand-Prüfung raus                     → ✗ „Wiedervorlage des alten Stands …"
//   7 NUR umbenannt (interne Namen, Werte gleich)  → GRÜN (dieser darf NICHT rot werden)
//   8 Erlaubnis am `decrypt`-Aufruf weggelassen    → ✗ „frisch abgelegt → keine …"
// Nachgelegt mit dem Riegel aus 1629u (Befund des Testers), gemessen 06.09.2026:
//   9 Zettel-Pflicht raus                          → ✗ „Wiedervorlage OHNE Zettel …"
//  10 Riegel am Pfad statt am Inhalts-Typ          → ✗ dieselben vier Halte
//  12 NUR umbenannt (`zettelGesehen`/`readPacketMeta`) → GRÜN
// Der elfte war der lehrreiche: er entfernte `zettelGesehen.add(contentType)` beim
// Annehmen und blieb GRÜN. Die Zeile war tot — je Inhalts-Typ wird genau ein
// Kandidat angenommen, danach kommt die Menge im selben Lauf nie wieder zum Zug.
// Sie ist darum ausgebaut statt mit einem Halt bedacht worden: eine tote Zeile, die
// wie ein Riegel aussieht, ist schlechter als keine.
// Mutant 7 ist der wichtige: er zeigt, dass der Lauf auf die Zusicherung zeigt und
// nicht auf Namen — sonst hielte er beim nächsten sauberen Umbau den Deploy auf.
//
// Lauf:  npx tsx tests/cloud-rueckspiel-verengung.smoke.mjs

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

// Der EUDI-Anker muss VOR dem Import stehen: `isCloudBackupKeyAvailable` liest ihn.
const EUDI = 'eudi-hash-fuer-den-pruefzweck-0123456789';
const SECRET = 'konto-geheimnis-nur-fuer-den-pruefzweck';
lsStore.set('aregoland_eudi_hash', EUDI);
lsStore.set('aregoland_account_secret', SECRET);

const engine = await import('../src/app/lib/cloud-backup-engine.ts');
const crypt = await import('../src/app/lib/cloud-crypto.ts');
const {
  applyCategory, isRestorableBackupKey, runCloudBackup, runCloudRestore,
  backupObjectKey, parseBackupObjectKey, rankPerContentType,
} = engine;
const { encryptBackupBlob, decryptBackupBlob, isLegacyEudiWindow } = crypt;

function mapStore(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); return true; },
    keys: () => Array.from(m.keys()),
    _dump: () => Object.fromEntries(m),
    _get: (k) => (m.has(k) ? m.get(k) : null),
  };
}

console.log('── Teil 1: Erlaubnis-Liste statt Namensliste (1629a) ──────────────');

// Anker: die Liste ist überhaupt gefüllt und antwortet auf beide Seiten. Ohne den
// wäre jede Verneinung darunter auch bei einer kaputt-leeren Liste wahr.
ok('Erlaubnis-Liste kennt einen echten Sicherungs-Schlüssel', isRestorableBackupKey('aregoland_contacts') === true);
ok('… und einen dynamischen Präfix-Schlüssel', isRestorableBackupKey('aregoland_msg_raum-7') === true);
ok('… und den Konto-Anker aus dem account-Paket', isRestorableBackupKey('aregoland_identity') === true);
ok('… und kennt einen frei erfundenen Namen nicht', isRestorableBackupKey('aregoland_gibt_es_nicht_4711') === false);

// Der Kern des Befunds: ein ganz gewöhnliches `people`-Paket setzte den Verwalter-
// Anker-Satz und die App-Sperre. Keiner der drei steht in einer Sicherungs-Quelle.
const s1 = mapStore();
const r1 = applyCategory(s1, {
  aregoland_contacts: '[{"id":"echt"}]',
  aregoland_guardian_anchors: '[{"guardianId":"boese","approved":true}]',
  aregoland_app_lock: '{"enabled":false}',
  aregoland_verwalter_approved: 'true',
});
expect('der ehrliche Schlüssel des Pakets kommt an', s1._get('aregoland_contacts'), '[{"id":"echt"}]');
expect('kategorie-fremde Schlüssel kommen NICHT an', {
  anker: s1._get('aregoland_guardian_anchors'),
  sperre: s1._get('aregoland_app_lock'),
  frei: s1._get('aregoland_verwalter_approved'),
}, { anker: null, sperre: null, frei: null });
expect('und sie werden als verworfen GEMELDET, nicht verschluckt', r1.dropped.sort(),
  ['aregoland_app_lock', 'aregoland_guardian_anchors', 'aregoland_verwalter_approved']);

// Die Vereinigung ist Absicht, nicht Nachlässigkeit: ein Schlüssel, der die
// Kategorie gewechselt hat, muss aus dem alten Paket weiter zurückkommen. Die
// Haus-Chats lagen bis zur Trennung in `chats`, alte Pakete tragen sie dort.
const s2 = mapStore();
applyCategory(s2, { aregoland_chats: '[]', aregoland_space_chats: '{"haus":1}' });
expect('ein Schlüssel aus einer ANDEREN Kategorie kommt weiter durch',
  s2._get('aregoland_space_chats'), '{"haus":1}');

// Die beiden alten Riegel aus 662/1606 stehen weiter da — aber als ZWEITE
// Sicherung, nicht als der tragende. Das ist der Beleg dafür, dass die neue Form
// sie mitträgt und die Verdopplung keine stillschweigende ist.
ok('das Konto-Geheimnis kennt schon die Erlaubnis-Liste nicht', isRestorableBackupKey('aregoland_account_secret') === false);
ok('die Kontakt-Geräte-Listen (1606) ebenso wenig', isRestorableBackupKey('aregoland_contact_device_rosters') === false);
const s3 = mapStore();
const r3 = applyCategory(s3, { aregoland_profile: '{}', aregoland_account_secret: 'BOESE', aregoland_contact_device_rosters: '[]' });
expect('… und beide kommen auch im account-Paket-Fall nicht an', {
  geheim: s3._get('aregoland_account_secret'), roster: s3._get('aregoland_contact_device_rosters'), anker: s3._get('aregoland_profile'),
}, { geheim: null, roster: null, anker: '{}' });
ok('beide stehen im Verworfen-Bericht', r3.dropped.includes('aregoland_account_secret') && r3.dropped.includes('aregoland_contact_device_rosters'));

// Die Konto-Anker bleiben an das `account`-Paket gebunden (662).
const s4 = mapStore();
applyCategory(s4, { aregoland_identity: '{"deviceId":"x"}' });
expect('Konto-Anker aus einem gewöhnlichen Paket: nein', s4._get('aregoland_identity'), null);
const s5 = mapStore();
applyCategory(s5, { aregoland_identity: '{"deviceId":"x"}' }, { allowAccountKeys: true });
expect('Konto-Anker aus dem account-Paket: ja', s5._get('aregoland_identity'), '{"deviceId":"x"}');

console.log('── Teil 2: Ende des 662-Übergangs, echte Krypto (1629b) ───────────');

// Der Übergangs-Schlüssel, so wie ihn ein Fälscher rechnet: schlichtes WebCrypto
// aus dem eudi_hash. Dass diese Ableitung DIE der App ist, belegt der Lauf selbst —
// `decryptBackupBlob` öffnet das Paket damit (unten), sonst wäre alles hier stumm.
async function legacyEudiKey(hash) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(hash), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('aregoland-cloud-backup-key'), info: enc.encode('v1') },
    base, 256,
  );
  return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function sealWithLegacy(hash, obj) {
  const key = await legacyEudiKey(hash);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj))));
  const out = new Uint8Array(4 + 12 + ct.length);
  out.set([0x42, 0x4b, 0x76, 0x31], 0); // "BKv1"
  out.set(iv, 4);
  out.set(ct, 16);
  return new Blob([out]);
}

const legacyBlob = await sealWithLegacy(EUDI, { aregoland_contacts: '[{"id":"alt"}]' });
let legacyOhne = 'nicht gelaufen';
try { await decryptBackupBlob(legacyBlob); legacyOhne = 'GEOEFFNET'; }
catch (err) { legacyOhne = 'abgewiesen'; }
expect('Legacy-Paket ohne Erlaubnis: geht NICHT auf', legacyOhne, 'abgewiesen');
const legacyMit = new TextDecoder().decode(await decryptBackupBlob(legacyBlob, { allowLegacyEudiKey: true }));
expect('… mit Erlaubnis sehr wohl (der Übergang trägt echte Alt-Pakete)', JSON.parse(legacyMit), { aregoland_contacts: '[{"id":"alt"}]' });

// Positiv-Kontrolle auf der anderen Seite: ein Paket mit dem KONTO-Geheimnis geht
// ohne jede Erlaubnis auf — der Riegel trifft nur den Übergangs-Weg.
const echtBlob = await encryptBackupBlob(new TextEncoder().encode(JSON.stringify({ aregoland_contacts: '[{"id":"neu"}]' })).buffer);
const echt = new TextDecoder().decode(await decryptBackupBlob(echtBlob));
expect('gewöhnliches Paket (Konto-Geheimnis) geht ohne Erlaubnis auf', JSON.parse(echt), { aregoland_contacts: '[{"id":"neu"}]' });

// Und die Fensterfrage selbst — sie hängt am ANBIETER-Zeitstempel, den ein
// Schreiber nicht in die Vergangenheit legen kann.
ok('vor dem Ende des Übergangs: Fenster offen', isLegacyEudiWindow('2026-07-01T12:00:00.000Z') === true);
ok('danach: Fenster zu', isLegacyEudiWindow('2026-08-02T00:00:00.000Z') === false);
ok('heute abgelegt: Fenster zu', isLegacyEudiWindow(new Date().toISOString()) === false);
ok('unlesbarer Zeitstempel: Fenster zu', isLegacyEudiWindow('irgendwas') === false);
ok('gar kein Zeitstempel: Fenster zu', isLegacyEudiWindow(undefined) === false);

console.log('── Teil 3: Herkunft, Frische, Kandidaten (1629j) ──────────────────');

// „Cloud" = Map Pfad → { bytes, lastModified }. Die Verschlüsselung ist hier nicht
// die Frage (Teil 2 misst sie), darum durchsichtig — so lässt sich der Inhalt eines
// untergeschobenen Pakets überhaupt zeigen.
function makeCloud(startIso = '2026-09-01T00:00:00.000Z') {
  let clock = Date.parse(startIso);
  return { objects: new Map(), tick: () => new Date(clock += 60_000).toISOString() };
}
function depsFor(cloud, store, ctx, nowRef) {
  return {
    store,
    now: () => nowRef.t,
    context: () => ctx,
    ready: () => true,
    encrypt: async (plain) => new Blob([new Uint8Array(plain)]),
    decrypt: async (blob) => {
      const buf = new Uint8Array(await blob.arrayBuffer());
      if (buf[0] === 0xff) throw new Error('unlesbar'); // Paket eines Geräts mit abgelöstem Geheimnis
      return buf.buffer;
    },
    upload: async (storageKey, blob) => {
      cloud.objects.set(storageKey, { bytes: await blob.arrayBuffer(), lastModified: cloud.tick() });
    },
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
      }];
    }),
  };
}

const cloud = makeCloud();
const nowA = { t: Date.parse('2026-09-01T10:00:00.000Z') };
const ctxA = { deviceId: 'geraet-A', alId: 'al-1', signingKey: { keyType: 'jwk' } };
const storeA = mapStore({ aregoland_contacts: '["stand-1"]' });
const depsA = depsFor(cloud, storeA, ctxA, nowA);
await runCloudBackup(depsA, { respectScope: false });
const pfadA = backupObjectKey('Menschen', 'people', 'geraet-A');
ok('Anker: Gerät A hat sein Paket abgelegt', cloud.objects.has(pfadA));

// Ein zweites Gerät holt es — der ehrliche Fall, gegen den alles andere gemessen wird.
const storeB = mapStore();
const nowB = { t: Date.parse('2026-09-01T11:00:00.000Z') };
const ctxB = { deviceId: 'geraet-B', alId: 'al-1', signingKey: { keyType: 'jwk' } };
const rB1 = await runCloudRestore(depsFor(cloud, storeB, ctxB, nowB), { respectScope: false, force: true });
expect('der ehrliche Stand kommt an', storeB._get('aregoland_contacts'), '["stand-1"]');
ok('… und wird als wiederhergestellt gemeldet', rB1.restored.includes('people'));

// A ändert etwas und legt neu ab; B holt den neuen Stand.
const altBytes = cloud.objects.get(pfadA).bytes;
storeA.setItem('aregoland_contacts', '["stand-2"]');
nowA.t += 3_600_000;
await runCloudBackup(depsA, { respectScope: false });
await runCloudRestore(depsFor(cloud, storeB, ctxB, nowB), { respectScope: false, force: true });
expect('Anker: der neuere Stand kommt ebenfalls an', storeB._get('aregoland_contacts'), '["stand-2"]');

// DER ANGRIFF: das ALTE, echt verschlüsselte Paket einfach noch einmal ablegen.
// Es bekommt dabei einen frischen Anbieter-Zeitstempel geschenkt und wäre damit
// „das neueste" — ohne dass jemand einen Schlüssel bräuchte.
cloud.objects.set(pfadA, { bytes: altBytes, lastModified: cloud.tick() });
const rB3 = await runCloudRestore(depsFor(cloud, storeB, ctxB, nowB), { respectScope: false, force: true });
expect('Wiedervorlage des alten Stands setzt NICHTS zurück', storeB._get('aregoland_contacts'), '["stand-2"]');
ok('… und der Lauf meldet die Kategorie nicht als wiederhergestellt', !rB3.restored.includes('people'));

// Und der zweite Weg, den derselbe Angreifer nähme: dieselben Bytes an einem
// FREMDEN Pfad ablegen, damit kein Höchststand dagegensteht. Der Beipackzettel im
// Paket nennt aber Gerät A, der Pfad ein anderes Gerät — das passt nicht zusammen.
// Eigener Schließfach-Aufbau, damit dieser eine Kandidat allein dasteht: sonst
// misst der Halt nicht die Bindung, sondern nur, welcher Kandidat gewann.
const cloudFremd = makeCloud('2026-09-02T00:00:00.000Z');
const fremdPaket = JSON.stringify({
  aregoland_contacts: '["untergeschoben"]',
  __aregoland_backup_meta: { v: 1, writtenAt: '2026-09-02T08:00:00.000Z', deviceId: 'geraet-A', category: 'people' },
});
cloudFremd.objects.set(backupObjectKey('Menschen', 'people', 'geraet-fremd'),
  { bytes: new TextEncoder().encode(fremdPaket).buffer, lastModified: cloudFremd.tick() });
const storeC = mapStore();
const rC = await runCloudRestore(depsFor(cloudFremd, storeC, { deviceId: 'geraet-C', alId: 'al-1', signingKey: {} }, nowB), { respectScope: false, force: true });
expect('Paket an fremdem Pfad wird abgewiesen …', storeC._get('aregoland_contacts'), null);
ok('… und die Kategorie wird nicht als wiederhergestellt gemeldet', !rC.restored.includes('people'));
// Anker dagegen: dasselbe Paket am Pfad, den sein Beipackzettel nennt, geht durch.
// Ohne den wäre die Abweisung oben auch bei einem kaputten Aufbau wahr.
cloudFremd.objects.clear();
cloudFremd.objects.set(backupObjectKey('Menschen', 'people', 'geraet-A'),
  { bytes: new TextEncoder().encode(fremdPaket).buffer, lastModified: cloudFremd.tick() });
const storeC2 = mapStore();
await runCloudRestore(depsFor(cloudFremd, storeC2, { deviceId: 'geraet-C', alId: 'al-1', signingKey: {} }, nowB), { respectScope: false, force: true });
expect('Anker: am eigenen Pfad geht dasselbe Paket sehr wohl durch', storeC2._get('aregoland_contacts'), '["untergeschoben"]');

// RESTFLÄCHE, hier ausdrücklich festgehalten statt verschwiegen (P14): Ein Gerät
// OHNE Vorgeschichte kann einen wiedervorgelegten eigenen Stand nicht erkennen —
// es hat nichts, wogegen es ihn hielte. Genau der „PC verbrannt"-Fall. Was es
// bekommt, ist ein echter eigener Stand, nur ein alter. Der Höchststand greift ab
// dem ersten Lauf, der aus diesem Pfad etwas angenommen hat.
const storeNeu = mapStore();
await runCloudRestore(depsFor(cloud, storeNeu, { deviceId: 'geraet-neu', alId: 'al-1', signingKey: {} }, nowB), { respectScope: false, force: true });
expect('Restfläche: ohne Vorgeschichte ist die Wiedervorlage nicht zu erkennen',
  storeNeu._get('aregoland_contacts'), '["stand-1"]');

// Positiv-Kontrolle zur Kandidaten-Kette: ist der neueste Kandidat unlesbar (ein
// Gerät mit abgelöstem Konto-Geheimnis hinterlässt genau das), muss der nächste
// dran kommen — sonst nähme ein einziges kaputtes Paket die ganze Kategorie mit.
const cloud2 = makeCloud('2026-09-03T00:00:00.000Z');
const storeD = mapStore({ aregoland_contacts: '["von-D"]' });
const nowD = { t: Date.parse('2026-09-03T10:00:00.000Z') };
await runCloudBackup(depsFor(cloud2, storeD, { deviceId: 'geraet-D', alId: 'al-1', signingKey: {} }, nowD), { respectScope: false });
cloud2.objects.set(backupObjectKey('Menschen', 'people', 'geraet-E'),
  { bytes: new Uint8Array([0xff, 0x00]).buffer, lastModified: cloud2.tick() });
const storeF = mapStore();
const rF = await runCloudRestore(depsFor(cloud2, storeF, { deviceId: 'geraet-F', alId: 'al-1', signingKey: {} }, nowD), { respectScope: false, force: true });
expect('unlesbarer neuester Kandidat: der nächste kommt dran', storeF._get('aregoland_contacts'), '["von-D"]');
ok('… und die Kategorie gilt als wiederhergestellt', rF.restored.includes('people'));

// Die Verdrahtung zwischen Teil 2 und Teil 3: gibt der Lauf die Übergangs-Erlaubnis
// überhaupt weiter? Ohne diesen Halt bliebe alles grün, wenn jemand die Angabe am
// Aufruf wegließe — die Krypto oben hielte, nur würde sie nie gefragt.
const cloudW = makeCloud('2026-09-05T00:00:00.000Z');
const gesehen = [];
const paketW = JSON.stringify({ aregoland_contacts: '["w"]' });
cloudW.objects.set(backupObjectKey('Menschen', 'people', 'geraet-W'),
  { bytes: new TextEncoder().encode(paketW).buffer, lastModified: '2026-09-05T00:01:00.000Z' });
cloudW.objects.set(backupObjectKey('Kalender', 'calendar', 'geraet-W'),
  { bytes: new TextEncoder().encode(paketW).buffer, lastModified: '2026-06-20T00:00:00.000Z' });
const depsW = depsFor(cloudW, mapStore(), { deviceId: 'geraet-X', alId: 'al-1', signingKey: {} }, { t: 0 });
const rohDecrypt = depsW.decrypt;
depsW.decrypt = async (blob, opts) => { gesehen.push(opts?.allowLegacyEudiKey === true); return rohDecrypt(blob, opts); };
await runCloudRestore(depsW, { respectScope: false, force: true });
expect('Anker: beide Pakete wurden wirklich geöffnet', gesehen.length, 2);
expect('frisch abgelegt → keine Übergangs-Erlaubnis, alt abgelegt → schon',
  gesehen.slice().sort(), [false, true]);

// Die Reihenfolge selbst, direkt gemessen (der Sortier-Schritt darunter).
const rang = rankPerContentType([
  { storageKey: 'k1', category: 'people', deviceId: 'a', updatedAt: '2026-01-01T00:00:00Z', sizeBytes: 1 },
  { storageKey: 'k2', category: 'people', deviceId: 'b', updatedAt: '2026-06-01T00:00:00Z', sizeBytes: 1 },
  { storageKey: 'k3', category: 'people', deviceId: 'c', updatedAt: '2026-03-01T00:00:00Z', sizeBytes: 1 },
]);
expect('Kandidaten stehen neuester zuerst', rang.get('people').map((m) => m.storageKey), ['k2', 'k3', 'k1']);

// DER WEG OHNE BEIPACKZETTEL (Befund des Testers, 1629u). Beide Prüfungen oben
// hängen am Zettel — fehlt er, fallen beide weg. Und dorthin kommt ein Angreifer
// OHNE JEDEN SCHLÜSSEL: er kopiert die Bytes eines Alt-Pakets aus dem Schließfach
// und legt sie später zurück. Meine Restflächen-Zeile („läuft von selbst aus, weil
// jedes Gerät seinen nächsten Stand mit Zettel schreibt") galt für den TRESOR und
// nicht für eine aufgehobene Kopie: das Auslaufen nimmt dem Angreifer die Beute
// nicht weg.
const cloudZ = makeCloud('2026-09-05T12:00:00.000Z');
const pfadZ = backupObjectKey('Backups', 'settings', 'geraet-Z');
// 1) Bestand aus der Zeit vor dem Zettel — FSK 16.
const altOhneZettel = new TextEncoder().encode(JSON.stringify({ aregoland_fsk: '16' })).buffer;
cloudZ.objects.set(pfadZ, { bytes: altOhneZettel, lastModified: cloudZ.tick() });
const storeZ = mapStore();
const ctxZ = { deviceId: 'geraet-Y', alId: 'al-1', signingKey: {} };
const nowZ = { t: Date.parse('2026-09-05T13:00:00.000Z') };
await runCloudRestore(depsFor(cloudZ, storeZ, ctxZ, nowZ), { respectScope: false, force: true });
expect('Anker: das zettel-lose Alt-Paket kommt auf einem frischen Gerät an', storeZ._get('aregoland_fsk'), '16');

// 2) Der Verwalter setzt das Kind herunter; das Gerät sichert MIT Zettel.
const mitZettel = JSON.stringify({
  aregoland_fsk: '6',
  __aregoland_backup_meta: { v: 1, writtenAt: '2026-09-05T14:00:00.000Z', deviceId: 'geraet-Z', category: 'settings' },
});
cloudZ.objects.set(pfadZ, { bytes: new TextEncoder().encode(mitZettel).buffer, lastModified: cloudZ.tick() });
await runCloudRestore(depsFor(cloudZ, storeZ, ctxZ, nowZ), { respectScope: false, force: true });
expect('Anker: der neue Stand mit Zettel gilt', storeZ._get('aregoland_fsk'), '6');

// 3) Der Angreifer legt seine aufgehobene Kopie zurück — frischer Anbieter-Stempel,
//    kein Schlüssel nötig. Der Stand darf NICHT auf 16 zurückfallen.
cloudZ.objects.set(pfadZ, { bytes: altOhneZettel, lastModified: cloudZ.tick() });
const rZ = await runCloudRestore(depsFor(cloudZ, storeZ, ctxZ, nowZ), { respectScope: false, force: true });
expect('Wiedervorlage OHNE Zettel dreht die FSK-Stufe nicht zurück', storeZ._get('aregoland_fsk'), '6');
ok('… und die Kategorie gilt nicht als wiederhergestellt', !rZ.restored.includes('settings'));

// Die naheliegende Umgehung: NICHT denselben Pfad überschreiben, sondern die Kopie
// an einen frisch erfundenen Geräte-Pfad legen — dort steht kein Höchststand
// dagegen. Der Riegel hängt darum am INHALTS-TYP und nicht am Pfad.
cloudZ.objects.set(pfadZ, { bytes: new TextEncoder().encode(mitZettel).buffer, lastModified: cloudZ.tick() });
await runCloudRestore(depsFor(cloudZ, storeZ, ctxZ, nowZ), { respectScope: false, force: true });
expect('Anker: der echte Stand steht wieder', storeZ._get('aregoland_fsk'), '6');
cloudZ.objects.set(backupObjectKey('Backups', 'settings', 'geraet-erfunden'),
  { bytes: altOhneZettel, lastModified: cloudZ.tick() });
await runCloudRestore(depsFor(cloudZ, storeZ, ctxZ, nowZ), { respectScope: false, force: true });
expect('dieselbe Kopie an einem frisch erfundenen Pfad greift auch nicht',
  storeZ._get('aregoland_fsk'), '6');

// Und der ehrliche Fall daneben: eine Kategorie, für die hier NIE ein Zettel ankam,
// nimmt ihr zettel-loses Alt-Paket weiter an. Das ist der „PC verbrannt"-Tresor.
const pfadAlt = backupObjectKey('Menschen', 'people', 'geraet-Z');
cloudZ.objects.set(pfadAlt, {
  bytes: new TextEncoder().encode(JSON.stringify({ aregoland_contacts: '["alt"]' })).buffer,
  lastModified: cloudZ.tick(),
});
await runCloudRestore(depsFor(cloudZ, storeZ, ctxZ, nowZ), { respectScope: false, force: true });
expect('ehrlicher Alt-Tresor: eine Kategorie ohne je gesehenen Zettel kommt an',
  storeZ._get('aregoland_contacts'), '["alt"]');

console.log('── Teil 4: der Lauf sagt, was er verworfen hat (P16, 1629q) ───────');

// Ein verworfener Schlüssel fiel mit einem nackten `continue` heraus: der Aufrufer
// las allein `rejected`, und ein halb angekommenes Paket meldete dasselbe wie ein
// ganz angekommenes — samt Erledigt-Merker. Solange nur fünf Namen wegfielen, war
// das harmlos; mit einer Erlaubnis-Liste wäre „still verschwinden" eingebaut.
const cloud3 = makeCloud('2026-09-04T00:00:00.000Z');
const nowG = { t: Date.parse('2026-09-04T10:00:00.000Z') };
const paket = JSON.stringify({
  aregoland_contacts: '["ehrlich"]',
  aregoland_app_lock: '{"enabled":false}',
  __aregoland_backup_meta: { v: 1, writtenAt: '2026-09-04T09:00:00.000Z', deviceId: 'geraet-H', category: 'people' },
});
cloud3.objects.set(backupObjectKey('Menschen', 'people', 'geraet-H'),
  { bytes: new TextEncoder().encode(paket).buffer, lastModified: cloud3.tick() });
const storeG = mapStore();
const rG = await runCloudRestore(depsFor(cloud3, storeG, { deviceId: 'geraet-G', alId: 'al-1', signingKey: {} }, nowG), { respectScope: false, force: true });
expect('Anker: der ehrliche Teil des Pakets liegt', storeG._get('aregoland_contacts'), '["ehrlich"]');
expect('der Lauf sagt, was er verworfen hat', rG.dropped, [{ category: 'people', keys: ['aregoland_app_lock'] }]);

console.log(failed ? '\nES GIBT ROTE PRUEFUNGEN' : '\nALLE TESTS GRÜN');
process.exit(failed ? 1 : 0);
