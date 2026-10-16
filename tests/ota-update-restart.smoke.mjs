// 3327 — „Jetzt aktualisieren" in the desktop shell must restart the shell.
//
// Before: the embedded shell staged the new signed bundle and then only
// reloaded the page. `ota_assets` pins the running process to the version it
// started with, so the reload served the old bundle again and the update
// screen came straight back — on Windows the click "did nothing".
// Now: a different staged version → `plugin:process|restart`; nothing new
// staged, or no restart possible (mobile shell) → reload as before.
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
let calls = [];
let staged = null;
let restartFails = false;
// The embedded shell: Tauri internals present, origin not one of the backend hosts.
window.location = { hostname: 'tauri.localhost', host: 'tauri.localhost', reload() { reloads++; } };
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

let failed = false;
const expect = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`}`);
  if (!ok) failed = true;
};

async function run(stagedNow, failRestart = false) {
  reloads = 0; calls = []; staged = stagedNow; restartFails = failRestart;
  await applyVersionUpdate();
  return { calls, reloads };
}

expect('newer bundle staged → shell restarts, no reload',
  await run(NEWER), { calls: ['ota_check_now', 'plugin:process|restart'], reloads: 0 });
expect('staged = running bundle → reload only (a restart would change nothing)',
  await run(LOCAL), { calls: ['ota_check_now'], reloads: 1 });
expect('nothing staged → reload only',
  await run(null), { calls: ['ota_check_now'], reloads: 1 });
expect('restart not possible (mobile shell) → reload as before',
  await run(NEWER, true), { calls: ['ota_check_now', 'plugin:process|restart'], reloads: 1 });

if (failed) process.exit(1);
console.log('ota-update-restart: all green');
