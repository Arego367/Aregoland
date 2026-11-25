// REGAL IN STÜCKEN — das Stück-Format des Download-Bereichs (Card 6.94/6.95,
// Aufgabe 1215a).
//
// Warum es diese Sorte gibt: Eine große Datei läuft nicht mehr am Stück durch
// den Arbeitsspeicher, sondern in Stücken — jedes einzeln verschlüsselt, jedes
// einzeln abgelegt. Daran hängen vier Zusagen, die alle STILL brechen können:
//
//   (1) Der Inhalt-Hash über das GANZE bleibt derselbe Wert. Er steht im
//       Datensatz und im Siegel des Hauses; änderte ihn das Stückeln, wäre jede
//       gesiegelte Datei auf einen Schlag ungültig — und das fiele erst beim
//       Prüfen des Siegels auf, nicht beim Bauen.
//   (2) Jedes Stück trägt seine eigene Prüfsumme. Ein falsches Stück muss dort
//       auffallen, wo es ankommt, nicht Gigabytes später.
//   (3) Bei einem GEBUNDENEN Eintrag ist der Kopf des Stücks mitgedeckt: ein
//       vertauschtes, umnummeriertes oder aus einem anderen Eintrag
//       untergeschobenes Stück geht gar nicht erst auf.
//   (4) Ein gestückelter Eintrag hält keinen Klartext im Speicher des Hauses.
//
// Läuft als:  npx tsx tests/space-download-chunks.smoke.mjs

globalThis.window = globalThis;
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};

const {
  buildChunkFrame, readChunkFrame, chunkBytesFor, chunkCountFor, chunkStorageKey,
  downloadLimits, SpaceDownloadChunkError,
} = await import("../src/app/lib/space-download-chunks.ts");
const { generateFolderKey } = await import("../src/app/lib/space-cloud-folder-key.ts");
const { Sha256Stream } = await import("../src/app/lib/sha256-stream.ts");
// 3835aj: the running hash and the range rules are the core's — its cards module stands first.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
// 5201i: the limits are the core's; the smoke carries today's values and checks them.
const DOWNLOAD_CHUNK_BYTES = 8 * 1024 * 1024, OPEN_SINGLE_MAX_BYTES = 1024 * 1024 * 1024, CHUNK_HEADER_BYTES = 48;
{
  const l = downloadLimits();
  if (l.chunkBytes !== DOWNLOAD_CHUNK_BYTES || l.openSingleMaxBytes !== OPEN_SINGLE_MAX_BYTES || l.chunkHeaderBytes !== CHUNK_HEADER_BYTES || l.openSingleWarnBytes !== 256 * 1024 * 1024) {
    console.error("✗ the core's download limits", l); process.exit(1);
  }
}

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

