// REGAL ALS STROM — Bereichs-Anfragen auf einen gestückelten Eintrag
// (Card 6.95, Aufgabe 1215b).
//
// Warum es diese Sorte gibt: Ein Film soll SOFORT an jede Stelle springen, statt
// erst ganz geladen zu werden — und dabei darf nie mehr als eine Handvoll Stücke
// im Arbeitsspeicher liegen. Beides sind Zusagen, die still brechen: es sieht
// genauso aus, wenn im Hintergrund doch die ganze Datei durchläuft.
//
//   (1) Ein Sprung holt NUR die Stücke, in denen die gefragten Bytes liegen.
//   (2) Der Vorrat aufgemachter Stücke bleibt klein, egal wie lang gelesen wird.
//   (3) Die Antwort-Köpfe stimmen (200/206/416, `Content-Range`) — sonst springt
//       kein Abspieler, und ein Fortschritts-Balken zeigt Unsinn.
//   (4) Eine Anfrage wie `bytes=0-` („den ganzen Rest") wird BEGRENZT beantwortet;
//       wörtlich genommen läge die Datei wieder am Stück im Speicher.
//   (5) Die Bytes stimmen: aus den Spannen zusammengesetzt kommt Byte für Byte
//       dieselbe Datei heraus.
//
// Läuft als:  npx tsx tests/space-download-stream.smoke.mjs

globalThis.window = globalThis;

const {
  chunksForRange, parseRangeHeader, answerStreamHead, answerStreamSpan,
  testOnlyLiveStream, streamLimits,
  streamingAvailable, openStreamUrl, answerNativeAsk,
  nativeStreamingAvailable, serviceWorkerStreamingAvailable,
} = await import("../src/app/lib/space-download-stream.ts");
// 3835aj: the running hash and the range rules are the core's — its cards module stands first.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
// 5201i: the limits are the core's; the smoke carries today's values and checks them.
const MAX_CACHED_CHUNKS = 4, MAX_RANGE_SPAN_BYTES = 8 * 1024 * 1024, NATIVE_FULL_MAX_BYTES = 64 * 1024 * 1024;
{
  const l = streamLimits();
  if (l.maxCachedChunks !== MAX_CACHED_CHUNKS || l.maxRangeSpanBytes !== MAX_RANGE_SPAN_BYTES || l.nativeFullMaxBytes !== NATIVE_FULL_MAX_BYTES) {
    console.error("✗ the core's stream limits", l); process.exit(1);
  }
}

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Eine „Datei" aus 5 Stücken à 3 MiB (plus Rest) ─────────────────────────
const CHUNK = 3 * 1024 * 1024;
const COUNT = 5;
const SIZE = 4 * CHUNK + 1234;
const gelesen = [];
function stueckBytes(index) {
  const start = index * CHUNK;
  const len = Math.min(CHUNK, SIZE - start);
  const out = new Uint8Array(len);
  // Muster, aus dem sich jede Byte-Position eindeutig ableiten lässt.
  for (let i = 0; i < len; i++) out[i] = (start + i) & 0xff;
  return out;
}
function frischeQuelle() {
  gelesen.length = 0;
  return testOnlyLiveStream({
    sizeBytes: SIZE,
    chunkBytes: CHUNK,
    chunkCount: COUNT,
    mimeType: "video/mp4",
    readChunk: async (index) => { gelesen.push(index); return stueckBytes(index); },
  });
}

// ── 1) Welche Stücke deckt ein Bereich ab ──────────────────────────────────
{
  const eins = chunksForRange(0, 99, 1000, 10_000);
  ok(eins.length === 1 && eins[0].index === 0 && eins[0].from === 0 && eins[0].to === 99,
    "ein Bereich innerhalb eines Stücks holt genau dieses eine");

  const zwei = chunksForRange(900, 1100, 1000, 10_000);
  ok(zwei.length === 2 && zwei[0].index === 0 && zwei[0].from === 900 && zwei[0].to === 999
    && zwei[1].index === 1 && zwei[1].from === 0 && zwei[1].to === 100,
    "über eine Stück-Grenze hinweg werden beide Teile richtig geschnitten");

  const mitte = chunksForRange(5000, 5000, 1000, 10_000);
  ok(mitte.length === 1 && mitte[0].index === 5 && mitte[0].from === 0 && mitte[0].to === 0,
    "ein einzelnes Byte mitten in der Datei trifft genau sein Stück");

  const ende = chunksForRange(9500, 99_999, 1000, 10_000);
  ok(ende.length === 1 && ende[0].index === 9 && ende[0].from === 500 && ende[0].to === 999,
    "über das Datei-Ende hinaus wird auf das letzte vorhandene Byte gekürzt");

  ok(chunksForRange(0, 10, 0, 1000).length === 0, "ohne Stückgröße gibt es nichts zu holen");
}

