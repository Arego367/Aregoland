// 5527d: the outside check of the house line at pairing time (card 6.73).
//
// The founder is to learn in the app — before he connects the node — whether
// members can reach it from outside (Aras Q756: warned in the installer AND
// the app, never refused). The real house line (house-line-server.js) opens
// only once the node holds its house, i.e. after the pairing, so while Code S
// is shown nothing would answer. So the pairing run opens a bare door of its
// own on the line's port and certificate for the moment of the check: it
// answers only GET /house-line (no house, no WebSocket), asks our server's
// POST /house-line-reach (signaling-server/house-line-reach.js) and closes
// again. The answer travels sealed with Code S (pairing.js nodeInfo) and is
// kept beside the node's data as house-line-reach.json — the file the
// installer writes too (install.sh, 5527c).

import { createServer as createHttpsServer } from 'node:https';
import { createServer as createHttpServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { request as httpRequest } from 'node:http';
import { lookup } from 'node:dns/promises';
import { join } from 'node:path';

export const REACH_FILE = 'house-line-reach.json';
const TLS_VALUES = new Set(['valid', 'expired', 'wrong_name', 'untrusted', 'none']);
const REASONS = new Set(['name_unknown', 'name_elsewhere', 'closed', 'no_tls', 'not_house_line']);

/** The answer cut to what may travel: `{url, at, reachable, tls, notAfter, reason}` or null. */
export function cleanReach(raw, url) {
  if (!raw || typeof raw !== 'object' || typeof raw.reachable !== 'boolean') return null;
  const iso = (v) => (typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);
  return {
    url: typeof url === 'string' ? url : (typeof raw.url === 'string' && raw.url.length <= 256 ? raw.url : null),
    at: iso(raw.at) ?? new Date().toISOString(),
    reachable: raw.reachable,
    tls: TLS_VALUES.has(raw.tls) ? raw.tls : null,
    notAfter: iso(raw.notAfter),
    reason: REASONS.has(raw.reason) ? raw.reason : null,
  };
}

/** The kept answer for this address, or null. */
export function readKeptReach(dataDir, url) {
  try {
    const kept = cleanReach(JSON.parse(readFileSync(join(dataDir, REACH_FILE), 'utf8')));
    return kept && kept.url === url ? kept : null;
  } catch {
    return null;
  }
}

function keepReach(dataDir, reach) {
  try { writeFileSync(join(dataDir, REACH_FILE), JSON.stringify({ v: 1, ...reach }) + '\n', { mode: 0o600 }); } catch { /* kept nothing */ }
}

/** A door that answers only GET /house-line, on the line's port and certificate; resolves to its close(), or null. */
function openBareDoor(line) {
  return new Promise((resolve) => {
    const handle = (req, res) => {
      const path = (req.url ?? '/').split('?')[0];
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      if ((req.method === 'GET' || req.method === 'HEAD') && path === '/house-line') {
        res.writeHead(200);
        res.end(JSON.stringify({ service: 'aregoland-house-line', v: 1, space_id: null, node_id: null, pairing: true }));
        return;
      }
      res.writeHead(404);
      res.end('{"error":"not_found"}');
    };
    let server;
    try {
      server = line.tls
        ? createHttpsServer({ cert: readFileSync(line.tls.certFile), key: readFileSync(line.tls.keyFile) }, handle)
        : createHttpServer(handle);
    } catch {
      resolve(null);
      return;
    }
    server.once('error', () => resolve(null)); // the port taken (a running node): ask without our own door
    server.listen(line.port, line.host, () => resolve(() => new Promise((r) => server.close(() => r()))));
  });
}

/**
 * POST <server>/house-line-reach over the family the line's name has (IPv4 first):
 * `{ answer, why }` — without an answer `why` names what came instead (5530nd).
 */
async function askServer(serverUrl, url, timeoutMs) {
  let family = 4;
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    const rows = await lookup(host, { all: true });
    if (!rows.some((r) => r.family === 4) && rows.some((r) => r.family === 6)) family = 6;
  } catch { /* the server says name_unknown */ }
  const target = new URL('/house-line-reach', serverUrl);
  const body = JSON.stringify({ url });
  const send = target.protocol === 'http:' ? httpRequest : request;
  return new Promise((resolve) => {
    const req = send(target, {
      method: 'POST', family, timeout: timeoutMs,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (text.length < 4096) text += c; });
      res.on('end', () => { try { resolve(res.statusCode === 200 ? { answer: JSON.parse(text), why: null } : { answer: null, why: `HTTP ${res.statusCode}` }); } catch { resolve({ answer: null, why: 'unlesbare Antwort' }); } });
    });
    req.on('timeout', () => { resolve({ answer: null, why: 'keine Antwort in der Zeit' }); req.destroy(); });
    req.on('error', (err) => resolve({ answer: null, why: String(err?.code ?? 'Verbindung gescheitert') }));
    req.end(body);
  });
}

/**
 * 5528b: asks our server once whether the house line is reachable from outside
 * (the line itself or the pairing's bare door must answer) and keeps a fresh
 * answer. The answer cut to what may travel, or null (not asked through).
 */
export async function askReach({ houseLine, serverUrl, dataDir, log = () => {}, timeoutMs = 20_000 }) {
  if (!houseLine?.url) return null;
  const { answer, why } = await askServer(serverUrl, houseLine.url, timeoutMs);
  const fresh = cleanReach(answer, houseLine.url);
  if (!fresh) log(`[reach] Keine Auskunft vom Server: ${why ?? 'unlesbare Antwort'}`);
  if (fresh) keepReach(dataDir, fresh);
  return fresh;
}

/**
 * The house line's outside check for the pairing: `{url, reach}` (reach null =
 * unknown), or null when this node has no house line (a traffic node, none set
 * up). A fresh answer is kept; without one the kept answer for the same
 * address stands.
 */
export async function pairingReach({ houseLine, serverUrl, dataDir, log, timeoutMs = 20_000 }) {
  if (!houseLine?.url) return null;
  const close = await openBareDoor(houseLine);
  let fresh = null;
  try {
    fresh = await askReach({ houseLine, serverUrl, dataDir, log, timeoutMs });
  } finally {
    await close?.();
  }
  const reach = fresh ?? readKeptReach(dataDir, houseLine.url);
  if (!reach) log('[pairing] Von außen: konnte nicht geprüft werden — die App sagt „unbekannt“.');
  else if (reach.reachable && reach.tls === 'valid') log('[pairing] Von außen: die Haus-Leitung ist erreichbar, ihr Zertifikat ist gültig.');
  else log(`[pairing] WARNUNG — von außen: die Haus-Leitung ist nicht richtig erreichbar (${reach.reason ?? reach.tls}). Die App zeigt es beim Koppeln an.`);
  return { url: houseLine.url, reach };
}
