#!/usr/bin/env node
// 7185 (card 0 App Module.md 0.134.7) — lays a brotli copy beside every hashed
// js, css and wasm piece of a built web bundle: `assets/x.js` → `assets/x.js.br`.
// nginx on the app server has no brotli module and needs none, it serves these
// files as they lie (deploy/nginx/snippets/aregoland-api-locations.conf,
// location /assets/); a browser that does not take brotli gets gzip as before.
//
// Run by restart-frontend.sh after the archives for the native apps are packed
// (they carry no packed copies) and before SHA256SUMS lists every file. The
// packing is Node's own zlib, so nothing new comes in.
//
//   node scripts/pack-brotli.mjs <dist folder> [quality 0-11, default 11]
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';

// zlib packs on libuv's pool, whose size is read at its first use.
process.env.UV_THREADPOOL_SIZE ??= String(availableParallelism());
const { brotliCompress, constants } = await import('node:zlib');

const [dist, q = '11'] = process.argv.slice(2);
const quality = Number(q);
if (!dist || !Number.isInteger(quality) || quality < 0 || quality > 11) {
  console.error('usage: node scripts/pack-brotli.mjs <dist folder> [quality 0-11]');
  process.exit(2);
}
const folder = path.join(dist, 'assets');

// The world's pieces by age level are never kept by a browser (2946h); their
// own nginx location serves them, so they get no copy.
const wanted = (name) => /\.(js|css|wasm)$/.test(name) && !name.startsWith('world-items-');

const pack = (bytes) => new Promise((resolve, reject) => {
  brotliCompress(bytes, { params: {
    [constants.BROTLI_PARAM_QUALITY]: quality,
    [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS,
    [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
  } }, (err, out) => (err ? reject(err) : resolve(out)));
});

const files = await Promise.all((await readdir(folder)).filter(wanted).map(async (name) => ({ name, bytes: await readFile(path.join(folder, name)) })));
// The largest first: it alone decides how long the step takes.
files.sort((a, b) => b.bytes.length - a.bytes.length || (a.name < b.name ? -1 : 1));
let before = 0, after = 0, count = 0;
await Promise.all(files.map(async ({ name, bytes }) => {
  if (bytes.length < 1024) return; // as gzip_min_length
  const out = await pack(bytes);
  if (out.length >= bytes.length) return;
  await writeFile(path.join(folder, `${name}.br`), out);
  before += bytes.length; after += out.length; count += 1;
}));
if (count === 0) { console.error(`[pack-brotli] no piece packed in ${folder}`); process.exit(1); }
console.log(`  ✓ brotli: ${count} pieces, ${before} → ${after} bytes (level ${quality})`);