async function sha256Hex(bytes) {
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function bytesOf(blob) { return new Uint8Array(await blob.arrayBuffer()); }

/** Eine „Datei": 5 Stücke à 1000 Byte plus ein Rest — wie im Betrieb, nur klein. */
const CHUNK = 1000;
const DATEI = new Uint8Array(5 * CHUNK + 137);
for (let i = 0; i < DATEI.length; i++) DATEI[i] = (i * 37 + 11) & 0xff;
const COUNT = Math.ceil(DATEI.length / CHUNK);
const GANZ_HASH = await sha256Hex(DATEI);

async function schneiden(entryKey) {
  const frames = [];
  const hash = new Sha256Stream();
  for (let i = 0; i < COUNT; i++) {
    const plain = DATEI.subarray(i * CHUNK, Math.min((i + 1) * CHUNK, DATEI.length));
    hash.update(plain);
    frames.push(await bytesOf(await buildChunkFrame({ index: i, count: COUNT, plain, entryKey })));
  }
  return { frames, ganz: hash.digestHex() };
}

const entryKey = generateFolderKey();
const gebunden = await schneiden(entryKey);
const offen = await schneiden(null);

// ── 1) Der Inhalt-Hash über das Ganze ändert sich NICHT ────────────────────
{
  ok(gebunden.ganz === GANZ_HASH,
    "gestückelt gerechnet kommt derselbe Inhalt-Hash heraus wie am Stück (Siegel-Anker)");
  ok(offen.ganz === GANZ_HASH, "beim offenen Eintrag ebenso");

  const zurueck = [];
  for (let i = 0; i < COUNT; i++) {
    zurueck.push(await readChunkFrame({ frame: gebunden.frames[i], index: i, count: COUNT, entryKey }));
  }
  const zusammen = new Uint8Array(DATEI.length);
  let off = 0;
  for (const t of zurueck) { zusammen.set(t, off); off += t.length; }
  ok(Buffer.from(zusammen).equals(Buffer.from(DATEI)),
    "die Stücke ergeben wieder Byte für Byte dieselbe Datei");
}

// ── 2) Im Speicher des Hauses steht kein Klartext ──────────────────────────
{
  const heu = Buffer.concat(gebunden.frames.map((f) => Buffer.from(f))).toString("latin1");
  const nadel = Buffer.from(DATEI.subarray(0, 200)).toString("latin1");
  ok(!heu.includes(nadel), "ein gebundenes Stück trägt Geheimtext, nicht den Klartext");
  ok(String.fromCharCode(...gebunden.frames[0].slice(0, 4)) === "SDC1",
    "und es trägt das SDC1-Magic");
  ok(String.fromCharCode(...gebunden.frames[0].slice(CHUNK_HEADER_BYTES, CHUNK_HEADER_BYTES + 4)) === "SFv1",
    "unter dem Kopf steckt der gewohnte SFv1-Blob — kein neues Krypto-Verfahren");
}

// ── 3) Ein vertauschtes Stück fällt auf ────────────────────────────────────
{
  let err = null;
  try {
    await readChunkFrame({ frame: gebunden.frames[2], index: 0, count: COUNT, entryKey });
  } catch (e) { err = e; }
  ok(err instanceof SpaceDownloadChunkError && err.reason === "wrong_index",
    "ein Stück an falscher Stelle wird abgewiesen (die Nummer steht im Stück)");

  // Der heiklere Fall: die Nummer im Kopf wird MITgefälscht. Beim gebundenen
  // Eintrag hängt der Kopf an der Verschlüsselung — dann geht gar nichts mehr auf.
  const gefaelscht = gebunden.frames[2].slice();
  gefaelscht[7] = 0; // Nummer 2 → 0
  let err2 = null;
  try {
    await readChunkFrame({ frame: gefaelscht, index: 0, count: COUNT, entryKey });
  } catch (e) { err2 = e; }
  ok(err2 !== null && !(err2 instanceof SpaceDownloadChunkError),
    "auch mit umgeschriebenem Kopf geht es nicht auf — der Kopf ist mitverschlüsselt");

  const fremd = generateFolderKey();
  const fremdes = await bytesOf(await buildChunkFrame({
    index: 0, count: COUNT, plain: DATEI.subarray(0, CHUNK), entryKey: fremd,
  }));
  let err3 = null;
  try { await readChunkFrame({ frame: fremdes, index: 0, count: COUNT, entryKey }); } catch (e) { err3 = e; }
  ok(err3 !== null, "ein Stück aus einem anderen Eintrag geht mit diesem Schlüssel nicht auf");

  const andereAnzahl = gebunden.frames[0].slice();
  let err4 = null;
  try { await readChunkFrame({ frame: andereAnzahl, index: 0, count: COUNT + 1, entryKey }); } catch (e) { err4 = e; }
  ok(err4 instanceof SpaceDownloadChunkError && err4.reason === "wrong_count",
    "eine andere Stück-Zahl als versprochen wird abgewiesen — sonst ließe sich hinten etwas abschneiden");
}

// ── 4) Verstümmelte Bytes fallen auf — bei BEIDEN Sorten ──────────────────
{
  const kaputt = gebunden.frames[1].slice();
  kaputt[CHUNK_HEADER_BYTES + 40] ^= 0xff;
  let err = null;
  try { await readChunkFrame({ frame: kaputt, index: 1, count: COUNT, entryKey }); } catch (e) { err = e; }
  ok(err !== null, "ein gekipptes Byte im gebundenen Stück fällt auf");

  // Beim offenen Eintrag gibt es keinen Schlüssel — dort fängt es die Prüfsumme.
  const kaputtOffen = offen.frames[1].slice();
  kaputtOffen[CHUNK_HEADER_BYTES + 40] ^= 0xff;
  let err2 = null;
  try { await readChunkFrame({ frame: kaputtOffen, index: 1, count: COUNT, entryKey: null }); } catch (e) { err2 = e; }
  ok(err2 instanceof SpaceDownloadChunkError && err2.reason === "hash_mismatch",
    "ein gekipptes Byte im offenen Stück fängt die Prüfsumme des Stücks");

  const zuKurz = offen.frames[1].slice(0, CHUNK_HEADER_BYTES + 10);
  let err3 = null;
  try { await readChunkFrame({ frame: zuKurz, index: 1, count: COUNT, entryKey: null }); } catch (e) { err3 = e; }
  ok(err3 instanceof SpaceDownloadChunkError && err3.reason === "wrong_length",
    "ein abgeschnittenes Stück fällt an der Längen-Angabe auf");

  let err4 = null;
  try { await readChunkFrame({ frame: new Uint8Array(10), index: 0, count: COUNT, entryKey: null }); } catch (e) { err4 = e; }
  ok(err4 instanceof SpaceDownloadChunkError && err4.reason === "too_small",
    "und etwas, das nicht einmal einen Kopf hat, erst recht");
}

// ── 5) Wann überhaupt gestückelt wird ─────────────────────────────────────
{
  ok(chunkBytesFor("bound", DOWNLOAD_CHUNK_BYTES) === 0,
    "was in EIN Stück passt, bleibt am Stück — auch gebunden");
  ok(chunkBytesFor("bound", DOWNLOAD_CHUNK_BYTES + 1) === DOWNLOAD_CHUNK_BYTES,
    "ein gebundener Eintrag darüber wird gestückelt");
  ok(chunkBytesFor("open", DOWNLOAD_CHUNK_BYTES + 1) === 0,
    "ein offener Eintrag NICHT — an seinem einen Objekt hängt die öffentliche Adresse");
  ok(chunkBytesFor("open", OPEN_SINGLE_MAX_BYTES + 1) === DOWNLOAD_CHUNK_BYTES,
    "erst wo er am Stück gar nicht mehr ginge, wird auch er gestückelt");
  ok(chunkBytesFor("open", 0) === 0, "eine leere Datei wird nicht gestückelt");

  ok(chunkCountFor(DATEI.length, CHUNK) === COUNT, "die Stück-Zahl rechnet sich aus Größe und Stückgröße");
  ok(chunkCountFor(0, CHUNK) === 1, "auch eine leere Datei hat ein Stück, kein halbes");
  ok(chunkCountFor(1234, 0) === 1, "ohne Stückgröße gibt es genau ein Stück");
  ok(chunkStorageKey("space-downloads/h/e1", 7) === "space-downloads/h/e1.c7",
    "der Schlüssel eines Stücks hängt an demselben Ordner — kein neuer Pfad-Abschnitt");
}

// ── 6) Die erwartete Länge laut Datensatz (2945) ─────────────────────────
// Ein kürzeres, in sich stimmiges Stück (Kopf und Prüfsumme passen) verschöbe
// jeden Byte-Bereich dahinter. Die Länge, die der Datensatz verlangt, wird
// darum am Stück selbst geprüft.
{
  const kurz = await buildChunkFrame({ index: 0, count: 2, plain: new Uint8Array([1, 2, 3]), entryKey: null });
  const bytes = new Uint8Array(await kurz.arrayBuffer());
  let err = null;
  try { await readChunkFrame({ frame: bytes, index: 0, count: 2, entryKey: null, expectedLength: 8 }); } catch (e) { err = e; }
  ok(err instanceof SpaceDownloadChunkError && err.reason === "wrong_length",
    "ein Stück kürzer als laut Datensatz verlangt fällt auf, obwohl Kopf und Prüfsumme stimmen");
  const passt = await readChunkFrame({ frame: bytes, index: 0, count: 2, entryKey: null, expectedLength: 3 });
  ok(passt.length === 3, "mit der passenden Länge geht es auf");
  const { expectedChunkLength } = await import("../src/app/lib/space-downloads.ts");
  ok(expectedChunkLength({ sizeBytes: 20, chunkBytes: 8 }, 0, 3) === 8
    && expectedChunkLength({ sizeBytes: 20, chunkBytes: 8 }, 2, 3) === 4,
    "volle Stücke tragen die Stückgröße, das letzte den Rest");
  ok(expectedChunkLength({ sizeBytes: 20 }, 0, 1) === undefined, "am Stück gibt es keine Stück-Länge");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
