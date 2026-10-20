// 2961h / 2961s (test written in 3006a) — a house address with no house shows
// the real 404 page, and only on a clear „no".
//
// nginx lets every path through that looks like a house slug; only the server
// knows whether a house stands behind it. `src/public-main.tsx` now asks
// (`hausFehlt`, src/public-root.ts) and, on a clear 404, fetches
// `public/404.html` (`fehlerseiteHolen`) and writes it in place of the page.
// Everything else (network error, 5xx, a dormant page) keeps PublicSpace,
// which then says itself what is going on (P16).
//
// hausFehlt / fehlerseiteHolen against a stubbed fetch:
//   1  404 → the house is missing
//   2  200 dormant → not missing
//   3  500 → not missing
//   4  network error → not missing
//   5  the slug is encoded into the address it asks
//   6  the shipped public/404.html is recognised as the 404 page
//   7  a page that is not the 404 page (an app fallback) → null
//   8  fetch throws → null
// The entry callback, cut out of public-main.tsx and driven:
//   9  no target → off to the app (/index.html), nothing rendered
//  10  root house (vonWurzel) → never asks hausFehlt, renders PublicSpace
//  11  slug with no house and the 404 page came → the 404 page, no PublicSpace
//  12  slug with no house but the 404 page did not come → PublicSpace after all
//  13  slug with a house → PublicSpace, the 404 page is not fetched
//  14  zeigeFehlerseite writes the fetched text over the document
// 3398h — the playground path `/haus/<kürzel>` (pagePath):
//  15  `/haus/<kürzel>` and `/haus/<kürzel>/` read the short name
//  16  `/<kürzel>` is unchanged, and `/haus` alone stays a short name
//  17  the prefix is not cut from a short name that only begins like it
//
// Run: npx tsx tests/public-root-404-swap.smoke.mjs

import { readFileSync } from 'node:fs';
import { cut, drive } from './harness/source-reader.mjs';

let passed = 0;
let failed = 0;
let n = 0;
function ok(cond, label) {
  n++;
  if (cond) { passed++; console.log(`  ok ${n}  ${label}`); }
  else { failed++; console.error(`  XX ${n}  ${label}`); }
}

const asked = [];
let answer = null;
globalThis.fetch = async (url, init) => {
  asked.push(String(url));
  if (answer instanceof Error) throw answer;
  return answer(String(url), init);
};
const resp = (status, body = '') => ({
  ok: status >= 200 && status < 300, status,
  json: async () => JSON.parse(body || '{}'), text: async () => body,
});

const { hausFehlt, fehlerseiteHolen } = await import('../src/public-root.ts');

answer = () => resp(404, '{"error":"not found"}');
ok(await hausFehlt('kein-haus') === true, '404 → the house is missing');
answer = () => resp(200, '{"slug":"ruht","dormant":true}');
ok(await hausFehlt('ruht') === false, '200 dormant → not missing');
answer = () => resp(500);
ok(await hausFehlt('kaputt') === false, '500 → not missing');
answer = new Error('offline');
ok(await hausFehlt('offline') === false, 'network error → not missing');
asked.length = 0;
answer = () => resp(404);
await hausFehlt('a b/c');
ok(asked[0] === '/public-space/a%20b%2Fc', `the slug is encoded into the address (got ${asked[0]})`);

const page404 = readFileSync(new URL('../public/404.html', import.meta.url), 'utf8');
answer = (url) => (url === '/404.html' ? resp(404, page404) : resp(500));
ok(await fehlerseiteHolen() === page404, 'the shipped public/404.html is recognised as the 404 page');
answer = () => resp(200, '<!doctype html><html><body><div id="root"></div></body></html>');
ok(await fehlerseiteHolen() === null, 'a page that is not the 404 page → null');
answer = new Error('offline');
ok(await fehlerseiteHolen() === null, 'fetch throws → null');

