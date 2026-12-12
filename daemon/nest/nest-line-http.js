// The Nest's HTTP over its direct line (cover 4220, Stage 1 part 2).
//
// Everything the app asks a Nest — sync push/pull, objects, pieces, settings,
// folders — goes through ONE door, `nestFetch` (`src/app/lib/nest/nest-auth.ts`),
// to the Nest's HTTP handler (`byte-server.js`). A Nest without an address of
// its own (no port at the router) is reached over the werift line instead
// (`nest-mesh.js`): the app wraps the request in a sealed frame of the byte
// mesh, and the Nest runs it through THE SAME handler — same routes, same
// sign-in (the `Authorization` header travels along and is checked there), so
// there is no second set of rules to keep in step.
//
// Frames, as the app's byte transport writes them (`nest-byte-transport.ts`):
//   outer   {t:'nb', sender, iv, ct}      — sealed with the account material key
//   inner   {k:'http', id, method, path, headers, body}   (body base64, may be '')
//   answer  {k:'http-r', id, status, headers, body}
//   v2      {t:'nb2', sender, rid, env} → {t:'nb2', sender, rid, status, env}
//           (6116al): env = the envelope v2 of `POST /nest/sealed`, base64 —
//           no account key on either side
//   rotate  {t:'nr', sender, rid, m, b} → {t:'nr', sender, rid, status, b}
//           (6266a): `GET`/`POST /nest/rotate` only, plain as at the address
//           (b = body base64) — the one way in after a secret rotation
//   media   {k:'mreq', id, mediaId} → {k:'mnone', id, mediaId}: the Nest holds no
//           chat media or moment originals, so it says so at once instead of
//           letting the asker wait out its timer
// Sealing: AES-256-GCM, 12-byte iv, ct = ciphertext‖tag, both base64 — the
// app's `encryptString` (the core's `formats::nest`, vector nest.json `control`).

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { EventEmitter } from 'node:events';

/** The largest answer body that goes over the line (raw bytes). */
export const LINE_HTTP_MAX_BODY = 96 * 1024 * 1024;
/** The longest a request may take before the line answers 504. */
export const LINE_HTTP_TIMEOUT_MS = 120_000;
/** 6266a: the largest hand-over (`nr`) either way, base64 chars — a hand-over is a few KB. */
export const ROTATE_LINE_MAX_CHARS = 256 * 1024;

export function sealControl(key, text) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(Buffer.from(text, 'utf8')), c.final(), c.getAuthTag()]);
  return { iv: iv.toString('base64'), ct: ct.toString('base64') };
}

