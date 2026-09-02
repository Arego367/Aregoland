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
// ZWEI ABSCHNITTE, und jeder traegt seine eigene Gegenprobe:
//
//   1) Verdeckt der Helfer die Wiederverwendung wirklich? Serverseitig gezaehlt,
//      OHNE jede Zeitmessung — N Anfragen muessen N Verbindungen sein. Diese
//      Zusicherung kann nicht flackern, sie haengt an keiner Frist.
//
//   2) Und wuerde der Schaden ohne ihn ueberhaupt eintreten? Gegen den ECHTEN
//      `server.js` im eigenen Prozess, mit blockiertem Event-Loop: ohne Helfer
//      bricht die Anfrage, mit Helfer haelt sie. Der erste Teil ist der
//      wichtigere — er belegt, dass dieser Aufbau den Schaden herstellen KANN.
//      Ohne ihn waere alles andere eine Zusicherung ueber etwas, das vielleicht
//      laengst niemanden mehr trifft.
//
// UND DARUM IST DIE GEGENPROBE ZUGLEICH DIE WACHE UEBER DIE LAGE: Setzt jemand in
// `server.js` ein `server.keepAliveTimeout` hoch, oder aendert Node sein
// Pool-Verhalten, bricht die Anfrage ohne Helfer NICHT mehr — und dieser Smoke
// wird rot. Das ist Absicht: dann stimmt die Begruendung des Helfers nicht mehr,
// und das gehoert gelesen, nicht ueberhoert.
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

const __dirname = dirname(fileURLToPath(import.meta.url));

// Der Server kappt eine liegende Verbindung nach `server.keepAliveTimeout` —
// 5000 ms, Node-Vorgabe, `server.js` aendert sie nicht. Wir halten den Event-Loop
// deutlich laenger an. Das ist KEINE verlaengerte Frist: hier wird nichts
// hochgesetzt, damit etwas durchgeht — es ist die Pause, die den Schaden ueberhaupt
// erst herstellt, und sie liegt bewusst ueber der gemessenen Kante (zwischen 5,2 s
// und 6 s). Die Laenge entspricht der laengsten Strecke, die
// `al-id-voucher.smoke.mjs` im Alltag wirklich blockiert (7387 ms vor Zeile 311).
const BLOCK_MS = 7400;
const ANFRAGEN = 5;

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

// ── 1) Jede Anfrage auf einer frischen Verbindung — serverseitig gezaehlt ─────
// Ohne Zeitmessung und ohne Pause: das ist die Eigenschaft selbst, nicht ihre
// Wirkung. Zwei Zaehlserver, damit die Gegenprobe eine unberuehrte Herkunft hat
// (siehe die Falle oben). Sie laufen im eigenen Prozess NICHT noetig — hier wird
// nichts blockiert, also stoert der gemeinsame Event-Loop nicht.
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
  assertEq(ohneHelfer.stand.verbindungen < ANFRAGEN, true,
    `1 Gegenprobe: ohne Helfer weniger als ${ANFRAGEN} (waren ${ohneHelfer.stand.verbindungen})`);
  assertEq(ohneHelfer.stand.kopfzeilen.every((c) => c === 'keep-alive'), true,
    '1 Gegenprobe: dort steht Connection: keep-alive');

  await new Promise((r) => mitHelfer.srv.close(r));
  await new Promise((r) => ohneHelfer.srv.close(r));
}

// ── 2) Und ohne den Helfer geht dabei wirklich etwas kaputt ──────────────────
// Gegen den echten `server.js`, im EIGENEN Prozess — das ist die Bedingung, ohne
// die der Fehler gar nicht auftreten kann: liefe der Server hier mit, staende
// seine Uhr waehrend der Blockade genauso still und er kappte nie (nachgemessen,
// 1566 — im selben Prozess bleibt es gruen, egal wie lang die Pause ist).
//
// Je Fall ein eigener Server und eine eigene Blockade — beides aus den zwei
// Fallen ganz oben. Der zweite Server startet ERST NACH der ersten Blockade:
// so hat seine Herkunft eine taufrische Verbindung, die allein die zweite
// Blockade alt macht. Startete er vorher, waere seine Verbindung beim
// Aufraeumen nach der ersten Pause schon aus dem Pool geflogen — und die
// Zusicherung liefe wieder ins Leere, ohne dass man es ihr ansieht.
console.log('2) Blockierter Event-Loop gegen den echten Server');
const server = [];
async function starteServer(name, abholen) {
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
  // `abholen` ist je Server DIE Anfrage-Art dieses Falles — auch beim Warten auf
  // den Start. Eine einzige `close`-Anfrage an die Herkunft ohne Helfer wuerde
  // dort die Wiederverwendung abstellen und die Gegenprobe entwerten.
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (exit) throw new Error(`Server ${name} beim Start beendet (code=${exit.code})`);
    try { if ((await abholen(url, { signal: AbortSignal.timeout(1000) })).ok) return url; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server ${name} nicht bereit`);
}

try {
  // 2a) Die Gegenprobe: OHNE Helfer muss die Anfrage brechen. Bricht sie nicht,
  // ist die Lage eine andere geworden (Frist im Server hochgesetzt, anderes
  // Pool-Verhalten) — dann gehoert der Kopf von `test-fetch.mjs` nachgelesen,
  // nicht diese Zusicherung weggenommen.
  const ohne = await starteServer('ohne', globalThis.fetch);
  await (await globalThis.fetch(ohne)).text();
  blockiereEventLoop(BLOCK_MS);
  let gebrochen = false;
  try { await (await globalThis.fetch(ohne)).text(); } catch { gebrochen = true; }
  assertEq(gebrochen, true, `2a Gegenprobe: ohne Helfer bricht die Anfrage nach ${BLOCK_MS} ms Blockade`);

  // 2b) Und dieselbe Lage mit Helfer — jetzt an eigener, frischer Herkunft und
  // als ERSTE Anfrage hinter der eigenen Blockade.
  const mit = await starteServer('mit', freshFetch);
  await (await freshFetch(mit)).text();
  blockiereEventLoop(BLOCK_MS);
  let haelt = false;
  try { haelt = (await freshFetch(mit)).ok; } catch { haelt = false; }
  assertEq(haelt, true, `2b mit Helfer haelt sie nach denselben ${BLOCK_MS} ms`);
} finally {
  for (const s of server) {
    s.kind.kill('SIGKILL');
    for (const p of [s.db, s.db + '-wal', s.db + '-shm']) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
  }
}

if (fehler > 0) { console.error(`\ntest-fetch.smoke.mjs ROT — ${fehler} Zusicherung(en) gerissen.`); process.exit(1); }
console.log('\ntest-fetch.smoke.mjs gruen.');
process.exit(0);
