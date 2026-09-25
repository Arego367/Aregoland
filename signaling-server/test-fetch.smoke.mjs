// Haelt fest, dass `test-fetch.mjs` tut, wofuer es gebaut ist (1566).
//
// ANLASS: `al-id-voucher.smoke.mjs` fiel im Deploy-Gate (Phase 1b) mit
// `TypeError: fetch failed` um und hielt damit den Deploy fuer ALLE auf — faellt
// in Phase 1b etwas um, bricht die Phase ab und der Rest des Gates laeuft gar
// nicht mehr. Ursache war eine liegende keep-alive-Verbindung, die der Server
// nach seinen 5000 ms wegraeumte, waehrend der Test mit `spawnSync` den
// Event-Loop anhielt und seine eigene Uhr darum stand. Mechanik und Messungen
// stehen im Kopf von `test-fetch.mjs`.
//
// WARUM ES DIESEN SMOKE BRAUCHT: Der Schutz drueben ist eine Zeile, die im
// Gutfall nichts sichtbar tut. Genau die Sorte verrottet unbemerkt — jemand haelt
// sie fuer ueberfluessig und baut sie aus, und niemand merkt es, bis das Gate
// wieder umfaellt. Er liegt in `signaling-server/` und haengt damit per Glob in
// Phase 1b, also im selben Deploy-Gate wie der Smoke, den er schuetzt.
//
// ═══ DIE EINE ZAHL, DIE HIER ALLES ENTSCHEIDET: DER SCHADEN IST NICHT ÜBERALL ═══
// GEMESSEN (02.09.2026, Befund 1571) — derselbe Aufbau, zwei Maschinen:
//   * Arbeitsplatz-Maschine, Node 22.22.1  →  12 von 12 Laeufen bricht die
//     Anfrage ohne Helfer (`UND_ERR_SOCKET`, "other side closed").
//   * Bau-Server, Node 24.18.0             →   0 von 27 Laeufen. Ueber JEDE
//     Schraube hinweg, an der es haengen koennte: Blockade 7,4 s / 12 s / 20 s /
//     40 s, Vorlauf 1 / 2 / 4 / 8 / 20 Anfragen, echter `server.js` wie
//     Stellvertreter. Nie.
// Node 24 bringt undici 7 mit, und das reicht eine vom Server gekappte
// Verbindung nicht mehr aus dem Pool heraus. Gegenprobe auf DERSELBEN Maschine,
// die den Verdacht "liegt an der Maschine" ausschliesst: laedt man auf Node 22
// zusaetzlich `undici@7.28.0` (das belegt denselben globalen Verteiler, den das
// eingebaute `fetch` benutzt), faellt es dort ebenfalls auf 0 von 6.
//
// UND GENAU DARAN IST DIESER SMOKE EINMAL GESTORBEN. Seine erste Fassung hat
// hart zugesichert "ohne Helfer bricht die Anfrage" — auf dem Arbeitsplatz wahr,
// auf dem Bau-Server falsch. Ergebnis: das Gate war rot, drei Laeufe in Folge,
// derselbe FAIL an derselben Zeile, und der Deploy stand fuer alle
// (Deploy-Fehler #105). Eine Zusicherung ueber das Verhalten der LAUFZEIT ist
// keine Zusicherung ueber unseren Code — sie wird rot, wenn jemand Node hebt.
//
// WAS DARAUS FOLGT, und wonach dieser Smoke jetzt gebaut ist:
//   * Was ueber UNSEREN Code gilt, wird hart zugesichert (Abschnitt 1 und 2).
//     Das ist der eigentliche Schutz, und er faellt auf jeder Maschine gleich aus.
//   * Ob die LAUFZEIT den Schaden ueberhaupt noch herstellt, wird GEMESSEN und
//     hingeschrieben, nicht behauptet (Abschnitt 3). Nur wo sie ihn herstellt,
//     wird auch zugesichert, dass der Helfer ihn abstellt — anderswo waere das
//     ein Gruen, das nichts belegt, und ein Rot, das nichts meint.
//
// ═══ WIE VERLAESSLICH ER IST — GEZAEHLT, NICHT GESCHAETZT ═══
// GEMESSEN (02.09.2026) am fertigen Stand, gegen den HEILEN Baum:
//   Arbeitsplatz, Node 22.22.1, ruhig    10 von 10 gruen   (Zweig: Schaden echt)
//   Arbeitsplatz, Node 22.22.1, Last 15   3 von  3 gruen   (Zweig: Schaden echt)
//   Bau-Server,   Node 24.18.0, ruhig    10 von 10 gruen   (Zweig: kein Schaden)
//   Bau-Server,   Node 24.18.0, Last      3 von  3 gruen   (Zweig: kein Schaden)
// Falsch rot also in 26 von 26 Laeufen nicht — auf beiden Maschinen, in beiden
// Zweigen, ruhig wie unter Last.
//
// UND FAENGT ER DEN RUECKFALL? GEMESSEN gegen drei Mutanten, jeder vor dem Lesen
// des Ergebnisses als im Baum stehend belegt:
//   * Die eine Zeile in `test-fetch.mjs` ausgebaut → Arbeitsplatz 3 von 3 rot
//     (Abschnitt 1 und 3b), Bau-Server 3 von 3 rot (Abschnitt 1). Also faengt ihn
//     JEDE Maschine, nicht nur die, auf der der Schaden auftritt. Genau dafuer ist
//     Abschnitt 1 die harte Zusicherung.
//   * `server.keepAliveTimeout = 60000` in `server.js` → rot in Abschnitt 2 UND in
//     der Bindung von Abschnitt 3, mit der neuen Zahl im Klartext ("timeout=60").
//   * Den Ohne-Fall versehentlich MIT Helfer gefahren → rot, bevor der Zweig
//     „kein Schaden" ueberhaupt erreichbar waere. Der Aufbau kann sich seine
//     Vorbedingung also nicht selbst bequem legen.
//
// UND ER KANN NICHT FLACKERN, WEIL DER ZWEIG PRO LAUF GEMESSEN WIRD. Eine
// Laufzeit, die den Schaden mal herstellt und mal nicht, waehlt Lauf fuer Lauf
// den passenden Zweig — beide sind gruen, und in beiden haengen die harten
// Zusicherungen. Genau daran ist die erste Fassung gescheitert: sie hatte einen
// der beiden Ausgaenge festgeschrieben.
//
// WO ER LAEUFT: Phase 1b des Deploy-Gates, per Glob (`signaling-server/*.smoke.mjs`)
// — kein Eintrag von Hand noetig, der naechste Umbau kann ihn nicht vergessen.
// Kosten: ~8 s auf dem Bau-Server (eine Blockade), ~18 s auf einem Arbeitsplatz
// (zwei, weil dort der Helfer-Fall dazukommt).
//
// UND DER HELFER BLEIBT TROTZDEM. Das Gate laeuft nicht nur auf dem Bau-Server:
// gefunden wurde 1566 bei einem Gate-Lauf auf einer Arbeitsplatz-Maschine, und
// dort ist der Schaden echt (12 von 12). Ein Schutz, der davon lebt, dass jeder
// die richtige Node-Fassung hat, ist keiner (S12).
//
// ═══ DIE FALLE, IN DIE HIER JEDER LAEUFT — JE EIN EIGENER SERVER JE FALL ═══
// Undici fuehrt seinen Verbindungs-Pool PRO HERKUNFT (Schema+Host+Port). Hat eine
// Herkunft einmal Anfragen mit `Connection: close` gesehen, reicht sie auch
// danach keine Verbindung mehr wieder heraus — GEMESSEN (1566): 5 Anfragen ohne
// Helfer ergeben normal 2 Verbindungen, nach vorherigen Helfer-Anfragen an
// dieselbe Herkunft dagegen 5. Wer also beide Faelle gegen DENSELBEN Server
// laufen laesst, macht seine eigene Gegenprobe kaputt: sie wird gruen, weil gar
// keine Verbindung mehr liegt, die veralten koennte — und sieht dabei aus wie
// „der Schutz wird nicht gebraucht". Genau so lief die erste Fassung dieses
// Smokes: beide Gegenproben gruen, beide wertlos.
// Darum bekommt JEDER Fall seine EIGENE Herkunft. Das ist nicht Sorgfalt beim
// Schreiben, sondern Bauform: keine Reihenfolge kann es mehr kaputtmachen, und
// wer spaeter einen Fall dazwischenschiebt, kann es nicht versehentlich reissen
// (S12 — Schutz wird unmoeglich gemacht, nicht verboten).
//
// ═══ UND DIE ZWEITE FALLE: NUR DIE ERSTE ANFRAGE NACH DER PAUSE ZAEHLT ═══
// Sobald der Event-Loop wieder laeuft, holt Node die waehrend der Blockade
// aufgelaufenen Socket-Ereignisse nach und wirft die toten Verbindungen aus dem
// Pool. Wer also ZWEI Faelle hinter EINE Blockade haengt, prueft nur den ersten:
// der zweite bekommt laengst wieder eine frische Verbindung. GEMESSEN (1566),
// zwei Herkuenfte mit gleich alter liegender Verbindung hinter einer Pause:
// erste Anfrage 5 von 5 rot, zweite 5 von 5 gruen.
// Auch das ist zuerst schiefgegangen: die Zusicherung „mit Helfer haelt sie"
// stand hinter der Gegenprobe und blieb darum selbst dann gruen, als der Schutz
// ganz ausgebaut war — sie hat nie etwas gehalten. Darum hat JEDER Fall jetzt
// seine EIGENE Blockade und steht als ERSTE Anfrage dahinter.

