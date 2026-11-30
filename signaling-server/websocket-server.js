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
//
// 5523a: daemon/websocket-server.js is this file's twin (the house node's own
// line) — daemon/ws-server-twin.smoke.mjs keeps them equal; a change
// here goes there too.

import { isUtf8 } from 'node:buffer';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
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
    if (typeof safe === 'string') {
      // 2298: written straight into the frame — one copy instead of two.
      const length = Buffer.byteLength(safe, 'utf8');
      this.frame = Buffer.allocUnsafe(frameHeaderLength(length) + length);
      const headerLength = writeFrameHeader(this.frame, OPCODE.TEXT, length, true);
      this.frame.write(safe, headerLength, 'utf8');
    } else {
      this.frame = buildFrame(OPCODE.BINARY, Buffer.from(safe));
    }
  }

  /** What one recipient costs while the frame is in flight to it (2298). */
  get byteLength() {
    return this.frame.length;
  }
}

/**
 * 2298: what the relay may have in flight, and what it holds back.
 *
 * THE FINDING. A fan-out writes one frame into every recipient's socket. The
 * frame is built once (`PreparedFrame`), but every socket's kernel send queue
 * holds a copy of its own until the peer has read it — so what is in flight is
 * frame size × recipients, and nothing bounded it. Measured (2107a, 2298a)
 * under the production cap: 128 KB to 5000 member devices got the server
 * OOM-killed, and with it every line of every person.
 *
 * THE BOUND. Bytes handed to a socket and not yet READ by the peer count
 * against `inFlightMax`. Read is the only point after which this process holds
 * nothing more for that recipient — before it the bytes sit in Node's queue, in
 * the kernel send queue or on the wire, and a slow reader keeps them there. It
 * is learned the way RFC 6455 offers: a ping goes out behind the frames, and its
 * pong comes back only once the peer has read everything before it
 * (`sendCounted`, `_confirm`).
 *
 * WHAT DOES NOT FIT RIGHT NOW WAITS — per recipient, in order. A recipient
 * whose queue is not empty gets every later frame behind it, so no frame ever
 * overtakes an earlier one at any line (MLS commits rely on that). The queues
 * are served in turn (`_pump`), so a large fan-out to one house does not hold a
 * call's signalling to somebody else behind it — both share the budget. A queue
 * holds only a reference; the frame's bytes are counted once in `held`,
 * however many queues it waits in.
 *
 * WHAT IS REFUSED is only a frame that cannot even wait: holding it would take
 * the frames held back together above `heldMax`. Nothing is sent of a refused
 * frame — all or nothing (P16) — and the caller tells the sender why (P14).
 *
 * A LINE THAT DOES NOT READ does not get to hold everybody else's budget. Once
 * one line is more than `peerMax` behind (unread plus waiting), it is closed
 * with 1013 "try again later" — the same thing the heartbeat does to a dead
 * line, only before it has eaten the budget. Its device reconnects and catches
 * up the way it does after any lost line (MLS resync, house snapshot).
 */
export class FanOutBudget {
  constructor({ inFlightMax, heldMax, peerMax }) {
    this.inFlightMax = inFlightMax;
    this.heldMax = heldMax;
    this.peerMax = peerMax;
    /** Bytes handed to sockets and not yet read by their peers. */
    this.inFlight = 0;
    /** Bytes of the frames waiting in some queue, each frame once. */
    this.held = 0;
    /** Lines with a non-empty queue, in the order they are served. */
    this._waiting = new Set();
    this._pumping = false;
  }

  /**
   * One fan-out. `targets` is `[{ peer, frame }]`, `frame` a `PreparedFrame`.
   * @returns `true` when every target has its frame sent or queued, `false`
   *          when nothing was sent because the frame could not be held.
   */
  relay(targets) {
    targets = targets.filter((t) => this._keeps(t.peer, t.frame.byteLength));
    let cost = 0;
    let mustWait = false;
    for (const t of targets) {
      cost += t.frame.byteLength;
      if (t.peer._fanOutQueue?.length) mustWait = true;
    }
    if (!mustWait && this.inFlight + cost <= this.inFlightMax) {
      for (const t of targets) this._send(t.peer, t.frame);
      return true;
    }
    let newlyHeld = 0;
    for (const f of new Set(targets.map((t) => t.frame))) {
      if (!f._waitingIn) newlyHeld += f.byteLength;
    }
    if (newlyHeld > 0 && this.held + newlyHeld > this.heldMax) return false;
    for (const t of targets) {
      if (t.peer.readyState !== OPEN) continue;
      if (!t.peer._fanOutQueue?.length && this._fits(t.frame)) { this._send(t.peer, t.frame); continue; }
      this._enqueue(t.peer, t.frame);
    }
    return true;
  }

