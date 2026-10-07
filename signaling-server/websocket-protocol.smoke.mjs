// Smoke-Test für den eigenen WebSocket-Server (websocket-server.js, seit 991c).
//
// Warum es diesen Test gibt: Über diese eine Leitung läuft ALLES, was zwischen
// App und Server dauerhaft offen ist — Anruf-Signalisierung, Chat-Zustellung,
// Presence. Die 85 übrigen Smokes fahren darüber, aber sie fahren nur den
// GERADEN Weg: verbinden, JSON schicken, JSON lesen. Ein Protokoll bricht
// woanders — an einer Nachricht, die auf zwei Rahmen verteilt ankommt; an einer
// Länge, die über die 125-Byte-Kurzform hinausgeht; an einem Client, der die
// Maskierung weglässt. Das sieht man nur, wenn man die Bytes selbst tippt.
//
// Darum spricht dieser Test KEINEN Client an, sondern schreibt die Rahmen von
// Hand auf einen TCP-Socket. Nur so ist prüfbar, dass der Server die Regeln
// wirklich durchsetzt und nicht bloß das durchwinkt, was unser eigener Client
// zufällig schickt.
//
// Lauf: `node signaling-server/websocket-protocol.smoke.mjs`

import { createServer } from 'node:http';
import { connect as tcpConnect } from 'node:net';
import { randomBytes, createHash } from 'node:crypto';

import { WebSocketServer, ReceiveBudget, FanOutBudget, PreparedFrame } from './websocket-server.js';

let pass = 0, fail = 0;
const ok = (bedingung, name) => { bedingung ? pass++ : (fail++, console.error(`  FAIL: ${name}`)); };
const gleich = (ist, soll, name) =>
  ok(ist === soll, `${name} — erwartet ${JSON.stringify(soll)}, bekommen ${JSON.stringify(ist)}`);

const HANDSHAKE_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** Jede rohe Leitung des Prüflaufs — am Ende wird alles gekappt. */
const offeneSockets = [];

/* ------------------------------------------------- Rahmen von Hand tippen */

function frame({ fin = true, opcode = 0x1, payload = Buffer.alloc(0), mask = true, rsv = 0 }) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  let header;
  if (body.length < 126) {
    header = Buffer.alloc(2);
    header[1] = body.length;
  } else if (body.length < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
  }
  header[0] = (fin ? 0x80 : 0x00) | (rsv << 4) | opcode;
  if (!mask) return Buffer.concat([header, body]);
  header[1] |= 0x80;
  const key = randomBytes(4);
  const masked = Buffer.allocUnsafe(body.length);
  for (let i = 0; i < body.length; i += 1) masked[i] = body[i] ^ key[i & 3];
  return Buffer.concat([header, key, masked]);
}

/** Alle vollständigen Rahmen aus dem Puffer schälen (Server sendet unmaskiert). */
function parseFrames(buf) {
  const out = [];
  let at = 0;
  for (;;) {
    if (buf.length - at < 2) break;
    const opcode = buf[at] & 0x0f;
    const fin = (buf[at] & 0x80) !== 0;
    let length = buf[at + 1] & 0x7f;
    let head = 2;
    if (length === 126) {
      if (buf.length - at < 4) break;
      length = buf.readUInt16BE(at + 2); head = 4;
    } else if (length === 127) {
      if (buf.length - at < 10) break;
      length = Number(buf.readBigUInt64BE(at + 2)); head = 10;
    }
    if (buf.length - at < head + length) break;
    out.push({ opcode, fin, payload: buf.subarray(at + head, at + head + length) });
    at += head + length;
  }
  return { frames: out, rest: buf.subarray(at) };
}

/* --------------------------------------------------------- Prüf-Verbindung */

/**
 * Eine rohe Leitung: verbindet, macht den Handschlag und sammelt danach alles
 * ein, was der Server schickt.
 */
