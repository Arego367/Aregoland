#!/usr/bin/env node
/**
 * 3534c: `pnpm build` checks the committed WebAssembly core against its
 * MANIFEST.json — a hand edit of the glue or a .wasm from elsewhere stops the
 * build. It needs no Rust; that the files are what `core/` builds is proven by
 * `scripts/core-wasm.sh --check` (seat build kind `wasm`), which also rewrites
 * the manifest. Exit 1 with the file named.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src/app/lib/core/wasm');

export function checkCoreWasm(folder = dir) {
  const manifest = JSON.parse(readFileSync(path.join(folder, 'MANIFEST.json'), 'utf8'));
  const findings = [];
  const names = Object.keys(manifest.files ?? {});
  if (!names.some((n) => n.endsWith('.wasm'))) findings.push('MANIFEST.json names no .wasm');
  for (const name of names) {
    let bytes;
    try {
      bytes = readFileSync(path.join(folder, name));
    } catch {
      findings.push(`${name}: missing`);
      continue;
    }
    const got = createHash('sha256').update(bytes).digest('hex');
    if (got !== manifest.files[name]) findings.push(`${name}: sha256 ${got} ≠ manifest ${manifest.files[name]}`);
  }
  return findings;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const findings = checkCoreWasm();
  if (findings.length) {
    console.error('[core-wasm] the committed core is not what MANIFEST.json says — rebuild with `pnpm core:wasm`:');
    for (const f of findings) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log('[core-wasm] committed core matches its manifest');
}