  /** A peer has read `bytes`, or its line is gone. */
  release(bytes) {
    this.inFlight -= bytes;
    if (this.inFlight < 0) this.inFlight = 0;
    this._pump();
  }

  /** The line is gone: what waited for it will never be sent. */
  forget(peer) {
    const queue = peer._fanOutQueue;
    if (!queue?.length) return;
    peer._fanOutQueue = [];
    peer._queuedBytes = 0;
    this._waiting.delete(peer);
    for (const f of queue) this._unhold(f);
  }

  /** Whether `peer` may take `bytes` more — otherwise it is cut (see head). */
  _keeps(peer, bytes) {
    if (peer.readyState !== OPEN) return false;
    if ((peer._unreadBytes ?? 0) + (peer._queuedBytes ?? 0) + bytes <= this.peerMax) return true;
    peer.dropSlowReader?.();
    return false;
  }

  // A single frame above the bound still goes out alone — otherwise it would
  // wait for ever. `maxPayload` keeps that case away in practice.
  _fits(frame) {
    return this.inFlight === 0 || this.inFlight + frame.byteLength <= this.inFlightMax;
  }

  _send(peer, frame) {
    if (peer.readyState !== OPEN) return;
    this.inFlight += frame.byteLength;
    peer.sendCounted(frame, this);
  }

  _enqueue(peer, frame) {
    (peer._fanOutQueue ??= []).push(frame);
    peer._queuedBytes = (peer._queuedBytes ?? 0) + frame.byteLength;
    peer._fanOutBudget = this;
    this._waiting.add(peer);
    if (!frame._waitingIn) this.held += frame.byteLength;
    frame._waitingIn = (frame._waitingIn ?? 0) + 1;
  }

  _unhold(frame) {
    frame._waitingIn -= 1;
    if (frame._waitingIn === 0) this.held -= frame.byteLength;
  }

  _pump() {
    if (this._pumping) return;
    this._pumping = true;
    try {
      while (this._waiting.size > 0) {
        let sent = false;
        for (const peer of [...this._waiting]) {
          const queue = peer._fanOutQueue;
          if (peer.readyState !== OPEN || !queue?.length) { this.forget(peer); this._waiting.delete(peer); continue; }
          if (!this._fits(queue[0])) return;
          const frame = queue.shift();
          peer._queuedBytes -= frame.byteLength;
          this._unhold(frame);
          this._send(peer, frame);
          sent = true;
          // Served once this round: to the back of the line.
          this._waiting.delete(peer);
          if (queue.length) this._waiting.add(peer);
        }
        if (!sent) return;
      }
    } finally {
      this._pumping = false;
    }
  }
}

/**
 * 2320: what the server may hold of frames still ARRIVING, summed over every
 * line.
 *
 * THE FINDING. A line keeps what arrived of an unfinished frame until the rest
 * comes (`_chunks`), up to `maxPayload` per line — and nothing bounded the sum.
 * No login is needed for it: a frame is buffered before any `auth`. Measured
 * (2320) under the prod cap of 2 GiB: 195 raw lines, each a frame header
 * claiming 14 MiB and 13 MiB of it, never finished → the server OOM-killed,
 * and with it every line of every person.
 *
 * THE BOUND. A line reserves the frame it is receiving the moment its header
 * says how large it is — before the bytes are there, so what is refused never
 * costs memory. It holds the reservation, plus the parts of a message split
 * over several frames, until the message is whole or the line is gone. A
 * frame that arrives within one read never reserves at all.
 *
 * WHAT IS REFUSED is the line whose reservation would take the sum above
 * `max`: it is closed with 1013 and the reason (P14); its device reconnects
 * and sends again. Lines holding more than `smallMax` may only use `max -
 * reserve` — the last `reserve` bytes stay for small frames, so lines holding
 * the budget with large frames do not cut every line that sends a few bytes.
 */