async function openRaw(port, { key = randomBytes(16).toString('base64'), kopfzeilen = null } = {}) {
  const socket = tcpConnect({ host: '127.0.0.1', port });
  socket.setNoDelay(true);
  await new Promise((res, rej) => { socket.once('connect', res); socket.once('error', rej); });

  const leitung = {
    socket,
    key,
    statusZeile: '',
    kopf: '',
    frames: [],
    geschlossen: false,
    closeCode: null,
    send: (f) => socket.write(f),
    ende: () => new Promise((res) => { socket.destroy(); res(); }),
  };

  socket.write(kopfzeilen ?? (
    'GET / HTTP/1.1\r\n'
    + `Host: 127.0.0.1:${port}\r\n`
    + 'Upgrade: websocket\r\n'
    + 'Connection: Upgrade\r\n'
    + `Sec-WebSocket-Key: ${key}\r\n`
    + 'Sec-WebSocket-Version: 13\r\n\r\n'
  ));

  let buf = Buffer.alloc(0);
  let upgraded = false;
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    if (!upgraded) {
      const ende = buf.indexOf('\r\n\r\n');
      if (ende === -1) return;
      leitung.kopf = buf.subarray(0, ende).toString('latin1');
      leitung.statusZeile = leitung.kopf.split('\r\n')[0];
      upgraded = true;
      buf = buf.subarray(ende + 4);
    }
    const { frames, rest } = parseFrames(buf);
    buf = rest;
    for (const f of frames) {
      leitung.frames.push(f);
      if (f.opcode === 0x8 && f.payload.length >= 2) leitung.closeCode = f.payload.readUInt16BE(0);
    }
  });
  socket.on('close', () => { leitung.geschlossen = true; });
  offeneSockets.push(socket);

  // Kurz warten, bis die Antwortzeile da ist.
  for (let i = 0; i < 100 && !leitung.statusZeile; i += 1) await schlaf(10);
  return leitung;
}

const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));

/** Auf eine Bedingung warten statt blind eine feste Zeit zu schlafen. */
async function warteAuf(pruefung, ms = 2000) {
  const bis = Date.now() + ms;
  while (Date.now() < bis) {
    if (pruefung()) return true;
    await schlaf(10);
  }
  return false;
}

/* --------------------------------------------------------------- Prüfstand */

const http = createServer((_req, res) => { res.writeHead(200); res.end('ok'); });
const wss = new WebSocketServer({ server: http, maxPayload: 512 * 1024 });

/** Was der Server empfangen hat — für die Gegenrichtung. */
const empfangen = [];
const leitungen = [];
wss.on('connection', (ws, req) => {
  leitungen.push({ ws, req });
  ws.on('message', (raw, binaer) => {
    empfangen.push({ text: binaer ? null : raw.toString('utf8'), bytes: raw.length, binaer });
    // Echo, damit die Gegenrichtung mitgeprüft wird.
    if (!binaer) ws.send(`echo:${raw.toString('utf8').slice(0, 32)}`);
  });
  ws.on('error', () => { /* Protokollfehler sind hier erwartet */ });
});

await new Promise((res) => http.listen(0, '127.0.0.1', res));
const PORT = http.address().port;

/* ===== 1. Handschlag ====================================================== */
{
  const l = await openRaw(PORT);
  gleich(l.statusZeile, 'HTTP/1.1 101 Switching Protocols', 'Handschlag: 101');
  const erwartet = createHash('sha1').update(l.key + HANDSHAKE_GUID).digest('base64');
  ok(l.kopf.includes(`Sec-WebSocket-Accept: ${erwartet}`), 'Handschlag: Sec-WebSocket-Accept ist richtig gerechnet');
  ok(/Upgrade: websocket/i.test(l.kopf), 'Handschlag: Upgrade-Kopfzeile');
  // Wir bieten keine Erweiterung an — sonst käme Zusammengepresstes an, das
  // wir nicht auspacken können.
  ok(!/Sec-WebSocket-Extensions/i.test(l.kopf), 'Handschlag: KEINE Erweiterung zugesagt (kein permessage-deflate)');
  await l.ende();
}

