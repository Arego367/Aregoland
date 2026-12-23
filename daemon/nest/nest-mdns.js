// The Nest's name in the home network (5995o; Aras Q1503: „al-nest.local“).
//
// A small multicast-DNS responder of our own (RFC 6762/6763; Rule 24, no avahi,
// no package): phones, PCs and Macs ask the home network „who is
// al-nest.local?“ and the Nest answers with its address — nothing to set on the
// router, no IP to look up. A second Nest in the same network finds the name
// taken while probing and calls itself al-nest-2.local, then -3, …
// 6814: two Nests that start together settle it between them (RFC 6762 §8.2),
// a Nest without an address yet waits instead of claiming unheard, and one that
// later hears its name from another Nest probes again (§9).
//
// It also announces the service `_aregoland-nest._tcp` (DNS-SD) so the app can
// browse for Nests (5995p): SRV (port of the home page) and TXT —
//   v=1, name=<the Nest's name>, host=<hostname>, state=new|linked,
//   port=<page port>, code=<12 chars> ONLY while not linked.
// The code in the home network is what Aras chose (Q1411/Q1422): whoever in the
// same Wi-Fi comes first gets a fresh Nest. A linked Nest never shows it.
//
// What leaves the Nest: these records, on the local network only (multicast
// 224.0.0.251 is never routed beyond it; a unicast answer goes to the asker in
// the same network). Nothing to Aregoland's servers.

import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

export const MDNS_ADDR = '224.0.0.251';
export const MDNS_PORT = 5353;
export const BASE_HOST = 'al-nest';
export const SERVICE = '_aregoland-nest._tcp.local';
const SERVICES_META = '_services._dns-sd._udp.local';

const T_A = 1, T_PTR = 12, T_TXT = 16, T_SRV = 33, T_ANY = 255;
const CLASS_IN = 1, FLUSH = 0x8000;
const TTL_HOST = 120, TTL_SHARED = 4500;

// ── wire format ──────────────────────────────────────────────────────────────

/** `al-nest.local` → label bytes (no compression on write). */
export function encodeName(name) {
  const parts = String(name).replace(/\.$/, '').split('.');
  const out = [];
  for (const p of parts) {
    const b = Buffer.from(p, 'utf8');
    if (b.length > 63) throw new Error('label too long');
    out.push(Buffer.from([b.length]), b);
  }
  out.push(Buffer.from([0]));
  return Buffer.concat(out);
}

/** Reads a (possibly compressed) name at `off`; returns { name, next }. */
export function readName(buf, off) {
  const labels = [];
  let next = -1;
  let jumps = 0;
  for (;;) {
    if (off >= buf.length) throw new Error('name past end');
    const len = buf[off];
    if (len === 0) { off += 1; break; }
    if ((len & 0xc0) === 0xc0) {
      if (off + 1 >= buf.length || ++jumps > 20) throw new Error('bad pointer');
      if (next < 0) next = off + 2;
      off = ((len & 0x3f) << 8) | buf[off + 1];
      continue;
    }
    if (off + 1 + len > buf.length) throw new Error('label past end');
    labels.push(buf.toString('utf8', off + 1, off + 1 + len));
    off += 1 + len;
  }
  return { name: labels.join('.'), next: next < 0 ? off : next };
}

/** Parses a message: header, questions, and the answer/authority/additional records (name, type, class, data). */
export function parseMessage(buf) {
  if (buf.length < 12) throw new Error('short');
  const id = buf.readUInt16BE(0), flags = buf.readUInt16BE(2);
  const counts = [4, 6, 8, 10].map((o) => buf.readUInt16BE(o));
  let off = 12;
  const questions = [];
  for (let i = 0; i < counts[0]; i++) {
    const { name, next } = readName(buf, off);
    if (next + 4 > buf.length) throw new Error('question past end');
    questions.push({ name, type: buf.readUInt16BE(next), qclass: buf.readUInt16BE(next + 2) });
    off = next + 4;
  }
  const records = [];
  for (let i = 0; i < counts[1] + counts[2] + counts[3]; i++) {
    const { name, next } = readName(buf, off);
    if (next + 10 > buf.length) throw new Error('record past end');
    const type = buf.readUInt16BE(next), rclass = buf.readUInt16BE(next + 2);
    const ttl = buf.readUInt32BE(next + 4);
    const len = buf.readUInt16BE(next + 8);
    const start = next + 10;
    if (start + len > buf.length) throw new Error('data past end');
    records.push({ name, type, rclass, ttl, data: buf.subarray(start, start + len), section: i < counts[1] ? 'an' : i < counts[1] + counts[2] ? 'ns' : 'ar' });
    off = start + len;
  }
  return { id, flags, isResponse: (flags & 0x8000) !== 0, questions, records };
}