export function openControl(key, ivB64, ctB64) {
  try {
    const iv = Buffer.from(String(ivB64), 'base64');
    const all = Buffer.from(String(ctB64), 'base64');
    if (iv.length !== 12 || all.length < 16) return null;
    const d = createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(all.subarray(all.length - 16));
    return Buffer.concat([d.update(all.subarray(0, all.length - 16)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * Runs one request through a Node HTTP handler `(req, res) => …` without a
 * socket. Resolves `{ status, headers, body }` (body a Buffer).
 * 4308: the sealed door (`POST /nest/sealed`, byte-server.js) runs its inner
 * request here too — with the sender's real address (`remoteAddress`, for the
 * sign-in brake) and the Nest's own answer cap (`maxBody`). `plainBodies`
 * (6116ak): the bodies inside go without the byte-key layer.
 */
export function runHandler(handle, { method, path, headers, body }, { peerId = '', timeoutMs = LINE_HTTP_TIMEOUT_MS, remoteAddress = null, maxBody = LINE_HTTP_MAX_BODY, plainBodies = false } = {}) {
  return new Promise((resolve) => {
    const req = Readable.from(body?.length ? [body] : []);
    req.method = String(method || 'GET').toUpperCase();
    req.url = String(path || '/');
    req.headers = {};
    for (const [k, v] of Object.entries(headers ?? {})) if (typeof v === 'string') req.headers[k.toLowerCase()] = v;
    if (body?.length) req.headers['content-length'] = String(body.length);
    req.socket = { remoteAddress: remoteAddress ?? `line:${peerId}`, destroy() {} };
    req.connection = req.socket;
    // 6116ak: set only by the sealed door for a v2 envelope with `plain: 1`.
    if (plainBodies === true) req.nestPlainBodies = true;

    const res = new EventEmitter();
    const outHeaders = {};
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    res.statusCode = 200;
    res.headersSent = false;
    res.writableEnded = false;
    res.setHeader = (k, v) => { outHeaders[String(k).toLowerCase()] = String(v); };
    res.getHeader = (k) => outHeaders[String(k).toLowerCase()];
    res.removeHeader = (k) => { delete outHeaders[String(k).toLowerCase()]; };
    res.writeHead = (status, a, b) => {
      res.statusCode = status;
      const h = typeof a === 'object' && a ? a : typeof b === 'object' && b ? b : null;
      if (h) for (const [k, v] of Object.entries(h)) res.setHeader(k, v);
      res.headersSent = true;
      return res;
    };
    res.write = (c) => {
      if (c == null) return true;
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c);
      size += b.length;
      if (size > maxBody) { finish({ status: 413, headers: {}, body: Buffer.alloc(0) }); return false; }
      chunks.push(b);
      return true;
    };
    res.end = (c) => {
      if (c != null) res.write(c);
      res.writableEnded = true;
      res.headersSent = true;
      finish({ status: res.statusCode, headers: outHeaders, body: Buffer.concat(chunks) });
      res.emit('finish');
      res.emit('close');
      return res;
    };
    res.destroy = () => finish({ status: 502, headers: {}, body: Buffer.alloc(0) });
    const timer = setTimeout(() => finish({ status: 504, headers: {}, body: Buffer.alloc(0) }), timeoutMs);
    timer.unref?.();
    Promise.resolve()
      .then(() => handle(req, res))
      .catch(() => finish({ status: 500, headers: {}, body: Buffer.alloc(0) }));
  });
}

/**
 * The mesh's frame handler on the Nest. `key()` → the current material key
 * (it changes with a secret rotation), `handle()` → the byte server's request
 * handler (null when the Nest has no storage yet), `sendTo(peerId, raw)` → the
 * mesh's send. Returns `onFrame(raw, peerId)`.
 */
export function createLineHttp({ nestId, key, handle, sendTo, log = () => {} }) {
  const reply = (peerId, inner) => {
    const k = key();
    if (!k) return;
    const sealed = sealControl(k, JSON.stringify(inner));
    sendTo(peerId, JSON.stringify({ t: 'nb', sender: nestId, iv: sealed.iv, ct: sealed.ct }));
  };
  return async function onFrame(raw, peerId) {
    let outer;
    try { outer = JSON.parse(raw); } catch { return; }
    if (!outer || outer.sender !== peerId || peerId === nestId) return;
    // 6116al: the envelope v2 over the line — `{t:'nb2', sender, rid, env}`,
    // env = base64 of exactly what `POST /nest/sealed` takes. No key of the
    // account: the envelope is sealed to this Nest's identity, the Nest runs it
    // through its own sealed door (same handler, same sign-in, same brake) and
    // sends the sealed answer back as it is: `{t:'nb2', sender, rid, status, env}`.
    if (outer.t === 'nb2') {
      if (typeof outer.rid !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(outer.rid) || typeof outer.env !== 'string' || !outer.env) return;
      const back = (status, buf) => sendTo(peerId, JSON.stringify({ t: 'nb2', sender: nestId, rid: outer.rid, status, env: buf.length ? buf.toString('base64') : '' }));
      const h = handle();
      if (!h) { back(503, Buffer.alloc(0)); return; }
      const r = await runHandler(h, { method: 'POST', path: '/nest/sealed', headers: { 'content-type': 'application/octet-stream' }, body: Buffer.from(outer.env, 'base64') }, { peerId });
      back(r.status, r.body);
      log(`[nest-line-http] sealed v2 → ${r.status}`);
      return;
    }
    // 6266a: the secret hand-over over the line — `{t:'nr', sender, rid, m, b}`
    // → `{t:'nr', sender, rid, status, b}`, plain like the address's own
    // `/nest/rotate` door (GET is open there, POST carries its own seal to this
    // Nest's identity and the issuer's signature). Neither line frame above
    // reaches a Nest after a rotation: `nb` needs the account key this Nest
    // does not hold yet, `nb2` needs this Nest's identity key, which a Nest
    // reached only over the line never gave out — that key is what `GET` here
    // answers (the app checks it against the device id and its own account).
    // Only this one door runs; nothing else of the handler.
    if (outer.t === 'nr') {
      if (typeof outer.rid !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(outer.rid)) return;
      const method = outer.m === 'POST' ? 'POST' : outer.m === 'GET' ? 'GET' : null;
      if (!method || (method === 'POST' && (typeof outer.b !== 'string' || !outer.b || outer.b.length > ROTATE_LINE_MAX_CHARS))) return;
      const back = (status, buf) => sendTo(peerId, JSON.stringify({ t: 'nr', sender: nestId, rid: outer.rid, status, b: buf.length ? buf.toString('base64') : '' }));
      const h = handle();
      if (!h) { back(503, Buffer.alloc(0)); return; }
      const body = method === 'POST' ? Buffer.from(outer.b, 'base64') : Buffer.alloc(0);
      const r = await runHandler(h, { method, path: '/nest/rotate', headers: method === 'POST' ? { 'content-type': 'application/json' } : {}, body }, { peerId, maxBody: ROTATE_LINE_MAX_CHARS });
      back(r.status, r.body);
      log(`[nest-line-http] rotate ${method} → ${r.status}`);
      return;
    }
    if (outer.t !== 'nb') return;
    const k = key();
    if (!k) return;
    const plain = openControl(k, outer.iv, outer.ct);
    if (plain === null) return;
    let msg;
    try { msg = JSON.parse(plain); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.k === 'mreq' && typeof msg.mediaId === 'string') {
      reply(peerId, { k: 'mnone', id: msg.id, mediaId: msg.mediaId });
      return;
    }
    if (msg.k !== 'http' || typeof msg.id !== 'string' || !msg.id || typeof msg.path !== 'string' || !msg.path.startsWith('/nest/')) return;
    const h = handle();
    if (!h) { reply(peerId, { k: 'http-r', id: msg.id, status: 503, headers: {}, body: '' }); return; }
    let body = Buffer.alloc(0);
    if (typeof msg.body === 'string' && msg.body) body = Buffer.from(msg.body, 'base64');
    const r = await runHandler(h, { method: msg.method, path: msg.path, headers: msg.headers, body }, { peerId });
    reply(peerId, { k: 'http-r', id: msg.id, status: r.status, headers: r.headers, body: r.body.length ? r.body.toString('base64') : '' });
    log(`[nest-line-http] ${String(msg.method || 'GET').toUpperCase()} ${msg.path.split('?')[0]} → ${r.status}`);
  };
}
