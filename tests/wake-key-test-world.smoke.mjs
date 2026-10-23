// 3489ga — the test world on Android has a wake key of its own.
//
// The scenario connection.wake-sealed (card 4.125) stayed red on the Galaxy:
// the test world's capability kept get_push_wake_key from dev's page, so the
// page registered its token without a key and dev's wake-ups went to Google
// with the kind in clear. Handing it the real key would give dev's server the
// key that seals the real account's wake-ups. So the test world gets its own:
//   1. Both shells let the test world ask for the wake key (the Tauri
//      capability, the Kotlin shell's TEST_PLUGIN_COMMANDS).
//   2. The world picks the key: Rust passes `test` from the asking page
//      (key_world::asks_from_test, as for the hardware key), the Kotlin shell
//      from its world; the plugin hands it to PushTokenStore.wakeKey.
//   3. PushTokenStore keeps the two keys under two names; the test one is never
//      made by opening a wake-up.
//   4. WakeSeal.open tries the real key, then the test world's — RUN in
//      miniature here: a seal under one key never opens under the other (GCM),
//      so trying both picks the right one and never misreads.
// Measured mutant (tests/mutants/tests/wake-key-test-world.smoke.mjs.patch):
//   the plugin hands out the real key whatever the world  -> 2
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
const cap = JSON.parse(read('desktop/src-tauri/capabilities/test-world-android.json'));
const worldKt = code(read('native/android/app/src/main/java/eu/aregoland/shell/core/ShellWorld.kt'));
const shellCmds = code(read('native/android/app/src/main/java/eu/aregoland/shell/NativeCommands.kt'));
const rsCmds = code(read('desktop/tauri-plugin-aregolandnative/src/commands.rs'));
const rsMobile = code(read('desktop/tauri-plugin-aregolandnative/src/mobile.rs'));
const plugin = code(read(`${NATIVE}/AregolandNativePlugin.kt`));
const store = code(read(`${NATIVE}/PushTokenStore.kt`));
const seal = code(read(`${NATIVE}/WakeSeal.kt`));

// 1
ok(cap.permissions.includes('aregolandnative:allow-get-push-wake-key'), '1 the Tauri test world may ask for the wake key');
const testList = (worldKt.match(/val TEST_PLUGIN_COMMANDS[\s\S]*?\n {8}\)/) || [''])[0];
ok(testList.includes('"get_push_wake_key"'), '1 the Kotlin shell\'s test world may ask for the wake key');

// 2
ok(/fn get_push_wake_key<R: Runtime>\(app: AppHandle<R>, webview: Webview<R>\)[\s\S]*?get_push_wake_key\(key_world::asks_from_test\(webview\.url\(\)\.ok\(\)\.as_ref\(\)\)\)/.test(rsCmds),
  '2 Rust asks the page\'s world (asks_from_test) for the wake key');
ok(/run_mobile_plugin\("getPushWakeKey", PushWakeKeyPayload \{ test \}\)/.test(rsMobile), '2 Rust hands `test` to the Kotlin plugin');
ok(/fun getPushWakeKey\(invoke: Invoke\) \{[\s\S]*?parseArgs\(PushWakeKeyArgs::class\.java\)[\s\S]*?PushTokenStore\.wakeKey\(activity\.applicationContext, args\.test\)/.test(plugin),
  '2 the plugin picks the key by `test`');
ok(/"get_push_wake_key" -> call\.resolve\(PushTokenStore\.wakeKey\(ctx, activity\.world == eu\.aregoland\.shell\.core\.ShellWorld\.TEST\)\)/.test(shellCmds),
  '2 the Kotlin shell picks the key by its world');

// 3
const names = [...store.matchAll(/const val (KEY_WAKE\w*) = "([^"]+)"/g)].map((m) => [m[1], m[2]]);
const real = names.find(([n]) => n === 'KEY_WAKE')?.[1];
const test = names.find(([n]) => n === 'KEY_WAKE_TEST')?.[1];
ok(!!real && !!test && real !== test, `3 two keys under two names (${real} / ${test})`);
ok(/fun wakeKey\(ctx: Context, test: Boolean = false\)[\s\S]*?val name = if \(test\) KEY_WAKE_TEST else KEY_WAKE/.test(store), '3 wakeKey(test) reads and makes the test one only');
ok(/fun testWakeKey\(ctx: Context\): String\? = prefs\(ctx\)\.getString\(KEY_WAKE_TEST, null\)/.test(store), '3 opening a wake-up only reads the test key, never makes it');

// 4
ok(/val real = PushTokenStore\.wakeKey\(ctx\)\s*\n\s*val keys = listOfNotNull\(real, PushTokenStore\.testWakeKey\(ctx\)\)[\s\S]*?firstNotNullOfOrNull[\s\S]*?openWith\(key, sealed\)/.test(seal),
  '4 WakeSeal.open tries the real key, then the test world\'s');
const openWith = (key, s) => {
  try {
    const raw = Buffer.from(s, 'base64url');
    const d = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64url'), raw.subarray(0, 12));
    d.setAAD(Buffer.from(WAKE_SEAL_AAD));
    d.setAuthTag(raw.subarray(raw.length - 16));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString('utf8').trim());
  } catch { return null; }
};
const realKey = randomBytes(32).toString('base64url');
const testKey = randomBytes(32).toString('base64url');
const openEither = (s) => [realKey, testKey].map((k) => openWith(k, s)).find(Boolean) ?? null;
const fromDev = sealWake(testKey, { kind: 'family', quiet: false, test: true });
const fromLive = sealWake(realKey, { kind: 'guardian', quiet: true, test: false });
ok(openWith(realKey, fromDev) === null, '4 dev\'s seal does not open under the real key');
ok(openEither(fromDev)?.k === 'family' && openEither(fromLive)?.k === 'guardian', '4 trying both keys opens each seal to its own kind');

// 4c (3495bz): the world that opened a wake-up is logged, never handed on —
// a „Neue Datei" of the test world's account then reads world=test in logcat.
{
  const fcmKt = code(read(`${NATIVE}/AregolandFcmService.kt`));
  ok(/out\[WORLD_FIELD\] = if \(openedBy == real\) "real" else "test"/.test(seal), '4c WakeSeal names the world of the key that opened');
  ok(/val data = opened - WakeSeal\.WORLD_FIELD/.test(fcmKt), '4c the world field does not reach the WebView payload');
  ok(/Log\.i\(TAG, "wake kind=\$\{[^}]*\} world=\$world pkg=\$packageName tagged=\$\{data\.containsKey\("ct"\)\}"\)/.test(fcmKt), '4c one info line per wake-up names kind, world, app and whether it carries a chat tag (3495cr)');
}

if (fail) { console.error(`${fail} failed`); process.exit(1); }
console.log('wake-key-test-world: all green');
