/**
 * Native shared assets — write or check (Vision 1B.2A.3L sheet N3, cover 3500).
 *
 *   tsx scripts/native-shared/run.ts --write [part…]   regenerate the outputs
 *   tsx scripts/native-shared/run.ts --check [part…]   fail on any difference
 *   … --write --no-verify [part…]                     write only, the parts' own
 *       verify skipped: the land path's core rebuild (seat-build.sh wasm-write,
 *       cover 6303) regenerates the doors and must not turn a landing
 *       red over a proof (Rule 73: the build only builds)
 *
 * `pnpm native:gen` writes. `pnpm build` no longer checks (6091p, Rule 73: no
 * check scripts on the land path), so a committed output can drift from its
 * source; parts that change with ordinary sheets are therefore not committed
 * and written by the platform build (strings, manual, glyphs, tokens, content —
 * 6303). doors stays committed (the core's builds and the module hash read it)
 * and is regenerated on landing by the core rebuild. No part writes
 * `vectors/delivery-rules.json`: it is the source of the core's rule table
 * (core/build.rs) and is edited by hand (6732). Parts: tokens, glyphs, strings,
 * doors, content, manual. With strings and glyphs both run, every
 * R.string/plurals/array/drawable reference of the Android app must name a
 * generated resource (android-refs.ts, cover 5904).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { androidRefProblems } from './android-refs';
import type { Output, Part } from './types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const GENERATED_REL = 'native/shared/generated';
const GENERATED = path.join(ROOT, GENERATED_REL);

async function loadParts(): Promise<Part[]> {
  const mods = await Promise.all([
    import('./tokens'),
    import('./glyphs'),
    import('./strings'),
    import('./doors'),
    import('./content'),
    import('./manual'),
  ]);
  return mods.map((m) => m.part);
}

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = path.join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(path.relative(GENERATED, p).split(path.sep).join('/'));
    }
  };
  walk(dir);
  return out;
}

const bytes = (data: string | Uint8Array): Buffer =>
  typeof data === 'string' ? Buffer.from(data, 'utf-8') : Buffer.from(data);

function checkOwnership(part: Part, outputs: Output[]): string[] {
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const o of outputs) {
    if (!o.path.startsWith(`${part.dir}/`)) bad.push(`${part.name}: ${o.path} lies outside ${part.dir}/`);
    if (seen.has(o.path)) bad.push(`${part.name}: ${o.path} is generated twice`);
    seen.add(o.path);
  }
  return bad;
}

function compare(part: Part, outputs: Output[]): string[] {
  const bad: string[] = [];
  const wanted = new Map(outputs.map((o) => [o.path, o]));
  for (const o of outputs) {
    const file = path.join(GENERATED, o.path);
    if (!existsSync(file)) bad.push(`${part.name}: ${o.path} is missing`);
    else if (!readFileSync(file).equals(bytes(o.data))) bad.push(`${part.name}: ${o.path} differs from its source`);
  }
  for (const rel of listFiles(path.join(GENERATED, part.dir))) {
    if (!wanted.has(rel)) bad.push(`${part.name}: ${rel} is stale (no source gives it any more)`);
  }
  return bad;
}

function write(part: Part, outputs: Output[]): number {
  const dir = path.join(GENERATED, part.dir);
  const wanted = new Set(outputs.map((o) => o.path));
  for (const rel of listFiles(dir)) if (!wanted.has(rel)) rmSync(path.join(GENERATED, rel));
  let changed = 0;
  for (const o of outputs) {
    const file = path.join(GENERATED, o.path);
    const data = bytes(o.data);
    if (existsSync(file) && readFileSync(file).equals(data)) continue;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data);
    changed += 1;
  }
  return changed;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const mode = args.includes('--write') ? 'write' : args.includes('--check') ? 'check' : null;
  if (!mode) {
    console.error('usage: tsx scripts/native-shared/run.ts --write|--check [tokens|glyphs|strings|doors|content|manual …]');
    process.exit(2);
  }
  const verifyParts = !(mode === 'write' && args.includes('--no-verify'));
  const only = args.filter((a) => !a.startsWith('--'));
  const parts = (await loadParts()).filter((p) => only.length === 0 || only.includes(p.name));
  const failures: string[] = [];
  const generated: Output[] = [];
  for (const part of parts) {
    const started = Date.now();
    const outputs = await part.generate(ROOT);
    generated.push(...outputs);
    const own = checkOwnership(part, outputs);
    failures.push(...own);
    if (mode === 'write' && own.length === 0) {
      const changed = write(part, outputs);
      console.log(`native-shared ${part.name}: ${outputs.length} files, ${changed} written (${Date.now() - started} ms)`);
    } else if (mode === 'check' && part.committed) {
      failures.push(...compare(part, outputs));
    }
    if (verifyParts) failures.push(...(await part.verify(ROOT, outputs)).map((f) => `${part.name}: ${f}`));
    if (mode === 'check') console.log(`native-shared ${part.name}: ${outputs.length} files checked (${Date.now() - started} ms)`);
  }
  // The Android app's R.* references need both words and glyphs (cover 5904).
  if (parts.some((p) => p.name === 'strings') && parts.some((p) => p.name === 'glyphs')) {
    failures.push(...androidRefProblems(ROOT, generated).map((f) => `android refs: ${f}`));
  }
  if (failures.length > 0) {
    console.error(`\nnative-shared: ${failures.length} problem(s)`);
    for (const f of failures.slice(0, 60)) console.error(`  - ${f}`);
    if (failures.length > 60) console.error(`  … and ${failures.length - 60} more`);
    console.error('\nA source changed without its native outputs: run `pnpm native:gen` and commit what it writes.');
    console.error('Card: 0 App Module.md 0.1.2 (tokens), Vision 1B.2A.3L Native apps sheet N3.');
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