import { spawn, spawnSync } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { fetch as freshFetch } from './test-fetch.mjs';
import { warnPoint } from '../tests/gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const __dirname = dirname(fileURLToPath(import.meta.url));

// Der Server kappt eine liegende Verbindung nach `server.keepAliveTimeout` —
// 5000 ms, Node-Vorgabe, `server.js` aendert sie nicht (Abschnitt 2 nagelt genau
// das fest). Wir halten den Event-Loop deutlich laenger an. Das ist KEINE
// verlaengerte Frist: hier wird nichts hochgesetzt, damit etwas durchgeht — es
// ist die Pause, die den Schaden ueberhaupt erst herstellt, und sie liegt bewusst
// ueber der gemessenen Kante (zwischen 5,6 s und 6 s, Zahlen im Kopf von
// `test-fetch.mjs`). Die Laenge entspricht der laengsten Strecke, die
// `al-id-voucher.smoke.mjs` im Alltag wirklich blockiert (7387 ms vor Zeile 311).
const BLOCK_MS = 7400;
const ANFRAGEN = 5;

// Wie viele Anfragen VOR der Blockade ueber die Herkunft gehen muessen, damit
// ueberhaupt eine Verbindung im Pool liegt, die veralten kann.
//
// Das ist keine gegriffene Zahl. GEMESSEN (02.09.2026, Node 22.22.1, je 3 Laeufe):
//   Vorlauf 1 →  0 von 3 rot      Vorlauf 4 →  3 von 3 rot
//   Vorlauf 2 →  3 von 3 rot      Vorlauf 8 →  3 von 3 rot
// Mit genau EINER vorherigen Anfrage holt sich der Client hinterher eine frische
// Verbindung, der Schaden tritt gar nicht ein — die erste Fassung dieses Smokes
// hatte darum nicht nur auf dem Bau-Server ein Problem, sondern stand auch auf
// dem Arbeitsplatz naeher an der Kante, als ihr anzusehen war. Die gemessene
// Untergrenze ist 2; hier stehen 8, damit die Zahl nicht auf der Kante sitzt.
// Anfragen ueber die Rueckschleife kosten Bruchteile einer Millisekunde.
const VORLAUF = 8;

