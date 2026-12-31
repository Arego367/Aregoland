// WebSocket-Client des Daemons. Aufgaben:
// 1. Verbinden zum Signaling-Server (wsUrl).
// 2. `node_auth` mit ECDSA-Signatur senden (siehe Server-Pattern für
//    verifyNodeSignature in server.js).
// 3. Bei Erfolg den scoped_rooms beitreten (nur falls gesetzt — Haus-weite
//    Knoten lassen die Liste leer, der Server fan-outet den Verkehr
//    serverseitig über `nodeSocketsBySpaceId`, kein Join nötig).
// 4. Eingehende Nachrichten an den Handler-Stack delegieren.
// 5. Reconnect mit exponentiellem Backoff (2912x): ab `reconnectDelayMs`
//    verdoppelt, gedeckelt bei RECONNECT_MAX_MS, zurück auf den Anfang nach
//    `node_auth_ok`. Nach `node_auth_error` (Knoten widerrufen, Uhr falsch)
//    wartet er mindestens AUTH_ERROR_MIN_DELAY_MS — vorher hämmerte ein
//    widerrufener Knoten alle 5 s auf den Server, für immer.
// 6. Lebenszeichen (2912x): alle HEARTBEAT_MS ein App-Level-`ping` (der Server
//    antwortet `pong`, Aufgabe 455). Kommt in PONG_TIMEOUT_MS nichts zurück,
//    gilt die Leitung als halb-offen und wird neu aufgebaut — vorher sah ein
//    toter TCP-Pfad wie offen aus (`readyState === 1`) und der Knoten empfing
//    still nichts mehr.
// 7. 6297: eine Leitung endet auf genau einem Weg (`gone`), aus ihrem `close`,
//    aus einem `error` vor dem `open` oder aus `drop` (Lebenszeichen weg,
//    Anmeldung nicht in LOGIN_TIMEOUT_MS) — vorher plante nur `close` den neuen
//    Versuch, und Nodes eingebauter WebSocket meldete einen gescheiterten
//    Handshake nur mit `error`: der Knoten blieb 16 h weg.

import { WebSocket } from './websocket-client.js';
import { importPrivateKey, signWithKey } from './identity.js';
import { STATUS_EVERY_MS } from './load.js';

const RECONNECT_MAX_MS = 5 * 60_000;
const AUTH_ERROR_MIN_DELAY_MS = 5 * 60_000;
const AUTH_ERROR_MAX_DELAY_MS = 60 * 60_000;
const HEARTBEAT_MS = 30_000;
const PONG_TIMEOUT_MS = 15_000;
/**
 * 6297: a line not logged in (node_auth_ok) this long after `new WebSocket` is
 * dropped and rebuilt — a handshake that hangs or a server that never answers
 * `node_auth` no longer holds the node away for good (the 6252 shape of nest-line.js).
 */
export const LOGIN_TIMEOUT_MS = 30_000;

/**
 * 5567: what the node key signs for its house line address (mirror: the core's
 * `canonicalNodeHouseLineString`, signaling-server/server.js `nodeHouseLineString`).
 */
export function canonicalNodeHouseLineString(nodeId, url) {
  return `${nodeId}:node-house-line:v1:${url}`;
}