/* ===== 2. Handschlag, der abgewiesen werden muss ========================== */
for (const [name, kopfzeilen] of [
  ['falsche Fassung', `GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 8\r\n\r\n`],
  ['zu kurzer Schlüssel', 'GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: kurz\r\nSec-WebSocket-Version: 13\r\n\r\n'],
]) {
  const l = await openRaw(PORT, { kopfzeilen });
  ok(l.statusZeile.startsWith('HTTP/1.1 400'), `Handschlag abgewiesen: ${name}`);
  await l.ende();
}
// Wo die Anfrage gar nicht erst nach einem Handschlag AUSSIEHT, ist sie eine
// ganz gewöhnliche HTTP-Anfrage: der HTTP-Server beantwortet sie normal, und es
// darf auf keinen Fall eine WebSocket-Leitung daraus werden. (Node reicht diese
// Fälle nie an den Upgrade-Weg weiter — deshalb stehen sie hier getrennt.)
for (const [name, kopfzeilen] of [
  ['ohne Upgrade-Kopfzeile', `GET / HTTP/1.1\r\nHost: x\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`],
  ['Connection sagt nicht Upgrade', `GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: keep-alive\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`],
]) {
  const l = await openRaw(PORT, { kopfzeilen });
  ok(!l.statusZeile.includes('101'), `keine WebSocket-Leitung: ${name}`);
  ok(l.statusZeile.startsWith('HTTP/1.1 200'), `…als gewöhnliche HTTP-Anfrage beantwortet: ${name}`);
  await l.ende();
}

/* ===== 3. Eine gewöhnliche Nachricht, hin und zurück ====================== */
{
  const l = await openRaw(PORT);
  empfangen.length = 0;
  l.send(frame({ payload: 'hallo' }));
  ok(await warteAuf(() => empfangen.length > 0), 'Nachricht kommt an');
  gleich(empfangen[0].text, 'hallo', 'Nachricht: Inhalt unverändert');
  ok(await warteAuf(() => l.frames.some((f) => f.opcode === 0x1)), 'Antwort kommt zurück');
  gleich(l.frames.find((f) => f.opcode === 0x1).payload.toString(), 'echo:hallo', 'Antwort: Inhalt unverändert');
  await l.ende();
}

/* ===== 4. Umlaute und lange Nachrichten (beide Längen-Formen) ============= */
for (const [name, text] of [
  ['Umlaute', 'Grüße aus Aregoland — äöüß 😀'],
  ['mittellang (2-Byte-Länge)', 'x'.repeat(5000)],
  ['lang (8-Byte-Länge)', 'y'.repeat(70000)],
]) {
  const l = await openRaw(PORT);
  empfangen.length = 0;
  l.send(frame({ payload: text }));
  ok(await warteAuf(() => empfangen.length > 0, 4000), `${name}: kommt an`);
  gleich(empfangen[0]?.text, text, `${name}: Inhalt Zeichen für Zeichen gleich`);
  await l.ende();
}

/* ===== 5. Geteilte Nachricht (Fortsetzungs-Rahmen) ======================== */
{
  const l = await openRaw(PORT);
  empfangen.length = 0;
  l.send(frame({ fin: false, opcode: 0x1, payload: 'Teil-1|' }));
  l.send(frame({ fin: false, opcode: 0x0, payload: 'Teil-2|' }));
  // Ein Steuer-Rahmen MITTEN in der geteilten Nachricht ist erlaubt (§5.4) und
  // darf sie nicht zerreißen — der häufigste Fehler in einem Eigenbau-Parser.
  l.send(frame({ opcode: 0x9, payload: 'zwischendurch' }));
  l.send(frame({ fin: true, opcode: 0x0, payload: 'Teil-3' }));
  ok(await warteAuf(() => empfangen.length > 0), 'geteilte Nachricht kommt an');
  gleich(empfangen[0]?.text, 'Teil-1|Teil-2|Teil-3', 'geteilte Nachricht wird wieder zusammengesetzt');
  ok(l.frames.some((f) => f.opcode === 0xa && f.payload.toString() === 'zwischendurch'),
    'der Ping dazwischen wird beantwortet, ohne die Nachricht zu zerreißen');
  await l.ende();
}

