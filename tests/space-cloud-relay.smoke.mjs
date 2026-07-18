// Aufgabe 524ca — Smoke-Test für das Mitglied→Brücke-Relay der HAUS-Wolke.
// Der echte Modul-Code (space-cloud-relay.ts) hängt an libsignal/sendSpaceSync +
// localStorage + den Eigenbau-Adaptern — in Node nicht nachstellbar. Dieser Test
// bildet (wie die sibling-Smokes) die NEUE reine Logik 1:1 nach:
//
//   1) Chunk-Planung + Reassemblierung nach seq (Out-of-Order, Lücken-Erkennung,
//      Leerdatei-Sonderfall).
//   2) Gewinner-Auswahl in der Angebots-Phase: erste „accept" gewinnt; ein
//      „reject:denied" VOR jeder Zusage = Recht verweigert; nur unsupported /
//      keine Antwort = keine Brücke online.
//   3) Brücken-Rechte-Gate: aus dem evaluateRoomCloudAccess-Ergebnis wird accept
//      bzw. reject:denied/unsupported.
//   4) base64-Roundtrip (Chunk-Kodierung).
//
// Lauf:  node tests/space-cloud-relay.smoke.mjs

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

const CHUNK_SIZE = 4; // klein für den Test (Modul: 256 KiB)

// 1) Chunk-Planung (Spiegel der Schleife im Modul) ────────────────────────────
function planChunks(total) {
  const out = [];
  let seq = 0;
  for (let off = 0; off < total || seq === 0; off += CHUNK_SIZE) {
    const start = off;
    const end = Math.min(off + CHUNK_SIZE, total);
    const last = off + CHUNK_SIZE >= total;
    out.push({ seq: seq++, start, end, last });
    if (last) break;
  }
  return out;
}
expect('plan: 10 Bytes → 3 Chunks (4+4+2), letzter last',
  planChunks(10),
  [{ seq: 0, start: 0, end: 4, last: false }, { seq: 1, start: 4, end: 8, last: false }, { seq: 2, start: 8, end: 10, last: true }]);
expect('plan: leere Datei → genau ein leerer last-Chunk',
  planChunks(0),
  [{ seq: 0, start: 0, end: 0, last: true }]);
expect('plan: exakt 1 Chunk-Grenze (4 Bytes) → ein Chunk last',
  planChunks(4),
  [{ seq: 0, start: 0, end: 4, last: true }]);

// 1b) Reassemblierung nach seq (Spiegel der Empfänger-Logik) ──────────────────
function reassemble(received /* Map seq→Uint8Array */, lastSeq) {
  if (lastSeq == null) return null;          // noch kein last gesehen
  if (received.size !== lastSeq + 1) return null; // Lücke → unvollständig
  let total = 0;
  for (let i = 0; i <= lastSeq; i++) total += received.get(i).length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (let i = 0; i <= lastSeq; i++) { const c = received.get(i); out.set(c, pos); pos += c.length; }
  return out;
}
{
  const src = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const plan = planChunks(src.length);
  // Out-of-Order eintreffen lassen: 2, 0, 1
  const recv = new Map();
  let lastSeq = null;
  for (const i of [2, 0, 1]) {
    const p = plan[i];
    recv.set(p.seq, src.subarray(p.start, p.end));
    if (p.last) lastSeq = p.seq;
  }
  expect('reassemble: Out-of-Order korrekt zusammengesetzt', Array.from(reassemble(recv, lastSeq)), Array.from(src));

  // Lücke: seq 1 fehlt → null bis sie nachkommt
  const recv2 = new Map();
  recv2.set(0, src.subarray(0, 4));
  recv2.set(2, src.subarray(8, 10));
  expect('reassemble: Lücke (seq 1 fehlt) → unvollständig', reassemble(recv2, 2), null);
  recv2.set(1, src.subarray(4, 8));
  expect('reassemble: Lücke geschlossen → vollständig', Array.from(reassemble(recv2, 2)), Array.from(src));
}

// 2) Gewinner-Auswahl (Spiegel der onOffer-Logik) ────────────────────────────
// Verarbeitet Antworten in Ankunfts-Reihenfolge; Rückgabe: {winner}|{denied}|{noBridge}
function decideOffer(replies) {
  let decided = null;
  for (const r of replies) {
    if (decided) break;
    if (r.op === 'accept') decided = { winner: r.from };
    else if (r.op === 'reject' && r.reason === 'denied') decided = { denied: true };
    // reject:unsupported/error → ignorieren, auf weitere / Timeout warten
  }
  return decided ?? { noBridge: true };
}
expect('offer: erste accept gewinnt',
  decideOffer([{ from: 'B1', op: 'reject', reason: 'unsupported' }, { from: 'B2', op: 'accept' }, { from: 'B3', op: 'accept' }]),
  { winner: 'B2' });
expect('offer: denied vor accept → Recht verweigert',
  decideOffer([{ from: 'B1', op: 'reject', reason: 'denied' }, { from: 'B2', op: 'accept' }]),
  { denied: true });
expect('offer: nur unsupported → keine Brücke',
  decideOffer([{ from: 'B1', op: 'reject', reason: 'unsupported' }, { from: 'B2', op: 'reject', reason: 'unsupported' }]),
  { noBridge: true });
expect('offer: gar keine Antwort (Timeout) → keine Brücke',
  decideOffer([]),
  { noBridge: true });

