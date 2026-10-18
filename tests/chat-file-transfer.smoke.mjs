// Aufgabe 879 — Datei-Übertragung im Direkt-Chat ohne Größen-Grenze.
//
// Geprüft wird der Unterbau, der die Grenze aufhebt (`file-chunk-store.ts`):
//
// 1) DRAHT-FORMAT UNVERÄNDERT. Die Stücke werden jetzt einzeln aus der Datei
//    gelesen statt aus einer fertigen Base64-Zeichenkette geschnitten. Nur wenn
//    die Stücke aneinandergereiht ZEICHENGLEICH das Base64 der ganzen Datei
//    ergeben, versteht eine Gegenseite aus der Zeit davor sie weiterhin.
// 2) NICHTS AM STÜCK. Beim Empfangen darf nie die ganze Datei in einem Objekt
//    liegen — die abgelegten Teile sind gedeckelt, egal wie groß die Datei ist.
//    Genau das war die alte, unausgesprochene Grenze (eine JS-Zeichenkette
//    fasst rund 512 MB).
// 3) WIEDERAUFNAHME. Reißt die Leitung mitten in einer großen Datei, macht der
//    nächste Anlauf am letzten abgelegten Teil weiter statt von vorn.
// 4) NICHTS HALB FERTIGES. Fehlt etwas oder stimmt die Größe nicht, kommt gar
//    keine Datei heraus statt einer kaputten.
//
// Lauf:  npx tsx tests/chat-file-transfer.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz: IndexedDB ───────────────────────────────────────────────
// Eigenbau, nur was der Stück-Speicher nutzt: zusammengesetzte Schlüssel
// (`[tid, teil]`), Bereichs-Cursor und Löschen. Bewusst kein fake-indexeddb —
// eine Fremd-Abhängigkeit braucht Aras' Freigabe und lohnt dafür nicht.

/** Schlüssel-Ordnung wie IndexedDB: Zahl < Zeichenkette < Feld (elementweise). */
function cmpKey(a, b) {
  const rank = (k) => (typeof k === "number" ? 0 : typeof k === "string" ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (rank(a) === 2) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (i >= a.length) return -1;
      if (i >= b.length) return 1;
      const c = cmpKey(a[i], b[i]);
      if (c !== 0) return c;
    }
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

globalThis.IDBKeyRange = {
  bound: (lower, upper) => ({ lower, upper }),
};

const stores = new Map(); // name → { keyPath, rows: Map<serialisierterSchlüssel, {key, value}> }

function keyOf(keyPath, value) {
  return Array.isArray(keyPath) ? keyPath.map((p) => value[p]) : value[keyPath];
}

function makeStore(name, keyPath) {
  if (!stores.has(name)) stores.set(name, { keyPath, rows: new Map() });
  const st = stores.get(name);
  const sorted = () => [...st.rows.values()].sort((x, y) => cmpKey(x.key, y.key));
  const inRange = (k, range) =>
    !range || (cmpKey(k, range.lower) >= 0 && cmpKey(k, range.upper) <= 0);

  const cursorOver = (range, withValue) => {
    const req = {};
    queueMicrotask(() => {
      const hits = sorted().filter((r) => inRange(r.key, range));
      let i = 0;
      const step = () => {
        if (i >= hits.length) { req.result = null; req.onsuccess?.(); return; }
        const row = hits[i++];
        req.result = {
          key: row.key,
          primaryKey: row.key,
          value: withValue ? row.value : undefined,
          continue: () => queueMicrotask(step),
        };
        req.onsuccess?.();
      };
      step();
    });
    return req;
  };

  return {
    put: (value) => {
      // 3375de: a store that refuses Blobs, as WebKit's in-memory ones do
      // (Safari private browsing, an app's non-persistent store).
      if (refuseBlobs && value && value.blob instanceof Blob) {
        const e = new Error("Error preparing Blob/File data to be stored in object store");
        e.name = "UnknownError";
        throw e;
      }
      const k = keyOf(st.keyPath, value);
      st.rows.set(JSON.stringify(k), { key: k, value });
      return {};
    },
    get: (k) => {
      const req = {};
      queueMicrotask(() => { req.result = st.rows.get(JSON.stringify(k))?.value; req.onsuccess?.(); });
      return req;
    },
    delete: (k) => { st.rows.delete(JSON.stringify(k)); return {}; },
    openCursor: (range) => cursorOver(range, true),
    openKeyCursor: (range) => cursorOver(range, false),
  };
}

let refuseBlobs = false;
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      const created = new Set();
      const db = {
        objectStoreNames: { contains: (n) => created.has(n) || stores.has(n) },
        createObjectStore: (n, opts) => { created.add(n); return makeStore(n, opts.keyPath); },
        transaction: (names) => {
          const list = Array.isArray(names) ? names : [names];
          const tx = {
            objectStore: (n) => makeStore(n, stores.get(n)?.keyPath),
            _names: list,
          };
          // Erst nach den Mikro-Aufgaben der Operationen abschließen.
          queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.())));
          return tx;
        },
        onversionchange: null,
      };
      req.result = db;
      req.transaction = { objectStore: (n) => makeStore(n, stores.get(n)?.keyPath) };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