/* ===== 6. Ping/Pong ======================================================= */
{
  const l = await openRaw(PORT);
  l.send(frame({ opcode: 0x9, payload: 'abc' }));
  ok(await warteAuf(() => l.frames.some((f) => f.opcode === 0xa)), 'Ping wird beantwortet');
  gleich(l.frames.find((f) => f.opcode === 0xa).payload.toString(), 'abc', 'Pong trägt denselben Inhalt');

  // Und andersherum: der Server pingt (der 30-s-Herzschlag), wir antworten.
  const eintrag = leitungen[leitungen.length - 1];
  let pongGesehen = false;
  eintrag.ws.on('pong', () => { pongGesehen = true; });
  eintrag.ws.ping(Buffer.from('srv'));
  ok(await warteAuf(() => l.frames.some((f) => f.opcode === 0x9)), 'der Server kann selbst pingen');
  l.send(frame({ opcode: 0xa, payload: 'srv' }));
  ok(await warteAuf(() => pongGesehen), 'die Antwort darauf kommt als `pong`-Ereignis an (daran hängt der Herzschlag)');
  await l.ende();
}

/* ===== 7. Was der Server NICHT durchgehen lassen darf ===================== */
for (const [name, bau, erwarteterCode] of [
  ['unmaskierter Rahmen vom Client', () => frame({ payload: 'nackt', mask: false }), 1002],
  ['gesetztes reserviertes Bit', () => frame({ payload: 'x', rsv: 4 }), 1002],
  ['zerteilter Steuer-Rahmen', () => frame({ fin: false, opcode: 0x9, payload: 'x' }), 1002],
  ['Fortsetzung ohne Anfang', () => frame({ opcode: 0x0, payload: 'x' }), 1002],
  ['unbekannter Rahmen-Typ', () => frame({ opcode: 0x3, payload: 'x' }), 1002],
  ['kaputtes UTF-8 in einem Text-Rahmen', () => frame({ opcode: 0x1, payload: Buffer.from([0xff, 0xfe, 0xfd]) }), 1007],
  ['Nachricht über der Obergrenze', () => frame({ payload: 'z'.repeat(600 * 1024) }), 1009],
]) {
  const l = await openRaw(PORT);
  empfangen.length = 0;
  l.send(bau());
  // Die Nummer MUSS ankommen, nicht nur „Leitung weg": ein Client, der bloß
  // einen Abbruch sieht, versucht es stur neu; einer, der 1002 liest, weiß,
  // dass er selbst falsch gesendet hat.
  ok(await warteAuf(() => l.closeCode !== null, 3000), `abgewiesen: ${name} — Schluss-Rahmen kommt an`);
  gleich(l.closeCode, erwarteterCode, `abgewiesen: ${name} — Schluss-Nummer`);
  ok(await warteAuf(() => l.geschlossen, 3000), `abgewiesen: ${name} — Leitung wird geschlossen`);
  gleich(empfangen.length, 0, `abgewiesen: ${name} — nichts davon erreicht die App`);
  await l.ende();
}

/* ===== 8. Ein Steuer-Rahmen über 125 Byte ================================= */
{
  // Von Hand gebaut: die Kurzform kann 126 gar nicht ausdrücken, also die
  // 2-Byte-Länge nehmen — genau der Rahmen, den ein Angreifer schicken würde.
  const l = await openRaw(PORT);
  l.send(frame({ opcode: 0x9, payload: 'p'.repeat(200) }));
  ok(await warteAuf(() => l.closeCode !== null, 3000), 'abgewiesen: Steuer-Rahmen über 125 Byte — Schluss-Rahmen kommt an');
  gleich(l.closeCode, 1002, 'abgewiesen: Steuer-Rahmen über 125 Byte — Schluss-Nummer');
  await l.ende();
}

