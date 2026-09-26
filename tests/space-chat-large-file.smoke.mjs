// Aufgabe 870 — Große Dateien im Haus-Chat: der VOLLE Weg über die Leitung.
//
// Der Nachbar-Test (`space-chat-e2e-strict.smoke.mjs`) prüft die Nachricht: dass
// eine große Datei im Backfill nicht mehr ausgelassen wird und dass die
// Signatur ihren Finger-Abdruck deckt. HIER läuft das Stück für Stück:
//
//   1) AUSLIEFERN → EMPFANGEN → PRÜFEN → ABLEGEN. Ein Mitglied, das die Datei
//      hat, beantwortet einen Wunsch mit versiegelten Stücken; der Empfänger
//      setzt sie zusammen, rechnet den Abdruck nach und legt die Bytes ab. Am
//      Ende zeigt die Nachricht im Verlauf auf das Medium.
//   2) NICHTS IM KLARTEXT. Kein Stück-Frame trägt lesbare Bytes — der Relay
//      sieht Chiffrat (eiserne Regel).
//   3) MANIPULIERTE BYTES FLIEGEN RAUS. Wer andere Bytes schickt, als der Autor
//      unterschrieben hat, kommt nicht durch — das ist die einzige Sicherung,
//      die „jedes Mitglied darf ausliefern" überhaupt erlaubt.
//   4) WIEDERAUFNAHME. Reißt die Übertragung, setzt der nächste Anlauf am
//      letzten abgelegten Teil auf statt bei 0.
//   5) NUR AUF ANFRAGE, UND NUR WAS DA IST. Ein Wunsch nach einer unbekannten
//      Nachricht oder mit falschem Abdruck wird nicht beantwortet.
//   6) ZWEI DATEIEN AUF EINMAL laufen nacheinander. Die Gegenseite liefert nur
//      eine auf einmal aus — parallel angefragt liefe die zweite ins Leere.
//   9) DER AUFRÄUM-LAUF TRIFFT NUR AUFGEGEBENES. Die Wochen-Frist des
//      Stück-Speichers geht über ALLE Übertragungen, auch die des Haus-Chats.
//      Eine Datei, die der Nutzer noch will (Nachricht im Verlauf, Bytes fehlen),
//      darf sie NICHT wegräumen — sonst verliert jemand nach einer Woche offline
//      seine 900 geladenen GB und fängt bei null an.
//  10) BEI PLATZNOT sind die angefangenen Teile der ERSTE Posten, der weicht —
//      und sie werden von HINTEN gekürzt, nicht weggeworfen: sonst kostete es
//      900 GB Fortschritt, um 1 GB frei zu machen.
//  11) WAS NICHT PASSEN KANN, WIRD GAR NICHT ERST BEGONNEN. Eine Datei, die
//      größer ist als das gesetzte Limit (oder als der Platz, den der Browser
//      der App gibt), kann NIE fertig werden. Sie trotzdem zu holen hieße: die
//      App räumt dafür Platz frei — am Ende bis hin zu behaltenen Fotos — für
//      nichts. Der Nutzer erfährt stattdessen, warum es nicht geht.
//   8) DIE SELBST-HOL-SCHWELLE GEHÖRT DEM NUTZER (Aras 870h): „nie fragen",
//      „ab X" oder „immer fragen", je Gerät. Voreingestellt 64 MB.
//   7) EINE ANGEFANGENE GROSSE DATEI IST ALS ANGEFANGEN ERKENNBAR und läuft
//      weiter. Über der Selbst-Hol-Schwelle entscheidet das Ja des Nutzers, und
//      das muss den App-Neustart überleben — sonst wird gefragt, als hätte er
//      nie zugestimmt, und die Blase sähe aus, als finge alles von vorn an.
//
// GEMESSEN, Stand 1558d — zwei Pruefungen dieser Datei flackerten, und beide aus
// demselben Grund: sie nagelten eine ZAHL fest, die der Nachfrage-Wecker des
// Empfaengers legitim veraendert (`TIMING.idleRetryMs`, 60 ms — kommt so lange
// kein Stueck, wird noch einmal gefragt und ab `fromIdx` noch einmal geliefert).
// Unter Last (24 Dauerlaeufer auf 16 Kernen) waren das 14 von 20 Laeufen rot an
// heilem Code: 6x die Stueck-Zahl der Wiederaufnahme, 13x die Wunsch-Zahl der
// zwei gleichzeitigen Dateien (die zweite stand im Befund gar nicht). Weil die
// Datei in Phase 1 des Gates laeuft, riss jedes Flackern den ganzen Lauf mit und
// hielt den Deploy fuer ALLE auf.
//
// UND ES BRAUCHT DAFUER KEINEN NACHBARN. Der Platz an Deckblatt 1501 hat
// dieselben zwei Pruefungen unabhaengig gemessen, am Stand 1129b24c und OHNE
// zweiten Gate-Lauf auf der Maschine: 3 von 4 Laeufen rot, einmal die eine
// Pruefung, einmal die andere. Die Last macht es haeufiger, sie ist aber nicht
// die Ursache — 60 ms reichen auch allein, wenn die Maschine kurz woanders ist.
// Steht hier, damit niemand die Umstellung fuer ueberfluessig haelt, bloss weil
// er gerade allein auf dem Bau-Server sitzt.
//
// Umgestellt auf die Groesse, die der Wecker NICHT veraendert — verschiedene
// Stueck-Nummern statt Frames, und die Reihenfolge der beiden Dateien statt der
// Zahl ihrer Wuensche. Beide sind dabei schaerfer geworden, nicht weicher; die
// Begruendung steht jeweils an der Pruefung. Danach unter derselben Last:
// 0 von 20 Laeufen rot. Gegenprobe, dass sie noch fangen, wofuer sie da sind
// (je Mutant im Baum belegt, danach zurueckgedreht): Wiederaufnahme faengt
// wieder bei 0 an -> 3 von 3 rot; Warteschlange entfernt -> 3 von 3 rot.
//
// NACHGEMESSEN, Stand 1556 (gegen c2019b0e). Offen geblieben war die Frage, ob
// die doppelt geschickten Stuecke ein echter Mangel sind — Bandbreite, die der
// Nutzer zahlt — oder nur der Wecker DIESES Tests. Es ist der Wecker, und das
// ist gemessen und nicht geschlossen (24 bzw. 12 Laeufe, sechsfache Last, jeder
// Lauf zugleich Lastfaktor):
//
//   Test-Zeiten   (idleRetryMs 60 ms):   Wiederaufnahme 6..10 Frames bei 1..3
//                                        Wuenschen — VERSCHIEDENE Nummern immer 6.
//   Betriebs-Zeiten (IDLE_RETRY_MS 8 s,  12 von 12 Laeufen: genau 6 Frames, EIN
//                    SERVE_COOLDOWN 2 s) Wunsch, kein einziges Doppel.
//
// Der Grund steht im Wecker selbst: er schlaegt nur an, wenn `idleRetryMs` lang
// GAR nichts ankam (`armRetry` stellt sich neu, solange `lastChunkAt` frisch
// ist). 60 ms sind kuerzer als eine Runde Versiegeln+Oeffnen auf einer
// belasteten Maschine; 8 s heissen im Betrieb, dass die Leitung tot ist — dann
// ist Nachfragen die Rettung und nicht Verschwendung, und die Doppel enden am
// Schwanz, weil der Empfaenger `idx < nextIdx` wegwirft
// (`appendIncomingChunk`). Also war weder am Code noch an der Zusicherung noch
// etwas zu tun. Dass die Aufstellung den Effekt ueberhaupt zeigen KANN, belegt
// dieselbe Messung mit 60 ms: dort schlug der Wecker in 15 von 24 Laeufen an
// (mehr als ein Wunsch) und kostete in 7 davon wirklich Doppel (mehr als 6
// Frames). Mit 8 s war es 0 von 12 in beidem — und zwar schon beim ERSTEN
// Durchgang der Datei, nicht erst bei der Wiederaufnahme.
//
// UND DIE BAUFORM WURDE ABGEZAEHLT, statt dem Rot zu folgen. Eine Frame-ZAHL
// auf Gleichheit steht noch an zwei weiteren Stellen dieser Datei; beide
// gemessen, 24 Laeufe unter derselben Last:
//   * Pruefung 1, `chunkFrames.length === TOTAL` — 24 von 24 mal genau 406,
//     obwohl der Wecker in ALLEN 24 Laeufen einmal anschlug. Die Nachfrage
//     faellt in die laufende Auslieferung und wird uebergangen (`serving`), und
//     bei 406 Stuecken laeuft die die ganze Zeit. Anders als bei der
//     Wiederaufnahme, wo die 6 Stuecke durch sind, bevor der Empfaenger sie
//     verarbeitet hat.
//   * Pruefung 11, `… .length < TOTAL` — 24 von 24 mal 400 von 406.
// Beide sind seitdem trotzdem umgestellt (1502, siehe unten): gruen hiess
// dort nur, dass der Scheduler bisher mitgespielt hat.
//
// DURCHGESEHEN, Stand 1502 — alle Pruefungen, die etwas auf der Leitung zaehlen
// oder an ihrer Reihenfolge ablesen, nicht nur die rot gewordenen. Die Frage je
// Zeile: haengt das Ergebnis am Code oder daran, wer gerade dran ist?
//   * Pruefung 1 und 4 zaehlten nach 1558d/1502a nur noch VERSCHIEDENE Nummern
//     — damit sah keine Pruefung mehr, wenn die Gegenseite jedes Stueck
//     doppelt schickt (gemessen: der Mutant fiel nur noch zufaellig an Pruefung
//     11 auf). Neu: `unverlangteDurchgaenge` — jeder Durchgang beginnt an einem
//     gesendeten `fromIdx`, und es gibt nicht mehr Durchgaenge als Wuensche.
//     Ein Wecker-Doppel steht damit auf der Leitung gedeckt, ein unverlangtes
//     nicht.
//   * Pruefung 6 las „nacheinander" am LETZTEN Frame der ersten Datei ab und
//     „nicht verschraenkt" am letzten Stueck ueberhaupt. Ein Wecker-Nachzuegler
//     der ersten macht die eine rot und die andere leer. Jetzt gegen den
//     Moment, in dem die erste fertig war (`onComplete`).
//   * Pruefung 5 zaehlte ALLE Frames statt der Antworten auf den Wunsch.
//   * Pruefung 11 zaehlte, wie viele Frames die Gegenseite vor dem Anhalten
//     schon geschickt hatte — das bestimmt der Scheduler. Jetzt: was der
//     Empfaenger abgelegt hat (mehr als 0, weniger als die Datei).
//   * Und die Leitung wird zwischen zwei Laeufen erst geleert, wenn die
//     Gegenseite nichts mehr ausliefert (`neueLeitung`). Ohne das landete ein
//     Wecker-Durchgang des gerissenen Laufs in der Leitung der Wiederaufnahme
//     — gemessen, bevor es drin war: 2 von 6 Laeufen rot an der neuen
//     Doppel-Pruefung der Wiederaufnahme, und zwar unter Mutanten, die die
//     Wiederaufnahme gar nicht beruehren.
// Alle uebrigen Zeilen pruefen Speicher-Staende nach einem `await`, keine
// Leitung; dort entscheidet der Code allein.
// Gemessen: 20 von 20 Laeufen gruen unter Last (24 Dauerlaeufer auf 16
// Kernen, load average bis ~30), 5 von 5 ohne. Der Wecker schlug dabei in
// allen 20 belasteten Laeufen an (Pruefung 1: bis zu 4 Wuensche) — gezaehlt
// wird, was er nicht veraendert. Gegenprobe, je Mutant im Baum belegt, je 3 von 3
// rot und jeweils nur an den eigenen Zeilen: jedes Stueck doppelt senden ->
// die drei Doppel-Pruefungen; Warteschlange aus -> Pruefung 6; Abdruck-
// Vergleich beim Ausliefern aus -> Pruefung 5; Anhalten an der Teil-Grenze aus
// -> Pruefung 11.
//
// Lauf:  npx tsx tests/space-chat-large-file.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz ──────────────────────────────────────────────────────────
const lsRows = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsRows.has(k) ? lsRows.get(k) : null),
  setItem: (k, v) => { lsRows.set(k, String(v)); },
  removeItem: (k) => { lsRows.delete(k); },
  key: (i) => [...lsRows.keys()][i] ?? null,
  get length() { return lsRows.size; },
};
globalThis.window = {
  location: { protocol: 'https:', host: 'localhost' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
globalThis.URL.createObjectURL ??= () => 'blob:test';
globalThis.URL.revokeObjectURL ??= () => {};

// Speicher-Schätzung des Browsers. Prüfung 11 braucht sie: „passt gar nicht"
// misst gegen das gesetzte Limit UND gegen den Platz, den der Browser der App
// überhaupt gibt. Steuerbar über `fakeQuota`.
let fakeUsage = 0;
let fakeQuota = null;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { storage: { estimate: async () => ({ usage: fakeUsage, quota: fakeQuota ?? undefined }) } },
});

