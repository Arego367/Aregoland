// 2941j — the hand-set hard update deadline belongs to the build it was set for.
//
// Before: `deploy/publish-native-version.sh` carried `nativeHardRequiredAfter`
// over into every later release, and the app compared it against the NEW
// `nativeLatest`. A deadline in the past therefore hard-blocked every older shell
// the moment the next release was published — no grace at all.
// Now the writer stamps `nativeHardRequiredCode` (the build the deadline was set
// for) and the app blocks hard only below that build.
//
// The writer is the app server's receiver since 2980c (`aregoland-receive
// --native`, CC repo deploy/hosts/); the script is gone with 2981. Its
// stamping is checked there: CC's bin/receive-native-check.mts. Here: the app.
//
// Part 3: a failed `/version` no longer resets a hard state to ok.
//
// Runs as:  npx tsx tests/native-hard-deadline.smoke.mjs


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
