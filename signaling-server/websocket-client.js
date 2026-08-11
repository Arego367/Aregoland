// WebSocket-Client — dünne Anpassung auf Nodes eingebauten WebSocket
// (Aufgabe 991c). Ersetzt die Client-Hälfte von `ws`.
//
// Protokoll-Code steht hier KEINER: Node bringt WebSocket seit Fassung 22
// selbst mit, genau wie der Browser. Es fehlt nur die Form: der eingebaute
// meldet sich über `addEventListener`, unsere rund 30 Prüfläufe und der
// Knoten-Daemon sprechen die Melder-Form `on`/`once`/`off`. Diese Datei setzt
// die eine auf die andere — damit blieb jede Aufrufstelle unverändert.
//
// Zwillings-Datei: `daemon/websocket-client.js`. Die beiden sind absichtlich
// getrennt und nicht geteilt — Signalisierung und Knoten-Daemon werden als
// EIGENE Images ausgeliefert, ein Import über die Paketgrenze käme dort nicht
// mit. Wer hier etwas ändert, ändert es dort mit.

import { EventEmitter } from 'node:events';

export class WebSocket extends EventEmitter {
  constructor(url, options = undefined) {
    super();
    this.url = url;
    this.socket = new globalThis.WebSocket(url, options);
    // Wie `ws`: rohe Bytes kommen als Buffer an, nicht als Blob.
    this.socket.binaryType = 'arraybuffer';

    this.socket.addEventListener('open', () => this.emit('open'));
    this.socket.addEventListener('message', (event) => {
      const data = typeof event.data === 'string' ? event.data : Buffer.from(event.data);
      this.emit('message', data);
    });
    this.socket.addEventListener('close', (event) => this.emit('close', event.code, event.reason));
    this.socket.addEventListener('error', (event) => {
      // Ein unbehandeltes `error` wirft bei einem Melder — genau wie vorher bei
      // `ws`. Das ist Absicht: eine Leitung, deren Fehler niemand liest, ist
      // eine Waise, die still im Prüflauf hängen bleibt.
      this.emit('error', event?.error instanceof Error ? event.error : new Error(event?.message ?? 'WebSocket-Fehler'));
    });
  }

  get readyState() {
    return this.socket.readyState;
  }

  get bufferedAmount() {
    return this.socket.bufferedAmount;
  }

  send(data) {
    this.socket.send(data);
  }

  close(code, reason) {
    if (code === undefined) this.socket.close();
    else this.socket.close(code, reason);
  }

  /** Sofort kappen. Der eingebaute kennt nur das saubere Schließen. */
  terminate() {
    try { this.socket.close(); } catch { /* schon weg */ }
  }
}

export default WebSocket;
