// WebSocket-Client des Daemons. Aufgaben:
// 1. Verbinden zum Signaling-Server (wsUrl).
// 2. `node_auth` mit ECDSA-Signatur senden (siehe Server-Pattern für
//    verifyNodeSignature in server.js).
// 3. Bei Erfolg den scoped_rooms beitreten (nur falls gesetzt — Haus-weite
//    Knoten lassen die Liste leer, der Server fan-outet den Verkehr
//    serverseitig über `nodeSocketsBySpaceId`, kein Join nötig).
// 4. Eingehende Nachrichten an den Handler-Stack delegieren.
// 5. Reconnect mit linearem Backoff.

import { WebSocket } from './websocket-client.js';
import { importPrivateKey, signWithKey } from './identity.js';

export function createWsClient({ wsUrl, identity, pairing, handlers, reconnectDelayMs, log, livekit = null }) {
  let ws = null;
  let stopped = false;
  let signKey = null;
  let reconnectTimer = null;

  async function ensureSignKey() {
    if (!signKey) signKey = await importPrivateKey(identity.privateKeyJwk);
    return signKey;
  }

  async function authenticate() {
    const ts = Date.now();
    const key = await ensureSignKey();
    const sig = await signWithKey(key, `node-auth|${pairing.node_id}|${ts}`);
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
      ...(livekit ? { sfu: { url: livekit.url, threshold: livekit.sfuThreshold } } : {}),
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
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'node_auth_error') {
      log(`[ws] node_auth_error: ${msg.error ?? 'unbekannt'} — Verbindung wird geschlossen`);
      try { ws.close(); } catch {}
      return;
    }
    if (msg.type === 'node_auth_ok') {
      log(`[ws] node_auth_ok — Knoten ${msg.node_id} online für Space ${msg.space_id}`);
      joinScopedRooms();
      return;
    }
    try {
      await handlers.dispatch(msg, (obj) => {
        try { ws?.send(JSON.stringify(obj)); } catch (err) { log(`[ws] send-Fehler: ${err.message}`); }
      });
    } catch (err) {
      log(`[ws] Handler-Fehler bei ${msg.type}: ${err.message}`);
    }
  }

  function connect() {
    if (stopped) return;
    log(`[ws] Verbinde zu ${wsUrl} …`);
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      log(`[ws] Verbindung fehlgeschlagen: ${err.message}`);
      scheduleReconnect();
      return;
    }
    ws.on('open', () => {
      authenticate().catch((err) => {
        log(`[ws] authenticate-Fehler: ${err.message}`);
        try { ws.close(); } catch {}
      });
    });
    ws.on('message', onMessage);
    ws.on('error', (err) => {
      log(`[ws] Socket-Fehler: ${err.message}`);
    });
    ws.on('close', (code, reason) => {
      log(`[ws] geschlossen (code=${code}, reason=${reason?.toString() ?? ''})`);
      ws = null;
      scheduleReconnect();
    });
  }

  function scheduleReconnect() {
    if (stopped) return;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, reconnectDelayMs);
  }

  return {
    start() {
      stopped = false;
      connect();
    },
    stop() {
      stopped = true;
      clearTimeout(reconnectTimer);
      try { ws?.close(); } catch {}
    },
    isOpen() {
      return !!ws && ws.readyState === 1;
    },
  };
}
