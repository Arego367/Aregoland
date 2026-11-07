#!/usr/bin/env node
// 3998 — the web app's first download and cold start (card 0 App Module.md
// 0.134.7). A measuring tool, not a check: it serves a built dist folder
// gzip'd (as nginx does), opens it in a fresh Chromium context (empty cache,
// no service worker), with the network at ~16 Mbit/s and 150 ms and the CPU
// slowed 4x, and reports per run: `firstText` = ms until #root shows text,
// `coreWasmResponse` = ms until the core's .wasm answered, `wireBytes` = bytes
// on the wire until the network is idle; and the medians.
//
// Runs as:  node scripts/measure-cold-start.mjs <dist folder> [runs, default 5]
import { createServer } from 'http';
import { readFile, stat } from 'fs/promises';
import { gzipSync } from 'zlib';
import path from 'path';
import { chromium } from '@playwright/test';
if (!process.argv[2]) { console.error('usage: node scripts/measure-cold-start.mjs <dist folder> [runs]'); process.exit(2); }
const DIST = path.resolve(process.argv[2]);
const RUNS = Number(process.argv[3] ?? 5);
const TYPES = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.wasm':'application/wasm','.webmanifest':'application/manifest+json' };
const cache = new Map();
const server = createServer(async (req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let file = path.join(DIST, url === '/' ? 'index.html' : url.replace(/^\/+/, ''));
  try { if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html'); } catch { file = path.join(DIST, 'index.html'); }
  try {
    if (!cache.has(file)) { const b = await readFile(file); cache.set(file, gzipSync(b, { level: 6 })); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Content-Encoding': 'gzip' });
    res.end(cache.get(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const out = [];
for (let i = 0; i < RUNS; i++) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  await ctx.addInitScript(() => { localStorage.setItem('aregoland_language', 'de'); });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 16e6 / 8, uploadThroughput: 7.5e6 / 8 }); // 16 Mbit/s down, 150 ms
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  let wire = 0;
  cdp.on('Network.loadingFinished', (e) => { wire += e.encodedDataLength; });
  let coreAt = null;
  page.on('response', (r) => { if (/aregoland_(core|olm)_bg.*\.wasm/.test(r.url())) coreAt = Date.now(); });
  const t0 = Date.now();
  await page.goto(base, { waitUntil: 'commit' });
  await page.waitForFunction(() => (document.getElementById('root')?.innerText ?? '').trim().length > 0, null, { timeout: 120_000, polling: 50 });
  const text = Date.now() - t0;
  await page.waitForLoadState('networkidle').catch(() => {});
  out.push({ firstText: text, coreWasmResponse: coreAt ? coreAt - t0 : null, wireBytes: wire });
  await ctx.close();
}
await browser.close(); server.close();
const med = (k) => { const v = out.map((o) => o[k]).filter((x) => x != null).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
console.log(JSON.stringify({ runs: out, median: { firstText: med('firstText'), coreWasmResponse: med('coreWasmResponse'), wireBytes: med('wireBytes') } }));