// Eigenbau-IndexedDB. Anders als im Nachbar-Test brauchen wir hier ECHTE,
// getrennte Stores mit zusammengesetzten Schlüsseln und Bereichs-Cursorn — der
// Stück-Speicher legt seine Teile unter `[tid, teil]` ab und liest sie per
// Cursor zurück. Bewusst kein fake-indexeddb: eine Fremd-Abhängigkeit braucht
// Aras' Freigabe und lohnt dafür nicht (gleiche Linie wie in
// `chat-file-transfer.smoke.mjs`, von dort übernommen).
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
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };

const stores = new Map(); // "db/store" → { keyPath, rows: Map }

function keyOf(keyPath, value) {
  return Array.isArray(keyPath) ? keyPath.map((p) => value[p]) : value[keyPath];
}

function makeStore(dbName, name, keyPath) {
  const full = `${dbName}/${name}`;
  if (!stores.has(full)) stores.set(full, { keyPath, rows: new Map() });
  const st = stores.get(full);
  if (keyPath !== undefined) st.keyPath = keyPath;
  const sorted = () => [...st.rows.values()].sort((x, y) => cmpKey(x.key, y.key));
  const inRange = (k, range) => !range || (cmpKey(k, range.lower) >= 0 && cmpKey(k, range.upper) <= 0);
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
  const index = () => ({ openCursor: (r) => cursorOver(r, true), openKeyCursor: (r) => cursorOver(r, false) });
  return {
    put: (value) => { const k = keyOf(st.keyPath, value); st.rows.set(JSON.stringify(k), { key: k, value }); return {}; },
    get: (k) => { const req = {}; queueMicrotask(() => { req.result = st.rows.get(JSON.stringify(k))?.value; req.onsuccess?.(); }); return req; },
    getKey: (k) => { const req = {}; queueMicrotask(() => { req.result = st.rows.has(JSON.stringify(k)) ? k : undefined; req.onsuccess?.(); }); return req; },
    delete: (k) => { st.rows.delete(JSON.stringify(k)); return {}; },
    openCursor: (r) => cursorOver(r, true),
    openKeyCursor: (r) => cursorOver(r, false),
    indexNames: { contains: () => true },
    createIndex: () => {},
    index,
  };
}

/** Wie viele Medien liegen im Speicher? (Trennt „neu abgelegt" von „war schon da".) */
const mediaRowCount = () => stores.get('aregoland-chat-media/media')?.rows.size ?? 0;