// ── 2) Der Range-Kopf ──────────────────────────────────────────────────────
{
  ok(parseRangeHeader(null, 1000) === null, "ohne Kopf ist es kein Bereich");
  ok(parseRangeHeader("bytes=0-99", 1000)?.start === 0 && parseRangeHeader("bytes=0-99", 1000)?.end === 99,
    "„bytes=0-99“ wird gelesen wie geschrieben");
  const rest = parseRangeHeader("bytes=500-", 1000);
  ok(rest?.start === 500 && rest?.end === 999, "„bytes=500-“ meint den ganzen Rest");
  const tail = parseRangeHeader("bytes=-200", 1000);
  ok(tail?.start === 800 && tail?.end === 999, "„bytes=-200“ meint die letzten 200 Bytes");
  ok(parseRangeHeader("bytes=2000-", 1000) === "unsatisfiable",
    "ein Anfang hinter dem Datei-Ende ist nicht erfüllbar — 416 statt stiller Kürzung");
  ok(parseRangeHeader("Zeilen=1-2", 1000) === null, "eine fremde Einheit ist kein Bereich");
}

// ── 3) Springen holt NUR die Stücke, die dort liegen ───────────────────────
{
  const live = frischeQuelle();
  // Minute 40 im Film: irgendwo in Stück 3.
  const ziel = 3 * CHUNK + 777;
  const antwort = await answerStreamHead(live, `bytes=${ziel}-${ziel + 99}`);
  ok(antwort.ok && antwort.status === 206, "ein Bereich wird mit 206 beantwortet");
  ok(gelesen.length === 1 && gelesen[0] === 3,
    "ein Sprung mitten in die Datei macht GENAU EIN Stück auf — nicht die Datei von vorn");
  ok(antwort.rangeStart === ziel && antwort.rangeEnd === ziel + 99,
    "der Kopf nennt die angefragte Spanne");
  ok(antwort.sizeBytes === SIZE, "und die volle Größe der Datei — daran hängt der Balken");
  const bytes = new Uint8Array(antwort.bytes);
  ok(bytes.length === 100 && bytes[0] === (ziel & 0xff) && bytes[99] === ((ziel + 99) & 0xff),
    "und es kommen genau die gefragten Bytes heraus");
}

// ── 4) „Den ganzen Rest" wird begrenzt beantwortet ─────────────────────────
{
  const live = frischeQuelle();
  const antwort = await answerStreamHead(live, "bytes=0-");
  ok(antwort.ok && antwort.status === 206 && antwort.rangeEnd === SIZE - 1,
    "der Kopf sagt die volle Spanne zu");
  ok(antwort.bytes.byteLength === MAX_RANGE_SPAN_BYTES,
    "geliefert wird aber nur ein Häppchen — sonst läge die Datei wieder am Stück im Speicher");
  ok(gelesen.length === 3 && gelesen.every((i, n) => i === n),
    "dafür wurden genau die drei Stücke aufgemacht, in denen das Häppchen liegt");
}

// ── 5) Ohne Bereich: 200 auf die ganze Datei, ebenfalls häppchenweise ──────
{
  const live = frischeQuelle();
  const antwort = await answerStreamHead(live, null);
  ok(antwort.ok && antwort.status === 200 && antwort.rangeStart === 0 && antwort.rangeEnd === SIZE - 1,
    "ohne Bereich gilt die ganze Datei (200)");
  ok(antwort.bytes.byteLength === MAX_RANGE_SPAN_BYTES, "und trotzdem kommt nur ein Häppchen");
}

// ── 6) Außerhalb der Datei → 416 ───────────────────────────────────────────
{
  const live = frischeQuelle();
  const antwort = await answerStreamHead(live, `bytes=${SIZE + 10}-`);
  ok(!antwort.ok && antwort.status === 416,
    "ein Bereich hinter dem Datei-Ende bekommt 416, nicht irgendwelche Bytes");
  ok(gelesen.length === 0, "und dafür wird kein einziges Stück aufgemacht");
}