// ── the entry ───────────────────────────────────────────────────────────────
const MAIN = 'src/public-main.tsx';
const entrySrc = cut(MAIN, { callArg: 'seitenZiel(normalizedPath()).then', index: 0 }).text;
const showSrc = cut(MAIN, 'zeigeFehlerseite').text;
if (!entrySrc || !showSrc) {
  ok(false, 'the entry callback and zeigeFehlerseite are found in public-main.tsx');
} else {
  async function runEntry(ziel, { missing, pageCame, ours = true }) {
    const log = { replaced: null, rendered: null, askedMissing: 0, fetchedPage: 0 };
    const scope = {
      window: { location: { replace: (u) => { log.replaced = u; } } },
      document: { getElementById: () => ({}) },
      createRoot: () => ({ render: (el) => { log.rendered = el; } }),
      PublicSpace: function PublicSpace() {},
      React: { createElement: (type, props) => ({ type, props }) },
      hausFehlt: async () => { log.askedMissing++; return missing; },
      zeigeFehlerseite: async () => { log.fetchedPage++; return pageCame; },
      // 3480: is the host ours (aregoland.eu/.de/.com, dev)? Only there the root carries „Schreib uns“.
      unsereAdresse: ours,
    };
    await drive(entrySrc, scope, { strict: true, name: 'entry.tsx' }).value(ziel);
    return log;
  }
  let r = await runEntry(null, { missing: false, pageCame: false });
  ok(r.replaced === '/index.html' && !r.rendered, 'no target → off to the app, nothing rendered');
  r = await runEntry({ slug: 'aregoland', vonWurzel: true }, { missing: true, pageCame: true });
  ok(r.askedMissing === 0 && r.rendered?.props?.vonWurzel === true, 'root house → never asks hausFehlt, renders PublicSpace');
  ok(r.rendered?.props?.schreibUns === 'kachel', '3480: the root house on our host carries „Schreib uns“ as a tile');
  r = await runEntry({ slug: 'muster', vonWurzel: true }, { missing: false, pageCame: false, ours: false });
  ok(r.rendered?.props?.vonWurzel === true && r.rendered?.props?.schreibUns === undefined, '3480: a house on its own domain or node never gets „Schreib uns“');
  r = await runEntry({ slug: 'kein-haus', vonWurzel: false }, { missing: true, pageCame: true });
  ok(r.fetchedPage === 1 && !r.rendered, 'slug with no house and the 404 page came → the 404 page, no PublicSpace');
  r = await runEntry({ slug: 'kein-haus', vonWurzel: false }, { missing: true, pageCame: false });
  ok(r.fetchedPage === 1 && r.rendered?.props?.slug === 'kein-haus', 'slug with no house, 404 page did not come → PublicSpace after all');
  r = await runEntry({ slug: 'gibt-es', vonWurzel: false }, { missing: false, pageCame: true });
  ok(r.fetchedPage === 0 && r.rendered?.props?.slug === 'gibt-es', 'slug with a house → PublicSpace, the 404 page is not fetched');
  ok(r.rendered?.props?.schreibUns === undefined, '3480: a house under its short name gets no „Schreib uns“');

  const written = [];
  const doc = { open: () => written.push('open'), write: (t) => written.push(t), close: () => written.push('close') };
  const shown = await drive(showSrc, { document: doc, fehlerseiteHolen: async () => '<html>404</html>' }, { strict: true }).value();
  ok(shown === true && JSON.stringify(written) === JSON.stringify(['open', '<html>404</html>', 'close']), 'zeigeFehlerseite writes the fetched page over the document');
}

const { pagePath } = await import('../src/public-root.ts');
ok(pagePath('/haus/pruef-haus') === 'pruef-haus' && pagePath('/haus/pruef-haus/') === 'pruef-haus',
  '15 /haus/<kürzel> reads the short name');
ok(pagePath('/pruef-haus') === 'pruef-haus' && pagePath('/haus') === 'haus',
  '16 /<kürzel> unchanged, /haus alone stays a short name');
ok(pagePath('/hausverein') === 'hausverein', '17 a short name beginning with „haus“ keeps it');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