globalThis.indexedDB = {
  open: (dbName) => {
    const req = {};
    queueMicrotask(() => {
      const created = new Set();
      req.result = {
        objectStoreNames: { contains: (n) => created.has(n) || stores.has(`${dbName}/${n}`) },
        createObjectStore: (n, opts) => { created.add(n); return makeStore(dbName, n, opts?.keyPath); },
        transaction: (names) => {
          const tx = { objectStore: (n) => makeStore(dbName, n, stores.get(`${dbName}/${n}`)?.keyPath) };
          // Erst nach den Mikro-Aufgaben der Operationen abschließen.
          queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.())));
          return tx;
        },
        onversionchange: null,
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

const { saveOwnSenderKey, saveReceivedSenderKey } = await import('../src/app/lib/sender-keys.ts');
const { generateSenderKeyBase64, deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const {
  saveSpaceChatMessage, loadSpaceChatMessages, signSpaceChatMessage,
} = await import('../src/app/lib/space-chats.ts');
const { getChatMediaBlob } = await import('../src/app/lib/chat-media.ts');
const {
  fileFingerprint, WIRE_CHUNK_RAW, PART_CHUNKS, chunkCountForSize, __resetLiveTransfers,
  sweepStaleIncoming, beginIncoming, appendIncomingChunk, evictColdestIncomingParts,
  incomingStoredBytes,
} = await import('../src/app/lib/file-chunk-store.ts');
const {
  SpaceFileTransport, acceptFileWant, acceptFileChunk, fileTransferId,
  shouldAutoRequest, rememberFileConsent, hasFileConsent, storedBytesFor,
  collectWantedFileTransfers,
} = await import('../src/app/lib/space-chat-files.ts');
const {
  AUTO_FETCH_DEFAULT_BYTES, AUTO_FETCH_UNLIMITED, AUTO_FETCH_NONE,
  loadAutoFetchLimit, saveAutoFetchLimit, mayAutoFetch,
} = await import('../src/app/lib/auto-fetch-limit.ts');
const { saveStorageLimit, storageFitBlocker } = await import('../src/app/lib/storage-limit.ts');
const { refreshStorageEstimate } = await import('../src/app/lib/storage-persist.ts');

// ── Aufbau: ein Kanal, zwei Geräte, eine Datei über mehrere Teile ───────────
const CHANNEL = 'chan-gross';
const OWNER = 'device-alice';   // hat die Datei und liefert aus
const PEER = 'device-bob';      // will sie haben

// Groß genug, dass sie über die Teil-Grenze läuft — nur dann prüft der Test die
// Wiederaufnahme wirklich (ein Teil = PART_CHUNKS Stücke ≈ 4 MB).
const SIZE = PART_CHUNKS * WIRE_CHUNK_RAW + WIRE_CHUNK_RAW * 5 + 77;
const raw = new Uint8Array(SIZE);
for (let i = 0; i < SIZE; i++) raw[i] = (i * 131 + (i >> 8)) & 0xff;
const fileBlob = new Blob([raw], { type: 'video/mp4' });
const FILE_HASH = await fileFingerprint(fileBlob);
const TOTAL = chunkCountForSize(SIZE);

// Beide Seiten kennen den Sender-Key des Ausliefernden — so ist jedes Stück
// versiegelt und der Relay sieht Chiffrat.
const ownerKey = generateSenderKeyBase64();
saveOwnSenderKey({ channelId: CHANNEL, keyBase64: ownerKey, generatedAt: '2026-08-11T09:00:00.000Z' });
saveReceivedSenderKey({ senderDeviceId: OWNER, channelId: CHANNEL, keyBase64: ownerKey, receivedAt: '2026-08-11T09:01:00.000Z' });

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
const AUTHOR = await deriveDeviceIdFromJwk(publicKeyJwk);

const signed = await signSpaceChatMessage({
  id: 'gross-1', channelId: CHANNEL, authorId: AUTHOR, authorName: 'Alice',
  text: '', timestamp: '2026-08-11T09:02:00.000Z', type: 'file',
  fileName: 'urlaub.mp4', fileMime: 'video/mp4',
  fileHash: FILE_HASH, fileSize: SIZE,
  fileBlob,
}, { keyType: 'jwk', privateKeyJwk }, publicKeyJwk);
await saveSpaceChatMessage(CHANNEL, signed);
const stored = loadSpaceChatMessages(CHANNEL)[0];
ok('der Ausliefernde hat die Bytes im Medien-Speicher (roh, nicht als Zeichenkette)', !!stored.mediaId && !stored.fileData);
ok('… und die Nachricht trägt Abdruck und Größe', stored.fileHash === FILE_HASH && stored.fileSize === SIZE);

// ── Die Leitung: ein blinder Bote zwischen zwei Seiten ─────────────────────
// Genau wie der echte Relay — er reicht Frames durch und versteht nichts davon.
// Die beiden Enden sind zwei `SpaceFileTransport`, einer je Gerät.
let wire = [];        // alles, was über die Leitung ging (für die Klartext-Probe)
let tamper = null;    // optional: Frames unterwegs verbiegen
let dropFrom = null;  // optional: ab diesem Stück abreißen lassen
const laufendeAuslieferungen = new Set();

/**
 * Neue, leere Leitung — aber erst, wenn die Gegenseite mit allem durch ist,
 * was sie noch ausliefert. Ein Wecker-Durchgang aus dem Lauf davor kann den
 * Empfänger überdauern; ohne das Warten landeten seine Frames in der Leitung
 * des nächsten Laufs, ohne dass dort ein Wunsch dazu steht. Gewartet wird auf
 * die Auslieferung selbst, nicht auf eine Uhr.
 */
async function neueLeitung() {
  while (laufendeAuslieferungen.size > 0) await Promise.all([...laufendeAuslieferungen]);
  wire = [];
}

function makeLink() {
  let owner = null;
  let peer = null;
  const deliver = (from, frame) => {
    wire.push(frame);
    const f = tamper ? tamper(frame) : frame;
    if (!f) return true;
    if (f.type === 'space-chat-file-want') {
      const want = acceptFileWant(f, CHANNEL);
      if (want && from !== 'owner' && owner) {
        const auslieferung = owner.handleWant(want);
        laufendeAuslieferungen.add(auslieferung);
        void auslieferung.finally(() => laufendeAuslieferungen.delete(auslieferung));
      }
      return true;
    }
    if (f.type === 'space-chat-file-chunk') {
      if (dropFrom !== null && f.idx >= dropFrom) return true; // Leitung reißt
      const chunk = acceptFileChunk(f, CHANNEL, PEER);
      if (chunk && from !== 'peer') void peer?.handleChunk(chunk);
      return true;
    }
    return true;
  };
  return {
    setOwner: (t) => { owner = t; },
    setPeer: (t) => { peer = t; },
    ownerSend: (frame) => deliver('owner', frame),
    peerSend: (frame) => deliver('peer', frame),
  };
}

const link = makeLink();

/**
 * Stücke, die kein Wunsch verlangt hat. Die Gegenseite liefert nur auf einen
 * Wunsch hin aus, und jede Auslieferung ist EIN Durchgang: lückenlos
 * aufsteigend ab dem `fromIdx` dieses Wunsches. Also zerfallen die Stück-Frames
 * einer Datei in Durchgänge, von denen jeder an einem vorher gesendeten
 * `fromIdx` beginnt, und es gibt nicht mehr Durchgänge als Wünsche.
 *
 * Das ist die Zusicherung „nichts läuft doppelt" in der Form, die der
 * Nachfrage-Wecker NICHT verändert: schlägt er an, steht sein Wunsch auf der
 * Leitung und deckt den zweiten Durchgang. Ein Stück, das zweimal kommt, ohne
 * dass jemand danach gefragt hat, beginnt dagegen einen Durchgang an einer
 * Stelle, an der kein Wunsch stand — das fällt auf, egal wie der Scheduler
 * gerade steht. Liefert die Anzahl der Durchgänge ohne passenden Wunsch.
 */
function unverlangteDurchgaenge(frames, msgId) {
  let unverlangt = 0;
  let durchgaenge = 0;
  let prev = null;
  const gewuenscht = [];
  for (const f of frames) {
    if (f.msgId !== msgId) continue;
    if (f.type === 'space-chat-file-want') { gewuenscht.push(f.fromIdx); continue; }
    if (f.type !== 'space-chat-file-chunk') continue;
    if (prev === null || f.idx !== prev + 1) {
      durchgaenge++;
      if (!gewuenscht.includes(f.idx)) unverlangt++;
    }
    prev = f.idx;
  }
  return unverlangt + Math.max(0, durchgaenge - gewuenscht.length);
}
// Kleine Zeiten: der Test prüft das VERHALTEN (Nachfragen, Aufgeben, Sperrzeit),
// nicht die Sekunden. Mit den Betriebs-Werten liefe er über eine Minute.
const TIMING = { idleRetryMs: 60, maxRetries: 3, serveCooldownMs: 20 };
const ownerSide = new SpaceFileTransport({
  channelId: CHANNEL, myDeviceId: OWNER, send: link.ownerSend,
  seal: { channelId: CHANNEL }, timing: TIMING,
});
link.setOwner(ownerSide);

/** Wartet, bis der Empfänger fertig ist (oder aufgibt). */
function runPeer(onDone) {
  return new Promise((resolve) => {
    const peerSide = new SpaceFileTransport({
      channelId: CHANNEL, myDeviceId: PEER, send: link.peerSend,
      seal: { channelId: CHANNEL }, timing: TIMING,
      onComplete: (msgId) => resolve({ ok: true, msgId }),
      onFailed: (msgId) => resolve({ ok: false, msgId }),
    });
    link.setPeer(peerSide);
    onDone(peerSide);
  });
}

// ── 1) Der volle Weg ───────────────────────────────────────────────────────
// Der Empfänger hat die Nachricht im Verlauf (Live oder Backfill), aber keine
// Bytes — `request` stößt den Stück-Verkehr an.
//
// Test-Aufbau: beide Seiten teilen sich hier EINEN Speicher (ein Prozess). Der
// Empfang ist trotzdem eindeutig nachweisbar — er legt ein NEUES Medium an und
// hängt dessen Verweis an die Nachricht. Steht danach ein anderer Verweis als
// vorher, sind die Bytes wirklich über die Leitung gekommen.
const peerMsg = { ...stored };
delete peerMsg.mediaId;
const mediaBefore = mediaRowCount();
const result = await runPeer((peer) => { void peer.request(peerMsg); });
ok('der Empfänger bekommt die Datei vollständig', result.ok === true);

const afterMsg = loadSpaceChatMessages(CHANNEL).find((m) => m.id === 'gross-1');
ok('… er hat ein eigenes Medium angelegt (die Bytes kamen wirklich an)', mediaRowCount() === mediaBefore + 1);
ok('… und die Nachricht zeigt jetzt darauf', !!afterMsg?.mediaId && afterMsg.mediaId !== stored.mediaId);
const gotBlob = await getChatMediaBlob(afterMsg.mediaId);
ok('… die Bytes liegen roh im Medien-Speicher', !!gotBlob && gotBlob.size === SIZE);
ok('… und sie sind Byte für Byte dieselben', (await fileFingerprint(gotBlob)) === FILE_HASH);

const chunkFrames = wire.filter((f) => f.type === 'space-chat-file-chunk');
ok(`… es lief gestückelt, mit ${new Set(chunkFrames.map(f=>f.idx)).size} verschiedenen Teilnummern statt einem Paket`, new Set(chunkFrames.map(f=>f.idx)).size === TOTAL);
// Die Menge allein sieht Doppel nicht — die Frame-ZAHL sah sie, hing aber am
// Wecker. Doppel sind erlaubt, wenn ein Wunsch sie verlangt hat, sonst nicht.
const unverlangt1 = unverlangteDurchgaenge(wire, 'gross-1');
ok(`… und kein Stück kam öfter, als es gewünscht war (${chunkFrames.length} Frames auf ${wire.filter((f) => f.type === 'space-chat-file-want').length} Wünsche, ${unverlangt1} Durchgänge ohne Wunsch)`, unverlangt1 === 0);

// ── 2) Nichts im Klartext ──────────────────────────────────────────────────
// Ein Muster aus der Datei darf in KEINEM Frame auftauchen.
const marker = Buffer.from(raw.slice(1000, 1064)).toString('base64');
const wireText = JSON.stringify(wire);
ok('kein Stück-Frame trägt lesbare Bytes (der Relay sieht Chiffrat)', !wireText.includes(marker));
// The probe above cuts at file offset 1000, which is not a multiple of 3 from
// any chunk start — so its base64 never occurs inside a chunk's base64, and a
// frame carrying the plain chunk next to the ciphertext (`...sealed` with an
// extra `data`) passed it (1352h). The aligned case: each chunk frame is
// checked against the start of its OWN chunk, read the way the sender reads it
// (`readChunkBase64`), so every phase of the encoding is covered.
const { readChunkBase64 } = await import('../src/app/lib/file-chunk-store.ts');
const alignedMarker = Buffer.from(raw.slice(3 * WIRE_CHUNK_RAW, 3 * WIRE_CHUNK_RAW + 48)).toString('base64');
ok('counter-probe: the aligned marker is inside the plain base64 of its chunk (the probe can see plaintext)',
  (await readChunkBase64(fileBlob, 3)).includes(alignedMarker));
ok('no chunk frame carries the aligned plaintext marker', !wireText.includes(alignedMarker));
let plainFrames = 0;
for (const f of chunkFrames) {
  const head = (await readChunkBase64(fileBlob, f.idx)).slice(0, 64);
  if (JSON.stringify(f).includes(head)) plainFrames++;
}
ok(`no chunk frame carries the base64 of its own chunk (${plainFrames} of ${chunkFrames.length} do)`, plainFrames === 0);
ok('… und jedes Stück ist versiegelt', chunkFrames.every((f) => !!f.enc?.ct && !!f.enc?.iv));
ok('… der Dateiname steht in keinem Stück-Frame', !chunkFrames.some((f) => JSON.stringify(f).includes('urlaub.mp4')));

// ── 3) Manipulierte Bytes fliegen raus ─────────────────────────────────────
// Der Ausliefernde tauscht ein Stück gegen eigenes, gültig versiegeltes. Genau
// das ist der Angriff, den „jedes Mitglied darf ausliefern" möglich macht — und
// den der signatur-gedeckte Abdruck abfängt.
__resetLiveTransfers();
lsRows.delete('aregoland_space_chats');
await saveSpaceChatMessage(CHANNEL, { ...signed, fileBlob });
const storedAgain = loadSpaceChatMessages(CHANNEL)[0];
const badMsg = { ...storedAgain };
delete badMsg.mediaId;
await neueLeitung();
const { sealChunk } = await import('../src/app/lib/space-chat-files.ts');
const fakeSealed = await sealChunk(Buffer.from(new Uint8Array(WIRE_CHUNK_RAW).fill(9)).toString('base64'), { channelId: CHANNEL });
tamper = (frame) => {
  if (frame.type === 'space-chat-file-chunk' && frame.idx === 2) {
    return { ...frame, enc: fakeSealed.enc };
  }
  return frame;
};
const mediaBeforeBad = mediaRowCount();
const bad = await runPeer((peer) => { void peer.request(badMsg); });
tamper = null;
ok('vertauschte Bytes kommen NICHT durch (der Abdruck passt nicht)', bad.ok === false);
ok('… es wird nichts abgelegt', mediaRowCount() === mediaBeforeBad);
const afterBad = loadSpaceChatMessages(CHANNEL).find((m) => m.id === 'gross-1');
ok('… und die Nachricht zeigt weiter auf das, was vorher da war', afterBad?.mediaId === storedAgain.mediaId);

// ── 4) Wiederaufnahme ──────────────────────────────────────────────────────
// Die Leitung reißt nach dem ersten vollen Teil. Der nächste Anlauf darf nicht
// wieder bei 0 anfangen — genau das ist der torrent-artige Teil.
__resetLiveTransfers();
await neueLeitung();
dropFrom = PART_CHUNKS + 2;
const torn = await runPeer((peer) => { void peer.request(badMsg); });
dropFrom = null;
ok('eine gerissene Übertragung endet ohne Ergebnis (nichts Halbes)', torn.ok === false);

__resetLiveTransfers();
await neueLeitung();
const resumed = await runPeer((peer) => { void peer.request(badMsg); });
ok('der nächste Anlauf bringt die Datei zu Ende', resumed.ok === true);
const wants = wire.filter((f) => f.type === 'space-chat-file-want');
ok(`… und er fängt nicht bei 0 an, sondern beim letzten abgelegten Teil (${wants[0]?.fromIdx})`, (wants[0]?.fromIdx ?? 0) === PART_CHUNKS);
// Gezählt werden VERSCHIEDENE Stück-Nummern, nicht Frames — und das ist kein
// Aufweichen, sondern die schärfere Frage.
//
// Vorher stand hier die Frame-Zahl auf Gleichheit. Die hängt am Nachfrage-
// Wecker: kommt 60 ms lang kein Stück (`TIMING.idleRetryMs`), fragt der
// Empfänger erneut, und die Gegenseite schickt ab `fromIdx` noch einmal. Das
// ist richtiges Verhalten — nur zählt es Frames dazu, die niemand steuert.
// Unter Last ist das kein Randfall: GEMESSEN 6 von 20 Läufen rot, an heilem
// Code, und weil die Prüfung in Phase 1 sitzt, riss sie den ganzen Gate-Lauf
// mit und hielt den Deploy für alle auf.
//
// Die MENGE der Nummern hängt am Wecker dagegen nicht: der Anlauf ist fertig
// (die Zeile darüber), der Empfänger hatte 0..PART_CHUNKS-1 schon abgelegt,
// also muss jedes fehlende Stück in DIESEM Lauf genau einmal über die Leitung
// gekommen sein — eine Wiederholung schickt dieselben Nummern noch einmal.
// Zusätzlich festgenagelt: keine Nummer UNTERHALB der Teil-Grenze. Das ist die
// eigentliche Zusicherung („fängt nicht bei 0 an"), und die Frame-Zahl hat sie
// nur mitgemessen.
const teileAufDerLeitung = new Set(
  wire.filter((f) => f.type === 'space-chat-file-chunk').map((f) => f.idx),
);
const zuFrueheTeile = [...teileAufDerLeitung].filter((idx) => idx < PART_CHUNKS);
ok(`… es wurden also weniger unterschiedliche Stücke übertragen als beim ersten Mal (${teileAufDerLeitung.size} verschiedene, erwartet ${TOTAL - PART_CHUNKS} von ${TOTAL}; davon ${zuFrueheTeile.length} unterhalb von ${PART_CHUNKS})`,
  teileAufDerLeitung.size === TOTAL - PART_CHUNKS && zuFrueheTeile.length === 0);
const unverlangt4 = unverlangteDurchgaenge(wire, 'gross-1');
ok(`… und kein Stück kam öfter, als es gewünscht war (${wire.filter((f) => f.type === 'space-chat-file-chunk').length} Frames auf ${wants.length} Wünsche, ${unverlangt4} Durchgänge ohne Wunsch)`, unverlangt4 === 0);

// ── 5) Nur auf Anfrage, und nur was da ist ─────────────────────────────────
await neueLeitung();
await ownerSide.handleWant({
  type: 'space-chat-file-want', channelId: CHANNEL,
  msgId: 'gibt-es-nicht', fileHash: FILE_HASH, fromIdx: 0, requesterId: PEER,
});
// Gezählt wird, was auf DIESEN Wunsch antwortet — nicht jeder Frame auf der
// Leitung. Ein Nachzügler-Durchgang aus Prüfung 4 (Wecker) hätte sonst hier
// als Antwort gegolten.
ok('ein Wunsch nach einer unbekannten Nachricht bleibt unbeantwortet', !wire.some((f) => f.msgId === 'gibt-es-nicht'));
await ownerSide.handleWant({
  type: 'space-chat-file-want', channelId: CHANNEL,
  msgId: 'gross-1', fileHash: 'a'.repeat(64), fromIdx: 0, requesterId: 'device-carl',
});
ok('ein Wunsch mit falschem Abdruck bleibt unbeantwortet', !wire.some((f) => f.targetId === 'device-carl'));
ok('die Übertragungs-Kennung trägt den Kanal (dieselbe Nachrichten-Id in zwei Kanälen kollidiert nie)',
  fileTransferId('a', 'm') !== fileTransferId('b', 'm'));

// ── 6) Zwei Dateien auf einmal: nacheinander, nicht durcheinander ──────────
// Die Gegenseite liefert immer nur EINE Datei auf einmal aus. Würden zwei
// Anforderungen gleichzeitig laufen, liefe die zweite ins Leere und gäbe nach
// ein paar Versuchen auf — beim Kanal-Öffnen (wo alle angefangenen Dateien auf
// einmal angefordert werden) wäre das der Normalfall.
__resetLiveTransfers();
const raw2 = new Uint8Array(WIRE_CHUNK_RAW * 3 + 11);
for (let i = 0; i < raw2.length; i++) raw2[i] = (i * 7) & 0xff;
const blob2 = new Blob([raw2], { type: 'application/pdf' });
const HASH2 = await fileFingerprint(blob2);
const signed2 = await signSpaceChatMessage({
  id: 'gross-2', channelId: CHANNEL, authorId: AUTHOR, authorName: 'Alice',
  text: '', timestamp: '2026-08-11T09:05:00.000Z', type: 'file',
  fileName: 'plan.pdf', fileMime: 'application/pdf',
  fileHash: HASH2, fileSize: raw2.length,
  fileBlob: blob2,
}, { keyType: 'jwk', privateKeyJwk }, publicKeyJwk);
await saveSpaceChatMessage(CHANNEL, signed2);
const stored2 = loadSpaceChatMessages(CHANNEL).find((m) => m.id === 'gross-2');

// Beide Nachrichten ohne Bytes — so sieht es beim Kanal-Öffnen aus.
const pending1 = { ...loadSpaceChatMessages(CHANNEL).find((m) => m.id === 'gross-1') };
delete pending1.mediaId;
const pending2 = { ...stored2 };
delete pending2.mediaId;

await neueLeitung();
const fertigBei = {}; // Leitungs-Stand im Moment, in dem eine Datei fertig war
const bothDone = await new Promise((resolve) => {
  const seen = [];
  const peerSide = new SpaceFileTransport({
    channelId: CHANNEL, myDeviceId: PEER, send: link.peerSend,
    seal: { channelId: CHANNEL }, timing: TIMING,
    onComplete: (id) => { fertigBei[id] = wire.length; seen.push(id); if (seen.length === 2) resolve(seen); },
    onFailed: (id) => { seen.push(`FEHLER:${id}`); if (seen.length === 2) resolve(seen); },
  });
  link.setPeer(peerSide);
  void peerSide.request(pending1);
  void peerSide.request(pending2);
});
ok('zwei gleichzeitig angeforderte Dateien kommen beide an', bothDone.length === 2 && !bothDone.some((x) => String(x).startsWith('FEHLER')));
// Und zwar OHNE Leerlauf. Ohne Warteschlange gehen beide Wünsche gleichzeitig
// raus, der zweite läuft ins Leere (die Gegenseite liefert nur eine Datei auf
// einmal aus und bremst denselben Fragenden zusätzlich mit einer Sperrzeit) —
// die zweite Datei käme erst nach einem Nachfrage-Wecker, also acht Sekunden
// später.
// Gemessen wird die REIHENFOLGE, nicht die Zahl der Wunsch-Frames.
//
// Vorher stand hier `wants2.length === 2`. Diese Zahl misst zwei Dinge auf
// einmal: dass es eine Warteschlange gibt UND dass kein Nachfrage-Wecker
// dazwischenkam. Das zweite steuert niemand — unter Last fährt der Wecker
// legitim dazwischen und die Zahl wird 3. GEMESSEN 13 von 20 Läufen rot an
// heilem Code, mehr als die Prüfung darüber, und im Befund gar nicht erwähnt.
//
// Die Warteschlange selbst zeigt sich an der Reihenfolge: mit ihr geht der
// Wunsch nach der zweiten Datei erst raus, wenn die erste durch ist. Ohne sie
// gehen beide sofort raus — der Wunsch nach `gross-2` stünde dann VOR den
// Stücken von `gross-1`, und die zweite Datei käme erst nach einem Wecker.
//
// Gemessen wird dabei gegen den Moment, in dem die erste FERTIG war (Stand der
// Leitung in `onComplete`), nicht gegen ihren letzten Frame. Das ist genau die
// Zusage der Warteschlange — und der letzte Frame ist es nicht: ein
// Wecker-Durchgang der Gegenseite kann `gross-1` noch nachschieben, wenn der
// Empfänger schon fertig ist und nach `gross-2` fragt. Dann hätte die alte
// Fassung heilen Code rot gemeldet.
const erstesZwei = wire.findIndex((f) => f.msgId === 'gross-2');
ok(`… und zwar nacheinander: der Wunsch nach der zweiten geht erst raus, wenn die erste durch ist (erste fertig bei Frame ${fertigBei['gross-1']}, erster der zweiten ${erstesZwei})`,
  fertigBei['gross-1'] !== undefined && erstesZwei >= fertigBei['gross-1']);
// Die Stück-Frames der zweiten bilden einen Block, in den keins der ersten
// fällt. Vorher las die Prüfung die Reihenfolge am LETZTEN Stück-Frame ab —
// war das ein Nachzügler der ersten, prüfte sie gar nichts.
const stueckFolge = wire.map((f, i) => [f, i]).filter(([f]) => f.type === 'space-chat-file-chunk');
const zweiBei = stueckFolge.filter(([f]) => f.msgId === 'gross-2').map(([, i]) => i);
const eingeschoben = stueckFolge.filter(([f, i]) => f.msgId === 'gross-1' && i > zweiBei[0] && i < zweiBei[zweiBei.length - 1]).length;
ok(`… und die Stücke sind nicht verschränkt (${zweiBei.length} Stücke der zweiten, ${eingeschoben} der ersten dazwischen)`,
  zweiBei.length > 0 && zweiBei[0] > fertigBei['gross-1'] && eingeschoben === 0);
ok('… und kein Stück kam öfter, als es gewünscht war (beide Dateien)',
  unverlangteDurchgaenge(wire, 'gross-1') === 0 && unverlangteDurchgaenge(wire, 'gross-2') === 0);

// ── 7) Angefangene große Datei: erkennbar und fortgesetzt ─────────────────
__resetLiveTransfers();
lsRows.delete('aregoland_space_file_consent');

// Eine Datei ÜBER der Selbst-Hol-Schwelle. Größe nur behauptet — für die
// Entscheidung „von selbst holen?" zählt das Feld, nicht was auf der Platte liegt.
const hugeMsg = {
  id: 'riesig-1', channelId: CHANNEL, authorId: AUTHOR, authorName: 'Alice',
  text: '', timestamp: '2026-08-11T09:10:00.000Z', type: 'file',
  fileName: 'rohschnitt.mov', fileMime: 'video/quicktime',
  fileHash: 'b'.repeat(64), fileSize: AUTO_FETCH_DEFAULT_BYTES + 1,
};
ok('eine große Datei wird NICHT ungefragt geholt', shouldAutoRequest(CHANNEL, hugeMsg) === false);
ok('… eine kleine dagegen schon', shouldAutoRequest(CHANNEL, { ...hugeMsg, fileSize: 1024 }) === true);

// Der Nutzer tippt „Datei laden" — das Ja wird gemerkt.
rememberFileConsent(CHANNEL, hugeMsg.id);
ok('das Ja des Nutzers ist gemerkt', hasFileConsent(CHANNEL, hugeMsg.id) === true);
ok('… und die Datei wird ab jetzt von selbst weitergeholt (kein zweites Fragen)', shouldAutoRequest(CHANNEL, hugeMsg) === true);
ok('… aber nur diese, nicht jede andere', hasFileConsent(CHANNEL, 'ganz-andere') === false);
ok('… und nicht dieselbe Nachricht in einem anderen Kanal', hasFileConsent('anderer-kanal', hugeMsg.id) === false);

// Das Ja überlebt den App-Neustart: es liegt im localStorage, nicht im Speicher.
// Genau das ist der Fall aus der Aufgabe — 1,9 von 2,0 GB gezogen, App zu.
const consentRaw = lsRows.get('aregoland_space_file_consent');
ok('… es liegt dauerhaft (überlebt den App-Neustart)', typeof consentRaw === 'string' && consentRaw.includes(hugeMsg.id));

// Und der schon erreichte Stand ist ablesbar, OHNE dass etwas laufen muss.
ok('von einer noch gar nicht angefangenen Datei liegt nichts', (await storedBytesFor(CHANNEL, hugeMsg.id, hugeMsg.fileSize)) === 0);
// Eine echt angefangene: die Übertragung aus Prüfung 4 hat Teile abgelegt.
__resetLiveTransfers();
await neueLeitung();
dropFrom = PART_CHUNKS + 2;
const torn2 = await runPeer((peer) => { void peer.request(badMsg); });
dropFrom = null;
ok('eine abgerissene Übertragung hinterlässt Teile', torn2.ok === false);
const partial = await storedBytesFor(CHANNEL, badMsg.id, badMsg.fileSize);
ok(`… und die sind ablesbar, ohne dass etwas läuft (${partial} von ${SIZE} Bytes)`, partial === PART_CHUNKS * WIRE_CHUNK_RAW);
ok('… das ist genau der Punkt, an dem der nächste Anlauf aufsetzt', partial < SIZE && partial > 0);

// Ist die Datei schließlich da, ist das Ja verbraucht — sonst würde sie bei
// jedem Kanal-Öffnen erneut angefordert.
__resetLiveTransfers();
await neueLeitung(); // wie in Prüfung 4: der gerissene Lauf liefert sonst in diesen hinein
rememberFileConsent(CHANNEL, badMsg.id);
const finished = await runPeer((peer) => { void peer.request(badMsg); });
ok('der nächste Anlauf bringt sie zu Ende', finished.ok === true);
ok('… und das Ja ist danach abgeräumt', hasFileConsent(CHANNEL, badMsg.id) === false);

// ── 8) Die Selbst-Hol-Schwelle gehört dem Nutzer ──────────────────────────
// Aras (870h): „Das sollte der Nutzer selber entscheiden ab wann er gefragt
// werden will. Vielleicht auch niemals, so wie bei mir."
//
// Die Schwelle hängt am GERÄT (Schlüssel mit deviceId) — darum braucht dieser
// Block eine Identität im Speicher. Sie wird erst hier gesetzt, damit die
// Prüfungen davor unberührt bleiben.
lsRows.set('aregoland_identity', JSON.stringify({ deviceId: 'device-bob', displayName: 'Bob' }));

const GB = 1024 * 1024 * 1024;
ok('ohne Eintrag gilt die Voreinstellung (64 MB)', loadAutoFetchLimit() === AUTO_FETCH_DEFAULT_BYTES);
ok('… ein Foto darunter kommt von selbst', mayAutoFetch(3 * 1024 * 1024) === true);
ok('… eine 2-GB-Datei nicht', mayAutoFetch(2 * GB) === false);

// „Nie fragen" — Aras' eigener Fall.
saveAutoFetchLimit(AUTO_FETCH_UNLIMITED);
ok('„nie fragen": auch 1 TB kommt von selbst', mayAutoFetch(1024 * GB) === true);
ok('… und es steht dauerhaft (überlebt den App-Neustart)', loadAutoFetchLimit() === AUTO_FETCH_UNLIMITED);
const hugeAuto = { ...hugeMsg, id: 'riesig-2', fileSize: 2 * GB };
ok('… eine 2-GB-Datei wird damit ohne Nachfrage geholt', shouldAutoRequest(CHANNEL, hugeAuto) === true);

// „Immer fragen" — das andere Ende.
saveAutoFetchLimit(AUTO_FETCH_NONE);
ok('„immer fragen": nichts kommt von selbst', mayAutoFetch(1) === false);
ok('… auch kein kleines Foto', shouldAutoRequest(CHANNEL, { ...hugeMsg, id: 'klein-1', fileSize: 1024 }) === false);
ok('… es sei denn, der Nutzer hat es schon angetippt', (rememberFileConsent(CHANNEL, 'klein-1'), shouldAutoRequest(CHANNEL, { ...hugeMsg, id: 'klein-1', fileSize: 1024 })) === true);

// Eine eigene Schwelle.
saveAutoFetchLimit(500 * 1024 * 1024);
ok('eine eigene Schwelle wird übernommen', loadAutoFetchLimit() === 500 * 1024 * 1024);
ok('… darunter kommt es von selbst', mayAutoFetch(499 * 1024 * 1024) === true);
ok('… darüber wird gefragt', mayAutoFetch(501 * 1024 * 1024) === false);

// Die Schwelle hängt am GERÄT: ein anderes Gerät startet bei der Voreinstellung.
lsRows.set('aregoland_identity', JSON.stringify({ deviceId: 'device-anderes', displayName: 'Anderes' }));
ok('ein anderes Gerät hat seine eigene Schwelle (Voreinstellung)', loadAutoFetchLimit() === AUTO_FETCH_DEFAULT_BYTES);
lsRows.set('aregoland_identity', JSON.stringify({ deviceId: 'device-bob', displayName: 'Bob' }));
ok('… und das erste behält seine', loadAutoFetchLimit() === 500 * 1024 * 1024);

// Müll im Speicher fällt auf die Voreinstellung zurück — Wert-Vergleich statt
// Tabellen-Nachschlagen, sonst liefert „__proto__" ein Objekt statt undefined.
for (const junk of ['__proto__', 'constructor', '', 'abc', '-5', '0']) {
  lsRows.set('aregoland.autofetch.limit.v1.device-bob', junk);
  if (loadAutoFetchLimit() !== AUTO_FETCH_DEFAULT_BYTES) { ok(`Müll-Wert "${junk}" fällt NICHT auf die Voreinstellung`, false); break; }
}
ok('unlesbare Werte fallen auf die Voreinstellung (auch „__proto__")', loadAutoFetchLimit() === AUTO_FETCH_DEFAULT_BYTES);

// ── 9) Aufräum-Lauf: nur Aufgegebenes ─────────────────────────────────────
// Aufbau wie beim ECHTEN Empfänger: die Nachricht steht im Verlauf, die Bytes
// fehlen noch, und ein paar Teile liegen schon ab. Die Teile werden direkt in
// den Stück-Speicher gelegt — es geht hier um den Aufräum-Lauf, nicht um die
// Leitung (die hat Prüfung 1–7).
const IN_EIGHT_DAYS = Date.now() + 8 * 24 * 60 * 60 * 1000;
const WAIT_ID = 'wartet-1';
const waitingMsg = await signSpaceChatMessage({
  id: WAIT_ID, channelId: CHANNEL, authorId: AUTHOR, authorName: 'Alice',
  text: '', timestamp: '2026-08-12T09:00:00.000Z', type: 'file',
  fileName: 'grosser-film.mov', fileMime: 'video/quicktime',
  fileHash: FILE_HASH, fileSize: SIZE,
}, { keyType: 'jwk', privateKeyJwk }, publicKeyJwk);
await saveSpaceChatMessage(CHANNEL, waitingMsg);
const waitTid = fileTransferId(CHANNEL, WAIT_ID);

/** Legt EINEN vollständigen Teil ab — wie eine Übertragung, die dort abriss. */
async function layDownParts() {
  __resetLiveTransfers();
  await beginIncoming({ tid: waitTid, fileName: 'grosser-film.mov', fileMime: 'video/quicktime', size: SIZE, totalChunks: TOTAL });
  for (let i = 0; i < PART_CHUNKS; i++) {
    await appendIncomingChunk(waitTid, i, raw.slice(i * WIRE_CHUNK_RAW, (i + 1) * WIRE_CHUNK_RAW));
  }
  __resetLiveTransfers(); // wie nach einem App-Neustart: nichts mehr „live"
}

await layDownParts();
ok('Vorbedingung: die unterbrochene Übertragung hat einen Teil abgelegt', (await storedBytesFor(CHANNEL, WAIT_ID, SIZE)) === PART_CHUNKS * WIRE_CHUNK_RAW);

// Frage 1: Trifft die Wochen-Frist auch Haus-Chat-Teile? — Ja. Der Lauf geht
// über den GANZEN Stück-Speicher, nicht nur über den Direkt-Chat.
await sweepStaleIncoming(IN_EIGHT_DAYS);
ok('die Wochen-Frist trifft auch Haus-Chat-Teile (der Lauf geht über den ganzen Speicher)', (await storedBytesFor(CHANNEL, WAIT_ID, SIZE)) === 0);

// Frage 2: Genau das darf einer noch GEWOLLTEN Datei nicht passieren.
await layDownParts();
const wanted = collectWantedFileTransfers();
ok('eine Datei, deren Nachricht im Verlauf steht und deren Bytes fehlen, gilt als gewollt', wanted.has(waitTid));
await sweepStaleIncoming(IN_EIGHT_DAYS, wanted);
ok('… ihre Teile überleben den Aufräum-Lauf, auch nach acht Tagen', (await storedBytesFor(CHANNEL, WAIT_ID, SIZE)) === PART_CHUNKS * WIRE_CHUNK_RAW);
await sweepStaleIncoming(Date.now() + 400 * 24 * 60 * 60 * 1000, collectWantedFileTransfers());
ok('… und auch nach über einem Jahr, solange sie gewollt bleibt', (await storedBytesFor(CHANNEL, WAIT_ID, SIZE)) === PART_CHUNKS * WIRE_CHUNK_RAW);

// Aufgegeben heißt: es gibt keine Nachricht mehr dazu (aus dem Verlauf gefallen
// oder gelöscht). Ohne sie fehlt der Abdruck, an dem die Teile geprüft würden —
// sie wären ohnehin nicht mehr verwendbar.
const histNow = JSON.parse(lsRows.get('aregoland_space_chats'));
histNow[CHANNEL] = histNow[CHANNEL].filter((m) => m.id !== WAIT_ID);
lsRows.set('aregoland_space_chats', JSON.stringify(histNow));
ok('fällt die Nachricht aus dem Verlauf, gilt die Übertragung als aufgegeben', !collectWantedFileTransfers().has(waitTid));
await sweepStaleIncoming(IN_EIGHT_DAYS, collectWantedFileTransfers());
ok('… und wird weggeräumt (kein Anfang einer Riesen-Datei liegt für immer herum)', (await storedBytesFor(CHANNEL, WAIT_ID, SIZE)) === 0);

// Zweiter Fall von „aufgegeben": die Nachricht steht noch da, aber ihre Bytes
// sind inzwischen auf anderem Weg angekommen (Geräte-Spiegel). Dann ist der
// halbe Rest im Stück-Speicher nur noch Ballast.
histNow[CHANNEL] = [...histNow[CHANNEL], { ...waitingMsg, mediaId: 'schon-da' }];
lsRows.set('aregoland_space_chats', JSON.stringify(histNow));
await layDownParts();
ok('eine Nachricht, deren Bytes schon da sind, gilt NICHT mehr als gewollt', !collectWantedFileTransfers().has(waitTid));
await sweepStaleIncoming(IN_EIGHT_DAYS, collectWantedFileTransfers());
ok('… ihr liegengebliebener Rest wird weggeräumt', (await storedBytesFor(CHANNEL, WAIT_ID, SIZE)) === 0);
histNow[CHANNEL] = histNow[CHANNEL].filter((m) => m.id !== WAIT_ID);
lsRows.set('aregoland_space_chats', JSON.stringify(histNow));

// Und die Frist bleibt eine Frist: frische Teile fasst der Lauf nicht an.
await layDownParts();
await sweepStaleIncoming(Date.now(), new Set());
ok('frische Teile fasst der Lauf nicht an (die Woche ist noch nicht um)', (await storedBytesFor(CHANNEL, WAIT_ID, SIZE)) > 0);

// ── 10) Platznot: von hinten kürzen statt wegwerfen ───────────────────────
// Die Teile zählen gegen das Speicher-Limit (die Belegung kommt aus
// `estimate()`, das den ganzen Speicher der App misst). Seit der Aufräum-Lauf
// gewollte Übertragungen stehen lässt, laufen sie nicht mehr von selbst weg —
// bei Druck müssen sie also weichen. Aber eben nur so viel wie nötig.
const PART_BYTES = PART_CHUNKS * WIRE_CHUNK_RAW;
const DUMMY = new Uint8Array(WIRE_CHUNK_RAW);

/**
 * Legt `parts` VOLLE Teile ab. Die Datei wird dabei so groß angemeldet, wie die
 * Teile zusammen sind — sonst deckelt der abgelesene Stand auf die (kleinere)
 * angemeldete Größe und die Rechnung unten ginge nicht auf.
 */
async function layDown(tid, parts) {
  const size = parts * PART_BYTES;
  const total = parts * PART_CHUNKS;
  __resetLiveTransfers();
  await beginIncoming({ tid, fileName: 'x.bin', fileMime: 'application/octet-stream', size, totalChunks: total });
  for (let i = 0; i < total; i++) await appendIncomingChunk(tid, i, DUMMY);
  __resetLiveTransfers();
  return size;
}

// Sauberer Tisch: die Reste der Prüfungen davor sind ÄLTER und würden sonst als
// erste geräumt — dann bliebe der Prüfling hier unangetastet und die Rechnung
// unten ginge an der Sache vorbei.
__resetLiveTransfers();
await evictColdestIncomingParts(Number.MAX_SAFE_INTEGER);

const bigTid = 'space:chan-platz|viel';
const bigSize = await layDown(bigTid, 3);
ok('Vorbedingung: drei Teile liegen ab', (await incomingStoredBytes(bigTid, bigSize)) === 3 * PART_BYTES);

// Einen Teil freimachen — es darf NICHT die ganze Übertragung kosten.
const freed = await evictColdestIncomingParts(PART_BYTES);
ok(`ein Teil wird freigemacht, nicht mehr (${freed} Bytes)`, freed >= PART_BYTES && freed < 2 * PART_BYTES);
ok('… der Fortschritt davor bleibt stehen (von hinten gekürzt)', (await incomingStoredBytes(bigTid, bigSize)) === 2 * PART_BYTES);

// Kälteste zuerst: die ältere Übertragung weicht vor der jüngeren. Wieder
// sauberer Tisch, sonst ist der Prüfling von eben der kälteste.
__resetLiveTransfers();
await evictColdestIncomingParts(Number.MAX_SAFE_INTEGER);
const altTid = 'space:chan-platz|alt';
const neuTid = 'space:chan-platz|neu';
const altSize = await layDown(altTid, 2);
await new Promise((r) => setTimeout(r, 5)); // damit die Zeitstempel sich unterscheiden
const neuSize = await layDown(neuTid, 2);
await evictColdestIncomingParts(PART_BYTES);
ok('die kälteste Übertragung weicht zuerst', (await incomingStoredBytes(altTid, altSize)) === PART_BYTES);
ok('… die jüngere bleibt unangetastet', (await incomingStoredBytes(neuTid, neuSize)) === 2 * PART_BYTES);

// Nichts zu tun heißt nichts anfassen.
ok('ohne Bedarf wird nichts geräumt', (await evictColdestIncomingParts(0)) === 0);
ok('… und nichts angefasst', (await incomingStoredBytes(neuTid, neuSize)) === 2 * PART_BYTES);

// Eine LAUFENDE Übertragung bleibt tabu — ihr unter den Füßen wegzuräumen risse
// den Anlauf, der gerade läuft.
const liveTid = 'space:chan-platz|laeuft';
const liveSize = await layDown(liveTid, 2);
await beginIncoming({ tid: liveTid, fileName: 'x.bin', fileMime: 'application/octet-stream', size: liveSize, totalChunks: 2 * PART_CHUNKS });
await evictColdestIncomingParts(20 * PART_BYTES);
ok('eine laufende Übertragung wird nicht geräumt', (await incomingStoredBytes(liveTid, liveSize)) === 2 * PART_BYTES);

// ── 11) Was nicht passen kann, wird nicht begonnen ────────────────────────
// Die Identität steht seit Prüfung 8 im Speicher — das Limit hängt am Gerät.
const GB2 = 1024 * 1024 * 1024;

// Ohne Limit und ohne bekannte Zuteilung wird NICHTS behauptet.
saveStorageLimit(null);
fakeQuota = null;
await refreshStorageEstimate();
ok('ohne Limit und ohne bekannte Zuteilung gilt jede Größe als möglich', storageFitBlocker(1024 * GB2) === null);

// Selbst gesetztes Limit: was größer ist, kann nie ankommen.
saveStorageLimit(10 * GB2);
ok('eine Datei über dem gesetzten Limit passt nicht', storageFitBlocker(11 * GB2)?.reason === 'limit');
ok('… und der Grund nennt die Grenze, an der sie scheitert', storageFitBlocker(11 * GB2)?.capacityBytes === 10 * GB2);
ok('eine Datei unter dem Limit gilt als möglich (auch wenn es gerade eng ist)', storageFitBlocker(9 * GB2) === null);
ok('… genau auf der Grenze passt sie noch', storageFitBlocker(10 * GB2) === null);

// Ohne eigenes Limit zählt, was der Browser der App überhaupt gibt.
saveStorageLimit(null);
fakeQuota = 20 * GB2;
await refreshStorageEstimate();
ok('ohne eigenes Limit entscheidet der Platz des Geräts', storageFitBlocker(21 * GB2)?.reason === 'device');
ok('… und darunter geht es', storageFitBlocker(19 * GB2) === null);

// Und jetzt der Weg: eine unmögliche Datei wird gar nicht erst angefangen.
saveStorageLimit(1 * GB2);
fakeQuota = null;
await refreshStorageEstimate();
__resetLiveTransfers();
await evictColdestIncomingParts(Number.MAX_SAFE_INTEGER);
const hugeFile = {
  id: 'zu-gross-1', channelId: CHANNEL, authorId: AUTHOR, authorName: 'Alice',
  text: '', timestamp: '2026-08-12T10:00:00.000Z', type: 'file',
  fileName: 'rohmaterial.mov', fileMime: 'video/quicktime',
  fileHash: 'c'.repeat(64), fileSize: 5 * GB2,
};
const tooBigSeen = [];
const blockedRun = await new Promise((resolve) => {
  const peer = new SpaceFileTransport({
    channelId: CHANNEL, myDeviceId: PEER, send: link.peerSend,
    seal: { channelId: CHANNEL }, timing: TIMING,
    onTooBig: (id, blocker) => { tooBigSeen.push({ id, blocker }); resolve('zu-gross'); },
    onComplete: () => resolve('fertig'),
    onFailed: () => resolve('gescheitert'),
  });
  link.setPeer(peer);
  void peer.request(hugeFile);
});
ok('eine Datei über dem Limit wird gar nicht erst begonnen', blockedRun === 'zu-gross');
ok('… mit Grund und Grenze für die Anzeige', tooBigSeen[0]?.blocker?.reason === 'limit' && tooBigSeen[0]?.blocker?.capacityBytes === GB2);
ok('… und es liegt kein einziges Byte davon herum', (await incomingStoredBytes(fileTransferId(CHANNEL, 'zu-gross-1'), 5 * GB2)) === 0);
ok('… es ging auch kein Wunsch hinaus (kein Mitglied lädt dafür hoch)', !wire.some((f) => f.msgId === 'zu-gross-1'));

// Passt sie, läuft alles wie gehabt — der Riegel ist kein Generalverdacht.
saveStorageLimit(100 * GB2);
__resetLiveTransfers();
const fitsRun = await runPeer((peer) => { void peer.request(badMsg); });
ok('eine Datei, die passt, läuft unverändert durch', fitsRun.ok === true);

// Und der Fall dazwischen: das Limit sinkt MITTEN in der Übertragung unter die
// Dateigröße. Dann ist sie ab sofort unmöglich und muss anhalten, statt weiter
// Platz zu fressen, den der Druck-Lauf hinterher anderen wegnimmt.
saveStorageLimit(100 * GB2);
__resetLiveTransfers();
await evictColdestIncomingParts(Number.MAX_SAFE_INTEGER);
await neueLeitung();
tamper = (frame) => {
  // Kurz vor der ersten Teil-Grenze das Limit unter die Dateigröße drücken.
  if (frame.type === 'space-chat-file-chunk' && frame.idx === PART_CHUNKS - 5) {
    saveStorageLimit(1024); // 1 KB — die Datei ist ein Vielfaches davon
  }
  return frame;
};
const midway = await new Promise((resolve) => {
  const peer = new SpaceFileTransport({
    channelId: CHANNEL, myDeviceId: PEER, send: link.peerSend,
    seal: { channelId: CHANNEL }, timing: TIMING,
    onTooBig: () => resolve('angehalten'),
    onComplete: () => resolve('fertig'),
    onFailed: () => resolve('gescheitert'),
  });
  link.setPeer(peer);
  void peer.request(badMsg);
});
tamper = null;
ok(`sinkt das Limit mitten in der Übertragung unter die Dateigröße, hält sie an (${midway})`, midway === 'angehalten');
// Gemessen beim Empfänger, nicht auf der Leitung: die Gegenseite weiß vom
// Limit nichts und liefert weiter. Wie viele Frames sie bis zum Anhalten schon
// geschickt hat, bestimmt der Scheduler; was abgelegt ist, der Code.
// Mehr als 0, weil eine zu Ende gelaufene Übertragung ihre Teile abräumt —
// sonst ginge „lief doch ganz durch" hier als „angehalten" durch.
const abgelegtBeimHalt = await storedBytesFor(CHANNEL, badMsg.id, badMsg.fileSize);
ok(`… und zwar bevor die ganze Datei durch ist (${abgelegtBeimHalt} von ${SIZE} Bytes abgelegt)`, abgelegtBeimHalt > 0 && abgelegtBeimHalt < SIZE);

// Dasselbe, wenn sich die Stücke an der Grenze überholen: das Entschlüsseln
// endet nicht in Reihenfolge, unter Last kommt das letzte Stück eines Teils
// nach dem ersten des nächsten an. Hier erzwungen statt dem Scheduler
// überlassen — so fiel die Prüfung 2490d nur in parallelen Läufen aus.
saveStorageLimit(100 * GB2);
__resetLiveTransfers();
await evictColdestIncomingParts(Number.MAX_SAFE_INTEGER);
await neueLeitung();
let zurueckgehalten = null;
tamper = (frame) => {
  if (frame.type !== 'space-chat-file-chunk' || frame.__nachgereicht) return frame;
  if (frame.idx === PART_CHUNKS - 5) saveStorageLimit(1024);
  if (frame.idx === PART_CHUNKS - 1) { zurueckgehalten = frame; return null; }
  if (frame.idx === TOTAL - 1 && zurueckgehalten) {
    const spaet = { ...zurueckgehalten, __nachgereicht: true };
    setTimeout(() => link.ownerSend(spaet), 20);
  }
  return frame;
};
const ueberholt = await new Promise((resolve) => {
  const peer = new SpaceFileTransport({
    channelId: CHANNEL, myDeviceId: PEER, send: link.peerSend,
    seal: { channelId: CHANNEL }, timing: TIMING,
    onTooBig: () => resolve('angehalten'),
    onComplete: () => resolve('fertig'),
    onFailed: () => resolve('gescheitert'),
  });
  link.setPeer(peer);
  void peer.request(badMsg);
});
tamper = null;
ok(`überholt ein Stück die Teil-Grenze, hält sie trotzdem an (${ueberholt})`, ueberholt === 'angehalten');
const abgelegtUeberholt = await storedBytesFor(CHANNEL, badMsg.id, badMsg.fileSize);
ok(`… und nicht als fertig abgeräumt: das Angekommene liegt (${abgelegtUeberholt} von ${SIZE} Bytes)`, abgelegtUeberholt > 0);
saveStorageLimit(null);

if (failed > 0) { console.error(`\n${failed} Check(s) FEHLGESCHLAGEN`); process.exit(1); }
console.log('\nAlle Checks bestanden.');
