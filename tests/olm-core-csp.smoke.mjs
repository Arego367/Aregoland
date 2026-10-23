// Smoke test: the WebAssembly core loads in a browser under the app's own
// Content-Security-Policy (3534c).
//
// The app page carries `script-src 'self' 'wasm-unsafe-eval'`
// (deploy/nginx/snippets/app-csp.conf, 0.15). Without 'wasm-unsafe-eval' the
// browser refuses to compile any WebAssembly — the 1:1 sessions would die on
// the first message, silently for every person. This test reads the policy
// from the nginx snippet (not a copy), serves the committed glue and .wasm
// under it on a stand-in origin, and runs a session in Chromium: load the
// module the way `src/app/lib/olm/index.ts` does (init with the .wasm's URL),
// open a session, read a message back. Then the same page with the policy
// minus 'wasm-unsafe-eval' must fail — proving the policy is what was tested.
//
// Runs as:  node tests/olm-core-csp.smoke.mjs
// Firefox, WebKit and the shells' WebViews are measured with the app's real
// load path in 3534d (no such browsers on the seat).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WASM_DIR = path.join(ROOT, 'src/app/lib/core/wasm');
const ORIGIN = 'https://olm-check.invalid';

const snippet = readFileSync(path.join(ROOT, 'deploy/nginx/snippets/app-csp.conf'), 'utf8');
const m = /add_header Content-Security-Policy "([^"]+)"/.exec(snippet);
if (!m) {
  console.log('RED  no Content-Security-Policy line in app-csp.conf');
  process.exit(1);
}
const appCsp = m[1];

const PAGE = `<!doctype html><meta charset="utf-8"><script type="module" src="/run.js"></script>`;
const RUN = `
import init, { OlmAccount } from '/aregoland_core.js';
try {
  await init({ module_or_path: new URL('/aregoland_core_bg.wasm', location.href) });
  const alice = new OlmAccount(), bob = new OlmAccount();
  const fk = bob.generateFallbackKey();
  const a = alice.createOutboundSession(bob.curve25519Key(), fk);
  const first = a.encrypt(new TextEncoder().encode('im Browser'));
  const inbound = bob.createInboundSession(alice.curve25519Key(), first.body);
  window.__olm = new TextDecoder().decode(inbound.plaintext);
} catch (e) {
  window.__olm = 'ERROR ' + String(e && e.message || e);
}
`;

async function run(browser, csp) {
  const page = await browser.newPage();
  await page.route(`${ORIGIN}/**`, (route) => {
    const p = new URL(route.request().url()).pathname;
    const headers = { 'Content-Security-Policy': csp };
    if (p === '/') return route.fulfill({ body: PAGE, headers: { ...headers, 'Content-Type': 'text/html' } });
    if (p === '/run.js') return route.fulfill({ body: RUN, headers: { ...headers, 'Content-Type': 'text/javascript' } });
    if (p === '/aregoland_core.js') {
      return route.fulfill({ body: readFileSync(path.join(WASM_DIR, 'aregoland_core.js')), headers: { ...headers, 'Content-Type': 'text/javascript' } });
    }
    if (p === '/aregoland_core_bg.wasm') {
      return route.fulfill({ body: readFileSync(path.join(WASM_DIR, 'aregoland_core_bg.wasm')), headers: { ...headers, 'Content-Type': 'application/wasm' } });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => typeof window.__olm === 'string', null, { timeout: 15_000 });
  const got = await page.evaluate(() => window.__olm);
  await page.close();
  return got;
}

let red = 0;
const browser = await chromium.launch();
try {
  const withPolicy = await run(browser, appCsp);
  if (withPolicy !== 'im Browser') {
    red++;
    console.log(`RED  session under the app's CSP: ${withPolicy}`);
  }
  const without = await run(browser, appCsp.replace(/\s*'wasm-unsafe-eval'/, ''));
  if (!without.startsWith('ERROR')) {
    red++;
    console.log(`RED  without 'wasm-unsafe-eval' the module still ran — the policy was not what was tested: ${without}`);
  }
} finally {
  await browser.close();
}
console.log(red ? `${red}/2 red` : '2/2 green');
process.exit(red ? 1 : 0);