function rr(name, type, flush, ttl, data) {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(CLASS_IN | (flush ? FLUSH : 0), 2);
  head.writeUInt32BE(ttl, 4);
  head.writeUInt16BE(data.length, 8);
  return Buffer.concat([encodeName(name), head, data]);
}

function txtData(pairs) {
  const parts = [];
  for (const [k, v] of Object.entries(pairs)) {
    if (v == null || v === '') continue;
    let b = Buffer.from(`${k}=${v}`, 'utf8');
    if (b.length > 255) b = b.subarray(0, 255);
    parts.push(Buffer.from([b.length]), b);
  }
  return parts.length ? Buffer.concat(parts) : Buffer.from([0]);
}

/** Reads TXT data back into key/value pairs (for the app side and for checking). */
export function readTxt(data) {
  const out = {};
  let off = 0;
  while (off < data.length) {
    const len = data[off];
    const s = data.toString('utf8', off + 1, off + 1 + len);
    off += 1 + len;
    const eq = s.indexOf('=');
    if (eq > 0) out[s.slice(0, eq)] = s.slice(eq + 1);
  }
  return out;
}

/** A whole message. `legacy`: an answer to a one-shot query (RFC 6762 §6.7) — id kept, question repeated, no cache-flush, short TTL. */
export function buildMessage({ id = 0, response = true, questions = [], answers = [], authority = [], additional = [] }) {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(id, 0);
  head.writeUInt16BE(response ? 0x8400 : 0, 2);
  head.writeUInt16BE(questions.length, 4);
  head.writeUInt16BE(answers.length, 6);
  head.writeUInt16BE(authority.length, 8);
  head.writeUInt16BE(additional.length, 10);
  const q = questions.map((x) => {
    const t = Buffer.alloc(4);
    t.writeUInt16BE(x.type, 0);
    t.writeUInt16BE(x.qclass ?? CLASS_IN, 2);
    return Buffer.concat([encodeName(x.name), t]);
  });
  return Buffer.concat([head, ...q, ...answers, ...authority, ...additional]);
}

// ── what the Nest answers ────────────────────────────────────────────────────

const lower = (s) => String(s).toLowerCase().replace(/\.$/, '');

/**
 * The records for one question. `me`: { host (al-nest[-n]), ip, port, txt }.
 * Returns { answers, additional } as {name,type,flush,ttl,data} (built later
 * with the TTL of the way it goes out).
 */
export function recordsFor(question, me) {
  const qn = lower(question.name);
  const t = question.type;
  const hostName = `${me.host}.local`;
  const instance = `${me.host}.${SERVICE}`;
  const a = { name: hostName, type: T_A, flush: true, ttl: TTL_HOST, data: Buffer.from(me.ip.split('.').map(Number)) };
  const srvData = Buffer.concat([Buffer.from([0, 0, 0, 0, me.port >> 8, me.port & 0xff]), encodeName(hostName)]);
  const srv = { name: instance, type: T_SRV, flush: true, ttl: TTL_HOST, data: srvData };
  const txt = { name: instance, type: T_TXT, flush: true, ttl: TTL_HOST, data: txtData(me.txt) };
  const ptr = { name: SERVICE, type: T_PTR, flush: false, ttl: TTL_SHARED, data: encodeName(instance) };
  const meta = { name: SERVICES_META, type: T_PTR, flush: false, ttl: TTL_SHARED, data: encodeName(SERVICE) };
  const want = (type) => t === type || t === T_ANY;
  if (qn === lower(hostName) && want(T_A)) return { answers: [a], additional: [] };
  if (qn === lower(SERVICE) && want(T_PTR)) return { answers: [ptr], additional: [srv, txt, a] };
  if (qn === lower(instance)) {
    const answers = [...(want(T_SRV) ? [srv] : []), ...(want(T_TXT) ? [txt] : [])];
    return { answers, additional: answers.length ? [a] : [] };
  }
  if (qn === lower(SERVICES_META) && want(T_PTR)) return { answers: [meta], additional: [] };
  return { answers: [], additional: [] };
}

