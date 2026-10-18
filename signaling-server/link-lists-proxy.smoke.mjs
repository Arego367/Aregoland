// The danger lists of „Links auf Gefahren prüfen" through our own server (3410)
// — signaling-server/link-lists-proxy.js.
//
// The device asks /lists/<id>, this server asks GitHub / GitLab Pages. What
// must hold, each checked against a fake provider (no network):
//   1. Only the two approved lists pass; any other name is 404 and no
//      provider is asked. No header of the device travels on.
//   2. One call per list per TTL, whatever the number of callers; two at once
//      share a call; after the TTL the provider is asked again.
//   3. A failing provider: the last good copy is served on; with none, 502.
//   4. gzip when the caller takes it (Content-Length = what travels), plain
//      otherwise — same bytes after unpacking.
//   5. App and server name the same lists (LINK_SAFETY_SOURCES[*].upstream =
//      LINK_LISTS[id].url), the app downloads from /lists/ only and no provider
//      host is left in a download address, the route stands before the bundle
//      check, the module is in the image, nginx passes no client address.
//
// The gate replays a TTL that never holds (tests/mutants/signaling-server/link-lists-proxy.smoke.mjs.patch):
// every caller then asks the provider, and section 2 goes red.
//
// Run: node signaling-server/link-lists-proxy.smoke.mjs

import { existsSync, readFileSync } from 'fs';
import { gunzipSync } from 'zlib';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { createLinkListsProxy, LINK_LISTS } from './link-lists-proxy.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
let failed = 0;
function expect(what, actual, wanted) {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}${ok ? '' : ` — got ${JSON.stringify(actual)}, wanted ${JSON.stringify(wanted)}`}`);
}

function fakeProvider(answer = (url) => ({ status: 200, body: `# ${url}\nbad.example\nworse.example\n` })) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init?.headers });
    const a = await answer(url);
    if (a.throws) throw new Error('down');
    return {
      status: a.status,
      headers: { get: () => null },
      arrayBuffer: async () => new TextEncoder().encode(a.body).buffer,
    };
  };
  return { calls, fetchImpl };
}

async function call(proxy, path, { method = 'GET', gzip = false } = {}) {
  const headers = { 'x-real-ip': '203.0.113.9', 'x-session-token': 'secret', cookie: 'a=b', 'user-agent': 'Phone/1.0' };
  if (gzip) headers['accept-encoding'] = 'gzip, deflate, br';
  const req = { method, url: path, headers };
  const out = { status: null, headers: null, body: null };
  const res = {
    writeHead: (s, h) => { out.status = s; out.headers = h; },
    end: (b) => { out.body = b === undefined ? Buffer.alloc(0) : Buffer.from(b); },
  };
  const handled = await proxy.handle(req, res, new URL(path, 'http://localhost'));
  return { handled, ...out };
}

// ── 1. Names and headers ─────────────────────────────────────────────────────
{
  const pr = fakeProvider();
  const p = createLinkListsProxy({ fetchImpl: pr.fetchImpl });
  expect('another path is not ours', (await call(p, '/weather/forecast')).handled, false);
  const unknown = await call(p, '/lists/evil');
  expect('an unknown list is 404', unknown.status, 404);
  const proto = await call(p, '/lists/__proto__');
  expect('a prototype name is no list', proto.status === 404 || proto.status === null, true);
  expect('POST is refused', (await call(p, '/lists/urlhaus', { method: 'POST' })).status, 405);
  expect('no provider asked for any of these', pr.calls.length, 0);

  const r = await call(p, '/lists/phishing-database');
  expect('the list comes back', [r.status, r.body.toString().includes('bad.example')], [200, true]);
  expect('the provider is the approved one', pr.calls[0].url, LINK_LISTS['phishing-database'].url);
  expect('no header of the device travels on', Object.keys(pr.calls[0].headers).sort(), ['Accept', 'User-Agent']);
  expect('our own user agent, not the device\'s', pr.calls[0].headers['User-Agent'], 'Aregoland-lists');
  expect('never cached on the way', r.headers['Cache-Control'], 'no-store');
}

// ── 2. One call per TTL ──────────────────────────────────────────────────────
{
  let t = 1_000_000;
  const pr = fakeProvider();
  const p = createLinkListsProxy({ fetchImpl: pr.fetchImpl, now: () => t });
  const [a, b] = await Promise.all([call(p, '/lists/urlhaus'), call(p, '/lists/urlhaus')]);
  expect('two at once share one call', [a.status, b.status, pr.calls.length], [200, 200, 1]);
  await call(p, '/lists/urlhaus');
  expect('within the TTL from memory', pr.calls.length, 1);
  t += LINK_LISTS.urlhaus.ttlMs + 1;
  await call(p, '/lists/urlhaus');
  expect('after the TTL the provider is asked again', pr.calls.length, 2);
  await call(p, '/lists/phishing-database');
  expect('the other list is its own call', pr.calls.length, 3);
}

