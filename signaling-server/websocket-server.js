// WebSocket-Server nach RFC 6455 — Eigenbau (Aufgabe 991c). Ersetzt `ws`.
//
// Die Namen nach außen bleiben, wie sie waren (`new WebSocketServer({ server })`,
// `wss.clients`, `wss.on('connection', (ws, req) => …)`, und am Socket `send`,
// `close`, `terminate`, `ping`, `readyState`, `bufferedAmount`, `on('message' |
// 'close' | 'error' | 'pong')`) — darum musste `server.js` an keiner seiner
// rund 70 Sende-Stellen angefasst werden.
//
// Die Gegenseite bleibt unverändert: im Browser ist WebSocket eingebaut, in
// Node seit 22 ebenfalls. Hier steht nur die Server-Hälfte.
//
// NICHT eingebaut, weil nirgends benutzt:
//   * permessage-deflate (Zusammenpressen). `ws` hatte es in der Voreinstellung
//     ebenfalls AUS, wir haben es nie eingeschaltet — es fällt also ersatzlos
//     weg. Wir bieten die Erweiterung im Handschlag gar nicht erst an; ein
//     Client, der sie vorschlägt, bekommt schlicht keine Zusage und schickt
//     unkomprimiert (so sieht es RFC 6455 §9.1 vor).
//   * Unterprotokolle (`Sec-WebSocket-Protocol`) — die App verhandelt keines.
//   * Ein Client. Den bringt die Plattform mit.
//
// Fest eingebaut sind dagegen die Strengen, ohne die ein WebSocket-Server
// angreifbar wäre: Rahmen vom Client MÜSSEN maskiert sein, reservierte Bits
// müssen 0 sein (wir haben keine Erweiterung ausgehandelt), Steuer-Rahmen
// dürfen höchstens 125 Byte haben und nicht zerteilt sein, Text muss gültiges
// UTF-8 sein, und eine Nachricht hat eine Obergrenze.

import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
// 1139: EUDI-Riegel für den WS-Ausgang — siehe `send()` weiter unten.
import { scrubOutbound } from './eudi-guard.js';

/**
 * 2107: one message for many lines. `send()` scrubs, copies and frames its
 * payload on every call, and a house room fans one frame out to every member
 * device: measured (2107a) under the production cap of 128 MB, a 64 KB frame
 * to 5000 devices of one house got the whole server OOM-killed — every line
 * of every person, not just the house. Built once here, the same Buffer is
 * handed to every socket; Node keeps a reference until it is flushed and
 * copies nothing. The EUDI scrub (1139) runs HERE, exactly once, over the same
 * text `send()` would have scrubbed — it depends on the text alone, not on the
 * line.
 */
export class PreparedFrame {
  constructor(data) {
    const safe = scrubOutbound(data, 'websocket');
    const isText = typeof safe === 'string';
    const payload = isText ? Buffer.from(safe, 'utf8') : Buffer.from(safe);
    this.frame = buildFrame(isText ? OPCODE.TEXT : OPCODE.BINARY, payload);
  }
}

/** Die feste Kennung aus RFC 6455 §1.3 — sie macht den Handschlag fälschungssicher. */
const HANDSHAKE_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const OPCODE = {
  CONTINUATION: 0x0,
  TEXT: 0x1,
  BINARY: 0x2,
  CLOSE: 0x8,
  PING: 0x9,
  PONG: 0xa,
};

export const CONNECTING = 0;
export const OPEN = 1;
export const CLOSING = 2;
export const CLOSED = 3;

/** So groß darf eine einzelne Nachricht werden (wie die Voreinstellung von `ws`). */
const DEFAULT_MAX_PAYLOAD = 100 * 1024 * 1024;

/** Wie lange wir nach unserem Schluss-Rahmen auf die Antwort der Gegenseite warten. */
const CLOSE_TIMEOUT_MS = 30_000;

