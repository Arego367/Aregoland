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
//   c) FRISCHE (Beipackzettel im Paket + Höchststand je Pfad). Und daneben: JEDER
//      abgewiesene Kandidat wird gemeldet (`unusedCandidates`), auch wenn ein
//      späterer durchging — sonst gilt „die Abweisung ist laut" nur im
//      Ein-Geräte-Haushalt (1629ab). ACHTUNG beim Lesen dieser Halte: sie messen
//      das ERGEBNIS-OBJEKT. Was der Rettungs-Knopf daraus sagt, hält seit 1754
//      `tests/cloud-restore-answer.smoke.mjs` — und zwar über `shortfall`, nicht
//      über `unusedCandidates`. „Das neueste gewinnt"
//      entschied allein der Anbieter-Zeitstempel, und den bekommt jeder neu Abgelegte
//      geschenkt: ein altes, echt verschlüsseltes Paket wieder abzulegen machte es zum
//      neuesten, ganz ohne Schlüssel (gemessen, 1629g). Und weil beide Prüfungen am
//      Beipackzettel HÄNGEN, ist er seit 1629x Pflicht, sobald es ihn geben konnte —
//      gemessen am selben Anbieter-Zeitstempel wie (b), dem einzigen Wert an einem
//      Cloud-Objekt, den sein Schreiber nicht wählen kann.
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
// Mutant 7 ist der wichtige: er zeigt, dass der Lauf auf die Zusicherung zeigt und
// nicht auf Namen — sonst hielte er beim nächsten sauberen Umbau den Deploy auf.
//
// Die Mutanten 9–12 maßen den Riegel aus 1629u (eine aus dem Höchststand-Merker
// ABGELEITETE Menge „hier ist schon ein Zettel angekommen"). Der Prüfer hat ihn in
// 1629x gerissen: die Menge füllt sich nur, wenn ein Zettel-Paket ANGENOMMEN wurde
// — was der gelungene Angriff gerade verhindert. Die Menge ist ersatzlos weg, und
// mit ihr die vier Mutanten; ihre Nummern bleiben leer, damit ältere Verweise nicht
// auf etwas anderes zeigen. An ihrer Stelle, gemessen 07.09.2026 gegen origin/main
// 8ec49277, je 1 Lauf (in Klammern die Zahl roter Halte insgesamt):
//  13 `isPreZettelWindow` gibt immer true  → ✗ „Listing-Meta: frisches Objekt …" (14)
//  14 Zettel-Pflicht im Motor ganz raus    → ✗ „frisches Gerät: die zettel-lose …" (9)
//     — und die Listing-Meta-Halte bleiben GRÜN; daran unterscheidet er sich von 13.
//  15 `isPreZettelWindow` gibt immer false → ✗ „ehrlicher Alt-Tresor: beide …" (8)
//     Dieser Mutant SCHLIESST die Restfläche, also werden auch die Halte rot, die
//     sie als offen festhalten. Gewollt: wer sie eines Tages wirklich schließt,
//     muss sie bewusst umschreiben statt sie stillschweigend stehenzulassen.
//  16 der Riegel wird STILL (kein Grund)   → ✗ „der Lauf sagt, WELCHES Objekt …" (2)
//  17 NUR umbenannt: Grenz-Konstante, Parameter, BEIDE Grund-Texte, Helfer → GRÜN (0)
//  18 abgewiesener Kandidat nicht mehr gemeldet → ✗ „der abgewiesene Kandidat …" (3)
//  19 meldet IMMER einen unbenutzten Kandidaten → ✗ „Gegenprobe: ein glatter …" (1)
//  20 Höchststand zurück auf `<=`          → ✗ „die ZWEITE Rettung holt ihn …" (4)
//  21 Höchststand ganz raus                → ✗ „Wiedervorlage des alten Stands …" (6)
//  22 Speicher-Name des Höchststand-Merkers UMBENANNT
//                                          → ✗ „der Riegel findet den Merker …" (2)
//  23 Speicher-Name des `loadState`-Merkers UMBENANNT
//                                          → ✗ „der `loadState`-Merker eines …" (2)
//  24 der `!force`-Riegel selbst ausgebaut  → ✗ dieselben zwei Halte wie 23 (2)
// 23 und 24 teilen sich die Halte, und das ist richtig so: den Merker zu verlieren
// und ihn zu ignorieren ist von außen dasselbe — das Paket wird erneut angewandt.
// Sie sind darum KEIN Paar wie 20/21, sondern zwei Wege in denselben Schaden.
//
// 20 und 21 sind das Paar, auf das es an dieser Stelle ankommt: sie sterben an
// DISJUNKTEN Halten. 20 rötet nur die Rettungs-Halte und lässt die Rückdreh-Halte
// grün, 21 genau umgekehrt. Damit ist gemessen, dass beide Richtungen unabhängig
// gehalten werden — „die Rettung geht wieder" ist nicht dadurch erkauft, dass der
// Riegel nichts mehr tut.
//
// 22 IST DER, DEN DIESER LAUF LANGE NICHT SEHEN KONNTE. Alle anderen Halte
// schreiben den Höchststand-Merker im selben Lauf, in dem sie ihn lesen, und zwar
// über DIESELBE Konstante — gegen eine Umbenennung des Speicher-Schlüssels sind sie
// damit invariant. Gemessen, bevor der Halt dazukam: Namen umbenannt → 76 grün,
// 0 rot, während auf jedem VORHANDENEN Gerät der Rückdreh-Riegel einmal blind
// gewesen wäre (Prüfer 1629ay). Der Halt hält den Namen darum als Klartext auf der
// Prüf-Seite; wer ihn durch einen Import der Konstante „aufräumt", stellt die
// Blindheit wieder her — gemessen (1629bg): derselbe Mutant macht den Halt mit
// Klartext-Namen 2 rot und den mit importiertem Namen 0 rot. Die eine Zeile ist der
// ganze Unterschied zwischen einem Halt, der misst, und einem, der immer grün ist.
//
// UND DER ERSTE GRIFF IST DER GEFÄHRLICHE. `STAND_STATE_KEY` und `LOAD_STATE_KEY`
// sind gar nicht exportiert — nur `UPLOAD_STATE_KEY` ist es. Das „Aufräumen"
// braucht also ZWEI Griffe: erst den Export, dann den Import. Wer hier baut, sollte
// beim ERSTEN stutzen: ein `export` vor einer dieser Konstanten kann aus einem ganz
// anderen Grund entstehen (ein zweites Modul will den Namen) und öffnet die Tür,
// ohne dass jemand diese Datei auch nur ansieht.
//
// 23 HAT DIESELBE GESCHICHTE WIE 22, einen Schlüssel weiter. Der `!force`-Zweig
// sah aus wie toter Code, und mit dieser Begründung hatte ich den Halt zuerst NICHT
// gebaut. Beide Hälften waren falsch (Prüfer 1629bc): `force` ist mit `?? false`
// VOREINGESTELLT — wer `runCloudRestore` ruft und `force` wegläßt, steht dort, ganz
// ohne Entschluss. Und der Merker wird bei JEDEM Lauf geschrieben, auch mit
// `force`; sein Name trägt also heute echte Daten auf echten Geräten. Ein Halt
// darüber bewacht damit nichts Totes.
//
// ALLE ZAHLEN sind am 16.09.2026 gegen `dd8bfab8` NEU gemessen, nicht
// fortgeschrieben. Diesmal hat sich keine bewegt — die neuen Halte liegen im
// `!force`-Zweig, den die anderen Mutanten nicht berühren. Das ist kein Grund,
// beim nächsten Mal darauf zu verzichten: beim vorletzten Mal standen drei
// überholt da (13: 11→14, 14: 6→9, 16: 1→2, gefunden vom Prüfer 1629am), beim
// letzten zwei (18: 2→3, 21: 4→6). Wer hier einen Halt hinzufügt, misst die
// Mutanten nach — fortschreiben geht nicht.
// Was 17 abdeckt und was nicht, damit sich niemand darauf verlässt: der GRUND-TEXT
// (`paket_ohne_beipackzettel`) darf frei umbenannt werden — der Halt darunter fragt,
// ob die Meldung das abgewiesene OBJEKT nennt, nicht wie der Grund heißt. Die beiden
// Feld-Namen am Listing-Meta und die exportierten Funktionsnamen trägt der Lauf
// dagegen sehr wohl: wer sie umbenennt, benennt sie hier mit um.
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
// 3835ay: the sources and the restore's allow-list are the core's.
await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const crypt = await import('../src/app/lib/cloud-crypto.ts');
const {
  applyCategory, isRestorableBackupKey, runCloudBackup, runCloudRestore,
  backupObjectKey, parseBackupObjectKey, rankPerContentType,
  isPreZettelWindow, backupObjectMetaFromListing,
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
        preZettelEligible: isPreZettelWindow(o.lastModified),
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

// DIE RETTUNG MUSS ZWEIMAL GEHEN (Befund des Prüfers, 1629am). Der Höchststand
// hier stand auf `<=` und hat damit nicht nur das ZURÜCKDREHEN verhindert, sondern
// auch das ERNEUTE ANWENDEN desselben Stands — und genau das ist die Rettung. Auf
// einem Ein-Geräte-Konto war der Knopf damit ein Einmal-Knopf: erste Rettung holt,
// Nutzer verliert lokal, zweite Rettung bringt NICHTS und meldet grünes Fertig.
// Gegen die Fassung VOR 1629j gemessen kam der Stand dort zurück — es war mein
// eigener Rückschritt, keine alte Grenze (A16).
const cloudR = makeCloud('2026-09-07T00:00:00.000Z');
const pfadR = backupObjectKey('Menschen', 'people', 'mein-pc');
const paketR = (wert, wann) => new TextEncoder().encode(JSON.stringify({
  aregoland_contacts: wert,
  __aregoland_backup_meta: { v: 1, writtenAt: wann, deviceId: 'mein-pc', category: 'people' },
})).buffer;
cloudR.objects.set(pfadR, { bytes: paketR('["Anna","Bert","Cem"]', '2026-09-07T09:00:00.000Z'), lastModified: '2026-09-07T09:01:00.000Z' });
const ctxR = { deviceId: 'mein-pc', alId: 'al-1', signingKey: {} };
const nowR = { t: Date.parse('2026-09-08T00:00:00.000Z') };
// Der Riegel sieht den lokalen Zustand NICHT an — darum alle drei Verlust-Gestalten,
// nicht nur die naheliegende. Vorher blieben alle drei leer.
for (const [wie, verlieren] of [
  ['ganz weg', (st) => st.setItem('aregoland_contacts', '')],
  ['nur geändert', (st) => st.setItem('aregoland_contacts', '["Anna"]')],
]) {
  const storeR = mapStore();
  await runCloudRestore(depsFor(cloudR, storeR, ctxR, nowR), { respectScope: false, force: true });
  expect(`Anker: die erste Rettung holt den Stand (${wie})`, storeR._get('aregoland_contacts'), '["Anna","Bert","Cem"]');
  verlieren(storeR);
  const rR = await runCloudRestore(depsFor(cloudR, storeR, ctxR, nowR), { respectScope: false, force: true });
  expect(`die ZWEITE Rettung holt ihn wieder (${wie})`, storeR._get('aregoland_contacts'), '["Anna","Bert","Cem"]');
  ok(`… und meldet die Kategorie als wiederhergestellt (${wie})`, rR.restored.includes('people'));
}
// Die Gegenrichtung, damit `<` nicht einfach alles durchlässt: ein STRIKT ÄLTERER
// Stand bleibt abgewiesen. Das ist der Angriff aus 1629g, und er darf nicht
// zurückkommen, nur weil die Rettung wieder geht.
const storeRoll = mapStore();
await runCloudRestore(depsFor(cloudR, storeRoll, ctxR, nowR), { respectScope: false, force: true });
cloudR.objects.set(pfadR, { bytes: paketR('["neuer-stand"]', '2026-09-07T11:00:00.000Z'), lastModified: '2026-09-07T11:01:00.000Z' });
await runCloudRestore(depsFor(cloudR, storeRoll, ctxR, nowR), { respectScope: false, force: true });
expect('Anker: der neuere Stand kommt an', storeRoll._get('aregoland_contacts'), '["neuer-stand"]');
cloudR.objects.set(pfadR, { bytes: paketR('["Anna","Bert","Cem"]', '2026-09-07T09:00:00.000Z'), lastModified: '2026-09-07T23:00:00.000Z' });
const rRoll = await runCloudRestore(depsFor(cloudR, storeRoll, ctxR, nowR), { respectScope: false, force: true });
expect('ein STRIKT älterer Stand bleibt abgewiesen — das Zurückdrehen ist weiter zu',
  storeRoll._get('aregoland_contacts'), '["neuer-stand"]');
ok('… und der Grund steht im Bericht',
  rRoll.unusedCandidates.some((c) => c.storageKey === pfadR && c.reason.length > 0));

// DER RIEGEL MUSS DEN MERKER EINES BESTANDS-GERÄTS FINDEN (Prüfer 1629ay).
//
// Alle Halte oben schreiben den Höchststand-Merker im selben Lauf, in dem sie ihn
// lesen — und beide Male über DIESELBE Konstante. Sie sind damit gegen eine
// UMBENENNUNG des Speicher-Schlüssels invariant: benennt ihn jemand um, bleiben
// sie grün, und auf jedem VORHANDENEN Gerät findet der Riegel seinen Merker nicht
// mehr. `seenStand` ist dann `undefined`, das Zurückdrehen kommt einmal durch —
// still, ohne Angreifer, auf einer R1-Fläche. Gemessen: den Namen umbenannt →
// 76 grün, 0 rot. Der Prüflauf konnte es nicht sehen.
//
// Der Anlass war 1685f (alle Schlüssel der Datei auf `localKey(...)`), und dort
// ist nichts passiert — `localKey` gibt den Namen unverändert zurück. Dieser Halt
// steht aber NICHT gegen jenes Deckblatt, sondern gegen JEDE Umbenennung: die
// Datei importiert `movedLocalKey` („einen vorhandenen Schlüssel umziehen"), ein
// Umzug ist hier also ein vorgesehener Vorgang.
//
// DARUM STEHT DER NAME HIER ALS KLARTEXT und wird nicht aus dem Modul geholt.
// Wer ihn „aufräumt", indem er die Konstante importiert, stellt genau die
// Blindheit wieder her, gegen die dieser Halt steht — gemessen, und der Weg dahin
// führt über ein `export`, das die Konstante heute nicht hat. Das Warum steht im
// Kopf der Datei bei Mutant 22.
const STAND_MERKER_NAME = 'aregoland_cloud_backup_stand_state';
const cloudBestand = makeCloud('2026-09-07T00:00:00.000Z');
const pfadBestand = backupObjectKey('Menschen', 'people', 'mein-pc');
cloudBestand.objects.set(pfadBestand,
  { bytes: paketR('["ALT"]', '2026-09-07T08:00:00.000Z'), lastModified: '2026-09-07T23:00:00.000Z' });
// Ein Gerät, das SCHON einen Merker hat — so wie jedes Bestands-Gerät nach dem
// ersten Rückspiel. Er steht hier von Hand da, nicht aus einem früheren Lauf.
const storeBestand = mapStore({
  aregoland_contacts: '["NEU"]',
  [STAND_MERKER_NAME]: JSON.stringify({ [pfadBestand]: '2026-09-07T10:00:00.000Z' }),
});
const rBestand = await runCloudRestore(depsFor(cloudBestand, storeBestand, ctxR, nowR), { respectScope: false, force: true });
expect('der Riegel findet den Merker eines Bestands-Geräts und weist den alten Stand ab',
  storeBestand._get('aregoland_contacts'), '["NEU"]');
ok('… und nennt den Grund', rBestand.unusedCandidates.some((c) => c.storageKey === pfadBestand));

// DASSELBE FÜR DEN ZWEITEN MERKER (Prüfer 1629bc). `runCloudRestore` führt zwei
// Buchhaltungen, und beide hängen an einem Speicher-Namen, den eine Umbenennung
// still wegnehmen kann. Für den Höchststand steht der Halt darüber; hier der für
// `aregoland_cloud_backup_load_state`.
//
// Ich hatte ihn erst NICHT gebaut, mit der Begründung, er bewache einen toten
// Zweig. Beide Hälften davon waren falsch, gemessen: `force` ist mit `?? false`
// voreingestellt — wer `runCloudRestore` ruft und `force` weglässt, steht im
// `!force`-Zweig, ganz ohne Entschluss. Und der Merker wird bei JEDEM Lauf
// geschrieben, auch mit `force`; sein Name trägt also heute echte Daten.
//
// Auch hier der Name als KLARTEXT statt der importierten Konstante — sonst misst
// der Halt sich selbst und wäre gegen eine Umbenennung blind (dieselbe Falle wie
// oben; gemessen: vor diesem Halt war eine Umbenennung 78 grün, 0 rot).
//
// WER M22/M23 VON HAND NACHMISST, baut den UMZUGS-Fall: Merker unter dem ALTEN
// Namen, darauf die umbenannte Fassung. Eine in sich umbenannte Kopie schreibt und
// liest denselben neuen Namen — heil und umbenannt kommen dann gleich heraus, und
// das sieht aus wie „eine Umbenennung hat keine Folge". Dem Prüfer ist genau das
// beim ersten Anlauf passiert (1629be); gemerkt hat er es nur, weil das Ergebnis
// seiner Erwartung widersprach.
const LOAD_MERKER_NAME = 'aregoland_cloud_backup_load_state';
const cloudLoad = makeCloud('2026-09-07T00:00:00.000Z');
const pfadLoad = backupObjectKey('Menschen', 'people', 'mein-pc');
cloudLoad.objects.set(pfadLoad,
  { bytes: paketR('["aus-der-wolke"]', '2026-09-07T09:00:00.000Z'), lastModified: '2026-09-07T09:01:00.000Z' });
// Ein Gerät, das dieses Paket schon einmal geholt hat — der Merker steht von Hand
// da, wie im Bestand, nicht aus einem früheren Lauf dieser Datei.
const storeLoad = mapStore({
  [LOAD_MERKER_NAME]: JSON.stringify({ [pfadLoad]: '2026-09-07T09:01:00.000Z' }),
});
// OHNE `force` — das ist der Zweig, den ein Aufrufer durch bloßes Weglassen trifft.
const rLoad = await runCloudRestore(depsFor(cloudLoad, storeLoad, ctxR, nowR), { respectScope: false });
ok('der `loadState`-Merker eines Bestands-Geräts wird gefunden: nichts wird erneut geholt',
  rLoad.skipped.includes('people') && !rLoad.restored.includes('people'));
expect('… und nichts wird erneut angewandt', storeLoad._get('aregoland_contacts'), null);
// Anker: derselbe Lauf MIT `force` holt sehr wohl — sonst wäre das Überspringen
// oben auch bei einem kaputten Aufbau wahr.
const storeLoadForce = mapStore({
  [LOAD_MERKER_NAME]: JSON.stringify({ [pfadLoad]: '2026-09-07T09:01:00.000Z' }),
});
await runCloudRestore(depsFor(cloudLoad, storeLoadForce, ctxR, nowR), { respectScope: false, force: true });
expect('Anker: mit `force` wird derselbe Stand sehr wohl geholt',
  storeLoadForce._get('aregoland_contacts'), '["aus-der-wolke"]');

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

// DER ZETTEL IST PFLICHT, SOBALD ES IHN GEBEN KONNTE (1629x, Befund des Prüfers).
//
// Beide Prüfungen oben hängen am Beipackzettel — fehlt er, fallen beide weg. Und
// dorthin kommt ein Angreifer OHNE JEDEN SCHLÜSSEL: er kopiert die Bytes eines
// Alt-Pakets aus dem Schließfach und legt sie später zurück (1629u).
//
// Der Riegel dagegen stand hier schon zweimal und hat die Frage zweimal falsch
// gestellt — zuletzt an einer Beobachtung, die der Angreifer selbst steuert („ist
// hier schon ein Zettel angekommen?" armiert nie, wenn der Angriff gelingt). Er
// hängt jetzt am ANBIETER-Zeitstempel: der einzige Wert an einem Cloud-Objekt, den
// sein Schreiber nicht wählen kann. Dieselbe Mechanik wie beim 662-Übergang.
//
// Die Zeitstempel unten sind darum ECHT gemeint und nicht frei gewählt: der Zettel
// ging am 06.09.2026 19:17:07 UTC live (`18c87b22`). Ein Halt, der davor spielt,
// misst den Riegel nicht — er misst den ehrlichen Bestand.
const T_VOR = '2026-08-20T00:00:00.000Z';   // vor dem Rollout: Zettel unmöglich
const T_NACH = '2026-09-07T00:00:00.000Z';  // danach: Zettel möglich, also Pflicht

// Das Fenster selbst, direkt gemessen.
ok('vor dem Rollout: ein Paket ohne Zettel ist berechtigt', isPreZettelWindow(T_VOR) === true);
ok('danach: nicht mehr', isPreZettelWindow(T_NACH) === false);
ok('heute abgelegt: nicht mehr', isPreZettelWindow(new Date().toISOString()) === false);
ok('unlesbarer Zeitstempel: nein', isPreZettelWindow('irgendwas') === false);
ok('gar kein Zeitstempel: nein', isPreZettelWindow(undefined) === false);

// Die VERDRAHTUNG, seit 1629x messbar statt geglaubt: beide Fenster werden an
// derselben Stelle aus dem Anbieter-Zeitstempel gesetzt. Setzte sie dort jemand
// hart auf `true`, fänden beide Riegel nichts mehr — und der Rückspiel-Lauf sähe
// von außen unverändert aus.
const metaAlt = backupObjectMetaFromListing({ storageKey: backupObjectKey('Menschen', 'people', 'g1'), lastModified: '2026-07-01T00:00:00.000Z', sizeBytes: 10 });
const metaNeu = backupObjectMetaFromListing({ storageKey: backupObjectKey('Menschen', 'people', 'g1'), lastModified: T_NACH, sizeBytes: 10 });
expect('Listing-Meta: altes Objekt trägt beide Übergangs-Erlaubnisse',
  { legacy: metaAlt.legacyEudiEligible, zettel: metaAlt.preZettelEligible }, { legacy: true, zettel: true });
expect('Listing-Meta: frisches Objekt trägt keine von beiden',
  { legacy: metaNeu.legacyEudiEligible, zettel: metaNeu.preZettelEligible }, { legacy: false, zettel: false });
expect('Listing-Meta: ein Pfad, der kein Paket ist, wird nicht zu einem',
  backupObjectMetaFromListing({ storageKey: 'Aregoland/Kaese', lastModified: T_VOR, sizeBytes: 1 }), null);

// DER ANGRIFF AUS 1629x, in der Verfassung, in der der Vorgänger-Riegel nie scharf
// wurde: ein FRISCHES Gerät (leerer Merker), ein ehrliches Zettel-Paket im Tresor,
// und die zettel-lose Beute mit späterem Anbieter-Stempel daneben. Der alte Riegel
// leitete seine Schärfe aus dem Merker ab — und der füllte sich nur, wenn ein
// Zettel-Paket ANGENOMMEN wurde, was der gelungene Angriff gerade verhindert.
const cloudZ = makeCloud(T_NACH);
const zettelPaket = (fsk, wann, wer = 'geraet-Z') => new TextEncoder().encode(JSON.stringify({
  aregoland_start_screen: fsk,
  __aregoland_backup_meta: { v: 1, writtenAt: wann, deviceId: wer, category: 'settings' },
})).buffer;
const ohneZettel = new TextEncoder().encode(JSON.stringify({ aregoland_start_screen: '16' })).buffer;
cloudZ.objects.set(backupObjectKey('Backups', 'settings', 'geraet-Z'),
  { bytes: zettelPaket('6', '2026-09-07T00:05:00.000Z'), lastModified: cloudZ.tick() });
cloudZ.objects.set(backupObjectKey('Backups', 'settings', 'geraet-boese'),
  { bytes: ohneZettel, lastModified: cloudZ.tick() });
const storeZ = mapStore();
const ctxZ = { deviceId: 'geraet-Y', alId: 'al-1', signingKey: {} };
const nowZ = { t: Date.parse('2026-09-07T12:00:00.000Z') };
const rZ1 = await runCloudRestore(depsFor(cloudZ, storeZ, ctxZ, nowZ), { respectScope: false, force: true });
expect('frisches Gerät: die zettel-lose Beute setzt die FSK-Stufe NICHT', storeZ._get('aregoland_start_screen'), '6');
ok('Anker: der ehrliche Stand kam dabei sehr wohl an', rZ1.restored.includes('settings'));

// Und sie setzt sie auch beim vierten Anlauf nicht — der Vorgänger blieb hier über
// vier Runden stumpf, weil er sich aus dem Ergebnis des Angriffs armieren sollte.
for (let i = 0; i < 3; i++) {
  cloudZ.objects.set(backupObjectKey('Backups', 'settings', `geraet-boese-${i}`), { bytes: ohneZettel, lastModified: cloudZ.tick() });
  await runCloudRestore(depsFor(cloudZ, storeZ, ctxZ, nowZ), { respectScope: false, force: true });
}
expect('… auch nach drei weiteren Anläufen an frisch erfundenen Pfaden nicht', storeZ._get('aregoland_start_screen'), '6');

// Der Weg aus 1629u am selben Pfad: erst der echte Stand, dann die aufgehobene
// Kopie darüber. Der Anbieter schenkt ihr einen frischen Stempel — und genau der
// nimmt ihr jetzt die Berechtigung.
cloudZ.objects.set(backupObjectKey('Backups', 'settings', 'geraet-Z'), { bytes: ohneZettel, lastModified: cloudZ.tick() });
const rZ2 = await runCloudRestore(depsFor(cloudZ, storeZ, ctxZ, nowZ), { respectScope: false, force: true });
expect('Wiedervorlage OHNE Zettel am eigenen Pfad dreht nichts zurück', storeZ._get('aregoland_start_screen'), '6');
ok('… und die Kategorie gilt nicht als wiederhergestellt', !rZ2.restored.includes('settings'));

// DER EHRLICHE FALL, gegen den das alles gemessen sein muss: der „PC verbrannt"-
// Tresor aus der Zeit VOR dem Zettel kommt VOLL zurück. Ohne diesen Halt wäre jede
// Abweisung oben auch bei einem Riegel wahr, der schlicht alles ablehnt.
const cloudAlt = makeCloud(T_VOR);
cloudAlt.objects.set(backupObjectKey('Backups', 'settings', 'geraet-alt'),
  { bytes: new TextEncoder().encode(JSON.stringify({ aregoland_start_screen: '6' })).buffer, lastModified: cloudAlt.tick() });
cloudAlt.objects.set(backupObjectKey('Menschen', 'people', 'geraet-alt'),
  { bytes: new TextEncoder().encode(JSON.stringify({ aregoland_contacts: '["alt"]' })).buffer, lastModified: cloudAlt.tick() });
const storeAlt = mapStore();
const rAlt = await runCloudRestore(depsFor(cloudAlt, storeAlt, { deviceId: 'frisch', alId: 'al-1', signingKey: {} }, nowZ), { respectScope: false, force: true });
expect('ehrlicher Alt-Tresor: beide Kategorien kommen an',
  { fsk: storeAlt._get('aregoland_start_screen'), kontakte: storeAlt._get('aregoland_contacts') }, { fsk: '6', kontakte: '["alt"]' });
expect('… und nichts davon fällt aus', rAlt.failed, []);

// RESTFLÄCHE, gemessen statt geglättet (P14): eine Kopie, die schon VOR dem Rollout
// im Schließfach lag, behält ihren alten Stempel und bleibt dauerhaft berechtigt.
cloudAlt.objects.set(backupObjectKey('Backups', 'settings', 'geraet-kopie'),
  { bytes: ohneZettel, lastModified: '2026-08-25T00:00:00.000Z' });
const storeRest = mapStore();
await runCloudRestore(depsFor(cloudAlt, storeRest, { deviceId: 'frisch2', alId: 'al-1', signingKey: {} }, nowZ), { respectScope: false, force: true });
expect('Restfläche: eine Kopie von VOR dem Rollout bleibt berechtigt', storeRest._get('aregoland_start_screen'), '16');

// Und die Grenze dieser Restfläche, die sie klein hält: überholen kann die alte
// Kopie ein neueres ehrliches Paket NICHT — dafür müsste sie neu abgelegt werden,
// und genau das kostet sie die Berechtigung. Sie heilt also mit dem nächsten
// Sicherungs-Lauf irgendeines eigenen Geräts.
cloudAlt.objects.set(backupObjectKey('Backups', 'settings', 'geraet-neu'),
  { bytes: zettelPaket('6', '2026-09-07T08:00:00.000Z', 'geraet-neu'), lastModified: '2026-09-07T08:01:00.000Z' });
const storeHeil = mapStore();
await runCloudRestore(depsFor(cloudAlt, storeHeil, { deviceId: 'frisch3', alId: 'al-1', signingKey: {} }, nowZ), { respectScope: false, force: true });
expect('… und ein neuerer ehrlicher Stand überholt sie', storeHeil._get('aregoland_start_screen'), '6');

// DER PREIS, ausdrücklich gemessen: ein Gerät, das die neue Fassung noch nicht
// geladen hat, trägt ab dem Rollout nichts mehr bei. Das ist hinzunehmen, weil es
// LAUT ist und sich behebt, sobald das Gerät aktualisiert — eine stille Null wäre
// ein eigener Befund (P16).
const cloudVeraltet = makeCloud(T_NACH);
const pfadVeraltet = backupObjectKey('Menschen', 'people', 'geraet-veraltet');
cloudVeraltet.objects.set(pfadVeraltet,
  { bytes: new TextEncoder().encode(JSON.stringify({ aregoland_contacts: '["x"]' })).buffer, lastModified: cloudVeraltet.tick() });
const storeV = mapStore();
const rV = await runCloudRestore(depsFor(cloudVeraltet, storeV, { deviceId: 'frisch4', alId: 'al-1', signingKey: {} }, nowZ), { respectScope: false, force: true });
expect('Preis: das zettel-lose Paket einer alten App-Fassung kommt nicht an', storeV._get('aregoland_contacts'), null);
// Gefragt ist die FORM, nicht der Wortlaut: die Meldung muss das Objekt NENNEN,
// das sie abgewiesen hat. „steht in `failed`" allein taugt nicht — ohne jede
// Begründung landet die Kategorie dort auch, nur mit `kein_kandidat`. Und auf den
// Grund-Text zu prüfen hinge an einem Namen, den ein sauberer Umbau ändern darf.
ok('… und der Lauf sagt, WELCHES Objekt er abgewiesen hat',
  rV.failed.some((f) => f.category === 'people' && f.error.includes(pfadVeraltet)));

// UND DER PREIS IST NUR DANN LAUT, WENN NIEMAND SONST LIEFERT (Befund 1629ab).
// Die Gründe gingen bis dahin allein über `failed`, und das wird nur gefüllt, wenn
// am Ende GAR NICHTS saß. Kommt ein zweites eigenes Gerät zum Zug, fiel der ganze
// Sammler weg: der Nutzer bekam einen ANDEREN Stand als den des abgewiesenen
// Pakets, und kein Kanal sagte es. Genau der Zwei-Geräte-Haushalt ist der
// Normalfall — die G1-Abwägung für den Preis hängt aber an „laut" (P16).
const cloudZwei = makeCloud(T_NACH);
const pfadAltFassung = backupObjectKey('Menschen', 'people', 'geraet-ALT');
// ALT fährt eine ältere App-Fassung und trägt den NEUESTEN Stand …
cloudZwei.objects.set(pfadAltFassung,
  { bytes: new TextEncoder().encode(JSON.stringify({ aregoland_contacts: '["stand-ALT-11uhr"]' })).buffer,
    lastModified: '2026-09-07T11:00:00.000Z' });
// … NEU sichert modern, aber einen ÄLTEREN Stand.
cloudZwei.objects.set(backupObjectKey('Menschen', 'people', 'geraet-NEU'),
  { bytes: new TextEncoder().encode(JSON.stringify({
      aregoland_contacts: '["stand-NEU-9uhr"]',
      __aregoland_backup_meta: { v: 1, writtenAt: '2026-09-07T09:00:00.000Z', deviceId: 'geraet-NEU', category: 'people' },
    })).buffer, lastModified: '2026-09-07T09:01:00.000Z' });
const storeZwei = mapStore();
const rZwei = await runCloudRestore(depsFor(cloudZwei, storeZwei, { deviceId: 'frisch5', alId: 'al-1', signingKey: {} }, nowZ), { respectScope: false, force: true });
expect('Anker: der Lauf nimmt hier wirklich den Stand des ZWEITEN Geräts',
  storeZwei._get('aregoland_contacts'), '["stand-NEU-9uhr"]');
ok('… und `failed` bleibt dabei leer — die alte Meldung hätte hier geschwiegen',
  rZwei.failed.length === 0);
ok('der abgewiesene Kandidat steht trotzdem mit Grund im Bericht',
  rZwei.unusedCandidates.some((c) => c.category === 'people' && c.storageKey === pfadAltFassung && c.reason.length > 0));
// Gegenprobe, damit der Bericht nicht einfach immer etwas nennt: geht alles glatt
// durch, ist er LEER. Sonst wäre der Halt darüber auch bei einem kaputten Sammler wahr.
const cloudGlatt = makeCloud(T_NACH);
cloudGlatt.objects.set(backupObjectKey('Menschen', 'people', 'geraet-NEU'),
  { bytes: new TextEncoder().encode(JSON.stringify({
      aregoland_contacts: '["glatt"]',
      __aregoland_backup_meta: { v: 1, writtenAt: '2026-09-07T09:00:00.000Z', deviceId: 'geraet-NEU', category: 'people' },
    })).buffer, lastModified: '2026-09-07T09:01:00.000Z' });
const storeGlatt = mapStore();
const rGlatt = await runCloudRestore(depsFor(cloudGlatt, storeGlatt, { deviceId: 'frisch6', alId: 'al-1', signingKey: {} }, nowZ), { respectScope: false, force: true });
expect('Gegenprobe: ein glatter Lauf nennt keinen unbenutzten Kandidaten', rGlatt.unusedCandidates, []);

// DIE RESTFLÄCHE, GEMESSEN STATT BEHAUPTET (Befund 1629ab). Hier stand, die
// Vor-Rollout-Kopie könne ein neueres ehrliches Paket „nicht überholen" und heile
// mit dem nächsten Sicherungs-Lauf. Beides ist falsch: der Angreifer muss nicht
// überholen — er LÖSCHT das ehrliche Objekt —, und ein Pfad wird nur von SEINEM
// Gerät überschrieben, das entfernte sichert aber nicht mehr.
const cloudRaeum = makeCloud(T_VOR);
const pfadEhrlich = backupObjectKey('Backups', 'settings', 'geraet-Z');
cloudRaeum.objects.set(pfadEhrlich,
  { bytes: zettelPaket('6', '2026-09-07T08:00:00.000Z'), lastModified: '2026-09-07T08:01:00.000Z' });
cloudRaeum.objects.set(backupObjectKey('Backups', 'settings', 'geraet-entfernt'),
  { bytes: ohneZettel, lastModified: '2026-08-20T00:00:00.000Z' });
const storeRaeum = mapStore();
await runCloudRestore(depsFor(cloudRaeum, storeRaeum, { deviceId: 'frisch7', alId: 'al-1', signingKey: {} }, nowZ), { respectScope: false, force: true });
expect('Anker: solange das ehrliche Objekt daliegt, gilt sein Stand', storeRaeum._get('aregoland_start_screen'), '6');
cloudRaeum.objects.delete(pfadEhrlich); // der Angreifer schreibt nichts, er räumt nur
const rRaeum = await runCloudRestore(depsFor(cloudRaeum, storeRaeum, { deviceId: 'frisch7', alId: 'al-1', signingKey: {} }, nowZ), { respectScope: false, force: true });
expect('Restfläche: räumt der Angreifer das ehrliche Objekt weg, gewinnt die Vor-Rollout-Kopie',
  storeRaeum._get('aregoland_start_screen'), '16');
ok('… und der Höchststand hält sie nicht auf — er steht unter `if (packet)`',
  rRaeum.restored.includes('settings'));
// UND ES HÄNGT NICHT AM KNOPF. Ich hatte in 1629ae geschrieben, die Restflächen-
// Halte seien „inklusive auch ohne `force`" — im Prüflauf kam `force: false`
// überhaupt nicht vor (gezählt vom Prüfer, 1629ai: 0 Treffer). Die Tatsache stimmt,
// nur stand die eine Hälfte der Aussage ohne Halt da. Jetzt nicht mehr: der
// laufende Abgleich ist heute nirgends verdrahtet, aber wer ihn verdrahtet, muss
// wissen, dass die Wiedervorlage auch dort durchkommt.
const storeOhneForce = mapStore({ aregoland_start_screen: '6' });
const rOhneForce = await runCloudRestore(depsFor(cloudRaeum, storeOhneForce, { deviceId: 'frisch7b', alId: 'al-1', signingKey: {} }, nowZ), { respectScope: false });
expect('… und auch ohne `force` — es hängt nicht am Rettungs-Knopf',
  storeOhneForce._get('aregoland_start_screen'), '16');
// Gegenprobe: dieselbe Kopie mit FRISCHEM Anbieter-Stempel wird sehr wohl
// abgewiesen. Der Riegel ist in Ordnung, er wird über den alten Stempel umgangen.
cloudRaeum.objects.set(backupObjectKey('Backups', 'settings', 'geraet-entfernt'),
  { bytes: ohneZettel, lastModified: '2026-09-08T00:00:00.000Z' });
const storeFrisch = mapStore({ aregoland_start_screen: '6' });
await runCloudRestore(depsFor(cloudRaeum, storeFrisch, { deviceId: 'frisch8', alId: 'al-1', signingKey: {} }, nowZ), { respectScope: false, force: true });
expect('Gegenprobe: mit frischem Stempel greift der Riegel', storeFrisch._get('aregoland_start_screen'), '6');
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

// 2949s: Die Alters-Stufe führt der Server; ein Paket — auch ein altes eigenes,
// das sie noch trägt — setzt sie nicht.
const sFsk = mapStore({ aregoland_fsk: '6' });
const rFsk = applyCategory(sFsk, { aregoland_language: 'de', aregoland_fsk: '18' });
expect('die Alters-Stufe kommt aus keinem Paket', sFsk._get('aregoland_fsk'), '6');
expect('… und der Lauf nennt sie verworfen', rFsk.dropped, ['aregoland_fsk']);

console.log(failed ? '\nES GIBT ROTE PRUEFUNGEN' : '\nALLE TESTS GRÜN');
process.exit(failed ? 1 : 0);