/* ===== 9. Sauberes Schließen ============================================== */
{
  const l = await openRaw(PORT);
  await warteAuf(() => leitungen.length > 0);
  const eintrag = leitungen[leitungen.length - 1];
  let closeCode = null;
  let closeGrund = null;
  eintrag.ws.on('close', (code, grund) => { closeCode = code; closeGrund = grund; });

  const grund = Buffer.concat([Buffer.alloc(2), Buffer.from('fertig', 'utf8')]);
  grund.writeUInt16BE(1000, 0);
  l.send(frame({ opcode: 0x8, payload: grund }));
  ok(await warteAuf(() => closeCode !== null), 'Schluss vom Client meldet sich als `close`-Ereignis');
  gleich(closeCode, 1000, 'Schluss: Nummer kommt durch');
  gleich(closeGrund, 'fertig', 'Schluss: Grund kommt durch');
  ok(l.frames.some((f) => f.opcode === 0x8), 'der Server grüßt mit einem eigenen Schluss-Rahmen zurück');
  await l.ende();
}

/* ===== 10. Der Server schließt von sich aus =============================== */
{
  const l = await openRaw(PORT);
  await warteAuf(() => leitungen.length > 0);
  const eintrag = leitungen[leitungen.length - 1];
  eintrag.ws.close(4010, 'Account deleted');
  ok(await warteAuf(() => l.closeCode !== null), 'der Server kann selbst schließen');
  gleich(l.closeCode, 4010, 'Schluss: die eigene Nummer kommt beim Client an');
  await l.ende();
}

/* ===== 11. Die Buchführung: clients-Menge und readyState ================== */
{
  const zuvor = leitungen.length;
  const l = await openRaw(PORT);
  ok(await warteAuf(() => leitungen.length > zuvor), 'die Verbindung kommt oben an');
  const eintrag = leitungen[leitungen.length - 1];
  ok(wss.clients.has(eintrag.ws), 'eine neue Leitung landet in `clients`');
  gleich(eintrag.ws.readyState, 1, 'readyState 1 = offen (daran hängen die 34 Sende-Prüfungen)');
  ok(typeof eintrag.ws.bufferedAmount === 'number', 'bufferedAmount ist eine Zahl (daran hängt der Staudruck-Schutz)');
  ok(eintrag.req && typeof eintrag.req.url === 'string', 'die ursprüngliche Anfrage wird durchgereicht');
  eintrag.ws.terminate();
  ok(await warteAuf(() => !wss.clients.has(eintrag.ws)), 'nach terminate() ist sie wieder draußen');
  gleich(eintrag.ws.readyState, 3, 'readyState 3 = zu');
  await l.ende();
}

/* ===== 12. Zwei Rahmen in EINEM Paket, und einer über zwei Pakete ========= */
{
  const l = await openRaw(PORT);
  empfangen.length = 0;
  // Beide Rahmen in einem Schreibvorgang — ein Parser, der pro Paket nur einen
  // Rahmen liest, verschluckt hier den zweiten.
  l.send(Buffer.concat([frame({ payload: 'eins' }), frame({ payload: 'zwei' })]));
  ok(await warteAuf(() => empfangen.length === 2), 'zwei Rahmen in einem Paket werden beide gelesen');
  gleich(empfangen.map((e) => e.text).join(','), 'eins,zwei', '…und in der richtigen Reihenfolge');

  // Und andersherum: EIN Rahmen, in zwei Paketen mitten im Inhalt getrennt.
  empfangen.length = 0;
  const geteilt = frame({ payload: 'zerschnitten' });
  l.send(geteilt.subarray(0, 5));
  await schlaf(50);
  gleich(empfangen.length, 0, 'ein halber Rahmen löst nichts aus');
  l.send(geteilt.subarray(5));
  ok(await warteAuf(() => empfangen.length === 1), 'der Rest vervollständigt ihn');
  gleich(empfangen[0]?.text, 'zerschnitten', '…und der Inhalt stimmt');
  await l.ende();
}

/* ===== 13. Rohe Bytes (binär) ============================================= */
{
  const l = await openRaw(PORT);
  empfangen.length = 0;
  l.send(frame({ opcode: 0x2, payload: Buffer.from([0, 1, 2, 255, 254]) }));
  ok(await warteAuf(() => empfangen.length > 0), 'ein Byte-Rahmen kommt an');
  ok(empfangen[0]?.binaer === true, '…und ist als binär gekennzeichnet');
  gleich(empfangen[0]?.bytes, 5, '…mit allen Bytes');
  await l.ende();
}