const store = await import("../src/app/lib/file-chunk-store.ts");
const {
  WIRE_CHUNK_B64, WIRE_CHUNK_RAW, PART_CHUNKS,
  bytesToBase64, base64ToBytes, chunkCountForSize, readChunkBase64,
  base64StringToBlob, beginIncoming, appendIncomingChunk, finishIncoming,
  isIncomingComplete, dropIncoming, __resetLiveTransfers,
} = store;

// ── Prüfling: eine Datei über mehrere Teile hinweg ──────────────────────────
// Groß genug, dass sie über die Teil-Grenze läuft (zwei volle Teile + Rest) —
// nur dann wird die Wiederaufnahme überhaupt geprüft.
const SIZE = PART_CHUNKS * WIRE_CHUNK_RAW * 2 + WIRE_CHUNK_RAW * 7 + 123;
const source = new Uint8Array(SIZE);
// Deterministisches, nicht-wiederholendes Muster: eine verrutschte Reihenfolge
// fiele bei lauter Nullen nicht auf.
for (let i = 0; i < SIZE; i++) source[i] = (i * 31 + (i >> 8) * 7) & 0xff;
const sourceBlob = new Blob([source]);
const totalChunks = chunkCountForSize(SIZE);

// ── 1) Draht-Format unverändert ─────────────────────────────────────────────

const wholeBase64 = bytesToBase64(source);
let joined = "";
for (let i = 0; i < totalChunks; i++) joined += await readChunkBase64(sourceBlob, i);
ok("Stücke aneinandergereiht ergeben das Base64 der ganzen Datei", joined === wholeBase64);
ok("Stückgröße am Draht unverändert (14 000 Zeichen)",
  (await readChunkBase64(sourceBlob, 0)).length === WIRE_CHUNK_B64);
ok("Roh-Stückgröße durch 3 teilbar (kein Füllzeichen in der Mitte)", WIRE_CHUNK_RAW % 3 === 0);
ok("Base64-Zeichenkette wird wieder zum gleichen Blob",
  base64StringToBlob(wholeBase64).size === SIZE);

// ── 2) Vollständige Zustellung ──────────────────────────────────────────────

const meta = { tid: "t1", fileName: "gross.bin", fileMime: "application/octet-stream", size: SIZE, totalChunks };
let from = await beginIncoming(meta);
ok("frische Übertragung fängt bei 0 an", from === 0);

for (let i = 0; i < totalChunks; i++) {
  const accepted = await appendIncomingChunk("t1", i, base64ToBytes(await readChunkBase64(sourceBlob, i)));
  if (!accepted) { ok("Stück " + i + " angenommen", false); break; }
}
ok("alle Stücke da", isIncomingComplete("t1"));

