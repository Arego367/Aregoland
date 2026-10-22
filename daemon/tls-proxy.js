// 3510fx — THE VIDEO SERVER'S TLS FRONT on an installer node (card 6.73).
//
// Browsers reach a call's server only over wss://. LiveKit itself speaks
// plain HTTP/WebSocket on 127.0.0.1:7880; this small program — own code, no
// web server to install — takes TLS on port 443 with the certificate the
// installer got for the node's name (Let's Encrypt, certbot on this machine)
// and passes the bytes through to LiveKit unchanged. One TCP connection in,
// one out; it reads nothing of what passes (WebSocket upgrade included).
//
// Settings in the environment (the unit aregoland-node-tls.service):
// TLS_CERT, TLS_KEY (files), TLS_PORT (443), TLS_TARGET_PORT (7880). SIGHUP
// reads the certificate anew (the renewal hook sends it). It writes no
// address of anyone anywhere (3510w F).

import { createServer, createSecureContext } from 'node:tls';
import { connect } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function startTlsProxy({ cert, key, port = 443, host = '0.0.0.0', targetPort = 7880, log = () => {} }) {
  const context = () => createSecureContext({ cert: readFileSync(cert), key: readFileSync(key) });
  const server = createServer({ SNICallback: (_name, cb) => cb(null, current) }, (client) => {
    const upstream = connect({ host: '127.0.0.1', port: targetPort });
    const drop = () => { client.destroy(); upstream.destroy(); };
    client.on('error', drop);
    upstream.on('error', drop);
    client.pipe(upstream);
    upstream.pipe(client);
  });
  let current = context();
  server.on('tlsClientError', () => {}); // a scanner's broken handshake — nothing to say
  server.listen(port, host);
  return {
    server,
    /** The renewed certificate, for new connections. */
    reload() {
      try { current = context(); log('[tls] Zertifikat neu gelesen'); } catch (err) { log(`[tls] Zertifikat nicht lesbar: ${err.code ?? err.message}`); }
    },
    close: () => new Promise((r) => server.close(r)),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const log = (s) => console.log(s);
  const proxy = startTlsProxy({
    cert: process.env.TLS_CERT, key: process.env.TLS_KEY,
    port: Number(process.env.TLS_PORT || 443), targetPort: Number(process.env.TLS_TARGET_PORT || 7880), log,
  });
  proxy.server.on('listening', () => log(`[tls] Video-Zugang läuft (Port ${proxy.server.address().port})`));
  proxy.server.on('error', (err) => { log(`[tls] Port nicht belegbar: ${err.code}`); process.exit(1); });
  process.on('SIGHUP', () => proxy.reload());
  process.on('SIGTERM', () => proxy.close().then(() => process.exit(0)));
}