/* ===== 14. Keine halb offenen Leitungen zurücklassen ====================== */
{
  // Der Fund beim Bauen: legt die Gegenseite auf, meldete der Server brav sein
  // `close` und räumte seine Buchführung — ließ den Socket aber OFFEN stehen.
  // Auf einem Server, der monatelang läuft, sammelt sich das an, bis keine
  // Dateizeiger mehr frei sind. Gemessen wird darum nicht die eigene
  // Buchführung (die stimmte auch vorher), sondern der Verbindungszähler des
  // HTTP-Servers darunter.
  // Erst zur Ruhe kommen lassen: die Leitungen der vorherigen Abschnitte legen
  // gerade noch auf, sonst zählt man deren Nachlauf mit.
  await warteAuf(() => wss.clients.size === 0, 3000);
  await schlaf(200);
  const vorher = http._connections;
  const prüflinge = [];
  for (let i = 0; i < 5; i += 1) {
    const l = await openRaw(PORT);
    l.send(frame({ payload: `leck-${i}` }));
    prüflinge.push(l);
  }
  ok(await warteAuf(() => http._connections >= vorher + 5), 'fünf Leitungen stehen');
  for (const l of prüflinge) await l.ende();
  ok(await warteAuf(() => wss.clients.size === 0, 3000), 'nach dem Auflegen ist die eigene Buchführung leer');
  ok(await warteAuf(() => http._connections === vorher, 3000),
    `nach dem Auflegen ist auch der Socket wirklich weg (offen: ${http._connections}, erwartet ${vorher})`);
}

