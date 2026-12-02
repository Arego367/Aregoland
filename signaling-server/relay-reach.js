// 5679: the outside check of a Nest's call relay (card 10.74, card 0 door list).
//
// A Nest that relays calls (coturn, 5584) asks whether its ports are open
// FROM OUTSIDE. Our server knocks back once on the address the request came
// from — a STUN Binding request to <ip>:<port> over UDP, then a TCP connect to
// <ip>:<tlsPort> — and answers reachable yes/no and the first port that did
// not answer.
//
// The server stays a go-between (1B.2B.3B): it stores nothing, logs no
// address, carries no content. It knocks only on the caller's OWN address
// (never one named in the request) and never on a private, loopback or
// otherwise non-public one — the server must not be turned into a probe of
// its own network. The door (server.js POST /relay-reach) adds the proven
// session and the rate limit.

import dgram from 'node:dgram';
import net from 'node:net';
import { randomBytes } from 'node:crypto';

export const RELAY_REACH_TIMEOUT_MS = 3000;
const STUN_MAGIC = 0x2112a442;

const isPort = (n) => Number.isInteger(n) && n >= 1 && n <= 65535;

/** `{ port, tlsPort }` from the request body, or null when they do not fit. */
export function readReachPorts(body) {
  if (!body || typeof body !== 'object') return null;
  const { port, tlsPort } = body;
  if (!isPort(port) || !isPort(tlsPort) || port === tlsPort) return null;
  return { port, tlsPort };
}

function v4Number(ip) {
  const p = ip.split('.').map(Number);
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

// Not public: this network, private, CGNAT, loopback, link-local, protocol
// assignments, documentation, benchmarking, multicast and reserved.
const V4_DENIED = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
].map(([a, bits]) => [v4Number(a), bits]);

const V4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

/**
 * The caller's address as a knockable public address — `{ ip, family }` — or
 * null. An IPv4-mapped IPv6 address is read as IPv4. IPv6 only from the global
 * unicast block 2000::/3, without the documentation block 2001:db8::/32.
 */
export function publicAddress(raw) {
  let ip = String(raw || '').trim();
  if (/^::ffff:/i.test(ip) && V4.test(ip.slice(7))) ip = ip.slice(7);
  if (V4.test(ip)) {
    const n = v4Number(ip);
    for (const [base, bits] of V4_DENIED) {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      if (((n & mask) >>> 0) === base) return null;
    }
    return { ip, family: 4 };
  }
  if (net.isIPv6(ip)) {
    const first = parseInt(ip.split(':')[0] || '0', 16);
    if (!(first >= 0x2000 && first <= 0x3fff)) return null;
    if (/^2001:0*db8:/i.test(ip)) return null;
    return { ip, family: 6 };
  }
  return null;
}

/** Does `<ip>:<port>` answer a STUN Binding request over UDP? */
export function stunAnswers({ ip, family, port, timeoutMs = RELAY_REACH_TIMEOUT_MS }) {
  return new Promise((resolve) => {
    const sock = dgram.createSocket(family === 6 ? 'udp6' : 'udp4');
    const txId = randomBytes(12);
    const req = Buffer.alloc(20);
    req.writeUInt16BE(0x0001, 0);
    req.writeUInt16BE(0, 2);
    req.writeUInt32BE(STUN_MAGIC, 4);
    txId.copy(req, 8);
    const timers = [];
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      for (const t of timers) clearTimeout(t);
      try { sock.close(); } catch { /* closed */ }
      resolve(ok);
    };
    sock.on('error', () => finish(false));
    sock.on('message', (msg) => {
      // Any STUN answer to OUR transaction (success or error) proves the port is open.
      if (msg.length >= 20 && msg.readUInt32BE(4) === STUN_MAGIC && msg.subarray(8, 20).equals(txId)
          && (msg.readUInt16BE(0) === 0x0101 || msg.readUInt16BE(0) === 0x0111)) finish(true);
    });
    const send = () => { if (!done) sock.send(req, port, ip, () => {}); };
    // UDP may lose a packet: three tries inside the time.
    send();
    timers.push(setTimeout(send, Math.floor(timeoutMs / 6)));
    timers.push(setTimeout(send, Math.floor(timeoutMs / 2)));
    timers.push(setTimeout(() => finish(false), timeoutMs));
  });
}

/** Does `<ip>:<port>` take a TCP connection? (closed right away, nothing sent) */
export function tcpAnswers({ ip, port, timeoutMs = RELAY_REACH_TIMEOUT_MS }) {
  return new Promise((resolve) => {
    const s = net.connect({ host: ip, port });
    let done = false;
    const finish = (ok) => { if (done) return; done = true; clearTimeout(t); s.destroy(); resolve(ok); };
    const t = setTimeout(() => finish(false), timeoutMs);
    s.once('connect', () => finish(true));
    s.once('error', () => finish(false));
  });
}

/**
 * Knocks on both ports of the given address. `{ reachable, closedPort }` —
 * closedPort the first port that did not answer (UDP port first), else null.
 * The address is not checked here: the door passes only `publicAddress()`.
 */
export async function knockRelay({ ip, family, port, tlsPort, timeoutMs = RELAY_REACH_TIMEOUT_MS, stun = stunAnswers, tcp = tcpAnswers }) {
  const [udpOk, tcpOk] = await Promise.all([
    stun({ ip, family, port, timeoutMs }),
    tcp({ ip, port: tlsPort, timeoutMs }),
  ]);
  if (!udpOk) return { reachable: false, closedPort: port };
  if (!tcpOk) return { reachable: false, closedPort: tlsPort };
  return { reachable: true, closedPort: null };
}