// Der Blick auf die Ablage muss VOR dem Abschließen passieren — danach ist die
// Übertragung samt Teilen weggeräumt (siehe Abschnitt 3).
const partRows = [...stores.get("parts").rows.values()];

const got = await finishIncoming("t1");
ok("Datei kommt heraus", !!got && got.size === SIZE);
const gotBytes = new Uint8Array(await got.arrayBuffer());
ok("Bytes identisch", gotBytes.length === source.length && gotBytes.every((b, i) => b === source[i]));

// ── 3) Nichts am Stück: die Teile sind gedeckelt ────────────────────────────
// Die Datei lag nie als EIN Objekt vor — der größte abgelegte Teil ist die
// Teil-Größe, unabhängig davon, wie groß die Datei ist. Genau das hebt die
// Grenze auf: früher lag sie mehrfach als eine Base64-Zeichenkette da.
const maxPart = Math.max(...partRows.map((r) => r.value.blob.size));
ok("kein abgelegter Teil größer als die Teil-Größe", maxPart <= PART_CHUNKS * WIRE_CHUNK_RAW);
ok("die Datei zerfiel in mehrere Teile", partRows.length >= 3);

// ── 4) Wiederaufnahme nach Abbruch ──────────────────────────────────────────

__resetLiveTransfers();
stores.clear();

await beginIncoming({ ...meta, tid: "t2" });
// Abbruch mitten im ZWEITEN Teil: der erste Teil liegt vollständig, vom zweiten
// nur eine Handvoll Stücke — die dürfen nicht als „schon da" gelten.
const abortAt = PART_CHUNKS + 5;
for (let i = 0; i < abortAt; i++) {
  await appendIncomingChunk("t2", i, base64ToBytes(await readChunkBase64(sourceBlob, i)));
}
__resetLiveTransfers(); // Leitung weg / App neu gestartet

const resumeAt = await beginIncoming({ ...meta, tid: "t2" });
ok("Wiederaufnahme setzt am letzten VOLLSTÄNDIGEN Teil auf", resumeAt === PART_CHUNKS);
ok("Wiederaufnahme fängt nicht von vorn an", resumeAt > 0);
ok("Wiederaufnahme überspringt nichts Unfertiges", resumeAt <= abortAt);

for (let i = resumeAt; i < totalChunks; i++) {
  await appendIncomingChunk("t2", i, base64ToBytes(await readChunkBase64(sourceBlob, i)));
}
const resumed = await finishIncoming("t2");
ok("fortgesetzte Datei kommt vollständig heraus", !!resumed && resumed.size === SIZE);
const resumedBytes = new Uint8Array(await resumed.arrayBuffer());
ok("fortgesetzte Bytes identisch", resumedBytes.every((b, i) => b === source[i]));

// Eine Ankündigung mit ANDEREN Kopfdaten darf nie auf fremden Teilen aufsetzen.
__resetLiveTransfers();
stores.clear();
await beginIncoming({ ...meta, tid: "t3" });
for (let i = 0; i < PART_CHUNKS; i++) {
  await appendIncomingChunk("t3", i, base64ToBytes(await readChunkBase64(sourceBlob, i)));
}
__resetLiveTransfers();
// 2943 (I MED 4): die fremde Ankündigung muss in sich stimmig sein (Größe
// passt zur Stückzahl) — sonst wird sie schon vorher abgewiesen (unten).
const foreign = await beginIncoming({ ...meta, tid: "t3", size: SIZE + 1000, totalChunks: chunkCountForSize(SIZE + 1000) });
ok("andere Datei unter gleicher Id fängt frisch an", foreign === 0);