/* ===== 15. Was gerade ankommt, ist als Summe begrenzt (2320) ============= */
{
  // Der Fund: jede Leitung darf einen unfertigen Rahmen bis `maxPayload`
  // halten, und nichts begrenzte die Summe — 195 Leitungen ohne Anmeldung
  // brachten den Server unter 2 GiB zum OOM-Kill. Hier ein eigener Server mit
  // kleinem Topf: 1,25 MiB, davon 440 KiB nur für kleine Rahmen — zwei große
  // Rahmen passen, ein dritter nicht, und ein kleiner passt nur dank der Reserve.
  const topf = new ReceiveBudget({ max: 1280 * 1024, reserve: 440 * 1024 });
  const http2 = createServer((_req, res) => { res.writeHead(200); res.end('ok'); });
  const wss2 = new WebSocketServer({ server: http2, maxPayload: 512 * 1024, receiveBudget: topf });
  const angekommen = [];
  wss2.on('connection', (ws) => {
    ws.on('message', (raw) => { angekommen.push(raw.length); ws.send(`echo:${raw.length}`); });
    ws.on('error', () => { /* 1013 ist hier erwartet */ });
  });
  await new Promise((res) => http2.listen(0, '127.0.0.1', res));
  const P2 = http2.address().port;
  const GROSS = 400 * 1024;
  const RAHMEN = GROSS + 14; // Kopf mit 8-Byte-Länge und Maske
  const halb = (f, n) => f.subarray(0, n);

  const a = await openRaw(P2);
  const fa = frame({ payload: Buffer.alloc(GROSS, 0x61) });
  a.send(halb(fa, 100 * 1024));
  ok(await warteAuf(() => topf.held === RAHMEN), `Topf: der angekündigte Rahmen ist reserviert, bevor er da ist (${topf.held})`);

  const b = await openRaw(P2);
  b.send(halb(frame({ payload: Buffer.alloc(GROSS, 0x62) }), 20));
  ok(await warteAuf(() => topf.held === 2 * RAHMEN), 'Topf: zweite Leitung passt noch');

  const c = await openRaw(P2);
  c.send(halb(frame({ payload: Buffer.alloc(GROSS, 0x63) }), 20));
  ok(await warteAuf(() => c.closeCode !== null), 'Topf: die dritte große Leitung wird geschlossen');
  gleich(c.closeCode, 1013, 'Topf: mit 1013 „später erneut"');
  const grund = c.frames.find((f) => f.opcode === 0x8)?.payload.subarray(2).toString('utf8');
  ok(Boolean(grund) && grund.includes('voll'), `Topf: mit Grund (P14): ${JSON.stringify(grund)}`);
  gleich(topf.held, 2 * RAHMEN, 'Topf: die Abgewiesene hält nichts');
  ok(await warteAuf(() => c.geschlossen, 3000), 'Topf: die Abgewiesene wird gekappt');

  // Voll für Große — ein kleiner Rahmen über zwei Pakete kommt trotzdem an.
  const d = await openRaw(P2);
  const fd = frame({ payload: Buffer.alloc(60 * 1024, 0x64) });
  d.send(halb(fd, 5000));
  ok(await warteAuf(() => topf.held === 2 * RAHMEN + fd.length), 'Topf: ein kleiner Rahmen nimmt die Reserve (für Große wäre kein Platz)');
  d.send(fd.subarray(5000));
  ok(await warteAuf(() => d.frames.some((f) => f.payload.toString() === `echo:${60 * 1024}`)), 'Topf: der kleine Rahmen kommt an, obwohl der Topf für Große voll ist');
  gleich(d.closeCode, null, 'Topf: die kleine Leitung bleibt offen');

  // Die erste Leitung macht fertig — ihre Reservierung ist frei.
  a.send(fa.subarray(100 * 1024));
  ok(await warteAuf(() => a.frames.some((f) => f.payload.toString() === `echo:${GROSS}`)), 'Topf: der gehaltene große Rahmen kommt ganz an');
  ok(await warteAuf(() => topf.held === RAHMEN), `Topf: danach ist seine Reservierung frei (${topf.held})`);

  // Eine zerteilte Nachricht hält ihre Teile, bis sie ganz ist.
  const e = await openRaw(P2);
  e.send(frame({ fin: false, payload: Buffer.alloc(200 * 1024, 0x65) }));
  // 2943: each part also carries a fixed 256-byte charge (`FRAGMENT_OVERHEAD`).
  ok(await warteAuf(() => topf.held === RAHMEN + 200 * 1024 + 256), `Topf: Teile einer zerteilten Nachricht zählen mit (${topf.held})`);
  e.send(frame({ opcode: 0x0, payload: Buffer.alloc(1000, 0x65) }));
  ok(await warteAuf(() => e.frames.some((f) => f.payload.toString() === `echo:${200 * 1024 + 1000}`)), 'Topf: die zerteilte Nachricht kommt an');
  ok(await warteAuf(() => topf.held === RAHMEN), 'Topf: danach ist auch ihr Anteil frei');

  // Wer auflegt, gibt alles zurück.
  await b.ende();
  ok(await warteAuf(() => topf.held === 0), `Topf: nach dem Auflegen ist der Topf leer (${topf.held})`);
  for (const l of [a, d, e]) await l.ende();

  wss2.close();
  http2.closeAllConnections?.();
  http2.close();
}

/* ===== 16. Rahmen im selben Paket wie der Handschlag (2320) =============== */
{
  // Der Fund beim Bauen von 2320: Bytes hinter der Upgrade-Anfrage wurden
  // gelesen, BEVOR `connection` kam — ein Protokollfehler darin war ein
  // `error`-Ereignis ohne Zuhörer, also geworfen, und der ganze Server war
  // weg. Und eine Nachricht darin ging vor ihrem `message`-Zuhörer verloren.
  // Dieser Server hängt absichtlich KEINEN `error`-Zuhörer an.
  const http3 = createServer();
  const wss3 = new WebSocketServer({ server: http3, maxPayload: 512 * 1024 });
  const bei3 = [];
  wss3.on('connection', (ws) => { ws.on('message', (raw) => bei3.push(raw.toString('utf8'))); });
  await new Promise((res) => http3.listen(0, '127.0.0.1', res));
  const P3 = http3.address().port;
  const handschlag = () => Buffer.from('GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
    + `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`);

  const g = await openRaw(P3, { kopfzeilen: Buffer.concat([handschlag(), frame({ payload: 'mit-dem-handschlag' })]) });
  ok(await warteAuf(() => bei3.includes('mit-dem-handschlag')), 'Handschlag-Paket: die Nachricht darin kommt an');

  const f = await openRaw(P3, { kopfzeilen: Buffer.concat([handschlag(), frame({ payload: 'x', mask: false })]) });
  ok(await warteAuf(() => f.closeCode !== null), 'Handschlag-Paket: ein Protokollfehler darin schließt die Leitung');
  gleich(f.closeCode, 1002, 'Handschlag-Paket: mit 1002');
  const h = await openRaw(P3);
  h.send(frame({ payload: 'danach' }));
  ok(await warteAuf(() => bei3.includes('danach')), 'Handschlag-Paket: der Server lebt danach weiter');
  for (const l of [g, f, h]) await l.ende();
  wss3.close();
  http3.closeAllConnections?.();
  http3.close();
}

