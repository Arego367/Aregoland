// Smoke: a plain return to the front writes nothing unchanged to the Android
// shell (4307bd; measured in 4307ba — every return from the photo picker
// re-ran listSharedFiles, getFcmToken, signWithHardwareKey,
// drainPendingCallEvents, setDayWidgetData, setPasskeys, setReminders, …).
//
// Driven: the REAL bridge (`src/app/lib/native/bridge.ts`), the REAL passkey
// copy (`passwords/passkey-sync.ts`) and the REAL day widget wiring
// (`day-widget.ts`) against a stand-in Tauri `invoke` that counts the shell's
// commands. Checked:
//
//   1. at start each copy is written once;
//   2. a plain return to the front (`visibilitychange` → visible, nothing
//      changed) writes none of them again — the passkey copy still asks the
//      shell for passkeys made meanwhile (`take_new_passkeys`, a read);
//   3. the same reminder plan twice is written once, its answer kept; a
//      changed plan is written;
//   4. a changed widget snapshot is written; a failed write is tried again.
//
// What a return still does on purpose (not counted here): the push token's
// self-heal (`get_fcm_token`, deduped on its own, 424), the call-event drain
// (`drain_pending_call_events`, 550aa) and the share inbox read
// (`list_shared_files`) — reads, each the reason the return is watched.
//
// Mutant (tests/mutants/tests/android-resume-writes.smoke.mjs.patch): the day
// widget's last snapshot is forgotten — 2 goes red.
//
// Run:  npx tsx tests/android-resume-writes.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

// The day widget's snapshot needs the day card's task session, which this page
// has not opened; a removed (locked) device takes the same push path and hands
// the shell the empty snapshot on every return — that path is counted here.
globalThis.localStorage.setItem('aregoland_device_lock', JSON.stringify({ reason: 'removed', at: '2026-11-07T00:00:00.000Z' }));

// ── a page with a Tauri Android shell ────────────────────────────────────────
const calls = [];
let failWidget = false;
const win = new EventTarget();
globalThis.window = win;
win.crypto = globalThis.crypto;
win.localStorage = globalThis.localStorage;
win.setTimeout = setTimeout; win.clearTimeout = clearTimeout; win.setInterval = setInterval; win.clearInterval = clearInterval;
win.navigator = { userAgent: 'node', language: 'de' };
let nextCb = 1;
win.__TAURI_INTERNALS__ = {
  transformCallback: () => nextCb++,
  invoke: async (cmd, args) => {
    const name = String(cmd).replace(/^plugin:aregolandnative\|/, '');
    calls.push(name);
    switch (name) {
      case 'shell_info': return { platform: 'android', versionCode: 47 };
      case 'take_new_passkeys': return { itemsJson: '[]' };
      case 'set_passkeys': return { ok: true, count: 0 };
      case 'set_reminders': return { local: true };
      case 'set_day_widget_data': if (failWidget) throw new Error('shell busy'); return null;
      default: return null;
    }
  },
};
const doc = new EventTarget();
doc.visibilityState = 'visible';
doc.documentElement = { lang: 'de', dir: 'ltr', setAttribute() {}, style: {} };
globalThis.document = doc;
Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true });

let fails = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { fails++; console.log(`  RED ${m}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const count = (n) => calls.filter((c) => c === n).length;

const { whenCards } = await import('../src/app/lib/core/app-core.ts');
await whenCards();
const bridge = await import('../src/app/lib/native/bridge.ts');
await bridge.initNativeBridge();
ok(bridge.hasTauriAndroidShell(), 'the stand-in shell counts as the Android shell');
const { initPasskeyCopy } = await import('../src/app/lib/passwords/passkey-sync.ts');
const { setupDayWidgetSync } = await import('../src/app/lib/day-widget.ts');

initPasskeyCopy();
const stopWidget = setupDayWidgetSync();
await sleep(1500);
ok(count('set_passkeys') === 1, `1 at start the passkey copy is handed over once (${count('set_passkeys')})`);
ok(count('set_day_widget_data') === 1, `1 at start the widget snapshot is written once (${count('set_day_widget_data')})`);

// 2. a plain return: hidden, then visible again — nothing changed meanwhile.
calls.length = 0;
doc.visibilityState = 'hidden';
doc.dispatchEvent(new Event('visibilitychange'));
await sleep(50);
doc.visibilityState = 'visible';
doc.documentElement = { lang: 'de', dir: 'ltr', setAttribute() {}, style: {} };
doc.dispatchEvent(new Event('visibilitychange'));
await sleep(1500);
ok(count('set_passkeys') === 0, `2 a plain return hands the unchanged passkey copy over no more (${count('set_passkeys')})`);
ok(count('set_day_widget_data') === 0, `2 … nor the unchanged widget snapshot (${count('set_day_widget_data')})`);
ok(count('take_new_passkeys') === 1, `2 it still asks for passkeys made meanwhile (a read: ${count('take_new_passkeys')})`);
ok(count('sign_with_hardware_key') === 0, '2 no hardware-key signature on a plain return');

// 3. reminders: the same plan twice → one write, its answer kept; a new plan → written.
calls.length = 0;
const plan = JSON.stringify([{ id: 'r1', title: 'Zahnarzt', body: '', fireAt: Date.now() + 3_600_000 }]);
const a = await bridge.nativeSetReminders(plan);
const b = await bridge.nativeSetReminders(plan);
ok(a === true && b === true && count('set_reminders') === 1, `3 the same reminder plan is written once, its answer kept (${count('set_reminders')})`);
await bridge.nativeSetReminders(JSON.stringify([]));
ok(count('set_reminders') === 2, '3 a changed plan is written');

// 4. widget: a changed snapshot is written; a failed write is tried again.
calls.length = 0;
await bridge.nativeSetDayWidgetData('{"changed":1}');
ok(count('set_day_widget_data') === 1, '4 a changed snapshot is written');
failWidget = true;
await bridge.nativeSetDayWidgetData('{"changed":2}');
failWidget = false;
await bridge.nativeSetDayWidgetData('{"changed":2}');
ok(count('set_day_widget_data') === 3, `4 a failed write is tried again with the same snapshot (${count('set_day_widget_data')})`);

stopWidget();
console.log(fails ? `\nandroid-resume-writes.smoke: ${fails} RED` : '\nandroid-resume-writes.smoke: all green');
process.exit(fails ? 1 : 0);
