// 4220 Stage 1 part 2 — HTTP over the Nest's direct line (`daemon/nest/nest-line-http.js`).
//
// Held here:
//   [core] the Nest opens a control frame sealed the app's way (the core's
//          vector nest.json `control`) and its own seals open again
//   [core] a request runs through the given handler without a socket: method,
//          path, headers and body arrive, status, headers and body come back
//   [core] the whole way: an app-style sealed `{k:'http'}` frame from an own
//          device → the handler → a sealed `{k:'http-r'}` answer to that device;
//          the sign-in header travels along and is the handler's to check
//   [core] a frame whose outer sender is not the line's peer, a path outside
//          /nest/, or a wrong key is not run; `mreq` gets `mnone` at once;
//          without storage the answer is 503
//
// Runs as:  node tests/nest-line-http.smoke.mjs

import { readFileSync } from 'node:fs';
import { sealControl, openControl, runHandler, createLineHttp } from '../daemon/nest/nest-line-http.js';

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const vec = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/nest.json', import.meta.url), 'utf8'));
const key = Buffer.from(vec.material.key, 'hex');

// ── sealing as the app ──────────────────────────────────────────────────────
ok(openControl(key, vec.control.iv, vec.control.ct) === vec.control.plaintext, '[core] opens the core\'s sealed control vector');
const s = sealControl(key, '{"k":"x"}');
ok(openControl(key, s.iv, s.ct) === '{"k":"x"}', '[core] its own seal opens again');
ok(openControl(Buffer.alloc(32, 7), s.iv, s.ct) === null, '[core] another key opens nothing');

// ── a request through a handler ─────────────────────────────────────────────
const seen = [];
const handler = async (req, res) => {
  const parts = [];
  for await (const c of req) parts.push(c);
  const body = Buffer.concat(parts).toString('utf8');
  seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body, ip: req.socket.remoteAddress });
  if (req.headers.authorization !== 'Nest-Sig t=1,s=ok') { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":"auth"}'); return; }
  res.setHeader('X-Nest', '1');
  res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
  res.end(Buffer.from(`echo:${body}`));
};
{
  const r = await runHandler(handler, { method: 'post', path: '/nest/sync/push', headers: { Authorization: 'Nest-Sig t=1,s=ok' }, body: Buffer.from('payload') }, { peerId: 'AC-PHONE' });
  ok(r.status === 200 && r.body.toString() === 'echo:payload', '[core] the handler gets method, path and body; status and body come back');
  ok(r.headers['x-nest'] === '1' && r.headers['content-type'] === 'application/octet-stream', '[core] …and its headers');
  ok(seen[0].method === 'POST' && seen[0].url === '/nest/sync/push' && seen[0].ip === 'line:AC-PHONE', '[core] the request names the line\'s peer as its address');
}

// ── the whole way ───────────────────────────────────────────────────────────
const NEST = 'AC-NEST-0000-0000-0000-0000-0001';
const PHONE = 'AC-PHONE-000-0000-0000-0000-0002';
const sent = [];
let storage = true;
const onFrame = createLineHttp({ nestId: NEST, key: () => key, handle: () => (storage ? handler : null), sendTo: (peer, raw) => sent.push({ peer, raw }) });
const appFrame = (inner, sender = PHONE) => { const e = sealControl(key, JSON.stringify(inner)); return JSON.stringify({ t: 'nb', sender, iv: e.iv, ct: e.ct }); };
const answer = (i) => { const o = JSON.parse(sent[i].raw); return { outer: o, inner: JSON.parse(openControl(key, o.iv, o.ct)) }; };

await onFrame(appFrame({ k: 'http', id: 'r1', method: 'GET', path: '/nest/settings', headers: { Authorization: 'Nest-Sig t=1,s=ok' }, body: Buffer.from('hi').toString('base64') }), PHONE);
ok(sent.length === 1 && sent[0].peer === PHONE, '[core] the answer goes back to the asking device');
{
  const a = answer(0);
  ok(a.outer.t === 'nb' && a.outer.sender === NEST, '[core] …as a sealed control frame from the Nest');
  ok(a.inner.k === 'http-r' && a.inner.id === 'r1' && a.inner.status === 200 && Buffer.from(a.inner.body, 'base64').toString() === 'echo:hi', '[core] …carrying status and body');
}
await onFrame(appFrame({ k: 'http', id: 'r2', method: 'GET', path: '/nest/settings', headers: {} }), PHONE);
ok(answer(1).inner.status === 401, '[core] without the sign-in header the handler refuses (the check stays the handler\'s)');

const before = sent.length;
await onFrame(appFrame({ k: 'http', id: 'r3', method: 'GET', path: '/nest/settings', headers: {} }, 'AC-OTHER'), PHONE);
ok(sent.length === before, '[core] a frame whose sender is not the line\'s peer is not run');
await onFrame(appFrame({ k: 'http', id: 'r4', method: 'GET', path: '/admin', headers: {} }), PHONE);
ok(sent.length === before, '[core] a path outside /nest/ is not run');
const bad = JSON.parse(appFrame({ k: 'http', id: 'r5', method: 'GET', path: '/nest/settings' })); bad.ct = sealControl(Buffer.alloc(32, 1), '{}').ct;
await onFrame(JSON.stringify(bad), PHONE);
ok(sent.length === before, '[core] a frame sealed with another key is not run');

await onFrame(appFrame({ k: 'mreq', id: 'm1', mediaId: 'mom:x' }), PHONE);
ok(answer(sent.length - 1).inner.k === 'mnone' && answer(sent.length - 1).inner.mediaId === 'mom:x', '[core] a media ask gets „not here" at once');
storage = false;
await onFrame(appFrame({ k: 'http', id: 'r6', method: 'GET', path: '/nest/settings', headers: {} }), PHONE);
ok(answer(sent.length - 1).inner.status === 503, '[core] no storage yet → 503');
await wait(5);

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
