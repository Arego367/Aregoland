/**
 * 4953p: writes ONE vector, `vectors/testmode.json`, from the test-mode wasm
 * in the tree — for the seat build `wasm-write` (scripts/seat-build.sh). The
 * test-mode module carries the scenario table (core/src/testmode/table.rs),
 * and this vector is read from it; when the Türsteher rebuilds the modules on
 * the merged tree (CC server/landerWasm.ts, 4167), the vector must be rebuilt
 * with them, or `native-shared --check` in the land gate is red.
 *
 * The bytes are those of `run.ts --write vectors` for this file: the writer
 * in a process of its own (`vectors/isolated.ts`, as `isolatedBuild` runs it)
 * and the same stable form as `stableJson` in vectors.ts (keys sorted at every
 * level, two-space indent, trailing newline). A change to either changes this
 * file as well.
 *
 *   tsx scripts/native-shared/testmode-vector.ts <out-file>
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schreiben as writeLocaleList } from '../gen-locales';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const out = process.argv[2];
if (!out) throw new Error('usage: tsx scripts/native-shared/testmode-vector.ts <out-file>');

// 4951m: the writer imports the catalog and through it src/i18n/locale-loader.ts,
// which reads the gitignored src/i18n/locales.generated.ts. A fresh tree (the
// seat build's wasm-write, scripts/seat-build.sh — whose driver is main's, so
// this file is where the step can live) has none: make it first.
writeLocaleList(path.resolve(HERE, '../..'));

const tsx = path.join(HERE, '../../node_modules/.bin/tsx');
const value: unknown = JSON.parse(execFileSync(tsx, [path.join(HERE, 'vectors/isolated.ts'), 'testmode'], { encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 }));
const sort = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(sort);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]));
  }
  return v;
};
writeFileSync(out, `${JSON.stringify(sort(value), null, 2)}\n`);
