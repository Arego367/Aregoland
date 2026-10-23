// 3653d/3653k — one wake key per install; the test world's is gone from the
// real app.
//
// Until 3653 the switch „Testumgebung" ran the test world inside the real app:
// one FCM token served both worlds, PushTokenStore kept a second key for the
// test world (3489ga), and WakeSeal opened a wake-up with either — so the test
// account's wake-ups posted coarse notices while the phone showed the real
// world (3495bz, measured on the Galaxy 23.10: `wake kind=contact world=test`).
// Now the test world is an app of its own (its own package, token and key), so:
//   1. The page asks for THE wake key — no world in the call (the Kotlin side;
//      the Tauri app's Rust follows with the second part of 3653d).
//   2. PushTokenStore keeps one key; the switch's leftover second one is
//      dropped by forgetTestWorldKey.
//   3. The store apps call that at start (Kotlin shell: the store flavor's
//      AppVariant; the plugin's forgetTestWorld for the Tauri app).
//   4. WakeSeal opens with the install's key alone — RUN in miniature here: a
//      seal under another key (dev's, the old test world's) opens to nothing,
//      so the real app shows no kind of it.
// Measured mutant (tests/mutants/tests/wake-key-test-world.smoke.mjs.patch):
//   the plugin's forgetTestWorld keeps the old second key  -> 3
//
// Runs as:  node tests/wake-key-test-world.smoke.mjs

import { readFileSync } from 'fs';
import { createDecipheriv, randomBytes } from 'crypto';
import { sealWake, WAKE_SEAL_AAD } from '../signaling-server/wake-seal.js';

let fail = 0;
const ok = (c, m) => { if (c) console.log('  ok:', m); else { fail++; console.error('FAIL:', m); } };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// comments blanked, so a sentence never stands in for the code
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');

const NATIVE = 'desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge';
const shellCmds = code(read('native/android/app/src/main/java/eu/aregoland/shell/NativeCommands.kt'));
const plugin = code(read(`${NATIVE}/AregolandNativePlugin.kt`));
const store = code(read(`${NATIVE}/PushTokenStore.kt`));
const seal = code(read(`${NATIVE}/WakeSeal.kt`));
const fcmKt = code(read(`${NATIVE}/AregolandFcmService.kt`));
const storeVariant = code(read('native/android/app/src/store/java/eu/aregoland/shell/AppVariant.kt'));

// 1
ok(/fun getPushWakeKey\(invoke: Invoke\) \{\s*invoke\.resolve\(JSObject\(\)\.put\("key", PushTokenStore\.wakeKey\(activity\.applicationContext\)\)\)/.test(plugin), '1 the plugin hands out the install\'s key');
ok(/"get_push_wake_key" -> call\.resolve\(PushTokenStore\.wakeKey\(ctx\)\)/.test(shellCmds), '1 the Kotlin shell too');

// 2
ok(/fun wakeKey\(ctx: Context\): String/.test(store) && !/testWakeKey/.test(store), '2 one key, no second getter');
ok(/const val KEY_WAKE_TEST_LEFT = "wake_key_test"/.test(store) && /fun forgetTestWorldKey\(ctx: Context\)[\s\S]*?remove\(KEY_WAKE_TEST_LEFT\)/.test(store), '2 the switch\'s second key is dropped');

// 3
ok(/fun forgetTestWorld\(invoke: Invoke\) \{[\s\S]*?PushTokenStore\.forgetTestWorldKey\(ctx\)/.test(plugin), '3 the plugin\'s forgetTestWorld drops it [core]');
ok(/fun onStart\(ctx: Context\)[\s\S]*?PushTokenStore\.forgetTestWorldKey\(ctx\)/.test(storeVariant), '3 the Kotlin store flavor drops it at start');

// 4
ok(/openWith\(PushTokenStore\.wakeKey\(ctx\), sealed\)/.test(seal) && !/listOfNotNull|firstNotNullOfOrNull|WORLD_FIELD/.test(seal), '4 WakeSeal opens with the install\'s key alone');
ok(!/WORLD_FIELD|world=\$world/.test(fcmKt), '4 the FCM service no longer tells two worlds apart');
const openWith = (key, s) => {
  try {
    const raw = Buffer.from(s, 'base64url');
    const d = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64url'), raw.subarray(0, 12));
    d.setAAD(Buffer.from(WAKE_SEAL_AAD));
    d.setAuthTag(raw.subarray(raw.length - 16));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString('utf8').trim());
  } catch { return null; }
};
const installKey = randomBytes(32).toString('base64url');
const devKey = randomBytes(32).toString('base64url');
ok(openWith(installKey, sealWake(devKey, { kind: 'contact', quiet: false, test: true })) === null, '4 a seal under dev\'s key opens to nothing in the real app');
ok(openWith(installKey, sealWake(installKey, { kind: 'guardian', quiet: true, test: false }))?.k === 'guardian', '4 its own seal opens to its kind');

if (fail) { console.error(`${fail} failed`); process.exit(1); }
console.log('wake-key-test-world: all green');