export class ReceiveBudget {
  constructor({ max, reserve = 0, smallMax = 64 * 1024 }) {
    this.max = max;
    this.reserve = Math.min(reserve, max);
    this.smallMax = smallMax;
    /** Bytes reserved by all lines together. */
    this.held = 0;
  }

  /**
   * A line moves its reservation from `from` to `to` bytes.
   * @returns `false` when it would take the sum above the bound — then
   *          nothing changed.
   */
  move(from, to) {
    const delta = to - from;
    if (delta > 0) {
      const limit = to > this.smallMax ? this.max - this.reserve : this.max;
      if (this.held + delta > limit) return false;
    }
    this.held += delta;
    if (this.held < 0) this.held = 0;
    return true;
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

/**
 * 2943: a line that does not read may not pile up direct sends (answers to its
 * own pings, `joined`, presence) without end — past this many unwritten bytes
 * it is closed like a slow fan-out reader. One frame of the largest size still
 * fits into an empty queue.
 */
const SEND_BUFFER_MAX = 16 * 1024 * 1024;

/**
 * 2943: a message split into many frames. Each part costs bookkeeping beyond
 * its bytes (an empty continuation frame carried 0 bytes and was never
 * charged), so every part is charged this much against the receive budget,
 * and a message may have at most `FRAGMENT_COUNT_MAX` parts.
 */
const FRAGMENT_OVERHEAD = 256;
const FRAGMENT_COUNT_MAX = 1024;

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

function frameHeaderLength(length) {
  return length < 126 ? 2 : length < 65536 ? 4 : 10;
}

/** Writes the frame header at the start of `target` and returns its length. */
function writeFrameHeader(target, opcode, length, fin) {
  if (length < 126) {
    target[1] = length;
  } else if (length < 65536) {
    target[1] = 126;
    target.writeUInt16BE(length, 2);
  } else {
    target[1] = 127;
    target.writeBigUInt64BE(BigInt(length), 2);
  }
  // Server-to-client frames are NOT masked (RFC 6455 §5.1) — masking only
  // protects intermediaries from client data smuggled in.
  target[0] = (fin ? 0x80 : 0x00) | opcode;
  return frameHeaderLength(length);
}

function buildFrame(opcode, payload, fin = true) {
  const header = Buffer.allocUnsafe(frameHeaderLength(payload.length));
  writeFrameHeader(header, opcode, payload.length, fin);
  return Buffer.concat([header, payload], header.length + payload.length);
}

/** 2298: how many bytes the frame at the head of `buf` needs, header included. */
function frameNeed(buf) {
  if (buf.length < 2) return 2;
  const len7 = buf[1] & 0x7f;
  const ext = len7 === 126 ? 2 : len7 === 127 ? 8 : 0;
  if (buf.length < 2 + ext) return 2 + ext;
  const length = len7 === 126 ? buf.readUInt16BE(2)
    : len7 === 127 ? Number(buf.readBigUInt64BE(2)) : len7;
  return 2 + ext + ((buf[1] & 0x80) ? 4 : 0) + length;
}

/**
 * Eine offene Leitung. Erbt von EventEmitter, damit `ws.on('message', …)` wie
 * bisher funktioniert — und damit `server.js` weiterhin eigene Felder
 * (`isAlive`, `_rooms`, …) direkt daranhängen kann.
 */
export class WebSocketConnection extends EventEmitter {
  constructor(socket, maxPayload, receiveBudget = null) {
    super();
    this.socket = socket;
    this.readyState = OPEN;
    this.maxPayload = maxPayload;
    // 2320: what this line holds of a message still arriving (`ReceiveBudget`).
    this._receiveBudget = receiveBudget;
    this._receiving = 0;

    this._pending = Buffer.alloc(0);
    // 2298: what arrived of the frame at the head, joined only once it is whole.
    this._chunks = [];
    this._chunkBytes = 0;
    this._needBytes = 2;
    /** Teile einer zerteilten Nachricht, bis der Schluss-Rahmen kommt. */
    this._fragments = [];
    this._fragmentLength = 0;
    this._fragmentCount = 0;
    this._fragmentOpcode = 0;
    this._closeTimer = null;
    this._closeSent = false;
    this._closeCode = 1006; // „weg, ohne Schluss-Rahmen" — bis wir es besser wissen
    this._closeReason = '';
    // 2298: read confirmation for the fan-out budget (`FanOutBudget`).
    /** Bytes sent with `sendCounted` since the last confirmation ping. */
    this._counted = 0;
    this._countedBudget = null;
    this._confirmScheduled = false;
    /** Pings not yet answered, oldest first: `{ seq, bytes, budget }`. */
    this._confirmQueue = [];
    this._pingSeq = 0n;
    // 2943: every ping carries a tag only this server can compute — a pong
    // the peer made up (a number it never got) confirms nothing.
    this._pingKey = randomBytes(16);
    /** Bytes sent with `sendCounted` and not yet confirmed as read. */
    this._unreadBytes = 0;

    socket.on('data', (chunk) => this._onData(chunk));
    // 'end' = die Gegenseite schickt nichts mehr, 'close' = die Leitung ist weg.
    // BEIDE müssen den Socket wirklich abräumen: bleibt nach einem 'end' nur
    // unsere Buchführung stehen und der Socket offen, sammelt der Server über
    // Tage halb offene Leitungen an (gemessen — der Verbindungszähler des
    // HTTP-Servers ging nicht mehr runter).
    socket.on('close', () => this._destroy());
    socket.on('end', () => this._destroy());
    socket.on('error', (err) => {
      this._emitError(err);
      this._destroy();
    });
  }

  /** Wie viele Byte noch nicht rausgeschrieben sind — die Staudruck-Anzeige. */
  get bufferedAmount() {
    return this.socket.writableLength ?? 0;
  }

  /** 2943: the line does not read what it gets — closed, nothing more queued. */
  _overBuffered() {
    if ((this.socket.writableLength ?? 0) <= SEND_BUFFER_MAX) return false;
    this.dropSlowReader();
    return true;
  }

  send(data) {
    if (this.readyState !== OPEN) return;
    if (this._overBuffered()) return;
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

  /**
   * 2298: a frame whose bytes count against `budget` until the peer has read
   * them. One confirmation ping follows all frames sent to this line in the
   * same turn; its pong releases them (`_confirm`).
   */
  sendCounted(prepared, budget) {
    if (this.readyState !== OPEN) { budget.release(prepared.byteLength); return; }
    if (this._countedBudget && this._countedBudget !== budget) this._flushConfirm();
    this._countedBudget = budget;
    this._counted += prepared.byteLength;
    this._unreadBytes += prepared.byteLength;
    this._write(prepared.frame);
    if (!this._confirmScheduled) {
      this._confirmScheduled = true;
      queueMicrotask(() => this._flushConfirm());
    }
  }

  _flushConfirm() {
    this._confirmScheduled = false;
    if (this._counted === 0) return;
    const entry = { seq: 0n, bytes: this._counted, budget: this._countedBudget };
    this._counted = 0;
    this._countedBudget = null;
    if (this.readyState !== OPEN) { entry.budget.release(entry.bytes); return; }
    entry.seq = this._writePing();
    this._confirmQueue.push(entry);
  }

  /**
   * Every ping carries a sequence number — the heartbeat's too. A pong names
   * the newest ping the peer has answered, and everything sent before that
   * ping has been read. RFC 6455 §5.5.3 lets a peer answer only the most
   * recent of several pings; with a number in every ping, such a pong still
   * confirms all of them.
   */
  _writePing() {
    this._pingSeq += 1n;
    const payload = Buffer.allocUnsafe(16);
    payload.writeBigUInt64BE(this._pingSeq);
    this._pingTag(payload.subarray(0, 8)).copy(payload, 8);
    this._write(buildFrame(OPCODE.PING, payload));
    return this._pingSeq;
  }

  /** 2943: 8 bytes keyed on this line's secret — see `_pingKey`. */
  _pingTag(seqBytes) {
    return createHmac('sha256', this._pingKey).update(seqBytes).digest().subarray(0, 8);
  }

  _confirm(payload) {
    if (payload.length !== 16 || this._confirmQueue.length === 0) return;
    const seq = payload.readBigUInt64BE(0);
    // 2943: only a pong for a ping this line really got releases anything. A
    // made-up number (2^64-1) used to release every counted frame unread, and
    // the fan-out budget never tripped for a line that never read.
    if (seq > this._pingSeq) return;
    if (!timingSafeEqual(payload.subarray(8, 16), this._pingTag(payload.subarray(0, 8)))) return;
    while (this._confirmQueue.length > 0 && this._confirmQueue[0].seq <= seq) {
      const entry = this._confirmQueue.shift();
      this._unreadBytes -= entry.bytes;
      entry.budget.release(entry.bytes);
    }
  }

  /** Everything this line still owed the budget — it will never be read now. */
  _releaseAllCounted() {
    const queue = this._confirmQueue;
    this._confirmQueue = [];
    this._unreadBytes = 0;
    if (this._counted > 0) {
      const budget = this._countedBudget;
      const bytes = this._counted;
      this._counted = 0;
      this._countedBudget = null;
      budget.release(bytes);
    }
    for (const entry of queue) entry.budget.release(entry.bytes);
  }

  /**
   * 2298: this line reads too slowly for the fan-out budget (`peerMax`). What
   * it owed the budget is free at once. The reason goes out behind what it has
   * not read yet, and the line gets a few seconds to read up to it — cutting
   * the socket straight away would throw the reason away with the rest.
   */
  dropSlowReader() {
    if (this.readyState !== OPEN) return;
    this.readyState = CLOSING;
    this._closeCode = 1013;
    this._closeReason = 'Leitung liest zu langsam';
    this._sendClose(1013, 'Leitung liest zu langsam');
    this._releaseAllCounted();
    this._fanOutBudget?.forget(this);
    this._endSoon(5000);
  }

  ping(data) {
    if (this.readyState !== OPEN) return;
    if (this._overBuffered()) return;
    if (data === undefined) { this._writePing(); return; }
    this._write(buildFrame(OPCODE.PING, Buffer.from(data)));
  }

  pong(data = Buffer.alloc(0)) {
    if (this.readyState !== OPEN) return;
    if (this._overBuffered()) return;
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

  /** 2320: an `error` nobody listens to is thrown — and takes every line down. */
  _emitError(err) {
    if (this.listenerCount('error') > 0) this.emit('error', err);
  }

  _write(frame) {
    try {
      this.socket.write(frame);
    } catch (err) {
      this._emitError(err);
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
    this._emitError(new Error(`WebSocket-Protokollfehler ${code}: ${reason}`));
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
    this._releaseReceiving();
    if (schonZu) return;
    this._releaseAllCounted();
    this._fanOutBudget?.forget(this);
    this.emit('close', this._closeCode, this._closeReason);
  }

  /* ------------------------------------------------------------ Rahmen lesen */

  _onData(chunk) {
    if (this._refused) return;
    // 2298: the pieces of a frame are joined ONCE, when it is whole. Joining
    // at every TCP chunk copied everything received so far each time —
    // quadratic: a 1 MB frame in 64 KB chunks left 8.5 MB behind, a frame of
    // the largest allowed size about 50 MB, and under the container's cap that
    // alone was enough to get the server killed (measured, 2298a).
    if (chunk.length > 0) { this._chunks.push(chunk); this._chunkBytes += chunk.length; }
    if (this._chunkBytes < this._needBytes) return;
    this._pending = this._chunks.length === 1 ? this._chunks[0] : Buffer.concat(this._chunks, this._chunkBytes);
    this._chunks = [];
    this._chunkBytes = 0;
    // Solange ein vollständiger Rahmen im Puffer liegt, wird er verarbeitet.
    // `subarray` schneidet nur einen Ausschnitt, es wird nichts umkopiert.
    for (;;) {
      if (this.readyState === CLOSED) return;
      const consumed = this._readFrame(this._pending);
      if (consumed === 0) break;          // noch nicht genug Bytes da
      this._pending = this._pending.subarray(consumed);
    }
    if (this.readyState === CLOSED) return;
    this._needBytes = frameNeed(this._pending);
    if (this._pending.length > 0) {
      this._chunks.push(this._pending);
      this._chunkBytes = this._pending.length;
    }
    this._pending = Buffer.alloc(0);
    // 2320: what stays across reads — the frame at the head as its header
    // announces it, and the parts of a split message — is reserved now.
    // 2943: … each part of it charged a fixed overhead on top of its bytes.
    const keep = (this._chunkBytes > 0 ? this._needBytes : 0) + this._fragmentLength
      + this._fragmentCount * FRAGMENT_OVERHEAD;
    if (!this._reserveReceiving(keep)) this._refuseReceiving();
  }

  /** 2320: move this line's reservation to `bytes`; `false` when refused. */
  _reserveReceiving(bytes) {
    if (!this._receiveBudget || bytes === this._receiving) return true;
    if (!this._receiveBudget.move(this._receiving, bytes)) return false;
    this._receiving = bytes;
    return true;
  }

  _releaseReceiving() {
    this._reserveReceiving(0);
  }

  /**
   * 2320: the receive budget is full. What arrived is dropped, nothing more is
   * read, and the line is closed with the reason — its device reconnects and
   * sends again.
   */
  _refuseReceiving() {
    this._refused = true;
    this._chunks = [];
    this._chunkBytes = 0;
    this._fragments = [];
    this._fragmentLength = 0;
    this._fragmentCount = 0;
    this._fragmentOpcode = 0;
    this._releaseReceiving();
    try { this.socket.pause(); } catch { /* schon weg */ }
    this._fail(1013, 'Server gerade voll, gleich erneut senden');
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
    // 2298: unmasked where it lies. The bytes are this connection's own (a
    // chunk from the socket or the join of several) and are read exactly once;
    // a copy per frame doubled what a large frame costs while it is handled.
    const payload = buf.subarray(offset, offset + length);
    for (let i = 0; i < length; i += 1) payload[i] ^= mask[i & 3];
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
        this._confirm(payload);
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
        // 2943: a part is copied out of the read chunk — kept as a view, a
        // part of a few bytes held the whole chunk it arrived in alive.
        this._fragments = payload.length > 0 ? [Buffer.from(payload)] : [];
        this._fragmentLength = payload.length;
        this._fragmentCount = 1;
        return;
      case OPCODE.CONTINUATION: {
        if (this._fragmentOpcode === 0) { this._fail(1002, 'Fortsetzung ohne Anfang'); return; }
        this._fragmentLength += payload.length;
        this._fragmentCount += 1;
        if (this._fragmentLength > this.maxPayload) { this._fail(1009, 'Nachricht zu groß'); return; }
        if (this._fragmentCount > FRAGMENT_COUNT_MAX) { this._fail(1009, 'Nachricht in zu viele Teile zerteilt'); return; }
        if (payload.length > 0) this._fragments.push(fin ? payload : Buffer.from(payload));
        if (!fin) return;
        const whole = Buffer.concat(this._fragments, this._fragmentLength);
        const type = this._fragmentOpcode;
        this._fragments = [];
        this._fragmentLength = 0;
        this._fragmentCount = 0;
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
  constructor({ server, maxPayload = DEFAULT_MAX_PAYLOAD, receiveBudget = null } = {}) {
    super();
    if (!server) throw new Error('WebSocketServer braucht einen HTTP-Server');
    this.clients = new Set();
    this.maxPayload = maxPayload;
    this.receiveBudget = receiveBudget;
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

    const ws = new WebSocketConnection(socket, this.maxPayload, this.receiveBudget);
    this.clients.add(ws);
    ws.on('close', () => this.clients.delete(ws));

    this.emit('connection', ws, req);

    // Bytes, die schon mit der Upgrade-Anfrage hereinkamen, gehören bereits
    // zum WebSocket-Strom. Ohne diese Zeile ginge der erste Rahmen verloren,
    // wenn ein Client ihn direkt hinter den Handschlag hängt.
    // 2320: read only AFTER `connection`, once the caller's listeners stand.
    // Read before it, a protocol error in the first packet was an `error`
    // event nobody listened to — thrown, and the whole server was gone (the
    // 2320 rig: one raw line whose frame came with the handshake). A message
    // in it was emitted before its `message` listener and lost.
    if (head && head.length > 0) ws._onData(head);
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