// 2943 (I MED 4): Größe und Stückzahl, die nicht zusammenpassen, werden
// abgewiesen, bevor irgendetwas abgelegt wird.
__resetLiveTransfers();
stores.clear();
let implausibleRefused = false;
try {
  await beginIncoming({ ...meta, tid: "t3x", size: SIZE + 1000, totalChunks: chunkCountForSize(SIZE + 1000) + 1 });
} catch { implausibleRefused = true; }
ok("unstimmige Ankündigung (Stückzahl passt nicht zur Größe) wird abgewiesen", implausibleRefused);
let implausibleAccepted = false;
try {
  await appendIncomingChunk("t3x", 0, base64ToBytes(await readChunkBase64(sourceBlob, 0)));
  implausibleAccepted = !!(await finishIncoming("t3x"));
} catch { /* nicht angemeldet — gut so */ }
ok("und für die abgewiesene Übertragung wird nichts angenommen", !implausibleAccepted);

// 2943 (I MED 4): feste Obergrenze und Speicher-Schätzung. Abgewiesen wird
// mit einem eigenen Fehler (`IncomingRefusedError`), den p2p-manager dem
// Absender meldet — ein Speicher-Fehler bleibt ein gewöhnlicher Fehler.
{
  const { MAX_INCOMING_FILE_BYTES, NO_ESTIMATE_MAX_BYTES, IncomingRefusedError } = store;
  const refusal = async (m) => {
    try { await beginIncoming(m); return "taken"; } catch (e) { return e instanceof IncomingRefusedError ? e.reason : "other"; }
  };
  const big = (tid, size) => ({ tid, fileName: "x.bin", fileMime: "", size, totalChunks: chunkCountForSize(size) });
  __resetLiveTransfers();
  stores.clear();
  ok("über der festen Obergrenze: abgewiesen (too_large)", (await refusal(big("cap1", MAX_INCOMING_FILE_BYTES + 1))) === "too_large");
  ok("unstimmige Ankündigung: abgewiesen (invalid)",
    (await refusal({ ...big("cap2", 50_000), totalChunks: chunkCountForSize(50_000) + 3 })) === "invalid");
  const navBefore = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const setEstimate = (estimate) => Object.defineProperty(globalThis, "navigator", {
    value: { storage: estimate ? { estimate } : undefined }, configurable: true,
  });
  try {
    setEstimate(undefined);
    ok("ohne Schätzung: große Datei wird abgewiesen (fail closed, no_storage)",
      (await refusal(big("cap3", NO_ESTIMATE_MAX_BYTES + WIRE_CHUNK_RAW))) === "no_storage");
    ok("ohne Schätzung: kleine Datei geht weiter", (await refusal(big("cap4", 50_000))) === "taken");
    setEstimate(async () => ({ quota: 10_000_000, usage: 9_990_000 }));
    ok("Schätzung sagt zu wenig Platz: abgewiesen (no_storage)", (await refusal(big("cap5", 50_000))) === "no_storage");
    setEstimate(async () => ({ quota: 100 * 1024 ** 3, usage: 0 }));
    ok("Schätzung sagt genug Platz: auch eine große Datei geht", (await refusal(big("cap6", NO_ESTIMATE_MAX_BYTES + WIRE_CHUNK_RAW))) === "taken");
  } finally {
    if (navBefore) Object.defineProperty(globalThis, "navigator", navBefore);
    else delete globalThis.navigator;
  }
  __resetLiveTransfers();
  stores.clear();
}

// ── 5) Reihenfolge: vorgezogene Stücke werden eingeordnet ───────────────────

__resetLiveTransfers();
stores.clear();
const small = new Uint8Array(WIRE_CHUNK_RAW * 5 + 10);
for (let i = 0; i < small.length; i++) small[i] = (i * 17) & 0xff;
const smallBlob = new Blob([small]);
const smallChunks = chunkCountForSize(small.length);
await beginIncoming({ tid: "t4", fileName: "s.bin", fileMime: "", size: small.length, totalChunks: smallChunks });
// Absichtlich verdreht — die Entschlüsselung der Stücke läuft nebenläufig und
// kann sich überholen.
for (const i of [2, 0, 1, 5, 4, 3].filter((x) => x < smallChunks)) {
  await appendIncomingChunk("t4", i, base64ToBytes(await readChunkBase64(smallBlob, i)));
}
const reordered = await finishIncoming("t4");
ok("verdreht angekommene Stücke werden richtig einsortiert", !!reordered);
const reBytes = new Uint8Array(await reordered.arrayBuffer());
ok("verdrehte Bytes identisch", reBytes.length === small.length && reBytes.every((b, i) => b === small[i]));

