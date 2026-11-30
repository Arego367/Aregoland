// 5216 — the diagnose head says when the web part is behind live.
//
// #286 (AL-Mia, Android build 705) read „App-Stand: aktuell (native Hülle Build
// 705)" while its web part ccbd49101 was four live releases behind: the phone
// app's process was only ever thawed, never started anew, so the staged web
// part never served. The line compared only the shell with the Play code.
// Now `withWebPartFreshness` puts the web part's state in front.
//
// Runs as:  npx tsx tests/web-part-freshness.smoke.mjs

globalThis.localStorage ??= {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
  key(i) { return [...this._m.keys()][i] ?? null; },
  get length() { return this._m.size; },
};
globalThis.window ??= globalThis;
globalThis.__BUILD_COMMIT__ = 'ccbd49101' + 'a'.repeat(31);

const { withWebPartFreshness, nativeFreshnessLine, checkForNewerVersionNow } =
  await import('../src/app/lib/version-sync.ts');

let failed = false;
const expect = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`}`);
  if (!ok) failed = true;
};

const local = 'ccbd49101' + 'a'.repeat(31);
const live = 'c0d0b76db' + 'b'.repeat(31);
const shell = 'App-Stand: aktuell (native Hülle Build 705)';

expect('same as live → shell line unchanged', withWebPartFreshness(shell, local, local, false), shell);
expect('live unknown → shell line unchanged', withWebPartFreshness(shell, local, null, false), shell);
expect('own build unknown → shell line unchanged', withWebPartFreshness(shell, 'unknown', live, false), shell);
expect(
  'behind, nothing staged → warning, no „aktuell" prefix',
  withWebPartFreshness(shell, local, live, false),
  '⚠ Web-Teil VERALTET: läuft ccbd49101, live ist c0d0b76db — neue Version noch nicht bereitgelegt · native Hülle Build 705 aktuell',
);
expect(
  'behind, staged → says only a new start is missing',
  withWebPartFreshness(shell, local, live, true),
  '⚠ Web-Teil VERALTET: läuft ccbd49101, live ist c0d0b76db — neue Version liegt bereit, wirkt erst nach Neustart der App · native Hülle Build 705 aktuell',
);
expect(
  'behind with an outdated shell → both warnings',
  withWebPartFreshness('⚠ VERALTET: native Hülle Build 700 installiert, aktuell ist Build 705 — bitte App aktualisieren', local, live, false),
  '⚠ Web-Teil VERALTET: läuft ccbd49101, live ist c0d0b76db — neue Version noch nicht bereitgelegt · ⚠ VERALTET: native Hülle Build 700 installiert, aktuell ist Build 705 — bitte App aktualisieren',
);
expect(
  'web app behind → prefix dropped',
  withWebPartFreshness('App-Stand: Web-App (aktualisiert sich selbst)', local, live, false),
  '⚠ Web-Teil VERALTET: läuft ccbd49101, live ist c0d0b76db — neue Version noch nicht bereitgelegt · Web-App (aktualisiert sich selbst)',
);

// 5317 (from 5294f): a Mac on a build landed after live read „VERALTET". With
// both commits' times known, only a running commit older than live's warns.
const T = 1_796_000_000_000;
expect('ahead of live → shell line unchanged', withWebPartFreshness(shell, local, live, false, T + 1, T), shell);
expect('as old as live → shell line unchanged', withWebPartFreshness(shell, local, live, false, T, T), shell);
expect(
  'older than live → warning',
  withWebPartFreshness(shell, local, live, false, T - 1, T),
  '⚠ Web-Teil VERALTET: läuft ccbd49101, live ist c0d0b76db — neue Version noch nicht bereitgelegt · native Hülle Build 705 aktuell',
);
expect(
  'live time unknown → warning as before',
  withWebPartFreshness(shell, local, live, false, T + 1, null),
  '⚠ Web-Teil VERALTET: läuft ccbd49101, live ist c0d0b76db — neue Version noch nicht bereitgelegt · native Hülle Build 705 aktuell',
);

// The real line follows the version store: before any /version answer as before.
expect('no /version yet → as before', nativeFreshnessLine(), 'App-Stand: Web-App (aktualisiert sich selbst)');
globalThis.fetch = async () => ({ ok: true, json: async () => ({ buildCommit: live, knownCommits: [live] }) });
await checkForNewerVersionNow();
expect(
  'after /version names a newer live → the head warns',
  nativeFreshnessLine(),
  '⚠ Web-Teil VERALTET: läuft ccbd49101, live ist c0d0b76db — neue Version noch nicht bereitgelegt · Web-App (aktualisiert sich selbst)',
);

// 5317: /version names live's commit time; the own build (as in this run) has
// none from the build → still warns; a newer own time keeps the line.
globalThis.__BUILD_COMMIT_MS__ = T + 5;
globalThis.fetch = async () => ({ ok: true, json: async () => ({ buildCommit: live, buildCommitMs: T, knownCommits: [live] }) });
await checkForNewerVersionNow();
expect('own build newer than live (by commit time) → no warning', nativeFreshnessLine(), 'App-Stand: Web-App (aktualisiert sich selbst)');
globalThis.__BUILD_COMMIT_MS__ = T - 5;
expect('own build older than live (by commit time) → the head warns', nativeFreshnessLine(),
  '⚠ Web-Teil VERALTET: läuft ccbd49101, live ist c0d0b76db — neue Version noch nicht bereitgelegt · Web-App (aktualisiert sich selbst)');

if (failed) { console.error('web-part-freshness: FAILED'); process.exit(1); }
console.log('web-part-freshness: all green');