export function createWsClient({ wsUrl, identity, pairing, handlers, reconnectDelayMs, log, livekit = null, pageUrl = null, houseLineUrl = null, heartbeatMs = HEARTBEAT_MS, pongTimeoutMs = PONG_TIMEOUT_MS, loginTimeoutMs = LOGIN_TIMEOUT_MS, onAuthOk = null, onRevoked = null, onHouseClosed = null, load = null, statusEveryMs = STATUS_EVERY_MS, kind = 'main', onOut = null, onLineDown = null }) {
  let ws = null;
  let stopped = false;
  let signKey = null;
  let reconnectTimer = null;
  const baseDelay = Number.isFinite(reconnectDelayMs) && reconnectDelayMs > 0 ? reconnectDelayMs : 5000;
  let nextDelay = baseDelay;
  let authErrors = 0;
  let heartbeatTimer = null;
  let pongTimer = null;
  let statusTimer = null;
  let loginTimer = null;
  // 6297: ends the current line and schedules the next — set per line by connect().
  let dropLine = null;

  function stopHeartbeat() {
    clearInterval(heartbeatTimer);
    clearTimeout(pongTimer);
    clearInterval(statusTimer);
    heartbeatTimer = null;
    pongTimer = null;
    statusTimer = null;
  }

  // 3510j: every frame out goes through here, so the load meter sees what the
  // node hands on to members (load.js).
  // 5645a: `onOut(obj)` hands the node's own frames to a member also over the
  // house line (house-node-line.js `copyOut`) — whether our server's line is
  // up or not; true when a member line took it. The frame counts once.
  function sendFrame(obj) {
    let copied = false;
    if (onOut) {
      try { copied = onOut(obj) === true; } catch (err) { log(`[ws] Haus-Leitung: ${err.message}`); }
    }
    if (!ws || ws.readyState !== 1) {
      if (copied) load?.noteSent(obj);
      return copied;
    }
    try { ws.send(JSON.stringify(obj)); } catch (err) { log(`[ws] send-Fehler: ${err.message}`); if (copied) load?.noteSent(obj); return copied; }
    load?.noteSent(obj);
    return true;
  }

  // 3510j: the node's status, right after login and then every minute.
  function startStatus(sock) {
    if (!load) return;
    clearInterval(statusTimer);
    const report = () => { if (ws === sock) sendFrame(load.statusFrame()); };
    report();
    statusTimer = setInterval(report, statusEveryMs);
  }

  function startHeartbeat(sock) {
    stopHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (ws !== sock || sock.readyState !== 1) return;
      try { sock.send(JSON.stringify({ type: 'ping' })); } catch { return; }
      if (pongTimer) return;
      pongTimer = setTimeout(() => {
        pongTimer = null;
        if (ws !== sock) return;
        log('[ws] kein Lebenszeichen vom Server — Leitung wird neu aufgebaut');
        // The built-in WebSocket has no hard kill: terminate() is a clean close
        // that waits for the peer's close frame. A half-open peer never sends
        // it, so 'close' may not fire for many minutes. drop() unhooks the
        // socket and reconnects at once; its late 'close' is ignored.
        dropLine?.('kein Lebenszeichen');
      }, pongTimeoutMs);
    }, heartbeatMs);
  }

  /** Any frame from the server is a sign of life. */
  function noteAlive() {
    clearTimeout(pongTimer);
    pongTimer = null;
  }

  async function ensureSignKey() {
    if (!signKey) signKey = await importPrivateKey(identity.privateKeyJwk);
    return signKey;
  }

  async function authenticate() {
    const ts = Date.now();
    const key = await ensureSignKey();
    const sig = await signWithKey(key, `node-auth|${pairing.node_id}|${ts}`);
    // 5567: the house line's address (HOUSE_LINE_URL), signed by the node key
    // so a member takes it from the house grant, never on the server's word.
    const houseLine = houseLineUrl
      ? { url: houseLineUrl, sig: await signWithKey(key, canonicalNodeHouseLineString(pairing.node_id, houseLineUrl)) }
      : null;
    ws.send(JSON.stringify({
      type: 'node_auth',
      node_id: pairing.node_id,
      timestamp: ts,
      signature: sig,
      // SFU-Inserat (Aufgabe 529): Hostet dieser Knoten eine LiveKit-SFU,
      // teilt er dem Server die öffentliche URL + den Mesh→SFU-Schwellwert mit.
      // Der Server (Folge-Schritt) gibt das den Clients beim `space_call_joined`
      // mit, damit sie ab dem Schwellwert auf die SFU dieses Knotens wechseln.
      // Das `secret` bleibt lokal — es verlässt den Knoten nie. Additiv: ältere
      // Server ignorieren das Feld, die Signatur deckt es nicht ab.
      // 3510fl: with the capacity it carries and whether it forwards to other servers.
      ...(livekit ? { sfu: { url: livekit.url, threshold: livekit.sfuThreshold, ...(livekit.capacity ? { capacity: livekit.capacity } : {}), forward: livekit.forward === true } } : {}),
      // 3400t: where this node serves the house's public page. Additive like
      // `sfu`; the server takes it in 3400v (short name → this address).
      ...(pageUrl ? { page: { url: pageUrl } } : {}),
      // 3510aj: what this node is for ('main' | 'traffic') — additive like `sfu`.
      kind,
      // 5567: where members reach this node's house line — additive like `page`.
      ...(houseLine ? { house_line: houseLine } : {}),
    }));
  }

  function joinScopedRooms() {
    // Haus-weite Knoten (leere scoped_rooms) brauchen keinen Join — der Server
    // verteilt ihren Verkehr direkt über `nodeSocketsBySpaceId`. Nur scoped
    // Knoten joinen ihre konkreten Räume, damit der Daemon-Log die Bindung
    // sichtbar macht.
    if (!pairing.scoped_rooms?.length) return;
    for (const room of pairing.scoped_rooms) {
      try {
        ws.send(JSON.stringify({ type: 'join', roomId: room }));
        log(`[ws] join room ${room}`);
      } catch (err) {
        log(`[ws] join ${room} fehlgeschlagen: ${err.message}`);
      }
    }
  }

  async function onMessage(raw) {
    noteAlive();
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    // 2912x: the answer to our own heartbeat — never into the handler stack
    // (its default branch would log every pong into the messages table).
    if (msg?.type === 'pong') return;
    load?.noteReceived(String(msg?.type ?? ''));
    if (msg.type === 'node_auth_error') {
      authErrors += 1;
      log(`[ws] node_auth_error: ${msg.error ?? 'unbekannt'} — Verbindung wird geschlossen`);
      dropLine?.('Anmeldung abgelehnt');
      // 3510cn: the house took this node off while it was away — its keys go.
      // 5530w: … or the house was closed; the reason tells the two ways apart.
      if (msg.error === 'node_revoked' && typeof onRevoked === 'function') onRevoked('login');
      return;
    }
    // 3510cn: … or right now, on this line (DELETE /space-node).
    if (msg.type === 'space_node_revoked' && msg.node_id === pairing.node_id) {
      log('[ws] Knoten wurde aus dem Haus entfernt');
      if (typeof onRevoked === 'function') onRevoked();
      return;
    }
    // 5530iw: the house is closed; the line stays for the last notices, the page goes now.
    if (msg.type === 'node_house_closed' && msg.space_id === pairing.space_id) {
      log('[ws] Das Haus wurde geschlossen');
      onHouseClosed?.();
      return;
    }
    if (msg.type === 'node_auth_ok') {
      log(`[ws] node_auth_ok — Knoten ${msg.node_id} online für Space ${msg.space_id}`);
      clearTimeout(loginTimer);
      loginTimer = null;
      nextDelay = baseDelay;
      authErrors = 0;
      joinScopedRooms();
      startStatus(ws);
      // 2702x: the Wünsche module asks the founder for what it missed while away.
      if (typeof onAuthOk === 'function') {
        try { await onAuthOk(msg); } catch (err) { log(`[ws] onAuthOk-Fehler: ${err.message}`); }
      }
      return;
    }
    try {
      await handlers.dispatch(msg, (obj) => { sendFrame(obj); });
    } catch (err) {
      log(`[ws] Handler-Fehler bei ${msg.type}: ${err.message}`);
    }
  }

  function connect() {
    if (stopped) return;
    log(`[ws] Verbinde zu ${wsUrl} …`);
    let sock;
    try {
      sock = new WebSocket(wsUrl);
    } catch (err) {
      log(`[ws] Verbindung fehlgeschlagen: ${err.message}`);
      scheduleReconnect();
      return;
    }
    ws = sock;
    let opened = false;

    // 6297: the one way a line ends. Runs at most once per socket (it unhooks
    // the socket from `ws`), from its `close`, an `error` before `open`, or
    // `drop` — so a reconnect is scheduled even when the socket never fires
    // `close` (a failed handshake on Node's built-in WebSocket fires only
    // `error`; a hanging handshake fires nothing).
    const gone = (why) => {
      if (ws !== sock) return; // an older socket — its successor is already running
      ws = null;
      dropLine = null;
      clearTimeout(loginTimer);
      loginTimer = null;
      stopHeartbeat();
      log(`[ws] Leitung weg (${why})`);
      // 5528b: a line that was up and broke counts for house monitoring.
      if (opened) { try { onLineDown?.(); } catch { /* counted nothing */ } }
      scheduleReconnect();
    };
    const drop = (why) => {
      if (ws !== sock) return;
      gone(why);
      try { sock.terminate(); } catch {}
    };
    dropLine = drop;
    clearTimeout(loginTimer);
    loginTimer = setTimeout(() => drop(`nicht angemeldet nach ${Math.round(loginTimeoutMs / 1000)} s`), loginTimeoutMs);
    loginTimer.unref?.();

    sock.on('open', () => {
      opened = true;
      if (ws !== sock) return;
      startHeartbeat(sock);
      authenticate().catch((err) => {
        log(`[ws] authenticate-Fehler: ${err.message}`);
        drop('Anmeldung nicht möglich');
      });
    });
    sock.on('message', (raw) => {
      if (ws !== sock) return;
      return onMessage(raw);
    });
    sock.on('error', (err) => {
      log(`[ws] Socket-Fehler: ${err?.message ?? 'unbekannt'}`);
      if (!opened) gone('Fehler vor dem Öffnen');
    });
    sock.on('close', (code, reason) => {
      log(`[ws] geschlossen (code=${code}, reason=${reason?.toString() ?? ''})`);
      gone(`geschlossen, Code ${code ?? '?'}`);
    });
  }

  function scheduleReconnect() {
    if (stopped) return;
    clearTimeout(reconnectTimer);
    let delay = nextDelay;
    if (authErrors > 0) {
      // Refused by the server: slow, and slower with every refusal in a row.
      delay = Math.min(AUTH_ERROR_MAX_DELAY_MS, AUTH_ERROR_MIN_DELAY_MS * 2 ** Math.min(authErrors - 1, 4));
    }
    nextDelay = Math.min(RECONNECT_MAX_MS, nextDelay * 2);
    log(`[ws] neuer Versuch in ${Math.round(delay / 1000)} s`);
    reconnectTimer = setTimeout(connect, delay);
  }

  return {
    start() {
      stopped = false;
      connect();
    },
    stop() {
      stopped = true;
      clearTimeout(reconnectTimer);
      clearTimeout(loginTimer);
      loginTimer = null;
      dropLine = null;
      stopHeartbeat();
      try { ws?.close(); } catch {}
    },
    isOpen() {
      return !!ws && ws.readyState === 1;
    },
    /** 2702x: a frame from outside a dispatch (the Wünsche socket). False when the line is down. */
    send(obj) {
      return sendFrame(obj);
    },
  };
}
