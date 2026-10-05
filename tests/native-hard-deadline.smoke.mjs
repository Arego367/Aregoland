// 2941j — the hand-set hard update deadline belongs to the build it was set for.
//
// Before: `deploy/publish-native-version.sh` carried `nativeHardRequiredAfter`
// over into every later release, and the app compared it against the NEW
// `nativeLatest`. A deadline in the past therefore hard-blocked every older shell
// the moment the next release was published — no grace at all.
// Now the script stamps `nativeHardRequiredCode` (the build the deadline was set
// for) and the app blocks hard only below that build.
//
// Part 3: a failed `/version` no longer resets a hard state to ok.
//
// Part 2 drives the real script and needs `jq` (like the script itself); where
// jq is missing it is skipped with a note, part 1 still runs.
//
// Runs as:  npx tsx tests/native-hard-deadline.smoke.mjs

import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

globalThis.localStorage ??= {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
  key(i) { return [...this._m.keys()][i] ?? null; },
  get length() { return this._m.size; },
};
globalThis.window ??= globalThis;
// A build of its own, so the web drift comparison runs (part 3).
globalThis.__BUILD_COMMIT__ = 'a'.repeat(40);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { nativeDriftState, checkForNewerVersionNow } = await import('../src/app/lib/version-sync.ts');

let failed = false;
const expect = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`}`);
  if (!ok) failed = true;
};

// ── 1) The app ────────────────────────────────────────────────────────────────
const now = Date.parse('2026-10-05T12:00:00Z');
const past = '2026-10-01T00:00:00Z';
const future = '2026-10-09T00:00:00Z';
expect('up to date → ok', nativeDriftState(700, 700, past, 690, now), 'ok');
expect('no deadline → soft', nativeDriftState(690, 700, null, null, now), 'soft');
expect('deadline ahead → soft', nativeDriftState(680, 700, future, 700, now), 'soft');
expect('below the deadline build, deadline past → hard', nativeDriftState(680, 700, past, 690, now), 'hard');
expect('at the deadline build, only behind the NEW release → soft (not inherited)', nativeDriftState(690, 700, past, 690, now), 'soft');
expect('older server without the code: as before, nativeLatest counts', nativeDriftState(690, 700, past, null, now), 'hard');

// ── 2) The script ─────────────────────────────────────────────────────────────
if (spawnSync('jq', ['--version']).status !== 0) {
  console.log('… script part skipped: jq is not installed here');
} else {
  const dir = mkdtempSync(join(tmpdir(), 'native-hard-deadline-'));
  const run = (vc, name) => execFileSync('bash', [join(ROOT, 'deploy/publish-native-version.sh'), String(vc), name, '2026-10-05T00:00:00Z'], {
    env: { ...process.env, AREGOLAND_SIGNALING_DATA: dir, AREGOLAND_DEV_SIGNALING_DATA: join(dir, 'none'), AREGOLAND_NATIVE_VERIFY: '0' },
    stdio: 'pipe',
  });
  const read = () => JSON.parse(readFileSync(join(dir, 'native-version-prod.json'), 'utf8'));
  try {
    // A deadline set by hand without the build number, while 690 was announced.
    writeFileSync(join(dir, 'native-version-prod.json'), JSON.stringify({ nativeLatest: 690, versionName: '0.0.90', publishedAt: 'x', nativeHardRequiredAfter: past }));
    run(700, '0.0.100');
    let f = read();
    expect('release keeps the deadline', f.nativeHardRequiredAfter, past);
    expect('… stamped with the build it was set for (the one announced until now)', f.nativeHardRequiredCode, 690);
    expect('… and announces the new build', f.nativeLatest, 700);
    run(710, '0.0.110');
    f = read();
    expect('a further release keeps the stamped build', f.nativeHardRequiredCode, 690);
    writeFileSync(join(dir, 'native-version-prod.json'), JSON.stringify({ nativeLatest: 710, versionName: '0.0.110', publishedAt: 'x' }));
    run(720, '0.0.120');
    f = read();
    expect('without a deadline no build number is written', [f.nativeHardRequiredAfter, f.nativeHardRequiredCode], [undefined, undefined]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── 3) A failed /version keeps the hard state (offline is no way out) ────────
{
  const server = 'b'.repeat(40);
  // Drift since two days → hard after the default 24 h.
  localStorage.setItem(`version-drift-since:${'a'.repeat(40)}:${server}`, String(Date.now() - 2 * 86_400_000));
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ buildCommit: server, knownCommits: [server] }) });
  expect('drift past the deadline → hard', (await checkForNewerVersionNow()).state, 'hard');
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  expect('network gone: the hard state stays', (await checkForNewerVersionNow()).state, 'hard');
  globalThis.fetch = async () => ({ ok: false, status: 502, json: async () => ({}) });
  expect('server error: the hard state stays', (await checkForNewerVersionNow()).state, 'hard');
}

if (failed) { console.log('\nRED'); process.exit(1); }
console.log('\nALL GREEN');
