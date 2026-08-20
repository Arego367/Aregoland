// Aufgabe 577d — Smoke-Test für den Wolke-Auslagern-Filter + Bereinigen-Plan.
//
// Geprüft wird das ECHTE `src/app/lib/cloud-offload.ts`: Endungs-Erkennung,
// Filter-Treffer (Vorlage ODER Endung) und die Bereinigen-Klassifizierung.
//
// 1257t: Bis hierher bildete dieser Test die Funktionen im Testfile NACH — er
// prüfte damit nur seine eigene Kopie, keine Änderung am Modul konnte ihn rot
// machen. Ein Test, der beim Kaputtmachen des Geprüften grün bleibt, belegt
// nichts (S7). Die Begründung („hängt an TS + dem @/-Alias, in Node nicht ohne
// Build importierbar") trägt nicht: `npx tsx` löst beides auf.
//
// Gegenproben am ECHTEN Modul gefahren: siehe Gate-Eintrag.
//
// Lauf:  npx tsx tests/cloud-offload.smoke.mjs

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

const {
  extensionOf,
  normalizeExtension,
  isOffloadFilterEmpty,
  fileMatchesOffloadFilter,
  planOffloadCleanup,
} = await import("../src/app/lib/cloud-offload.ts");

// ── Endung / Normalisierung ───────────────────────────────────────────────────
expect('extensionOf foto.jpg', extensionOf('foto.JPG'), 'jpg');
expect('extensionOf ohne Endung', extensionOf('README'), '');
expect('extensionOf versteckte Datei', extensionOf('.gitignore'), '');
expect('extensionOf doppelt', extensionOf('a.tar.gz'), 'gz');
// Name endet auf den Punkt. Der zweite Riegel in `extensionOf`
// (`dot === name.length - 1`) laesst sich hier NICHT durch eine Gegenprobe
// festnageln: ohne ihn faellt der Aufruf auf `slice(dot + 1)` durch und liefert
// denselben leeren String. Der Riegel ist also redundant, nicht ungeprueft --
// die Zeile haelt das Verhalten fest, nicht den Riegel.
expect('extensionOf endet auf Punkt', extensionOf('datei.'), '');
expect('normalizeExtension .RAW', normalizeExtension('  .RAW '), 'raw');

// ── Filter leer ───────────────────────────────────────────────────────────────
expect('leerer Filter', isOffloadFilterEmpty({ kinds: [], extensions: [] }), true);
expect('Filter mit Vorlage nicht leer', isOffloadFilterEmpty({ kinds: ['photos'], extensions: [] }), false);
expect('Filter mit Endung nicht leer', isOffloadFilterEmpty({ kinds: [], extensions: ['raw'] }), false);

// ── Filter-Treffer ────────────────────────────────────────────────────────────
const fotoFilter = { kinds: ['photos'], extensions: [] };
expect('Foto trifft Foto-Vorlage', fileMatchesOffloadFilter({ name: 'a.jpg', mime_type: 'image/jpeg' }, fotoFilter), true);
expect('Video trifft Foto-Vorlage nicht', fileMatchesOffloadFilter({ name: 'a.mp4', mime_type: 'video/mp4' }, fotoFilter), false);
expect('PDF trifft Foto-Vorlage nicht', fileMatchesOffloadFilter({ name: 'a.pdf', mime_type: 'application/pdf' }, fotoFilter), false);

const dokFilter = { kinds: ['documents'], extensions: [] };
expect('PDF trifft Dokumente-Vorlage', fileMatchesOffloadFilter({ name: 'a.pdf', mime_type: 'application/pdf' }, dokFilter), true);
expect('Foto trifft Dokumente-Vorlage nicht', fileMatchesOffloadFilter({ name: 'a.png', mime_type: 'image/png' }, dokFilter), false);

const extFilter = { kinds: [], extensions: ['raw', 'psd'] };
expect('RAW trifft eigene Endung', fileMatchesOffloadFilter({ name: 'bild.raw', mime_type: 'application/octet-stream' }, extFilter), true);
expect('JPG trifft eigene Endung nicht', fileMatchesOffloadFilter({ name: 'bild.jpg', mime_type: 'image/jpeg' }, extFilter), false);

const mixFilter = { kinds: ['photos'], extensions: ['raw'] };
expect('mix: Foto via Vorlage', fileMatchesOffloadFilter({ name: 'a.jpg', mime_type: 'image/jpeg' }, mixFilter), true);
expect('mix: RAW via Endung (octet)', fileMatchesOffloadFilter({ name: 'a.raw', mime_type: 'application/octet-stream' }, mixFilter), true);

// ── Bereinigen-Plan ───────────────────────────────────────────────────────────
const entries = [
  { fileId: 'a', sizeBytes: 100, cachedLocally: true, inCloud: true },   // bereinigbar
  { fileId: 'b', sizeBytes: 200, cachedLocally: true, inCloud: false },  // erst hochladen
  { fileId: 'c', sizeBytes: 300, cachedLocally: false, inCloud: true },  // schon sauber
  { fileId: 'd', sizeBytes: 400, cachedLocally: false, inCloud: false }, // nicht hier, nicht in Wolke → ignorieren
];
const plan = planOffloadCleanup(entries);
expect('cleanable ids', plan.cleanable.map((e) => e.fileId), ['a']);
expect('needsUpload ids', plan.needsUpload.map((e) => e.fileId), ['b']);
expect('alreadyClean ids', plan.alreadyClean.map((e) => e.fileId), ['c']);
expect('cleanableBytes', plan.cleanableBytes, 100);
expect('needsUploadBytes', plan.needsUploadBytes, 200);

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Auslagern-Smokes OK');
