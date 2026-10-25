// 3385b — test gap for 3363a „Capture observer log“.
//
// The nest auto-capture manager wrote „observer acquired“ into the „Wolke“
// diagnosis at EVERY start; on a device restarting often it pushed everything
// else out of the probe (#22: 240 of 240 lines). Since 3363a:
//   1. A start acquires the shared observer, but logs nothing when it runs.
//   2. A switch change logs only a real change (held → released, released →
//      held) — turning on a second gallery area while held logs nothing and
//      asks the shell nothing.
//   3. When the observer does not run, the start says so — with a known code
//      only (`no_media_permission`, else `enable_failed`), never the native
//      error message.
//
// Drives the REAL manager, coordinator, bridge and diagnosis against a fake
// Android shell (`__TAURI_INTERNALS__.invoke`).
//
// Run:  npx tsx tests/nest-observer-log.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const win = new EventTarget();
globalThis.window = win;

// ── fake shell ───────────────────────────────────────────────────────────────
const shell = { calls: [], permission: true, enableError: null };
let cbId = 0;
win.__TAURI_INTERNALS__ = {
  transformCallback: () => ++cbId,
  invoke: async (cmd, args) => {
    const name = String(cmd).replace(/^plugin:[^|]+\|/, '');
    shell.calls.push(name);
    if (name === 'shell_info') return { platform: 'android', versionName: 'test', versionCode: 1 };
    if (name === 'has_media_permissions') return shell.permission;
    if (name === 'enable_photo_backup') {
      if (shell.enableError) throw new Error(shell.enableError);
      return null;
    }
    return null;
  },
};

const { initNativeBridge } = await import('../src/app/lib/native/bridge.ts');
await initNativeBridge();
const { initNestCaptureManager } = await import('../src/app/lib/nest/nest-capture-manager.ts');
const { setNestAutoCapture } = await import('../src/app/lib/nest/nest-capture-settings.ts');
// 3835c (card 10): the Nest capture switches run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { getProbeText, clearProbe, setProbeEnabled } = await import('../src/app/lib/diagnostics.ts');
setProbeEnabled('cloud', true);

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  expected: ${e}\n  got:      ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};
const settle = () => new Promise((r) => setTimeout(r, 20));
const logLines = () => getProbeText('cloud', 'Wolke').split('\n').filter((l) => l.includes('nest auto-capture observer'))
  .map((l) => l.slice(l.indexOf('nest auto-capture observer')));
const count = (name) => shell.calls.filter((c) => c === name).length;
const reset = () => { clearProbe('cloud'); shell.calls.length = 0; };

const DEV = 'dev-observer-log';

// ── 1. start with the switch on: acquired, but no line ───────────────────────
setNestAutoCapture(DEV, 'photos', true);
reset();
let stop = initNestCaptureManager(DEV);
await settle();
expect('start acquires the observer', count('enable_photo_backup'), 1);
expect('a running observer at start writes no line', logLines(), []);

// ── 2. second area while held: no new acquire, no line ───────────────────────
setNestAutoCapture(DEV, 'videos', true);
await settle();
expect('second gallery area while held asks the shell nothing', count('enable_photo_backup'), 1);
expect('… and writes no line', logLines(), []);

// ── 3. one area off, one still on: still held, no line ───────────────────────
setNestAutoCapture(DEV, 'videos', false);
await settle();
expect('one area still on keeps the observer, no line', [count('disable_photo_backup'), logLines()], [0, []]);

// ── 4. last area off: released, one line ─────────────────────────────────────
setNestAutoCapture(DEV, 'photos', false);
await settle();
expect('last area off releases the observer', count('disable_photo_backup'), 1);
expect('… with one line', logLines(), ['nest auto-capture observer released']);

// ── 5. switched on again: acquired, one line ─────────────────────────────────
reset();
setNestAutoCapture(DEV, 'photos', true);
await settle();
expect('switched on again acquires', count('enable_photo_backup'), 1);
expect('… with one line', logLines(), ['nest auto-capture observer acquired']);
stop();
await settle();

// ── 6. start, observer fails: a line with the code, not the native text ──────
reset();
shell.enableError = 'SecurityException: /storage/emulated/0/DCIM secret path';
stop = initNestCaptureManager(DEV);
await settle();
expect('a failing start says so with enable_failed only', logLines(), ['nest auto-capture observer not running (enable_failed)']);
stop();
await settle();
shell.enableError = null;

// ── 7. start without gallery permission ──────────────────────────────────────
reset();
shell.permission = false;
stop = initNestCaptureManager(DEV);
await settle();
expect('no permission at start says no_media_permission', logLines(), ['nest auto-capture observer not running (no_media_permission)']);
stop();
await settle();

if (failed) {
  console.error('\nFAILED');
  process.exit(1);
}
console.log('\nall OK');
process.exit(0);
