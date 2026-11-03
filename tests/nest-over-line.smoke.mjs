// 4220 Stage 1 part 2 — the app reaches its Nest over the direct line when the
// Nest's address is out of reach (`nestFetch` → byte transport → Nest
// `nest-line-http.js` → the Nest's HTTP handler).
//
// Driven: the REAL `nestFetch` (`src/app/lib/nest/nest-auth.ts`) and the REAL
// byte transport's `httpOverLine` / frame handler, against the REAL Nest side
// of the line (`daemon/nest/nest-line-http.js`). Only the WebRTC channel is a
// function call, and the Nest's address answers nothing (fetch fails).
//
// Held here:
//   [core] the address unreachable, an open line → the request runs on the
//          Nest and its answer comes back as the Response (status, body)
//   [core] it is signed exactly like the direct request: the Nest's own check
//          (`signatureMatches`, method + path + query) accepts the header
//   [core] a POST body crosses the line unchanged
//   [core] no open line to that Nest → `nestFetch` fails as before
//   [core] an answer from another device than the Nest asked is not taken
//
// Runs as:  npx tsx tests/nest-over-line.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }

import { readFileSync } from 'node:fs';
const vec = JSON.parse(readFileSync(new URL('../native/shared/generated/vectors/nest.json', import.meta.url), 'utf8'));

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { nestFetch, setNestLineRoute } = await import('../src/app/lib/nest/nest-auth.ts');
const { getNestByteTransport } = await import('../src/app/lib/nest/nest-byte-transport.ts');
const { deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { createLineHttp } = await import('../daemon/nest/nest-line-http.js');
const { signatureMatches } = await import('../daemon/nest/nest-byte-crypto.js');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const NEST = 'AC-NEST-0000-0000-0000-0000-0001';
const OWN = 'AC-PHONE-000-0000-0000-0000-0002';
const BASE = 'https://nest.unreachable.test:8443';
const mat = await deriveNestByteMaterial(vec.material.eudiHash, vec.material.accountSecret);
ok(Buffer.from(mat.key).toString('hex') === vec.material.key, 'setup: the app derives the vector\'s material');

// The Nest's address answers nothing.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith(BASE)) throw new TypeError('fetch failed');
  return realFetch(url, init);
};

// The Nest: its handler checks the signature as byte-server.js does.
const seen = [];
const handler = async (req, res) => {
  const parts = [];
  for await (const c of req) parts.push(c);
  const body = Buffer.concat(parts).toString('utf8');
  const signed = signatureMatches(mat.authToken, req.headers.authorization, req.method, req.url);
  seen.push({ method: req.method, url: req.url, signed, body });
  if (signed !== true) { res.writeHead(401); res.end(); return; }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, echo: body, path: req.url }));
};

// The line: a function call each way.
const transport = getNestByteTransport();
let reachable = [NEST];
let answerFrom = NEST;
const nestSide = createLineHttp({
  nestId: NEST, key: () => Buffer.from(vec.material.key, 'hex'), handle: () => handler,
  sendTo: (peer, raw) => { setTimeout(() => void transport.onFrame(raw, answerFrom), 1); return true; },
});
transport.stopped = false;
transport.ownDeviceId = OWN;
transport.ensureMaterial = async () => mat;
transport.getEndpoints = () => [{ url: BASE, deviceId: NEST }];
transport.mesh = { reachablePeerIds: () => reachable, sendTo: (peer, raw) => { void nestSide(raw, OWN); return true; }, stop() {} };
setNestLineRoute((u, i, a) => transport.httpOverLine(u, i, a));

const tryFetch = async (url, init) => { try { return await nestFetch(url, init, mat.authToken, { force: true }); } catch { return null; } };
{
  const res = await tryFetch(`${BASE}/nest/settings?x=1`, { method: 'GET' });
  const j = res ? await res.json() : {};
  ok(res?.status === 200 && j.ok === true && j.path === '/nest/settings?x=1', '[core] address unreachable, line open → the Nest answers over the line');
  ok(seen[0]?.signed === true, '[core] …signed like the direct request (the Nest\'s own check accepts it)');
}
{
  const res = await tryFetch(`${BASE}/nest/sync/push`, { method: 'POST', body: JSON.stringify({ changes: [1, 2, 3] }) });
  const j = res ? await res.json() : {};
  ok(res?.status === 200 && j.echo === '{"changes":[1,2,3]}', '[core] a POST body crosses the line unchanged');
}
{
  reachable = [];
  let threw = false;
  try { await nestFetch(`${BASE}/nest/settings`, { method: 'GET' }, mat.authToken, { force: true }); } catch { threw = true; }
  ok(threw, '[core] no open line → nestFetch fails as before');
  reachable = [NEST];
}
{
  answerFrom = 'AC-OTHER-0000-0000-0000-0000-0009';
  transport.lineRequests.clear();
  const p = transport.httpOverLine(`${BASE}/nest/settings`, { method: 'GET' }, 'Nest-Sig t=1,s=x');
  await new Promise((r) => setTimeout(r, 50));
  ok(transport.lineRequests.size === 1, '[core] an answer from another device is not taken (the request still waits)');
  for (const r of transport.lineRequests.values()) { clearTimeout(r.timer); r.resolve(null); }
  ok((await p) === null, 'cleanup: the waiting request ends');
}

globalThis.fetch = realFetch;
console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
