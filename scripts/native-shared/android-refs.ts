/**
 * Android resource references — every name the native app asks for exists
 * (0 App Module.md 0.135, cover 5904).
 *
 * The Android app reads its words and glyphs from what this runner generates
 * out of the web app's sources: `R.string.*` / `R.plurals.*` / `R.array.*` from
 * the de locale, `R.drawable.ic_*` from the Lucide icons the web code imports.
 * A web task that removes a key or the last import of an icon also removes it
 * from the native app — and nothing on the land path compiles the native app,
 * so main stayed red for the Android build without anyone seeing it (4476e:
 * the gallery still asked for four removed keys and ic_circle_user).
 *
 * This check sits in `pnpm build` (run.ts --check, no Gradle needed): every
 * such reference in the app's Kotlin must name a generated resource (or one
 * the app keeps under its own `res/`, declares with `resValue` in
 * `app/build.gradle.kts` or copies there from the brand package). Red names file:line; the fix is either
 * to keep the key/icon in the web source or to point the Kotlin elsewhere.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import type { Output } from './types';

export const ANDROID_APP_SRC = 'native/android-app/app/src';
const STRINGS_DE = 'strings/android/values/strings.xml';
const GLYPH = /^glyphs\/android\/(ic_[a-z0-9_]+)\.xml$/;
const REF = /\bR\.(string|plurals|array|drawable)\.([A-Za-z0-9_]+)/g;

type Kind = 'string' | 'plurals' | 'array' | 'drawable';

function walk(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
}

const text = (o: Output) => (typeof o.data === 'string' ? o.data : Buffer.from(o.data).toString('utf-8'));

/** Names per kind: from the generated outputs plus the app's own res/ folders. */
function available(root: string, outputs: Output[]): Record<Kind, Set<string>> {
  const have: Record<Kind, Set<string>> = { string: new Set(), plurals: new Set(), array: new Set(), drawable: new Set() };
  const addValues = (xml: string) => {
    for (const m of xml.matchAll(/<(string|plurals|string-array)\s+name="([^"]+)"/g)) {
      have[m[1] === 'string-array' ? 'array' : (m[1] as 'string' | 'plurals')].add(m[2]);
    }
  };
  for (const o of outputs) {
    if (o.path === STRINGS_DE) addValues(text(o));
    const g = GLYPH.exec(o.path);
    if (g) have.drawable.add(g[1]);
  }
  // Values the build script declares (`resValue("string", "aregoland_core_world", …)`).
  const gradle = path.join(root, ANDROID_APP_SRC, '..', 'build.gradle.kts');
  if (existsSync(gradle)) {
    for (const m of readFileSync(gradle, 'utf-8').matchAll(/resValue\(\s*"(string|plurals|array|drawable)"\s*,\s*"([^"]+)"/g)) have[m[1] as Kind].add(m[2]);
    // Pictures the build copies out of the brand package (`copyLogo`: `eachFile { path = "aregoland_logo.png" }`, 0.1.66).
    for (const m of readFileSync(gradle, 'utf-8').matchAll(/eachFile \{ path = "([a-z0-9_]+)\.png" \}/g)) have.drawable.add(m[1]);
  }
  const files: string[] = [];
  walk(path.join(root, ANDROID_APP_SRC), files);
  for (const f of files) {
    const rel = f.split(path.sep);
    const res = rel.lastIndexOf('res');
    if (res < 0 || res + 2 >= rel.length) continue;
    const folder = rel[res + 1];
    if (folder.startsWith('values') && f.endsWith('.xml')) addValues(readFileSync(f, 'utf-8'));
    else if (folder.startsWith('drawable') || folder.startsWith('mipmap')) have.drawable.add(path.basename(f).replace(/\..*$/, ''));
  }
  return have;
}

/** One sentence per reference that names no resource. */
export function androidRefProblems(root: string, outputs: Output[]): string[] {
  if (!outputs.some((o) => o.path === STRINGS_DE)) return [`${STRINGS_DE} was not generated — cannot check the Android references`];
  const have = available(root, outputs);
  const files: string[] = [];
  walk(path.join(root, ANDROID_APP_SRC), files);
  const problems: string[] = [];
  let refs = 0;
  for (const f of files) {
    if (!f.endsWith('.kt')) continue;
    const rel = path.relative(root, f).split(path.sep).join('/');
    readFileSync(f, 'utf-8')
      .split('\n')
      .forEach((line, i) => {
        const t = line.trimStart();
        if (t.startsWith('//') || t.startsWith('*')) return;
        for (const m of line.matchAll(REF)) {
          refs++;
          const kind = m[1] as Kind;
          if (have[kind].has(m[2])) continue;
          const why = kind === 'drawable' ? 'no glyph of that name is generated (is the icon still imported in src/?)' : 'no such key in src/i18n/locales/de.json';
          problems.push(`${rel}:${i + 1} R.${kind}.${m[2]} — ${why}`);
        }
      });
  }
  console.log(`native-shared android refs: ${refs} R.string/plurals/array/drawable references checked`);
  return problems;
}
