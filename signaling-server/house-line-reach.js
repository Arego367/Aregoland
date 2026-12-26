// 5527b: the outside check of a node's house line (card 6.73, card 0 door list).
//
// A house runs only on its node (plan 4724p/x piece 5). Whether members can
// reach the node's own door (daemon/house-line-server.js) is learnt only from
// OUTSIDE its network: the installer's own question to the door resolves on
// the machine itself and says nothing about the router, the firewall or the
// certificate a browser sees. So the node asks us: our server resolves the
// house line's name, connects to it with that name (SNI), reads the
// certificate the way a browser would and asks GET /house-line for the door's
// own answer.
//
// The server stays a go-between (1B.2B.3B): it stores nothing, logs no address,
// carries no content. It knocks only when the name points at the CALLER's own
// public address (never at someone else's — the door must not become a probe
// of other machines or of our own network). One exception (5529): a node whose
// house line runs through a path of our own reverse proxy names OUR address;
// there we knock at our own public door, and only at the fixed paths nginx
// hands to a node (`viaOwnProxy`). Not reachable is said, never
// refused (Aras Q756): the answer is for the installer's and the app's warning.
// The door (server.js POST /house-line-reach) adds the rate limit.

import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';

export const HOUSE_LINE_REACH_TIMEOUT_MS = 5000;

// The house line address as the node names it (5567, server parseNodeHouseLine):
// wss://host[:port] and maybe a path of plain segments (6598b: a node behind a
// proxy path — the door answers at <path>/house-line), no query or
// credentials, at most 256 characters.
const HOUSE_LINE_URL_RE = /^wss:\/\/[A-Za-z0-9.\-[\]][A-Za-z0-9.\-:[\]]*(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9._~-]+)*$/;

/** `{ url, host, port, path }` from the request body, or null when it does not fit (`path` '' or `/a/b`). */
export function readHouseLineTarget(body) {
  if (!body || typeof body !== 'object') return null;
  const { url } = body;
  if (typeof url !== 'string' || url.length > 256 || !HOUSE_LINE_URL_RE.test(url)) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'wss:' || u.username || u.password || u.search || u.hash) return null;
  const path = u.pathname && u.pathname !== '/' ? u.pathname : '';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!host) return null;
  const port = u.port ? Number(u.port) : 443;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { url, host, port, path };
}

// deploy/nginx/aregoland.conf: `/line/<house>` and `/testknoten123` on
// aregoland.de, `/pool/pN` on dev.aregoland.de — each a node's house line.
const OWN_PROXY_LINES = new Map([
  ['aregoland.de', /^\/(?:line\/[a-z0-9-]{1,40}|testknoten123)$/],
  ['dev.aregoland.de', /^\/pool\/p[0-9]{1,2}$/],
]);

/** Whether the line lies behind a house line path of our own proxy (then the name never points at the node). */
export function viaOwnProxy({ host, port, path }) {
  return port === 443 && (OWN_PROXY_LINES.get(host)?.test(path) ?? false);
}

/** The addresses a name stands for (an address literal stands for itself). */
export async function resolveName(host) {
  if (net.isIP(host)) return [host];
  try {
    const rows = await dns.promises.lookup(host, { all: true, verbatim: true });
    return rows.map(r => r.address);
  } catch {
    return [];
  }
}

const sameAddress = (a, b) => {
  const plain = (ip) => String(ip).replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '').toLowerCase();
  if (plain(a) === plain(b)) return true;
  // Two spellings of one IPv6 address.
  if (net.isIPv6(plain(a)) && net.isIPv6(plain(b))) {
    try { const bl = new net.BlockList(); bl.addAddress(plain(a), 'ipv6'); return bl.check(plain(b), 'ipv6'); } catch { return false; }
  }
  return false;
};

// Node's verify codes → what the warning names.
function tlsVerdict(code) {
  if (!code) return 'valid';
  if (code === 'CERT_HAS_EXPIRED' || code === 'CERT_NOT_YET_VALID') return 'expired';
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID' || code === 'HOSTNAME_MISMATCH') return 'wrong_name';
  return 'untrusted';
}

