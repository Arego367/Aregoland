// Aufgabe 577d — Smoke-Test für den Wolke-Auslagern-Filter + Bereinigen-Plan.
//
// Der echte Modul-Code (`src/app/lib/cloud-offload.ts`) hängt an TS + dem @/-Alias
// und ist in Node nicht ohne Build importierbar. Wie die anderen Wolke-/Nest-
// Smokes bildet dieser Test die REINE Spezifikation eigenständig nach und prüft
// Filter-Treffer + die Bereinigen-Klassifizierung. Bricht die Spezifikation,
// bricht dieser Test.
//
// Lauf:  node tests/cloud-offload.smoke.mjs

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

// ── Nachbau der reinen Funktionen (Spiegel von cloud-offload.ts) ──────────────
const areaForMime = (mime) => {
  const m = (mime ?? '').toLowerCase();
  if (m.startsWith('image/')) return 'photos';
  if (m.startsWith('video/')) return 'videos';
  return 'documents';
};
const extensionOf = (name) => {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
};
const normalizeExtension = (raw) => raw.trim().toLowerCase().replace(/^\.+/, '');
const isOffloadFilterEmpty = (f) => !f || (f.kinds.length === 0 && f.extensions.length === 0);
const fileMatchesOffloadFilter = (file, filter) => {
  if (filter.kinds.includes(areaForMime(file.mime_type))) return true;
  const ext = extensionOf(file.name);
  return ext.length > 0 && filter.extensions.includes(ext);
};
const planOffloadCleanup = (entries) => {
  const cleanable = [], needsUpload = [], alreadyClean = [];
  for (const e of entries) {
    if (!e.cachedLocally) { if (e.inCloud) alreadyClean.push(e); continue; }
    if (e.inCloud) cleanable.push(e); else needsUpload.push(e);
  }
  const sum = (arr) => arr.reduce((s, e) => s + (e.sizeBytes || 0), 0);
  return { cleanable, needsUpload, alreadyClean, cleanableBytes: sum(cleanable), needsUploadBytes: sum(needsUpload) };
};

// ── Endung / Normalisierung ───────────────────────────────────────────────────
expect('extensionOf foto.jpg', extensionOf('foto.JPG'), 'jpg');
expect('extensionOf ohne Endung', extensionOf('README'), '');
expect('extensionOf versteckte Datei', extensionOf('.gitignore'), '');
expect('extensionOf doppelt', extensionOf('a.tar.gz'), 'gz');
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