let fehler = 0;
function assertEq(a, e, label) {
  if (a !== e) { console.error(`  FAIL ${label}: erwartet ${JSON.stringify(e)}, bekommen ${JSON.stringify(a)}`); fehler++; return; }
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}

// Haelt den Event-Loop DIESES Prozesses an — genau das, was `spawnSync` in einem
// Smoke tut, der ein Kommandozeilen-Werkzeug aufruft. `Atomics.wait` statt `sleep`,
// damit es nicht an einem Systemprogramm haengt.
function blockiereEventLoop(ms) {
  spawnSync(process.execPath, ['-e', `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms})`]);
}

/** Wartet auf einen ZUSTAND, nie auf eine Zahl. Gibt zurueck, ob er eingetreten ist. */
async function warteBis(bedingung, msMax) {
  const ende = Date.now() + msMax;
  while (Date.now() < ende) {
    if (bedingung()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return bedingung();
}

// ── 1) Jede Anfrage auf einer frischen Verbindung — serverseitig gezaehlt ─────
// Ohne Zeitmessung und ohne Pause: das ist die Eigenschaft selbst, nicht ihre
// Wirkung. DAS hier ist die harte Zusicherung ueber unseren Code — sie faellt auf
// jeder Maschine und in jeder Node-Fassung gleich aus, und wer die eine Zeile in
// `test-fetch.mjs` ausbaut, macht genau sie rot.
// Zwei Zaehlserver, damit die Gegenprobe eine unberuehrte Herkunft hat (siehe die
// Falle oben). Sie laufen im eigenen Prozess NICHT noetig — hier wird nichts
// blockiert, also stoert der gemeinsame Event-Loop nicht.
console.log('1) Verbindungen werden nicht wiederverwendet');
{
  async function zaehlserver() {
    const port = await smokePort();
    const stand = { verbindungen: 0, kopfzeilen: [] };
    const srv = createServer((req, res) => { stand.kopfzeilen.push(req.headers.connection); res.end('{}'); });
    srv.on('connection', () => { stand.verbindungen++; });
    await new Promise((r) => srv.listen(port, '127.0.0.1', r));
    return { srv, stand, url: `http://127.0.0.1:${port}/x` };
  }
  const mitHelfer = await zaehlserver();
  const ohneHelfer = await zaehlserver();

  for (let i = 0; i < ANFRAGEN; i++) await (await freshFetch(mitHelfer.url)).text();
  assertEq(mitHelfer.stand.verbindungen, ANFRAGEN, `1 ${ANFRAGEN} Anfragen mit Helfer = ${ANFRAGEN} Verbindungen`);
  assertEq(mitHelfer.stand.kopfzeilen.every((c) => c === 'close'), true, '1 an jeder Anfrage steht Connection: close');

  // Gegenprobe auf EIGENER Herkunft: das globale `fetch` legt sie sehr wohl
  // zusammen. Ohne diese Zeile bliebe Abschnitt 1 auch dann gruen, wenn der
  // Zaehler gar nicht zaehlt.
  for (let i = 0; i < ANFRAGEN; i++) await (await globalThis.fetch(ohneHelfer.url)).text();
  warnPoint(ohneHelfer.stand.verbindungen < ANFRAGEN,
    `1 Gegenprobe: ohne Helfer weniger als ${ANFRAGEN} (waren ${ohneHelfer.stand.verbindungen})`);
  warnPoint(ohneHelfer.stand.kopfzeilen.every((c) => c === 'keep-alive'),
    '1 Gegenprobe: dort steht Connection: keep-alive');

  await new Promise((r) => mitHelfer.srv.close(r));
  await new Promise((r) => ohneHelfer.srv.close(r));
}

// ── 2) Die Lage, an der der Helfer haengt — am ECHTEN Server festgenagelt ─────
// Die ganze Begruendung im Kopf von `test-fetch.mjs` steht auf EINER Annahme ueber
// unseren Server: er kappt eine liegende Verbindung nach 5 Sekunden, weil
// `server.js` `server.keepAliveTimeout` bei der Node-Vorgabe laesst. Genau die
// wird hier festgenagelt, und zwar ohne Blockade und ohne Wettrennen: Node
// kuendigt die Frist in jeder Antwort als `Keep-Alive: timeout=<Sekunden>` an.
//
// Das ist die WACHE UEBER DIE LAGE, die frueher die (flackernde) Gegenprobe sein
// sollte. Setzt jemand die Frist hoch oder schaltet keep-alive ab, steht hier eine
// andere Zahl bzw. gar nichts — und dann stimmt die Begruendung des Helfers nicht
// mehr und gehoert nachgelesen, statt dass irgendwo still etwas anders wird.
console.log('2) Der echte Server kuendigt die 5-Sekunden-Frist an');
const server = [];
async function starteEchtenServer(name) {
  const port = await smokePort();
  const db = smokeDbPath(`test-fetch-smoke-${name}.db`);
  for (const p of [db, db + '-wal', db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  const kind = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: db, PORT: port, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let exit = null;
  kind.on('exit', (code, signal) => { exit = { code, signal }; });
  const url = `http://127.0.0.1:${port}/api/health`;
  server.push({ kind, db });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (exit) throw new Error(`Server ${name} beim Start beendet (code=${exit.code})`);
    try { if ((await globalThis.fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return url; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server ${name} nicht bereit`);
}

/** Stellvertreter-Server im EIGENEN Prozess — das ist die Bedingung, ohne die der
 *  Fehler gar nicht auftreten kann: liefe er hier mit, staende seine Uhr waehrend
 *  der Blockade genauso still und er kappte nie (nachgemessen, 1566 — im selben
 *  Prozess bleibt es gruen, egal wie lang die Pause ist).
 *
 *  Er fuehrt Buch: welche Verbindung wann aufgemacht wurde, welche Anfrage ueber
 *  welche lief (mit ihrer `Connection`-Kopfzeile) und wann eine geschlossen wurde.
 *  Genau diese Reihenfolge braucht Abschnitt 3 — sie ist serverseitig beobachtet
 *  und haengt an keiner Zeitmessung.
 *
 *  Warum hier NICHT der echte `server.js` steht, obwohl der Schaden ihn traf:
 *  von innen kann `server.js` nichts erzaehlen, und die Frist, auf die es
 *  ankommt, ist an ihm schon in Abschnitt 2 festgenagelt. Dass beide dieselbe
 *  Frist fahren, wird unten mechanisch geprueft statt behauptet. */
const STELLVERTRETER = `
  const { createServer } = require('http');
  let n = 0;
  const srv = createServer((req, res) => { console.log('REQ#' + req.socket.nr + ' ' + req.headers.connection); res.end('{}'); });
  srv.on('connection', (s) => { s.nr = ++n; console.log('CONN#' + s.nr); s.on('close', () => console.log('CLOSE#' + s.nr)); });
  srv.listen(Number(process.argv[1]), '127.0.0.1', () => console.log('READY ' + srv.keepAliveTimeout));
`;
const stellvertreter = [];
async function starteStellvertreter(name) {
  const port = await smokePort();
  const kind = spawn(process.execPath, ['-e', STELLVERTRETER, String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  let buch = '';
  kind.stdout.on('data', (b) => { buch += b; });
  stellvertreter.push(kind);
  if (!(await warteBis(() => buch.includes('READY'), 15000))) throw new Error(`Stellvertreter ${name} nicht bereit`);
  return {
    url: `http://127.0.0.1:${port}/x`,
    buch: () => buch,
    frist: Number(/READY (\d+)/.exec(buch)[1]),
  };
}

try {
  const echt = await starteEchtenServer('lage');
  const antwort = await globalThis.fetch(echt);
  await antwort.text();
  const angekuendigt = antwort.headers.get('keep-alive');
  assertEq(angekuendigt, 'timeout=5',
    '2 server.js kuendigt timeout=5 an (server.keepAliveTimeout unveraendert)');
  // Aus der ANKUENDIGUNG abgeleitet, nicht noch einmal hingeschrieben: so haengt
  // der Stellvertreter unten mechanisch am echten Server. Steht dort eine andere
  // Zahl, faellt nicht nur diese Zeile, sondern auch die Bindung in Abschnitt 3 —
  // und niemand liest dann noch „dieselbe Frist wie server.js", waehrend es zwei
  // verschiedene sind.
  const fristEcht = Number(/timeout=(\d+)/.exec(angekuendigt || '')?.[1]) * 1000;

  // ── 3) Und der Schaden — soweit diese Laufzeit ihn ueberhaupt herstellt ─────
  console.log(`3) Blockierter Event-Loop (${BLOCK_MS} ms) gegen einen Stellvertreter im eigenen Prozess`);
  const ohne = await starteStellvertreter('ohne');
  assertEq(ohne.frist, fristEcht, '3 der Stellvertreter faehrt dieselbe Frist wie server.js (ms)');

  for (let i = 0; i < VORLAUF; i++) await (await globalThis.fetch(ohne.url)).text();

  // Stand aufnehmen, BEVOR blockiert wird — und dafuer auf den Zustand warten,
  // nicht auf eine Frist: die Buchzeilen des Kindes brauchen ihren Weg durch die
  // Roehre, und wer hier einfach einen Schnappschuss nimmt, misst manchmal
  // weniger Anfragen, als er gestellt hat.
  await warteBis(() => (ohne.buch().match(/REQ#/g) || []).length >= VORLAUF, 5000);
  const vorher = ohne.buch();
  const liegend = [...new Set([...vorher.matchAll(/CONN#(\d+)/g)].map((m) => m[1]))];
  const vorZahl = Object.fromEntries(liegend.map((n) => [n, (vorher.match(new RegExp(`REQ#${n} `, 'g')) || []).length]));

  blockiereEventLoop(BLOCK_MS);
  let gebrochen = false;
  try { await (await globalThis.fetch(ohne.url)).text(); } catch { gebrochen = true; }

  // Serverseitig nachgesehen, was in der Blockade wirklich passiert ist. Das sind
  // harte Zusicherungen und gelten in JEDER Laufzeit — sie halten den Aufbau
  // ehrlich, damit der Befund unten nicht bloss deshalb „kein Schaden" lautet,
  // weil der Fall versehentlich gar nicht mehr aufgebaut wurde:
  //   * Der Vorlauf lief wirklich OHNE Helfer (sonst laege nie eine Verbindung).
  //   * Der Server hat JEDE liegende Verbindung in der Pause auch tatsaechlich
  //     gekappt — sonst gaebe es keine tote Leitung, gegen die der Helfer schuetzt.
  //   * Und ueber keine von ihnen ging danach noch eine Anfrage.
  // Bewusst ueber ALLE liegenden Verbindungen statt ueber „die eine": wie viele
  // der Client fuer VORLAUF Anfragen aufmacht, entscheidet er selbst — GEMESSEN
  // waren es auf Node 22 zwei, nicht eine. Eine Zusicherung auf „genau eine"
  // waere wieder eine ueber die Laufzeit, nicht ueber unseren Code.
  const gekappt = await warteBis(() => liegend.every((n) => ohne.buch().includes(`CLOSE#${n}`)), 5000);
  const nachher = ohne.buch();
  const nochBenutzt = liegend.filter((n) => (nachher.match(new RegExp(`REQ#${n} `, 'g')) || []).length !== vorZahl[n]);
  assertEq((vorher.match(/REQ#\d+ keep-alive/g) || []).length, VORLAUF,
    `3 der Vorlauf lief ohne Helfer (${VORLAUF} Anfragen, alle mit Connection: keep-alive)`);
  assertEq(gekappt, true,
    `3 der Server hat alle ${liegend.length} liegende(n) Verbindung(en) waehrend der Blockade gekappt`);
  assertEq(nochBenutzt.length, 0, '3 und danach ging ueber keine von ihnen noch eine Anfrage');

  if (gebrochen) {
    // Diese Laufzeit reicht die tote Verbindung noch heraus — hier ist der
    // Schaden echt, und hier hat die Zusicherung ueber den Helfer Zaehne: baut
    // jemand die eine Zeile in `test-fetch.mjs` aus, wird sie rot.
    console.log('   → Diese Laufzeit stellt den Schaden her (die Anfrage ohne Helfer ist gebrochen).');
    const mit = await starteStellvertreter('mit');
    for (let i = 0; i < VORLAUF; i++) await (await freshFetch(mit.url)).text();
    blockiereEventLoop(BLOCK_MS);
    let haelt = false;
    try { haelt = (await freshFetch(mit.url)).ok; } catch { haelt = false; }
    assertEq(haelt, true, `3b mit Helfer haelt sie nach denselben ${BLOCK_MS} ms`);
  } else {
    // Kein Rot. Ein Rot hier hiesse „deine Node-Fassung ist zu neu" — das ist
    // keine Aussage ueber unseren Code, und genau daran ist die erste Fassung
    // dieses Smokes gestorben (Deploy-Fehler #105). Was gilt, steht in
    // Abschnitt 1 und 2 und ist dort hart zugesichert.
    console.log('   → Diese Laufzeit stellt den Schaden NICHT her: die Anfrage ohne Helfer haelt,');
    console.log('     obwohl der Server die liegende Verbindung nachweislich gekappt hatte (oben).');
    console.log(`     Erwartet ab Node 24 / undici 7 (hier: Node ${process.versions.node}) — gemessen 0 von 27,`);
    console.log('     siehe Kopf. Der Helfer ist hier Guertel und Hosentraeger; auf Node 22 nicht.');
    console.log('     Deshalb wird "mit Helfer haelt sie" hier NICHT zugesichert — es waere ein Gruen,');
    console.log('     das auch mit ausgebautem Schutz gruen bliebe.');
  }
} finally {
  for (const k of stellvertreter) k.kill('SIGKILL');
  for (const s of server) {
    s.kind.kill('SIGKILL');
    for (const p of [s.db, s.db + '-wal', s.db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  }
}

if (fehler > 0) { console.error(`\ntest-fetch.smoke.mjs ROT — ${fehler} Zusicherung(en) gerissen.`); process.exit(1); }
console.log('\ntest-fetch.smoke.mjs gruen.');
process.exit(0);