/* ===== 17. Made-up pongs and endless parts (2943) ======================== */
{
  // A pong may only release what the peer has really read. Before 2943 any
  // pong carrying 2^64-1 released every counted frame unread, so the fan-out
  // budget never tripped for a line that never reads.
  const l = await openRaw(PORT);
  ok(await warteAuf(() => leitungen.length > 0 && leitungen.at(-1).ws.readyState === 1), 'Pong: line stands');
  const ws = leitungen.at(-1).ws;
  const budget = new FanOutBudget({ inFlightMax: 1 << 30, heldMax: 1 << 30, peerMax: 1 << 30 });
  const pf = new PreparedFrame('x'.repeat(1000));
  ok(budget.relay([{ peer: ws, frame: pf }]), 'Pong: the frame goes out through the budget');
  ok(await warteAuf(() => l.frames.some((f) => f.opcode === 0x9)), 'Pong: the confirmation ping arrives');
  gleich(ws._unreadBytes, pf.byteLength, 'Pong: the frame counts as unread');
  const fakeHuge = Buffer.alloc(16, 0xff);
  const fakeEight = Buffer.alloc(8); fakeEight.writeBigUInt64BE(0xffffffffffffffffn);
  const realPing = l.frames.find((f) => f.opcode === 0x9).payload;
  const forged = Buffer.from(realPing); forged[15] ^= 0x01; // right number, wrong tag
  for (const p of [fakeHuge, fakeEight, forged]) l.send(frame({ opcode: 0xa, payload: p }));
  await schlaf(100);
  gleich(ws._unreadBytes, pf.byteLength, 'Pong: made-up pongs (2^64-1, old 8-byte form, wrong tag) release nothing');
  gleich(budget.inFlight, pf.byteLength, 'Pong: the budget still counts the frame in flight');
  l.send(frame({ opcode: 0xa, payload: Buffer.from(realPing) }));
  ok(await warteAuf(() => ws._unreadBytes === 0), 'Pong: the real pong releases the frame');
  gleich(budget.inFlight, 0, 'Pong: and the budget is free again');

  // A message split into more parts than allowed is refused (1009), and an
  // empty part is not free any more.
  const m = await openRaw(PORT);
  m.send(frame({ fin: false, payload: 'a' }));
  const leer = frame({ fin: false, opcode: 0x0, payload: Buffer.alloc(0) });
  m.send(Buffer.concat(Array.from({ length: 1100 }, () => leer)));
  ok(await warteAuf(() => m.closeCode !== null), 'Parts: a message in 1100 parts closes the line');
  gleich(m.closeCode, 1009, 'Parts: with 1009');
  const n = await openRaw(PORT);
  n.send(frame({ payload: 'lebt-noch' }));
  ok(await warteAuf(() => n.frames.some((f) => f.payload.toString() === 'echo:lebt-noch')), 'Parts: other lines carry on');
  for (const x of [l, m, n]) await x.ende();
}

wss.close();
for (const s of offeneSockets) { try { s.destroy(); } catch { /* schon weg */ } }
http.closeAllConnections?.();
http.close();

console.log(`\n${fail === 0 ? 'OK' : 'ROT'}: ${pass} bestanden, ${fail} gefallen`);
process.exit(fail === 0 ? 0 : 1);