/** The local IPv4 addresses with their masks (not loopback). */
export function localIPv4(ifaces = networkInterfaces()) {
  const out = [];
  for (const list of Object.values(ifaces)) {
    for (const i of list ?? []) {
      if ((i.family === 'IPv4' || i.family === 4) && !i.internal) out.push({ address: i.address, netmask: i.netmask });
    }
  }
  return out;
}

const toInt = (ip) => ip.split('.').reduce((n, x) => ((n << 8) | (Number(x) & 255)) >>> 0, 0);

/** The own address in the asker's network (else the first one). */
export function addressFor(from, own) {
  if (!own.length) return null;
  const f = toInt(from);
  const hit = own.find((o) => ((toInt(o.address) & toInt(o.netmask)) >>> 0) === ((f & toInt(o.netmask)) >>> 0));
  return (hit ?? own[0]).address;
}

/** al-nest, al-nest-2, al-nest-3, … */
export function hostCandidate(n) {
  return n <= 1 ? BASE_HOST : `${BASE_HOST}-${n}`;
}

/**
 * Two hosts probing for one name (RFC 6762 §8.2): the records each wants to
 * set, sorted, compared by class, type and data; the later one wins.
 * < 0: ours loses, 0: the same records (our own probe come back), > 0: ours wins.
 */
export function compareProbes(ours, theirs) {
  const one = (a, b) => ((a.rclass & 0x7fff) - (b.rclass & 0x7fff)) || (a.type - b.type) || Buffer.compare(a.data, b.data);
  const x = [...ours].sort(one), y = [...theirs].sort(one);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const c = one(x[i], y[i]);
    if (c) return c;
  }
  return x.length - y.length;
}

// ── the responder ────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const NAMES_MAX = 20;
const WATCH_MS = 5 * 1000;
// After a claim the Nest asks for its own name: a second holder that was out of
// reach while both probed (switch or router up later than the Nests) answers.
const RECHECK_MS = [3_000, 10_000, 30_000, 60_000, 300_000];

/**
 * Starts the responder. `port`: the home page's port; `txt()`: the current TXT
 * pairs; `onHost(host)`: called on every claimed name, also a later one.
 * Returns { host (the last claimed name, null before the first), update() —
 * announce changed TXT now, close() }. Waits for the first name at most
 * `firstWaitMs`; without an address the claim goes on in the background. Never
 * throws: without multicast (port held) it logs and does nothing — the page
 * still answers on the IP.
 */
