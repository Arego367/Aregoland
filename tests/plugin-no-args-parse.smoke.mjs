// Cover sheet 4344: Android 0.0.74 closed itself seconds after every start
// with an account. `folder_roots` goes from Rust to Kotlin with the payload
// `()` (mobile.rs `run_mobile_plugin("folderRoots", ())`), which reaches the
// plugin as JSON `null`; `invoke.parseArgs(FolderArgs::class.java)` then
// returns null, and Kotlin's null check on the worker thread's lambda killed
// the whole app — outside every try. The fix (4239s) took a null parse as an
// empty FolderArgs, but landed a minute after the release was tagged.
//
// This run keeps it so: every plugin command Rust sends WITHOUT arguments
// (`()`) must, if its Kotlin side (or the `…Call` helper it goes through)
// parses arguments at all, give a fallback for null on that very line (`?:`).
//
// Run: node tests/plugin-no-args-parse.smoke.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const plugin = join(root, 'desktop/tauri-plugin-aregolandnative');
const rust = readFileSync(join(plugin, 'src/mobile.rs'), 'utf8');
const kotlin = readFileSync(
  join(plugin, 'android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandNativePlugin.kt'),
  'utf8',
);

let failed = 0;
function check(ok, what) {
  if (ok) console.log(`ok   ${what}`);
  else { console.log(`FAIL ${what}`); failed++; }
}

// The commands Rust sends with the unit payload.
const noArgs = [...new Set([...rust.matchAll(/run_mobile_plugin\(\s*"([A-Za-z0-9_]+)"\s*,\s*\(\)\s*\)/g)].map((m) => m[1]))];
check(noArgs.length > 0, `mobile.rs sends ${noArgs.length} commands without arguments`);
check(noArgs.includes('folderRoots'), 'folderRoots is among them (the 0.0.74 crash)');

/** The text of a Kotlin function, from `fun <name>(` to the next function or command. */
function body(name) {
  const start = kotlin.search(new RegExp(`fun ${name}\\(`));
  if (start < 0) return null;
  const rest = kotlin.slice(start + 1);
  const next = rest.search(/\n\s*(?:@Command|@ActivityCallback|@PermissionCallback|(?:private |internal |override )*fun )/);
  return kotlin.slice(start, next < 0 ? undefined : start + 1 + next);
}

for (const name of noArgs) {
  const own = body(name);
  if (own === null) { check(false, `${name}: no Kotlin function of that name`); continue; }
  // A helper it routes through (folderCall(invoke) { … }) parses for it.
  let text = own;
  for (const m of own.matchAll(/\b([a-z][A-Za-z0-9]*Call)\(invoke/g)) {
    const helper = body(m[1]);
    if (helper) text += '\n' + helper;
  }
  const parses = text.split('\n').filter((l) => /\.parseArgs\(/.test(l));
  const bare = parses.filter((l) => !/\?:/.test(l));
  const label = bare.length ? `parses WITHOUT a null fallback — ${bare.map((l) => l.trim()).join(' | ')}` : parses.length ? 'parses with a null fallback' : 'parses no arguments';
  check(bare.length === 0, `${name}: ${label}`);
}

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall green');
