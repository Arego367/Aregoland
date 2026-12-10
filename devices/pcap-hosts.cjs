// The hosts in a capture (6147bs): reads a pcap that PCAPdroid wrote for one
// app and prints every remote address the app talked to, with its protocol
// and ports, the packets and bytes, the names seen for it (TLS SNI, the DNS
// answers in the capture) and its reverse name. Used by `capture stop`.
//
//   node pcap-hosts.cjs <file.pcap>
//
// The device's own side is PCAPdroid's VPN address (10.215.173.0/24, fd00::/8)
// or a private address; the other end of each packet is the remote.
'use strict';
const fs = require('fs');
const dns = require('dns').promises;

const file = process.argv[2];
if (!file) { console.log('pcap-hosts: give a pcap file'); process.exit(2); }
const buf = fs.readFileSync(file);
if (buf.length < 24) { console.log('pcap-hosts: file too short (' + buf.length + ' bytes)'); process.exit(1); }
const magic = buf.readUInt32LE(0);
const le = magic === 0xa1b2c3d4 || magic === 0xa1b23c4d;
if (!le && buf.readUInt32BE(0) !== 0xa1b2c3d4 && buf.readUInt32BE(0) !== 0xa1b23c4d) {
  console.log('pcap-hosts: not a pcap file (pcapng is not read; start the capture without pcapng)'); process.exit(1);
}
const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
const link = u32(20) & 0xffff;

const v4 = (b, o) => [b[o], b[o + 1], b[o + 2], b[o + 3]].join('.');
const v6 = (b, o) => {
  const p = [];
  for (let i = 0; i < 16; i += 2) p.push(((b[o + i] << 8) | b[o + i + 1]).toString(16));
  return p.join(':').replace(/(^|:)0(:0)+(:|$)/, '::');
};
const local = (ip) => /^10\.215\.173\./.test(ip) || /^fd/i.test(ip) || /^fe80/i.test(ip)
  || /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || ip === '::1' || /^127\./.test(ip);

const hosts = new Map(); // remote ip -> { proto:Set, ports:Set, pkts, bytes, names:Set }
const nameOf = new Map(); // ip -> Set(names) from DNS answers
const queried = new Set();
const host = (ip) => {
  let h = hosts.get(ip);
  if (!h) hosts.set(ip, (h = { proto: new Set(), ports: new Set(), pkts: 0, bytes: 0, names: new Set() }));
  return h;
};

function dnsName(b, o, end, depth = 0) {
  const parts = [];
  let jumped = false, next = o;
  while (o < end && depth < 20) {
    const n = b[o];
    if (n === 0) { if (!jumped) next = o + 1; break; }
    if ((n & 0xc0) === 0xc0) { if (!jumped) next = o + 2; o = ((n & 0x3f) << 8) | b[o + 1]; jumped = true; depth++; continue; }
    parts.push(b.toString('latin1', o + 1, o + 1 + n)); o += 1 + n;
  }
  return { name: parts.join('.'), next };
}
function readDns(b, o, end) {
  if (end - o < 12) return;
  const qd = b.readUInt16BE(o + 4), an = b.readUInt16BE(o + 6);
  let p = o + 12;
  for (let i = 0; i < qd && p < end; i++) { const q = dnsName(b, p, end); queried.add(q.name); p = q.next + 4; }
  for (let i = 0; i < an && p + 10 <= end; i++) {
    const r = dnsName(b, p, end); p = r.next;
    const type = b.readUInt16BE(p), len = b.readUInt16BE(p + 8); p += 10;
    if (type === 1 && len === 4) { const ip = v4(b, p); (nameOf.get(ip) || nameOf.set(ip, new Set()).get(ip)).add(r.name); }
    if (type === 28 && len === 16) { const ip = v6(b, p); (nameOf.get(ip) || nameOf.set(ip, new Set()).get(ip)).add(r.name); }
    p += len;
  }
}
function sni(b, o, end) {
  // TLS record: handshake (22), ClientHello (1).
  if (end - o < 44 || b[o] !== 22 || b[o + 5] !== 1) return null;
  let p = o + 9 + 2 + 32; // record hdr 5 + hs hdr 4, version 2, random 32
  if (p >= end) return null;
  p += 1 + b[p]; // session id
  if (p + 2 > end) return null;
  p += 2 + b.readUInt16BE(p); // cipher suites
  if (p + 1 > end) return null;
  p += 1 + b[p]; // compression
  if (p + 2 > end) return null;
  const extEnd = Math.min(end, p + 2 + b.readUInt16BE(p)); p += 2;
  while (p + 4 <= extEnd) {
    const t = b.readUInt16BE(p), l = b.readUInt16BE(p + 2);
    if (t === 0 && p + 9 <= extEnd) { const n = b.readUInt16BE(p + 7); return b.toString('latin1', p + 9, Math.min(extEnd, p + 9 + n)); }
    p += 4 + l;
  }
  return null;
}

let off = 24, count = 0;
while (off + 16 <= buf.length) {
  const incl = u32(off + 8), orig = u32(off + 12);
  let o = off + 16; const end = Math.min(buf.length, o + incl);
  off = o + incl; count++;
  if (link === 1) { if (end - o < 14) continue; const et = buf.readUInt16BE(o + 12); o += 14; if (et !== 0x0800 && et !== 0x86dd) continue; }
  else if (link === 113) { o += 16; }
  if (o >= end) continue;
  const ver = buf[o] >> 4;
  let src, dst, proto, pl;
  if (ver === 4 && end - o >= 20) { proto = buf[o + 9]; src = v4(buf, o + 12); dst = v4(buf, o + 16); pl = o + (buf[o] & 15) * 4; }
  else if (ver === 6 && end - o >= 40) { proto = buf[o + 6]; src = v6(buf, o + 8); dst = v6(buf, o + 24); pl = o + 40; }
  else continue;
  const out = local(src) && !local(dst);
  const remote = out ? dst : local(dst) ? src : dst;
  const h = host(remote);
  h.pkts++; h.bytes += orig;
  if (proto === 6 || proto === 17) {
    if (end - pl < 4) continue;
    const sp = buf.readUInt16BE(pl), dp = buf.readUInt16BE(pl + 2);
    const rport = out ? dp : sp;
    h.proto.add(proto === 6 ? 'tcp' : 'udp'); h.ports.add(rport);
    if (proto === 17) { if (rport === 53) readDns(buf, pl + 8, end); }
    else { const data = pl + ((buf[pl + 12] >> 4) * 4); const n = sni(buf, data, end); if (n) h.names.add(n); }
  } else h.proto.add(proto === 1 ? 'icmp' : proto === 58 ? 'icmp6' : 'ip' + proto);
}

(async () => {
  console.log('capture: ' + count + ' packets, ' + hosts.size + ' remote addresses (link type ' + link + ')');
  const rows = [...hosts.entries()].sort((a, b) => b[1].bytes - a[1].bytes);
  for (const [ip, h] of rows) {
    for (const n of nameOf.get(ip) || []) h.names.add(n);
    let rev = '';
    try { rev = (await Promise.race([dns.reverse(ip), new Promise((_, r) => setTimeout(() => r(new Error('t')), 3000))])).join(','); } catch { rev = '-'; }
    console.log('host ' + ip + '  ' + [...h.proto].join('+') + ' ' + [...h.ports].sort((a, b) => a - b).slice(0, 8).join(',')
      + '  pkts ' + h.pkts + ' bytes ' + h.bytes + '  names ' + ([...h.names].join(',') || '-') + '  reverse ' + rev);
  }
  if (queried.size) console.log('dns asked: ' + [...queried].sort().join(', '));
})();
