// 3510fx — the video server's TLS front on an installer node
// (daemon/tls-proxy.js). Measured, with self-made certificates (openssl):
//   1. a request over TLS reaches the plain server behind it and its answer
//      comes back unchanged;
//   2. a WebSocket upgrade passes through: the bytes after it flow both ways;
//   3. after SIGHUP-style reload a new connection gets the renewed
//      certificate.
//
// Run: `node daemon/tls-proxy.smoke.mjs` (needs openssl).

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { startTlsProxy } from './tls-proxy.js';

let ok = 0, fail = 0;
const check = (cond, label) => { if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };
const dir = mkdtempSync(join(tmpdir(), 'tls-proxy-'));
const makeCert = (name) => {
  const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '1',
    '-subj', `/CN=${name}`, '-keyout', join(dir, `${name}.key`), '-out', join(dir, `${name}.crt`)], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`openssl: ${r.stderr}`);
};
makeCert('first');
makeCert('second');
copyFileSync(join(dir, 'first.crt'), join(dir, 'live.crt'));
copyFileSync(join(dir, 'first.key'), join(dir, 'live.key'));

// The plain server behind (LiveKit's place): answers HTTP, and after an
// upgrade echoes every byte with a mark.
const backend = createServer((sock) => {
  let upgraded = false;
  sock.on('data', (b) => {
    if (upgraded) { sock.write(Buffer.concat([Buffer.from('echo:'), b])); return; }
    const head = b.toString();
    if (/Upgrade: websocket/i.test(head)) { upgraded = true; sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'); return; }
    sock.end('HTTP/1.1 200 OK\r\nContent-Length: 7\r\nConnection: close\r\n\r\nlivekit');
  });
});
await new Promise((r) => backend.listen(0, '127.0.0.1', r));
const proxy = startTlsProxy({ cert: join(dir, 'live.crt'), key: join(dir, 'live.key'), port: 0, host: '127.0.0.1', targetPort: backend.address().port });
await new Promise((r) => proxy.server.once('listening', r));
const port = proxy.server.address().port;

const open = () => new Promise((resolve, reject) => {
  const s = tlsConnect({ host: '127.0.0.1', port, rejectUnauthorized: false, servername: 'video.example' }, () => resolve(s));
  s.once('error', reject);
});
const readUntil = (s, pred) => new Promise((resolve) => {
  let got = '';
  const t = setTimeout(() => resolve(got), 3000);
  s.on('data', (b) => { got += b.toString(); if (pred(got)) { clearTimeout(t); resolve(got); } });
});
const subjectOf = (s) => s.getPeerCertificate()?.subject?.CN;

console.log('1. a request over TLS');
const s1 = await open();
const firstCN = subjectOf(s1);
const p1 = readUntil(s1, (g) => g.includes('livekit'));
s1.write('GET /rtc HTTP/1.1\r\nHost: video.example\r\n\r\n');
check((await p1).endsWith('\r\n\r\nlivekit'), 'reaches the server behind, the answer back unchanged');

console.log('2. a WebSocket upgrade');
const s2 = await open();
const p2 = readUntil(s2, (g) => g.includes('101'));
s2.write('GET /rtc HTTP/1.1\r\nHost: video.example\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
await p2;
const p3 = readUntil(s2, (g) => g.includes('echo:\x01\x02frame'));
s2.write(Buffer.from([1, 2, ...Buffer.from('frame')]));
check((await p3).includes('echo:\x01\x02frame'), 'the bytes after it flow both ways');
s2.destroy();

console.log('3. the renewed certificate');
copyFileSync(join(dir, 'second.crt'), join(dir, 'live.crt'));
copyFileSync(join(dir, 'second.key'), join(dir, 'live.key'));
proxy.reload();
const s3 = await open();
check(firstCN === 'first' && subjectOf(s3) === 'second', `after the reload a new connection gets it (${firstCN} → ${subjectOf(s3)})`);
s3.destroy();
s1.destroy();

await proxy.close();
backend.close();
rmSync(dir, { recursive: true, force: true });
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
