// 4193u — „Jetzt neu starten" on the phone app (card 0.1.79, state `update-ready`).
//
// The phone app has no process plugin, and a reload keeps serving the version
// the process started with. A phone app that reports `selfRestart` restarts
// through its own command (`restart_app`); an older one cannot — then the
// restart path reloads as before, and the row offers no button.
//
// Runs as:  npx tsx tests/phone-restart.smoke.mjs   (each case in its own process)

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CASE = process.argv[2];
if (!CASE) {
  let failed = false;
  for (const c of ['restart', 'older', 'refused']) {
    const r = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), c], { encoding: 'utf8' });
    process.stdout.write(r.stdout);
    if (r.status !== 0) { failed = true; process.stdout.write(r.stderr); }
  }
  if (failed) process.exit(1);
  console.log('phone-restart: all green');
  process.exit(0);
}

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
window.addEventListener ??= () => {};
window.dispatchEvent ??= () => true;

let reloads = 0;
const calls = [];
window.location = { hostname: 'tauri.localhost', host: 'tauri.localhost', reload() { reloads++; } };
window.__TAURI_INTERNALS__ = {
  transformCallback() { return 1; },
  async invoke(cmd) {
    calls.push(cmd);
    if (cmd === 'plugin:aregolandnative|shell_info') {
      return { platform: 'android', applicationId: 'eu.aregoland.app', versionName: '0.0.72', versionCode: 700, fcmAvailable: true, ...(CASE === 'older' ? {} : { selfRestart: true }) };
    }
    if (cmd === 'ota_check_now') return NEWER;
    if (cmd === 'plugin:aregolandnative|restart_app') {
      if (CASE === 'refused') throw new Error('no launch activity');
      return undefined;
    }
    if (cmd === 'plugin:process|restart') throw new Error('plugin process not found');
    return undefined; // listener registrations of the bridge
  },
};

const { initNativeBridge } = await import('../src/app/lib/native/bridge.ts');
const { applyVersionUpdate } = await import('../src/app/lib/version-sync.ts');
const { updateReadyRestartable } = await import('../src/app/components/UpdateReadyBanner.tsx');
await initNativeBridge();
await applyVersionUpdate();

const did = { restartApp: calls.includes('plugin:aregolandnative|restart_app'), processPlugin: calls.includes('plugin:process|restart'), reloads, button: updateReadyRestartable() };
const want = {
  restart: { restartApp: true, processPlugin: false, reloads: 0, button: true },
  older: { restartApp: false, processPlugin: false, reloads: 1, button: false },
  refused: { restartApp: true, processPlugin: false, reloads: 1, button: true },
}[CASE];
const label = {
  restart: 'phone app with its own restart → restart_app, no reload, button offered',
  older: 'older phone app → no restart command, reload as before, no button',
  refused: 'restart refused by the phone → reload as before',
}[CASE];
const ok = JSON.stringify(did) === JSON.stringify(want);
console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  (expected ${JSON.stringify(want)}, got ${JSON.stringify(did)})`}`);
process.exit(ok ? 0 : 1);