export async function startMdns({ port, txt, log = () => {}, onHost = () => {}, probeMs = 250, firstWaitMs = 5000, isLocal = () => true }) {
  // `host` stays readable while probing again; only a `claimed` one is answered for.
  const state = { host: null, claimed: false, closed: false };
  let own = localIPv4();
  const sock = createSocket({ type: 'udp4', reuseAddr: true });
  const ready = await new Promise((resolve) => {
    sock.once('error', (err) => { log(`[nest-home] Name im Heimnetz nicht möglich: ${err.message}`); resolve(false); });
    sock.bind(MDNS_PORT, '0.0.0.0', () => resolve(true));
  });
  if (!ready) { try { sock.close(); } catch {} return { host: null, update() {}, close() {} }; }
  sock.on('error', (err) => log(`[nest-home] mDNS: ${err.message}`));
  const join = () => {
    for (const o of own) { try { sock.addMembership(MDNS_ADDR, o.address); } catch { /* joined already */ } }
  };
  try { sock.setMulticastTTL(255); sock.setMulticastLoopback(true); } catch {}
  join();

  // Sends go one after another (the multicast interface is a socket setting).
  let chain = Promise.resolve();
  const send = (buf, addr, p, iface) => {
    chain = chain.then(() => new Promise((resolve) => {
      if (state.closed) { resolve(); return; }
      try { if (iface) sock.setMulticastInterface(iface); } catch {}
      try { sock.send(buf, p, addr, () => resolve()); } catch { resolve(); }
    }));
    return chain;
  };
  const me = (ip) => ({ host: state.host, ip, port, txt: txt() });
  const build = (list, legacy) => list.map((r) => rr(r.name, r.type, legacy ? false : r.flush, legacy ? Math.min(r.ttl, 10) : r.ttl, r.data));

  const ipData = (ip) => Buffer.from(ip.split('.').map(Number));
  const ownRecords = () => own.map((o) => ({ type: T_A, rclass: CLASS_IN, data: ipData(o.address) }));
  let probing = null; // { name, conflict, lost }
  // Asked live: a message from an address we got a moment ago is still our own.
  const isOwn = (addr) => own.some((o) => o.address === addr) || localIPv4().some((o) => o.address === addr);
  // Someone else's record for the name: not a goodbye (TTL 0), not our own
  // address sent back by a router that repeats mDNS between networks.
  const foreign = (r, name) => lower(r.name) === `${name}.local` && r.ttl > 0
    && !(r.type === T_A && r.data.length === 4 && isOwn(r.data.join('.')));

  sock.on('message', (buf, rinfo) => {
    // 5995o: only the local network gets an answer (a rented server's public
    // address takes unicast to 5353 from the whole internet).
    if (state.closed || !isLocal(rinfo.address)) return;
    let msg;
    try { msg = parseMessage(buf); } catch { return; }
    if (msg.isResponse) {
      if (isOwn(rinfo.address)) return;
      // Someone else answers the name we are probing for → it is taken.
      if (probing) { if (msg.records.some((r) => foreign(r, probing.name))) probing.conflict = true; return; }
      // Someone else has our name too → probe again; the one who loses takes the next.
      if (state.claimed && msg.records.some((r) => r.type === T_A && foreign(r, state.host))) {
        log(`[nest-home] ${state.host}.local antwortet auch unter ${rinfo.address} — prüfe den Namen neu.`);
        claim();
      }
      return;
    }
    if (probing) {
      // Another host probes for the same name at the same moment.
      const theirs = msg.records.filter((r) => r.section === 'ns' && lower(r.name) === `${probing.name}.local`);
      if (theirs.length && !isOwn(rinfo.address) && compareProbes(ownRecords(), theirs) < 0) probing.lost = true;
      return;
    }
    if (!state.claimed) return;
    const legacy = rinfo.port !== MDNS_PORT;
    const ip = addressFor(rinfo.address, own);
    if (!ip) return;
    const answers = [], additional = [], asked = [];
    let unicast = legacy;
    for (const q of msg.questions) {
      const got = recordsFor(q, me(ip));
      if (!got.answers.length) continue;
      asked.push(q);
      answers.push(...got.answers);
      additional.push(...got.additional);
      if (q.qclass & FLUSH) unicast = true; // QU bit
    }
    if (!answers.length) return;
    const out = buildMessage({
      id: legacy ? msg.id : 0,
      questions: legacy ? asked.map((q) => ({ name: q.name, type: q.type, qclass: CLASS_IN })) : [],
      answers: build(answers, legacy),
      additional: build(additional.filter((x, i) => !answers.some((a) => a.name === x.name && a.type === x.type)
        && additional.findIndex((y) => y.name === x.name && y.type === x.type) === i), legacy),
    });
    // A probe for our name is answered to everyone as well: on the asker's
    // machine another mDNS program may take the unicast answer.
    const defend = !legacy && msg.records.some((r) => r.section === 'ns' && lower(r.name) === `${state.host}.local`);
    if (unicast) send(out, rinfo.address, rinfo.port);
    if (!unicast || defend) send(out, MDNS_ADDR, MDNS_PORT, own.find((o) => o.address === ip)?.address);
  });

  const announce = async () => {
    for (const o of own) {
      if (!state.claimed || state.closed) return;
      const m = me(o.address);
      const all = [
        ...recordsFor({ name: `${m.host}.local`, type: T_A }, m).answers,
        ...recordsFor({ name: SERVICE, type: T_PTR }, m).answers,
        ...recordsFor({ name: `${m.host}.${SERVICE}`, type: T_ANY }, m).answers,
      ];
      await send(buildMessage({ answers: build(all, false) }), MDNS_ADDR, MDNS_PORT, o.address);
    }
  };

  const ask = async (name, type, authority) => {
    for (const o of own) {
      await send(buildMessage({ response: false, questions: [{ name: `${name}.local`, type, qclass: CLASS_IN | (authority ? FLUSH : 0) }], authority: authority ?? [] }), MDNS_ADDR, MDNS_PORT, o.address);
    }
  };

  // Probe for one name: three questions 250 ms apart. 'free' | 'taken' (someone
  // else answers) | 'lost' (someone else probes too and goes first) | 'moved'
  // (our address changed meanwhile).
  let moves = 0; // counts address changes
  const probe = async (name) => {
    const at = moves;
    probing = { name, conflict: false, lost: false };
    for (let i = 0; i < 3 && !state.closed; i++) {
      await ask(name, T_ANY, own.map((o) => rr(`${name}.local`, T_A, false, TTL_HOST, ipData(o.address))));
      await sleep(probeMs);
      if (probing.conflict) return 'taken';
      if (moves !== at) return 'moved';
      if (probing.lost) return 'lost';
    }
    return 'free';
  };

  let claiming = false;
  let recheck = null;
  /** Takes a name: the one held so far first, else al-nest. One run at a time. */
  const claim = async () => {
    if (claiming || state.closed) return;
    claiming = true;
    state.claimed = false;
    clearTimeout(recheck);
    let n = 1;
    while (n < NAMES_MAX && hostCandidate(n) !== state.host) n++;
    if (hostCandidate(n) !== state.host) n = 1;
    let losses = 0;
    // Nests that got power at the same moment do not all speak at once (§8.1).
    await sleep(Math.random() * probeMs);
    while (!state.closed) {
      // Without an address nobody hears the question: silence says nothing.
      if (!own.length) { probing = null; await sleep(probeMs); look(); continue; }
      const name = hostCandidate(n);
      const got = await probe(name);
      if (got === 'moved') { losses = 0; continue; }
      // The other one has the name in a second and then answers for it; one
      // that only ever probes does not hold us up for good.
      if (got === 'lost' && ++losses < 5) { probing = null; await sleep(4 * probeMs); continue; }
      if (got !== 'free') {
        log(`[nest-home] ${name}.local ist im Heimnetz schon vergeben — nehme den nächsten Namen.`);
        losses = 0;
        if (++n > NAMES_MAX) {
          log('[nest-home] Kein freier Name im Heimnetz gefunden — neuer Versuch in einer Minute.');
          probing = null;
          n = 1;
          await sleep(60 * 1000);
        }
        continue;
      }
      state.host = name;
      state.claimed = true;
      break;
    }
    probing = null;
    claiming = false;
    if (state.closed) return;
    log(`[nest-home] Im Heimnetz als ${state.host}.local erreichbar.`);
    onHost(state.host);
    await announce();
    setTimeout(() => { if (state.claimed && !state.closed) announce(); }, 1000).unref?.();
    recheckIn(0);
  };
  const recheckIn = (i) => {
    clearTimeout(recheck);
    if (!state.claimed || state.closed) return;
    recheck = setTimeout(() => {
      if (!state.claimed || state.closed) return;
      join();
      ask(state.host, T_A);
      recheckIn(Math.min(i + 1, RECHECK_MS.length - 1));
    }, RECHECK_MS[i]);
    recheck.unref?.();
  };

  // A new address (DHCP) or another network → join there and probe again: in
  // the new network the name may be someone else's.
  const look = () => {
    const now = localIPv4();
    if (now.map((o) => o.address).join() === own.map((o) => o.address).join()) return;
    own = now;
    moves++;
    join();
    if (own.length) claim();
  };
  const watch = setInterval(look, WATCH_MS);
  watch.unref?.();

  let waited = null;
  await Promise.race([claim(), new Promise((r) => { waited = setTimeout(r, firstWaitMs); })]);
  clearTimeout(waited);
  if (!state.host) log('[nest-home] Noch kein Name im Heimnetz (keine Adresse oder kein freier Name) — die Suche läuft weiter.');

  return {
    get host() { return state.host; },
    update() { if (state.claimed && !state.closed) announce(); },
    close() {
      state.closed = true;
      clearInterval(watch);
      clearTimeout(recheck);
      try { sock.close(); } catch {}
    },
  };
}
