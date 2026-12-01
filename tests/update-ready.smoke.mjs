// 4193p — „Neue Version bereit" (card 0.1.79, state `update-ready`).
//
// The row stands once the new content lies ready while this session still
// shows the old one. In the embedded shell that is: the server names another
// commit, and the shell's downloader staged a version other than the running
// one. Here the version store sees drift, the shell first reports the running
// version as staged (nothing new yet → no row), then the newer one (→ row,
// its subscribers told once). Nothing may restart or reload by itself.
//
// 5548: the row (isUpdateNoticeDue) only after 24 h behind live.
//
// Runs as:  npx tsx tests/update-ready.smoke.mjs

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
globalThis.document ??= { visibilityState: 'visible', addEventListener() {} };
window.addEventListener ??= () => {};

let reloads = 0;
let calls = [];
let staged = LOCAL;
window.location = { hostname: 'tauri.localhost', host: 'tauri.localhost', reload() { reloads++; } };
window.__TAURI_INTERNALS__ = {
  async invoke(cmd) {
    calls.push(cmd);
    if (cmd === 'ota_check_now') return staged;
    throw new Error(`unexpected command ${cmd}`);
  },
};
globalThis.fetch = async (url) => {
  if (String(url) !== '/version') throw new Error(`unexpected fetch ${url}`);
  return { ok: true, json: async () => ({ channel: 'live', buildCommit: NEWER, buildTime: '2026-11-01T00:00:00Z', knownCommits: [NEWER, LOCAL] }) };
};

const vs = await import('../src/app/lib/version-sync.ts');

let failed = false;
const expect = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`}`);
  if (!ok) failed = true;
};
const settle = () => new Promise((r) => setTimeout(r, 30));

let told = 0;
vs.subscribeUpdateReady(() => { told++; });

expect('before anything: no row', vs.isUpdateReady(), false);

vs.startSilentAutoUpdate();
await vs.checkForNewerVersionNow();
await settle();
expect('drift, but the shell staged only the running version: no row', vs.isUpdateReady(), false);
expect('…and the downloader was asked', calls.includes('ota_check_now'), true);

staged = NEWER;
await vs.checkForNewerVersionNow();
await settle();
expect('the newer version staged: the row stands', vs.isUpdateReady(), true);
expect('its subscriber told once', told, 1);

await vs.checkForNewerVersionNow();
await settle();
expect('a later poll tells nobody again', told, 1);
expect('nothing restarted or reloaded by itself', { reloads, restart: calls.includes('plugin:process|restart') }, { reloads: 0, restart: false });

// 5548 (Aras 5548p): the row itself waits until the running version has been
// behind live for 24 h — before that the silent restart is meant to do it.
let noticeTold = 0;
vs.subscribeUpdateNotice(() => { noticeTold++; });
expect('5548: ready, but behind for less than 24 h → no notice yet', vs.isUpdateNoticeDue(), false);
const realNow = Date.now;
Date.now = () => realNow() + 25 * 60 * 60 * 1000;
try {
  await vs.checkForNewerVersionNow();
  await settle();
} finally {
  Date.now = realNow;
}
expect('5548: ready and behind for 25 h → the notice is due', vs.isUpdateNoticeDue(), true);
expect('5548: …and its subscriber was told', noticeTold > 0, true);

if (failed) process.exit(1);
console.log('update-ready: all green');
process.exit(0);
