// 3327 — „Jetzt aktualisieren" in the desktop shell must restart the shell.
//
// Before: the embedded shell staged the new signed bundle and then only
// reloaded the page. `ota_assets` pins the running process to the version it
// started with, so the reload served the old bundle again and the update
// screen came straight back — on Windows the click "did nothing".
// Now: a different staged version → the app's page ends first and goes to the
// restart page (`location.replace('/?shell-restart')`, 4980), which asks the
// shell for `plugin:process|restart`; where the shell cannot restart, the
// restart page starts the app again (`replace('/')`). Nothing new staged →
// reload as before.
//
// Runs as:  npx tsx tests/ota-update-restart.smoke.mjs

const LOCAL = 'a'.repeat(40);
const NEWER = 'b'.repeat(40);

globalThis.localStorage ??= {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
  key(i) { return [...this._m.keys()][i] ?? null; },
  get length() { return this._m.size; },
};
globalThis.window ??= globalThis;
globalThis.__BUILD_COMMIT__ = LOCAL;

let reloads = 0;
let replaces = [];
let calls = [];
let staged = null;
let restartFails = false;
// The embedded shell: Tauri internals present, origin not one of the backend hosts.
window.location = {
  hostname: 'tauri.localhost', host: 'tauri.localhost', search: '',
  reload() { reloads++; },
  replace(url) { replaces.push(url); },
};
window.__TAURI_INTERNALS__ = {
  async invoke(cmd) {
    calls.push(cmd);
    if (cmd === 'ota_check_now') return staged;
    if (cmd === 'plugin:process|restart') {
      if (restartFails) throw new Error('plugin process not found');
      return undefined;
    }
    throw new Error(`unexpected command ${cmd}`);
  },
};

const { applyVersionUpdate } = await import('../src/app/lib/version-sync.ts');
const { isShellRestartPage, restartShellFromHere } = await import('../src/app/lib/native/shell-restart.ts');

let failed = false;
const expect = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`}`);
  if (!ok) failed = true;
};

async function run(stagedNow) {
  reloads = 0; replaces = []; calls = []; staged = stagedNow;
  await applyVersionUpdate();
  return { calls, reloads, replaces };
}

async function restartPage(failRestart = false) {
  reloads = 0; replaces = []; calls = []; restartFails = failRestart;
  window.location.search = '?shell-restart';
  const onPage = isShellRestartPage();
  await restartShellFromHere();
  window.location.search = '';
  return { onPage, calls, reloads, replaces };
}

expect('newer bundle staged → page leaves for the restart page, no reload',
  await run(NEWER), { calls: ['ota_check_now'], reloads: 0, replaces: ['/?shell-restart'] });
expect('staged = running bundle → reload only (a restart would change nothing)',
  await run(LOCAL), { calls: ['ota_check_now'], reloads: 1, replaces: [] });
expect('nothing staged → reload only',
  await run(null), { calls: ['ota_check_now'], reloads: 1, replaces: [] });
expect('restart page → shell restarts',
  await restartPage(), { onPage: true, calls: ['plugin:process|restart'], reloads: 0, replaces: [] });
expect('restart page, restart not possible → app starts again here',
  await restartPage(true), { onPage: true, calls: ['plugin:process|restart'], reloads: 0, replaces: ['/'] });
expect('ordinary page is no restart page', isShellRestartPage(), false);

if (failed) process.exit(1);
console.log('ota-update-restart: all green');