// Doppelte Stücke (Wiederaufnahme schickt einen Rand doppelt) ändern nichts.
__resetLiveTransfers();
stores.clear();
await beginIncoming({ tid: "t5", fileName: "s.bin", fileMime: "", size: small.length, totalChunks: smallChunks });
for (let i = 0; i < smallChunks; i++) {
  await appendIncomingChunk("t5", i, base64ToBytes(await readChunkBase64(smallBlob, i)));
  if (i > 0) await appendIncomingChunk("t5", i - 1, base64ToBytes(await readChunkBase64(smallBlob, i - 1)));
}
const dedup = await finishIncoming("t5");
ok("doppelt gesendete Stücke verfälschen nichts", !!dedup && dedup.size === small.length);

// ── 5b) 3375de: a store that refuses Blobs still takes the file ────────────
// WebKit's in-memory stores fail a Blob put; the receiver dropped every file
// there in silence and the sender waited „in Zustellung" forever. The part now
// goes in as plain bytes and comes back whole.

__resetLiveTransfers();
stores.clear();
refuseBlobs = true;
await beginIncoming({ tid: "t5b", fileName: "s.bin", fileMime: "", size: small.length, totalChunks: smallChunks });
let refusedOk = true;
for (let i = 0; i < smallChunks; i++) {
  try {
    if (!(await appendIncomingChunk("t5b", i, base64ToBytes(await readChunkBase64(smallBlob, i))))) refusedOk = false;
  } catch { refusedOk = false; }
}
const viaBytes = await finishIncoming("t5b").catch(() => null);
refuseBlobs = false;
ok("ein Speicher ohne Blobs nimmt die Teile als Bytes", refusedOk);
const viaBytesArr = viaBytes ? new Uint8Array(await viaBytes.arrayBuffer()) : new Uint8Array();
ok("… und die Datei kommt aus ihnen ganz heraus", viaBytesArr.length === small.length && viaBytesArr.every((b, i) => b === small[i]));

// ── 6) Nichts halb Fertiges ─────────────────────────────────────────────────

__resetLiveTransfers();
stores.clear();
await beginIncoming({ tid: "t6", fileName: "s.bin", fileMime: "", size: small.length, totalChunks: smallChunks });
for (let i = 0; i < smallChunks - 1; i++) {
  await appendIncomingChunk("t6", i, base64ToBytes(await readChunkBase64(smallBlob, i)));
}
ok("unvollständige Übertragung meldet sich nicht als fertig", !isIncomingComplete("t6"));
const incomplete = await finishIncoming("t6");
ok("unvollständige Übertragung liefert nichts statt einer kaputten Datei", incomplete === null);

// Behauptete Größe passt nicht zu den Bytes → verworfen, nicht gekürzt.
__resetLiveTransfers();
stores.clear();
await beginIncoming({ tid: "t7", fileName: "s.bin", fileMime: "", size: small.length + 5000, totalChunks: smallChunks });
for (let i = 0; i < smallChunks; i++) {
  await appendIncomingChunk("t7", i, base64ToBytes(await readChunkBase64(smallBlob, i)));
}
const wrongSize = await finishIncoming("t7");
ok("Größen-Abweichung wird verworfen", wrongSize === null);

// Abbrechen räumt die Teile weg (kein Rest auf der Platte).
__resetLiveTransfers();
stores.clear();
await beginIncoming({ tid: "t8", fileName: "s.bin", fileMime: "", size: small.length, totalChunks: smallChunks });
for (let i = 0; i < smallChunks; i++) {
  await appendIncomingChunk("t8", i, base64ToBytes(await readChunkBase64(smallBlob, i)));
}
await dropIncoming("t8");
ok("Abbruch lässt keine Teile liegen", (stores.get("parts")?.rows.size ?? 0) === 0);

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