// ── 3. A failing provider ────────────────────────────────────────────────────
{
  let t = 1_000_000;
  let mode = 'ok';
  const pr = fakeProvider((url) => (mode === 'ok' ? { status: 200, body: 'kept.example\n' } : mode === 'down' ? { throws: true } : { status: 503, body: '' }));
  const p = createLinkListsProxy({ fetchImpl: pr.fetchImpl, now: () => t });
  expect('nothing held and the provider down: 502', await (async () => { mode = 'down'; return (await call(p, '/lists/urlhaus')).status; })(), 502);
  mode = 'ok';
  await call(p, '/lists/urlhaus');
  t += LINK_LISTS.urlhaus.ttlMs + 1;
  mode = '503';
  const stale = await call(p, '/lists/urlhaus');
  expect('the last good copy is served on', [stale.status, stale.body.toString()], [200, 'kept.example\n']);
}

// ── 4. gzip ──────────────────────────────────────────────────────────────────
{
  const big = Array.from({ length: 5000 }, (_, i) => `host-${i}.bad.example`).join('\n');
  const pr = fakeProvider(() => ({ status: 200, body: big }));
  const p = createLinkListsProxy({ fetchImpl: pr.fetchImpl });
  const gz = await call(p, '/lists/urlhaus', { gzip: true });
  const plain = await call(p, '/lists/urlhaus');
  expect('gzip when taken', gz.headers['Content-Encoding'], 'gzip');
  expect('Content-Length is what travels', [Number(gz.headers['Content-Length']) === gz.body.length, Number(plain.headers['Content-Length']) === plain.body.length], [true, true]);
  expect('compressed is smaller', gz.body.length < plain.body.length / 3, true);
  expect('same list after unpacking', gunzipSync(gz.body).toString() === plain.body.toString() && plain.body.toString() === big, true);
  expect('plain without Accept-Encoding', plain.headers['Content-Encoding'], undefined);
  const head = await call(p, '/lists/urlhaus', { method: 'HEAD' });
  expect('HEAD has no body', [head.status, head.body.length], [200, 0]);
}

// ── 5. App, image, nginx ─────────────────────────────────────────────────────
{
  const app = readFileSync(join(root, 'src/app/lib/link-safety-lists.ts'), 'utf8');
  for (const [id, def] of Object.entries(LINK_LISTS)) {
    expect(`the app downloads ${id} from /lists/`, app.includes(`url: \`\${SERVER_BASE}/lists/${id}\``), true);
    expect(`the app names the same provider for ${id}`, app.includes(`upstream: "${def.url}"`), true);
  }
  expect('no provider host in a download address', /url:\s*"https?:\/\/(raw\.githubusercontent\.com|malware-filter\.gitlab\.io)/.test(app), false);
  expect('the download reads the url, not the upstream', /fetch\(source\.url\b/.test(app) && !/fetch\(source\.upstream/.test(app), true);

  const server = readFileSync(join(here, 'server.js'), 'utf8');
  const route = server.indexOf("startsWith('/lists/')");
  const bundleCheck = server.indexOf('inspectBundleCommitHeader(req);');
  expect('the lists route stands before the bundle check', route > 0 && route < bundleCheck, true);
  const copyLine = readFileSync(join(here, 'Dockerfile'), 'utf8').split('\n').find((l) => / link-lists-proxy\.js /.test(l)) ?? '';
  expect('the module is in the image', copyLine.startsWith('COPY '), true);
  // 3410e: an insertion once ate the space after the next name — every file
  // the line copies must exist, or two modules silently leave the image.
  const named = copyLine.split(/\s+/).filter((w) => /\.m?js$/.test(w));
  expect('every file on that COPY line exists', named.filter((f) => !existsSync(join(here, f))), []);
  const nginx = readFileSync(join(root, 'deploy/nginx/snippets/aregoland-api-locations.conf'), 'utf8');
  const loc = nginx.match(/location \/lists\/ \{([^}]*)\}/)?.[1] ?? '';
  expect('nginx routes /lists/ without a client address', [loc.includes('proxy_pass'), /X-Real-IP\s+""/.test(loc), /X-Forwarded-For\s+""/.test(loc), loc.includes('$remote_addr')], [true, true, true, false]);
}

console.log(failed ? `\nlink-lists-proxy smoke: ${failed} FAILED` : '\nlink-lists-proxy smoke: green');
process.exit(failed ? 1 : 0);
