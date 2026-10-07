// Smoke test: a half-open line is rebuilt after the pong timeout.
//
// The server here completes the WebSocket handshake and then goes deaf: it
// reads every frame (ping, node_auth, the close frame) and never answers —
// no pong, no close frame, no TCP reset. That is what a peer that vanished
// behind a NAT looks like. Node's built-in WebSocket has no hard kill, so a
// close on such a line stays CLOSING and never fires 'close'; the client must
// not wait for it and must dial again on its own.
//
// Checked:
//   1. after heartbeat + pong timeout the client opens a SECOND connection;
//   2. isOpen() is true again on the new line.
//
// Run: node daemon/ws-halfopen.smoke.mjs

import net from 'node:net';
import crypto from 'node:crypto';
import { createWsClient } from './ws-client.js';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
let connections = 0;
const sockets = [];

const server = net.createServer((s) => {
  sockets.push(s);
  s.once('data', (buf) => {
    const key = /sec-websocket-key: *([^\r\n]+)/i.exec(buf.toString())?.[1]?.trim();
    if (!key) { s.destroy(); return; }
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    connections += 1;
    s.on('data', () => {}); // deaf: never pong, never answer the close frame
  });
  s.on('error', () => {});
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const keys = await globalThis.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privateKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', keys.privateKey);

const client = createWsClient({
  wsUrl: `ws://127.0.0.1:${port}`,
  identity: { privateKeyJwk },
  pairing: { node_id: 'smoke-node', scoped_rooms: [] },
  handlers: { dispatch: async () => {} },
  reconnectDelayMs: 100,
  heartbeatMs: 150,
  pongTimeoutMs: 200,
  log: () => {},
});

let failed = 0;
function check(cond, label) {
  if (cond) console.log(`  ok  ${label}`);
  else { failed += 1; console.log(`  FAIL ${label}`); }
}

client.start();
const deadline = Date.now() + 5000;
while (connections < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
check(connections >= 2, `half-open line is rebuilt (connections=${connections})`);
await new Promise((r) => setTimeout(r, 50));
check(client.isOpen(), 'client is open on the new line');

client.stop();
for (const s of sockets) s.destroy();
server.close();
console.log(failed ? `FAILED: ${failed}` : 'OK: ws half-open smoke');
process.exit(failed ? 1 : 0);