/**
 * Schluss-Nummern, die eine Gegenseite senden DARF (RFC 6455 §7.4.1). Alles
 * andere ist ein Protokollfehler — sonst könnte ein Client mit einer
 * erfundenen Nummer den Server zu einem ungültigen Rahmen verleiten.
 */
function isValidCloseCode(code) {
  if (code >= 3000 && code <= 4999) return true;
  return code === 1000 || code === 1001 || code === 1002 || code === 1003
    || code === 1007 || code === 1008 || code === 1009 || code === 1010 || code === 1011;
}

function buildFrame(opcode, payload, fin = true) {
  const length = payload.length;
  let header;
  if (length < 126) {
    header = Buffer.allocUnsafe(2);
    header[1] = length;
  } else if (length < 65536) {
    header = Buffer.allocUnsafe(4);
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  // Vom Server zum Client wird NICHT maskiert (RFC 6455 §5.1) — das Maskieren
  // schützt nur Zwischenstationen vor untergeschobenen Client-Daten.
  header[0] = (fin ? 0x80 : 0x00) | opcode;
  return Buffer.concat([header, payload], header.length + length);
}

/**
 * Eine offene Leitung. Erbt von EventEmitter, damit `ws.on('message', …)` wie
 * bisher funktioniert — und damit `server.js` weiterhin eigene Felder
 * (`isAlive`, `_rooms`, …) direkt daranhängen kann.
 */
export class WebSocketConnection extends EventEmitter {
  constructor(socket, maxPayload) {
    super();
    this.socket = socket;
    this.readyState = OPEN;
    this.maxPayload = maxPayload;

    this._pending = Buffer.alloc(0);
    /** Teile einer zerteilten Nachricht, bis der Schluss-Rahmen kommt. */
    this._fragments = [];
    this._fragmentLength = 0;
    this._fragmentOpcode = 0;
    this._closeTimer = null;
    this._closeSent = false;
    this._closeCode = 1006; // „weg, ohne Schluss-Rahmen" — bis wir es besser wissen
    this._closeReason = '';

    socket.on('data', (chunk) => this._onData(chunk));
    // 'end' = die Gegenseite schickt nichts mehr, 'close' = die Leitung ist weg.
    // BEIDE müssen den Socket wirklich abräumen: bleibt nach einem 'end' nur
    // unsere Buchführung stehen und der Socket offen, sammelt der Server über
    // Tage halb offene Leitungen an (gemessen — der Verbindungszähler des
    // HTTP-Servers ging nicht mehr runter).
    socket.on('close', () => this._destroy());
    socket.on('end', () => this._destroy());
    socket.on('error', (err) => {
      this.emit('error', err);
      this._destroy();
    });
  }

  /** Wie viele Byte noch nicht rausgeschrieben sind — die Staudruck-Anzeige. */
  get bufferedAmount() {
    return this.socket.writableLength ?? 0;
  }

  send(data) {
    if (this.readyState !== OPEN) return;
    // 2107: a frame built once for many recipients (`PreparedFrame`) goes out
    // as it is — the scrub below already ran over it, in its constructor.
    if (data instanceof PreparedFrame) {
      this._write(data.frame);
      return;
    }
    // 1139: EUDI-Riegel. Jeder WS-Rahmen geht durch diese eine Methode — der
    // Anker kann die Leitung also nicht verlassen, egal welcher Aufrufer ihn
    // in seine Nutzlast gebaut hat (S12/S13). Ohne Treffer kostet das nur den
    // Blick über den Text.
    const safe = scrubOutbound(data, 'websocket');
    const isText = typeof safe === 'string';
    const payload = isText ? Buffer.from(safe, 'utf8') : Buffer.from(safe);
    this._write(buildFrame(isText ? OPCODE.TEXT : OPCODE.BINARY, payload));
  }

  ping(data = Buffer.alloc(0)) {
    if (this.readyState !== OPEN) return;
    this._write(buildFrame(OPCODE.PING, Buffer.from(data)));
  }

  pong(data = Buffer.alloc(0)) {
    if (this.readyState !== OPEN) return;
    this._write(buildFrame(OPCODE.PONG, Buffer.from(data)));
  }

  /**
   * Sauberes Schließen: Schluss-Rahmen senden und der Gegenseite Zeit für ihre
   * Antwort lassen. Kommt keine, wird die Leitung nach der Frist gekappt —
   * sonst hinge ein halb geschlossener Socket für immer.
   */
  close(code = 1000, reason = '') {
    if (this.readyState === CLOSED || this.readyState === CLOSING) return;
    this.readyState = CLOSING;
    this._sendClose(code, reason);
    this._closeTimer = setTimeout(() => this._destroy(), CLOSE_TIMEOUT_MS);
    this._closeTimer.unref?.();
  }

  /** Sofort kappen, ohne Schluss-Rahmen — für tote Leitungen (Heartbeat). */
  terminate() {
    this._destroy();
  }

  /**
   * Den eben geschriebenen Schluss-Rahmen noch rauslassen und dann kappen.
   * `destroy()` direkt hinter `write()` würde ihn verwerfen, sobald der
   * Ausgangspuffer nicht leer ist — der Client sähe dann statt „4010, Konto
   * gelöscht" nur ein nacktes „Leitung weg" und wüsste nicht, warum.
   */
  _endSoon(fristMs = 500) {
    if (this._closeTimer) clearTimeout(this._closeTimer);
    try { this.socket.end(); } catch { /* schon weg */ }
    this._closeTimer = setTimeout(() => this._destroy(), fristMs);
    this._closeTimer.unref?.();
  }

  _write(frame) {
    try {
      this.socket.write(frame);
    } catch (err) {
      this.emit('error', err);
      this._destroy();
    }
  }

  _sendClose(code, reason) {
    if (this._closeSent) return;
    this._closeSent = true;
    const text = Buffer.from(String(reason ?? ''), 'utf8');
    // Der Grund-Text ist auf 123 Byte begrenzt: ein Steuer-Rahmen darf
    // insgesamt nur 125 Byte tragen, zwei davon nimmt die Nummer.
    const payload = Buffer.allocUnsafe(2 + Math.min(text.length, 123));
    payload.writeUInt16BE(code, 0);
    text.copy(payload, 2, 0, Math.min(text.length, 123));
    this._write(buildFrame(OPCODE.CLOSE, payload));
  }

  /** Protokollfehler: mit Nummer schließen und die Leitung zügig kappen. */
  _fail(code, reason) {
    if (this.readyState === CLOSED) return;
    this._closeCode = code;
    this._closeReason = reason;
    this.emit('error', new Error(`WebSocket-Protokollfehler ${code}: ${reason}`));
    if (this.readyState === OPEN) {
      this.readyState = CLOSING;
      this._sendClose(code, reason);
      this._endSoon();
      return;
    }
    this._destroy();
  }

  /**
   * Endgültig abräumen — genau einmal. Egal ob wir selbst kappen, die
   * Gegenseite auflegt oder ein Fehler kommt: der Socket wird zerstört und
   * `close` genau einmal gemeldet.
   */
  _destroy() {
    const schonZu = this.readyState === CLOSED;
    this.readyState = CLOSED;
    if (this._closeTimer) { clearTimeout(this._closeTimer); this._closeTimer = null; }
    try { this.socket.destroy(); } catch { /* schon weg */ }
    if (schonZu) return;
    this.emit('close', this._closeCode, this._closeReason);
  }

  /* ------------------------------------------------------------ Rahmen lesen */

  _onData(chunk) {
    this._pending = this._pending.length === 0 ? chunk : Buffer.concat([this._pending, chunk]);
    // Solange ein vollständiger Rahmen im Puffer liegt, wird er verarbeitet.
    // `subarray` schneidet nur einen Ausschnitt, es wird nichts umkopiert.
    for (;;) {
      if (this.readyState === CLOSED) return;
      const consumed = this._readFrame(this._pending);
      if (consumed === 0) return;          // noch nicht genug Bytes da
      this._pending = this._pending.subarray(consumed);
    }
  }

  /** @returns wie viele Bytes verbraucht wurden, 0 wenn der Rahmen noch unvollständig ist. */
  _readFrame(buf) {
    if (buf.length < 2) return 0;

    const first = buf[0];
    const second = buf[1];
    const fin = (first & 0x80) !== 0;
    const reserved = first & 0x70;
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let offset = 2;

    // Wir haben keine Erweiterung ausgehandelt — dann MÜSSEN die drei
    // reservierten Bits 0 sein (RFC 6455 §5.2). Ein gesetztes Bit hieße, die
    // Gegenseite presst zusammen, und wir läsen Müll als Nutzdaten.
    if (reserved !== 0) { this._fail(1002, 'reservierte Bits gesetzt'); return 0; }

    // Vom Client zum Server ist Maskieren Pflicht (§5.1). Ohne diese Prüfung
    // ließe sich der Server über eine untergeschobene HTTP-Anfrage füttern.
    if (!masked) { this._fail(1002, 'unmaskierter Rahmen vom Client'); return 0; }

    if (length === 126) {
      if (buf.length < offset + 2) return 0;
      length = buf.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (buf.length < offset + 8) return 0;
      const big = buf.readBigUInt64BE(offset);
      if (big > BigInt(this.maxPayload)) { this._fail(1009, 'Nachricht zu groß'); return 0; }
      length = Number(big);
      offset += 8;
    }

    const isControl = (opcode & 0x8) !== 0;
    if (isControl) {
      // Steuer-Rahmen sind klein und nie zerteilt (§5.5) — sonst könnte ein
      // Client mit einem endlosen „Ping" den Speicher volllaufen lassen.
      if (length > 125) { this._fail(1002, 'Steuer-Rahmen über 125 Byte'); return 0; }
      if (!fin) { this._fail(1002, 'zerteilter Steuer-Rahmen'); return 0; }
    }

    if (buf.length < offset + 4) return 0;
    const mask = buf.subarray(offset, offset + 4);
    offset += 4;

    if (buf.length < offset + length) return 0;
    const payload = Buffer.allocUnsafe(length);
    for (let i = 0; i < length; i += 1) payload[i] = buf[offset + i] ^ mask[i & 3];
    offset += length;

    this._handleFrame(fin, opcode, payload);
    return offset;
  }

  _handleFrame(fin, opcode, payload) {
    switch (opcode) {
      case OPCODE.PING:
        this.pong(payload);
        return;
      case OPCODE.PONG:
        this.emit('pong', payload);
        return;
      case OPCODE.CLOSE:
        this._handleClose(payload);
        return;
      case OPCODE.TEXT:
      case OPCODE.BINARY:
        if (this._fragmentOpcode !== 0) { this._fail(1002, 'neue Nachricht mitten in einer zerteilten'); return; }
        if (fin) { this._deliver(opcode, payload); return; }
        this._fragmentOpcode = opcode;
        this._fragments = [payload];
        this._fragmentLength = payload.length;
        return;
      case OPCODE.CONTINUATION: {
        if (this._fragmentOpcode === 0) { this._fail(1002, 'Fortsetzung ohne Anfang'); return; }
        this._fragmentLength += payload.length;
        if (this._fragmentLength > this.maxPayload) { this._fail(1009, 'Nachricht zu groß'); return; }
        this._fragments.push(payload);
        if (!fin) return;
        const whole = Buffer.concat(this._fragments, this._fragmentLength);
        const type = this._fragmentOpcode;
        this._fragments = [];
        this._fragmentLength = 0;
        this._fragmentOpcode = 0;
        this._deliver(type, whole);
        return;
      }
      default:
        this._fail(1002, `unbekannter Rahmen-Typ ${opcode}`);
    }
  }

  _deliver(opcode, payload) {
    if (payload.length > this.maxPayload) { this._fail(1009, 'Nachricht zu groß'); return; }
    // Text MUSS gültiges UTF-8 sein (§8.1). `isUtf8` steckt in Node
    // selbst — ohne die Prüfung ließe sich kaputtes UTF-8 durchreichen, und
    // die Gegenseite bekäme etwas anderes zu sehen, als hier ankam.
    if (opcode === OPCODE.TEXT && !isUtf8(payload)) { this._fail(1007, 'ungültiges UTF-8'); return; }
    this.emit('message', payload, opcode === OPCODE.BINARY);
  }

  _handleClose(payload) {
    if (payload.length === 1) { this._fail(1002, 'Schluss-Rahmen mit einem Byte'); return; }
    let code = 1005; // „ohne Nummer geschlossen"
    let reason = '';
    if (payload.length >= 2) {
      code = payload.readUInt16BE(0);
      if (!isValidCloseCode(code)) { this._fail(1002, `unerlaubte Schluss-Nummer ${code}`); return; }
      const rest = payload.subarray(2);
      if (!isUtf8(rest)) { this._fail(1007, 'ungültiges UTF-8 im Schluss-Grund'); return; }
      reason = rest.toString('utf8');
    }
    this._closeCode = code;
    this._closeReason = reason;
    // Höflich zurückgrüßen (§5.5.1) und dann auflegen.
    if (this.readyState === OPEN) {
      this.readyState = CLOSING;
      this._sendClose(code === 1005 ? 1000 : code, '');
    }
    this._endSoon();
  }
}

/**
 * Hängt sich an einen bestehenden HTTP-Server und macht aus dessen
 * Upgrade-Anfragen WebSocket-Leitungen.
 */
export class WebSocketServer extends EventEmitter {
  constructor({ server, maxPayload = DEFAULT_MAX_PAYLOAD } = {}) {
    super();
    if (!server) throw new Error('WebSocketServer braucht einen HTTP-Server');
    this.clients = new Set();
    this.maxPayload = maxPayload;
    this._server = server;
    this._onUpgrade = (req, socket, head) => this._handleUpgrade(req, socket, head);
    server.on('upgrade', this._onUpgrade);
  }

  _handleUpgrade(req, socket, head) {
    const headers = req.headers;
    const upgrade = String(headers.upgrade ?? '').toLowerCase();
    const connection = String(headers.connection ?? '').toLowerCase();
    const key = headers['sec-websocket-key'];
    const version = String(headers['sec-websocket-version'] ?? '');

    if (
      req.method !== 'GET'
      || upgrade !== 'websocket'
      || !connection.split(',').some((part) => part.trim() === 'upgrade')
      || version !== '13'
      || typeof key !== 'string'
      // Der Schlüssel ist immer 16 Byte in Base64 = 24 Zeichen (§4.1). Etwas
      // anderes ist kein WebSocket-Client, sondern ein Fehlgriff.
      || key.length !== 24
    ) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = createHash('sha1').update(key + HANDSHAKE_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n`
      + '\r\n',
    );

    // Kleine Rahmen sofort rausschicken statt sie zu sammeln — sonst holpert
    // die Signalisierung eines Anrufs um bis zu 40 ms je Nachricht.
    socket.setNoDelay(true);
    socket.setTimeout(0);

    const ws = new WebSocketConnection(socket, this.maxPayload);
    this.clients.add(ws);
    ws.on('close', () => this.clients.delete(ws));

    // Bytes, die schon mit der Upgrade-Anfrage hereinkamen, gehören bereits
    // zum WebSocket-Strom. Ohne diese Zeile ginge der erste Rahmen verloren,
    // wenn ein Client ihn direkt hinter den Handschlag hängt.
    if (head && head.length > 0) ws._onData(head);

    this.emit('connection', ws, req);
  }

  /** Alles zumachen — löst `close` aus (daran hängt der Heartbeat-Takt). */
  close(callback) {
    this._server.removeListener('upgrade', this._onUpgrade);
    for (const ws of this.clients) {
      try { ws.terminate(); } catch { /* egal */ }
    }
    this.clients.clear();
    this.emit('close');
    if (callback) callback();
  }
}

export default WebSocketServer;
