// The Nest at home (5995o): its page and its name in the home network.
//
// Runs in the service (linked or not) and in the pairing at the install. Two
// parts, both only for the local network:
//   * the page (nest-home-page.js) on port 80 — http://al-nest.local or the IP;
//     port 80 held by something else (a person's own server with a web server)
//     → HOME_FALLBACK_PORT, the console and the app learn the port;
//   * the name and the service record (nest-mdns.js) the app browses (5995p).
// Plus `GET /nest-home.json` — the same facts as the TXT record, for an app
// that found the Nest by its address.
//
// What it shows: the Nest's name; while NOT linked the pairing code (Aras
// Q1411/Q1422: whoever in the same Wi-Fi comes first gets a fresh Nest); once
// linked only „Verbunden mit {Name} ({AL-ID})“ — the owner saw this on the
// sheet (5995n). The code never shows on a linked Nest.

import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { renderHomePage, shownNestName } from './nest-home-page.js';
import { pickLanguage } from './home-texts.js';
import { startMdns } from './nest-mdns.js';

export const HOME_PORT = 80;
export const HOME_FALLBACK_PORT = 8780;

/**
 * 5995o: is the asker in the local network? The page and the name are for the
 * home network only — on a rented server with a public address (Aras 5995c:
 * Hetzner) nobody from the internet may read the code or the owner's name.
 * Private IPv4 (10/8, 172.16/12, 192.168/16), link-local (169.254/16,
 * fe80::/10), IPv6 ULA (fc00::/7) and loopback count; everything else does not
 * (also 100.64/10, the providers' shared range).
 */
export function isLocalAddress(addr) {
  let a = String(addr ?? '').toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped) a = mapped[1];
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a);
  if (v4) {
    const [x, y] = [Number(v4[1]), Number(v4[2])];
    return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
  }
  return a === '::1' || /^fe[89ab][0-9a-f]:/.test(a) || /^f[cd][0-9a-f]{2}:/.test(a);
}

/** The facts for the app (TXT record and /nest-home.json): never a code once linked. */
export function homeFacts(state, port) {
  const linked = !!state.linked;
  return {
    v: '1',
    name: state.name ?? '',
    host: state.host ?? '',
    state: linked ? 'linked' : 'new',
    port: String(port),
    ...(!linked && state.code ? { code: state.code } : {}),
  };
}

/** The page's address as the console and the terminal print it. */
export function homeAddress(host, port) {
  return `http://${host}${port === 80 ? '' : `:${port}`}`;
}

function listen(server, port) {
  return new Promise((resolve) => {
    const onError = (err) => { server.off('listening', onListening); resolve(err); };
    const onListening = () => { server.off('error', onError); resolve(null); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '0.0.0.0');
  });
}

/**
 * Starts page and name. `initial`: { name, code, linked: {name, alId} | null }.
 * Returns { port, host (al-nest[-n] or null), setCode(code), setLinked(who),
 * close() }. Never throws: without a port or multicast it logs and carries on —
 * the pairing by code and the terminal stay.
 */
export async function startHome({ initial = {}, log = () => {}, ports = [HOME_PORT, HOME_FALLBACK_PORT], mdns = startMdns }) {
  const state = { name: initial.name ?? '', host: hostname(), code: initial.code ?? null, linked: initial.linked ?? null };

  const server = createServer((req, res) => {
    if (!isLocalAddress(req.socket.remoteAddress)) { req.socket.destroy(); return; }
    const path = String(req.url ?? '/').split('?')[0];
    const head = {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { ...head, Allow: 'GET, HEAD' }); res.end(); return; }
    if (path === '/nest-home.json') {
      const body = JSON.stringify(homeFacts(state, port));
      res.writeHead(200, { ...head, 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    if (path !== '/' && path !== '/index.html') { res.writeHead(302, { ...head, Location: '/' }); res.end(); return; }
    const lang = pickLanguage(req.headers['accept-language']);
    const body = renderHomePage(state, lang);
    res.writeHead(200, {
      ...head,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Language': lang,
      // Nothing from outside, no script; the link to the app is a plain <a>.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  });
  server.keepAliveTimeout = 5000;
  server.headersTimeout = 10000;
  server.requestTimeout = 10000;

  let port = null;
  for (const p of ports) {
    const err = await listen(server, p);
    if (!err) { port = p; break; }
    log(`[nest-home] Port ${p} nicht nutzbar (${err.code ?? err.message}).`);
  }
  if (port == null) {
    log('[nest-home] Die Seite im Heimnetz ist aus — kein Port frei. Verbinden geht weiter mit dem Code.');
    return { port: null, host: null, setCode() {}, setLinked() {}, close() {} };
  }

  const txt = () => homeFacts(state, port);
  const name = await mdns({ port, txt, log, isLocal: isLocalAddress });
  const host = name.host;
  log(`[nest-home] Seite im Heimnetz: ${homeAddress(host ? `${host}.local` : '<IP>', port)} (${shownNestName(state.name, state.host)}).`);

  return {
    port,
    get host() { return name.host; },
    setCode(code) { if (state.linked) return; state.code = code || null; name.update(); },
    setLinked(who) { state.linked = who ?? {}; state.code = null; name.update(); },
    close() { name.close(); server.close(); server.closeAllConnections?.(); },
  };
}