/**
 * Asks GET <path>/house-line at `<ip>:<port>` under the name `host` (SNI + Host).
 * `{ answered, tls, notAfter, houseLine }` — answered false when no TLS
 * handshake came about (closed port, timeout, a plain-HTTP door).
 */
export function askHouseLine({ ip, host, port, path = '', timeoutMs = HOUSE_LINE_REACH_TIMEOUT_MS }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v); };
    const servername = net.isIP(host) ? undefined : host;
    const req = https.request({
      host: ip, port, path: `${path}/house-line`, method: 'GET',
      servername, rejectUnauthorized: false, agent: false,
      headers: { Host: port === 443 ? host : `${net.isIPv6(host) ? `[${host}]` : host}:${port}`, Accept: 'application/json' },
    });
    let tls = null;
    let notAfter = null;
    req.once('socket', (sock) => {
      sock.once('secureConnect', () => {
        tls = tlsVerdict(sock.authorizationError ? String(sock.authorizationError) : null);
        const cert = sock.getPeerCertificate?.();
        if (cert?.valid_to) {
          const t = Date.parse(cert.valid_to);
          if (Number.isFinite(t)) notAfter = new Date(t).toISOString();
        }
      });
    });
    const timer = setTimeout(() => { req.destroy(); finish({ answered: tls !== null, tls, notAfter, houseLine: false }); }, timeoutMs);
    req.once('error', (err) => {
      // A TLS failure after the TCP connect (a plain HTTP door, a broken
      // handshake) is no TLS at all; a refused or silent port answered nothing.
      const code = String(err?.code || '');
      const noTls = /^ERR_SSL|EPROTO|ECONNRESET/.test(code) && tls === null;
      finish({ answered: false, tls: noTls ? 'none' : tls, notAfter, houseLine: false });
    });
    req.once('response', (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (body.length < 4096) body += c; });
      res.on('end', () => {
        let houseLine = false;
        try { houseLine = res.statusCode === 200 && JSON.parse(body)?.service === 'aregoland-house-line'; } catch { houseLine = false; }
        finish({ answered: true, tls, notAfter, houseLine });
      });
      res.on('error', () => finish({ answered: true, tls, notAfter, houseLine: false }));
    });
    req.end();
  });
}

/**
 * The whole check for a caller at `callerAddr` (`publicAddress()` of the
 * door, never one from the body). Answers
 * `{ reachable, tls, notAfter, reason }`:
 *   reason `name_unknown`   — the name resolves to nothing,
 *          `name_elsewhere` — it does not point at the caller (nothing knocked;
 *                             never said for a line behind our own proxy),
 *          `closed`         — nothing answered at the port,
 *          `no_tls`         — something answered without TLS,
 *          `not_house_line` — TLS stood, but no house line answered,
 *          null             — reachable.
 * `tls`: valid | expired | wrong_name | untrusted | none | null (not reached).
 */
export async function checkHouseLineReach({ target, callerAddr, resolve = resolveName, ask = askHouseLine, timeoutMs = HOUSE_LINE_REACH_TIMEOUT_MS }) {
  const addrs = await resolve(target.host);
  if (!addrs.length) return { reachable: false, tls: null, notAfter: null, reason: 'name_unknown' };
  const own = viaOwnProxy(target);
  if (!own && !addrs.some(a => sameAddress(a, callerAddr.ip))) return { reachable: false, tls: null, notAfter: null, reason: 'name_elsewhere' };
  const ip = own ? (addrs.find(a => net.isIPv4(a)) ?? addrs[0]) : callerAddr.ip;
  const r = await ask({ ip, host: target.host, port: target.port, path: target.path ?? '', timeoutMs });
  if (r.tls === 'none') return { reachable: false, tls: 'none', notAfter: null, reason: 'no_tls' };
  if (r.tls === null) return { reachable: false, tls: null, notAfter: null, reason: 'closed' };
  if (!r.houseLine) return { reachable: false, tls: r.tls, notAfter: r.notAfter, reason: 'not_house_line' };
  return { reachable: true, tls: r.tls, notAfter: r.notAfter, reason: null };
}