// 3) Brücken-Rechte-Gate (Spiegel: canServe + evaluateRoomCloudAccess → Antwort) ─
// access: { allowed:boolean }, capable:boolean (hat Geheimnis/Adapter)
function bridgeAnswer(capable, access) {
  if (!capable) return { op: 'reject', reason: 'unsupported' };
  if (!access.allowed) return { op: 'reject', reason: 'denied' };
  return { op: 'accept' };
}
expect('gate: keine Brücke (kein Geheimnis) → unsupported',
  bridgeAnswer(false, { allowed: true }), { op: 'reject', reason: 'unsupported' });
expect('gate: Brücke, aber Recht fehlt → denied',
  bridgeAnswer(true, { allowed: false }), { op: 'reject', reason: 'denied' });
expect('gate: Brücke + Recht → accept',
  bridgeAnswer(true, { allowed: true }), { op: 'accept' });

// 3b) Sicherheits-Gate: ECHTER Ordner aus dem Index, nicht der behauptete ──────
// (Spiegel von resolveFolderForStorageKey + der Gate-Ordner-Logik im Modul.)
const INDEX = [
  { folderId: 'A', storageProvider: 's3', storageKey: 'kA' },
  { folderId: 'B', storageProvider: 's3', storageKey: 'kB' },
];
function resolveFolderForStorageKey(provider, key) {
  for (const r of INDEX) if (r.storageKey === key && r.storageProvider === provider) return r.folderId;
  return null;
}
// rights: Map folder→{see,upload}; hier hat das Mitglied A voll, B gar nicht.
const RIGHTS = { A: { see: true, upload: true }, B: { see: false, upload: false } };
function allowed(folder, op) { return !!RIGHTS[folder]?.[op]; }

// Download: Mitglied behauptet folderId=A, nennt aber kB (Ordner B). Gate MUSS B nehmen.
function downloadGate(claimedFolder, provider, key, op) {
  const real = resolveFolderForStorageKey(provider, key);
  if (!real) return { reject: 'unsupported' };
  return allowed(real, op) ? { accept: true, gatedFolder: real } : { reject: 'denied' };
}
expect('download-gate: kB (Ordner B) trotz behauptetem A → gegen B geprüft, denied',
  downloadGate('A', 's3', 'kB', 'see'), { reject: 'denied' });
expect('download-gate: kA (Ordner A) → gegen A, accept',
  downloadGate('A', 's3', 'kA', 'see'), { accept: true, gatedFolder: 'A' });
expect('download-gate: unbekannter Schlüssel → unsupported',
  downloadGate('A', 's3', 'kX', 'see'), { reject: 'unsupported' });

// Upload (856): das Mitglied gibt NUR den client-gemünzten Ziel-`storageKey` mit
// (keine Kandidaten-Kette, keinen Provider mehr) — die Brücke gatet den behaupteten
// Ordner UND ALLE ECHTEN Ordner, die den Key referenzieren. Provider-agnostisch,
// über BEIDE Töpfe (file + fileVersion) und ALLE Treffer, nicht nur den ersten.
// (Spiegel von resolveFoldersForStorageKeyAny + der Gate-Ordner-Logik im Modul.)
const FILES = [
  { id: 'fSpoof', folderId: 'A', storageKey: 'kB' }, // untergeschoben, steht VOR dem echten
  { id: 'fA', folderId: 'A', storageKey: 'kA' },
  { id: 'fB', folderId: 'B', storageKey: 'kB' },     // echte Datei in Ordner B
];
const VERSIONS = [
  { fileId: 'fB', storageKey: 'kBv' },               // archivierte alte Version der B-Datei
];
function resolveFoldersForStorageKeyAny(key) {
  const folders = new Set();
  for (const r of FILES) if (r.storageKey === key) folders.add(r.folderId);
  for (const v of VERSIONS) {
    if (v.storageKey !== key) continue;
    const parent = FILES.find((f) => f.id === v.fileId);
    if (parent) folders.add(parent.folderId);
  }
  return [...folders];
}
function uploadGate(claimedFolder, storageKey) {
  const gateFolders = new Set([claimedFolder]);
  for (const f of resolveFoldersForStorageKeyAny(storageKey)) gateFolders.add(f);
  for (const f of gateFolders) if (!allowed(f, 'upload')) return { reject: 'denied' };
  return { accept: true };
}
expect('upload-gate: neuer Schlüssel in A → accept',
  uploadGate('A', 'kNEU'), { accept: true });
expect('upload-gate: Überschreiben von kB (echte Datei Ordner B) trotz untergeschobenem A-Record → denied (ALLE Treffer)',
  uploadGate('A', 'kB'), { reject: 'denied' });
expect('upload-gate: Überschreiben einer ALTEN Version (kBv → Elternordner B) → denied',
  uploadGate('A', 'kBv'), { reject: 'denied' });

// 4) base64-Roundtrip (Spiegel encodeBase64/decodeBase64) ─────────────────────
function encodeBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return Buffer.from(binary, 'binary').toString('base64');
}
function decodeBase64(data) {
  const bin = Buffer.from(data, 'base64').toString('binary');
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}
{
  const src = new Uint8Array([0, 1, 2, 250, 251, 255, 128, 64]);
  expect('base64: Roundtrip erhält Bytes', Array.from(decodeBase64(encodeBase64(src))), Array.from(src));
}

if (failed) { console.error('\nFEHLGESCHLAGEN'); process.exit(1); }
console.log('\nAlle Relay-Smokes grün.');
