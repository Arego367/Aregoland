// The Nest at home (5995o): its page and its name in the home network.
//
// Runs in the service (linked or not) and in the pairing at the install. Two
// parts, both only for the local network:
//   * the page (nest-home-page.js) on port 80 — http://al-nest.local or the IP;
//     port 80 held by something else (a person's own server with a web server)
//     → HOME_FALLBACK_PORT, the console and the app learn the port;
//   * the name and the service record (nest-mdns.js) the app browses (5995p).
// Plus `GET /nest-home.json` — the TXT record's facts without the code, and
// this program's version (as /nest/health names it): on a machine with several
// Nests the test devices tell by it which one answers on a page's port.
//
// 6845: only the home network's people read this, no website they have open.
// No CORS grant on any answer (the app searches by mDNS and never fetches this
// from its own page), and a foreign host name gets no content (isHomeHost).
//
// What it shows: the Nest's name; while NOT linked the pairing code (Aras
// Q1411/Q1422: whoever in the same Wi-Fi comes first gets a fresh Nest); once
// linked only „Verbunden mit {Name} ({AL-ID})“ — the owner saw this on the
// sheet (5995n). The code never shows on a linked Nest.

import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { renderHomePage, shownNestName } from './nest-home-page.js';
import { pickLanguage } from './home-texts.js';
import { startMdns, localIPv4 } from './nest-mdns.js';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { linkedLine } from './account-pairing.js';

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

/** The facts of the TXT record: never a code once linked. */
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

/** This program's version (version.json next to it), '' when the file is missing. */
function ownVersion() {
  try { return String(JSON.parse(readFileSync(new URL('./version.json', import.meta.url), 'utf8')).version ?? ''); } catch { return ''; }
}

/**
 * 6845: is the page asked for under a name of the home network? A website can
 * point its own domain at the Nest's private address (DNS rebinding); the
 * browser then takes the Nest's page for the website's own and lets it read
 * the code. An IP address, a `.local` name, `localhost` and a name without a
 * dot cannot be such a domain. Every other name is sent on to the IP address.
 */
export function isHomeHost(header) {
  const h = String(header ?? '').trim().toLowerCase();
  if (/^\[[0-9a-f:.]+\](:\d+)?$/.test(h)) return true;
  const name = h.replace(/:\d+$/, '').replace(/\.$/, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return true;
  return /^[a-z0-9_-]+(\.local)?$/.test(name);
}

/**
 * 5995r: the lines the Nest's console shows above its login prompt (sheet
 * Nest-Heimnetz-Fassung2-5995, „Proxmox-Konsole“): before linking where the
 * page is, after linking who the Nest belongs to — the terminal's last line.
 * Read only; nobody types there (the console stays shut, 6116g).
 */
export function consoleLines(state, host, port, ip) {
  if (state.linked) return [linkedLine(state.linked.name, state.linked.alId)];
  // Only with a home-network address: a rented server's public one does not
  // get the page (isLocalAddress), so the console points nowhere there.
  if (!ip || !isLocalAddress(ip)) return [];
  const lines = [];
  if (host) lines.push(`Nest verbinden: ${homeAddress(`${host}.local`, port)}`);
  if (ip) lines.push(`${host ? 'oder ' : 'Nest verbinden: '}${homeAddress(ip, port)}`);
  return lines;
}

/** Writes the console lines for the root updater (update/console.json) — only when they changed. */
export function writeConsoleFile(file, lines) {
  const body = `${JSON.stringify({ lines })}\n`;
  let before = null;
  try { before = readFileSync(file, 'utf8'); } catch { /* none yet */ }
  if (before === body) return false;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, body);
  renameSync(tmp, file);
  return true;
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
export async function startHome({ initial = {}, log = () => {}, ports = [HOME_PORT, HOME_FALLBACK_PORT], mdns = startMdns, consoleFile = null }) {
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
    if (!isHomeHost(req.headers.host)) {
      const own = String(req.socket.localAddress ?? '').replace(/^::ffff:/, '');
      res.writeHead(302, { ...head, Location: `${homeAddress(own, port)}/` });
      res.end();
      return;
    }
    if (path === '/nest-home.json') {
      const { code: _code, ...facts } = homeFacts(state, port);
      const body = JSON.stringify({ ...facts, version: ownVersion() });
      res.writeHead(200, { ...head, 'Content-Type': 'application/json; charset=utf-8' });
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
  // 6814: the name can come later (no address yet) or change (another Nest has it).
  let name = null;
  const onHost = () => { if (name) writeConsole(); };
  name = await mdns({ port, txt, log, onHost, isLocal: isLocalAddress });
  const host = name.host;
  log(`[nest-home] Seite im Heimnetz: ${homeAddress(host ? `${host}.local` : '<IP>', port)} (${shownNestName(state.name, state.host)}).`);

  // 5995r: the console lines — now, on linking, and when the address changes.
  const writeConsole = () => {
    if (!consoleFile) return;
    try { writeConsoleFile(consoleFile, consoleLines(state, name.host, port, localIPv4().find((o) => isLocalAddress(o.address))?.address ?? null)); }
    catch (err) { log(`[nest-home] Konsolen-Zeilen: ${err.message}`); }
  };
  writeConsole();
  const consoleWatch = consoleFile ? setInterval(writeConsole, 60 * 1000) : null;
  consoleWatch?.unref?.();

  return {
    port,
    get host() { return name.host; },
    setCode(code) { if (state.linked) return; state.code = code || null; name.update(); },
    setLinked(who) { state.linked = who ?? {}; state.code = null; name.update(); writeConsole(); },
    close() { if (consoleWatch) clearInterval(consoleWatch); name.close(); server.close(); server.closeAllConnections?.(); },
  };
}