// ── 7) Der Vorrat bleibt klein — auch beim Lesen von vorn bis hinten ───────
{
  const live = frischeQuelle();
  let off = 0;
  const zusammen = new Uint8Array(SIZE);
  let kopf = await answerStreamHead(live, null);
  let bytes = new Uint8Array(kopf.bytes);
  zusammen.set(bytes, off); off += bytes.length;
  while (off < SIZE) {
    const naechste = await answerStreamSpan(live, off, SIZE - 1);
    bytes = new Uint8Array(naechste.bytes);
    if (!bytes.length) break;
    zusammen.set(bytes, off); off += bytes.length;
  }
  ok(off === SIZE, "die Häppchen ergeben zusammen die ganze Datei");
  let gleich = true;
  for (let i = 0; i < SIZE; i++) if (zusammen[i] !== (i & 0xff)) { gleich = false; break; }
  ok(gleich, "und zwar Byte für Byte dieselbe");
  ok(live.cache.size <= MAX_CACHED_CHUNKS,
    `im Vorrat liegen höchstens ${MAX_CACHED_CHUNKS} Stücke (waren: ${live.cache.size})`);
  ok(gelesen.length === COUNT,
    "jedes Stück wurde dabei genau EINMAL aufgemacht — der Vorrat greift beim Vorwärtslesen");
}

// ── 8) Ohne Leitung gibt es keine Strom-Adresse ───────────────────────────
{
  ok(nativeStreamingAvailable() === false && serviceWorkerStreamingAvailable() === false,
    "hier gibt es weder Hülle noch Service Worker");
  ok(streamingAvailable() === false,
    "und das sagt es — statt eine Adresse auszugeben, die niemand beantwortet");
  const ohne = await openStreamUrl({
    sizeBytes: 1, chunkBytes: 1, chunkCount: 1, mimeType: "x",
    readChunk: async () => new Uint8Array(1),
  });
  ok(ohne === null, "der Aufrufer bekommt `null`, damit er den fertigen Blob nimmt");
}

// ── 9) Die native Leitung (Hülle): eine Antwort, ein Rumpf (1215p) ────────
// Anders als der Service Worker kann die Hülle keinen Rumpf nachziehen — eine
// Antwort geht als GANZES heraus. Der Kopf darf darum nicht mehr versprechen,
// als drin ist, sonst wartet der Abspieler auf Bytes, die nie kommen.
{
  const live = frischeQuelle();
  // `bytes=0-` will den ganzen Rest (12,6 MB) — geliefert wird ein Häppchen.
  const teil = await answerNativeAsk(live, "bytes=0-");
  ok(teil.ok && teil.status === 206, "ein Bereich wird mit 206 beantwortet");
  ok(teil.rangeEnd === MAX_RANGE_SPAN_BYTES - 1,
    "der Kopf endet am GELIEFERTEN Häppchen, nicht am gewünschten Ende");
  ok(teil.bytes.length === teil.rangeEnd - teil.rangeStart + 1,
    "Kopf und Rumpf sagen dasselbe — ein Kopf, der mehr verspricht, ließe den Abspieler warten");
  ok(teil.sizeBytes === SIZE, "die volle Größe steht trotzdem dabei — daran hängt das Springen");

  // Passt der Rest in ein Häppchen, kommt er ganz — kein künstliches Zerteilen.
  const rest = await answerNativeAsk(live, `bytes=${SIZE - 1000}-`);
  ok(rest.ok && rest.rangeEnd === SIZE - 1 && rest.bytes.length === 1000,
    "was in ein Häppchen passt, kommt in einem Stück");

  const kleinLive = testOnlyLiveStream({
    sizeBytes: 10, chunkBytes: 10, chunkCount: 1, mimeType: "image/png",
    readChunk: async () => new Uint8Array(10).fill(7),
  });
  const ganz = await answerNativeAsk(kleinLive, null);
  ok(ganz.ok && ganz.status === 200 && ganz.bytes.length === 10,
    "eine kleine Datei ohne Bereich geht als Ganzes heraus (Bild, kurzer Text)");

  // Eine wirklich große Datei OHNE Bereich: auch sie bekommt nur ein Häppchen,
  // sonst läge sie wieder am Stück im Speicher.
  const grossLive = testOnlyLiveStream({
    sizeBytes: NATIVE_FULL_MAX_BYTES + 1,
    chunkBytes: MAX_RANGE_SPAN_BYTES,
    chunkCount: 9,
    mimeType: "video/mp4",
    readChunk: async () => new Uint8Array(MAX_RANGE_SPAN_BYTES),
  });
  const ohneBereich = await answerNativeAsk(grossLive, null);
  ok(ohneBereich.ok && ohneBereich.status === 206
    && ohneBereich.bytes.length === MAX_RANGE_SPAN_BYTES,
    "eine große Datei ohne Bereich bekommt trotzdem nur ein Häppchen");

  const daneben = await answerNativeAsk(live, `bytes=${SIZE + 5}-`);
  ok(!daneben.ok && daneben.status === 416,
    "ein Bereich hinter dem Datei-Ende bekommt auch hier 416");
}

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
