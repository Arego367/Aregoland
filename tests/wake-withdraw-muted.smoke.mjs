// Smoke 3495c — a muted chat takes back the coarse „Neue Nachricht".
//
// The Android shell posts „Neue Nachricht" the moment the content-free wake
// arrives, before the WebView knows which chat it is. When the content then
// turns out muted (or quiet time, or the switch off), the receive used to say
// nothing — enrich runs only when the decision says show — and the coarse
// notice stayed, its tap landing on the list. Now the receive withdraws it.
//
// Checked (source reading — the shell is Kotlin, the receive a React hook):
//   1. The bridge sends `withdraw_wakeup` with the kind, only in the Android shell.
//   2. The 1:1 and the group receive withdraw exactly when the decision says
//      no and the app is hidden — never for a duplicate (its wake may belong
//      to another message still on its way).
//   3. WakeupNotifier.withdraw leaves an enriched notice alone, and enrich
//      posts a just-withdrawn one again within the window.
//   4. The command is known on every layer of both shells: build.rs,
//      permissions, lib.rs, commands.rs, mobile.rs, desktop.rs, the plugin,
//      the Kotlin shell's command list and its dispatcher.
//
// CROSS-CHECKED: with `if (enrichedKinds.contains(k)) return` taken out of
// WakeupNotifier.withdraw, 3 goes red.
//
// 5662 CROSS-CHECKED: with `&& IOS_WITHDRAW_KINDS.has(kind)` taken out of the bridge, 1 goes red.
//
// Run: npx tsx tests/wake-withdraw-muted.smoke.mjs

import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

// 1
const bridge = read("src/app/lib/native/bridge.ts");
const fn = bridge.slice(bridge.indexOf("export function nativeWithdrawWakeup"), bridge.indexOf("export function nativeWithdrawWakeup") + 900);
ok(fn.includes("hasTauriAndroidShell()") && fn.includes("'withdraw_wakeup', { kind }"), "1 bridge sends withdraw_wakeup with the kind in the Android shell");
// 5662: the iPhone takes back EVERY delivered notice of a kind (one per wake, never
// named) — a muted chat's withdraw would take real messages' notices too. There only `nest`.
ok(fn.includes("hasPhoneShell() && IOS_WITHDRAW_KINDS.has(kind)")
  && /const IOS_WITHDRAW_KINDS: ReadonlySet<string> = new Set\(\['nest'\]\);/.test(bridge),
  "1 on the iPhone the bridge withdraws only `nest`, never message/file");
const ipc = read("native/ios/AregolandShell/IpcHandler.swift");
const pushWake = read("native/ios/AregolandShell/PushWake.swift");
ok(/case "plugin:aregolandnative\|withdraw_wakeup":\s*\n\s*let kind = try str\(args, "kind"\)\s*\n\s*let gone = await PushWake\.withdrawDelivered\(kind: kind\)/.test(ipc)
  && /wakePayload\(note\.request\.content\.userInfo\)\?\["kind"\] as\? String == kind/.test(pushWake)
  && /removeDeliveredNotifications\(withIdentifiers: ids\)/.test(pushWake),
  "1 the iPhone shell answers withdraw_wakeup and removes the delivered notices whose sealed kind matches");

// 2
const hooks = read("src/app/hooks/use-p2p-handlers.ts");
const calls = hooks.match(/.*nativeWithdrawWakeup\(.*/g)?.filter((l) => !l.includes("import")) ?? [];
ok(calls.length === 2, `2 two receive sites withdraw, found ${calls.length}`);
ok(calls.some((l) => /if \(!decision\.show && !appIsVisible\(\)\) nativeWithdrawWakeup\(wokeAs\)/.test(l)), "2 the 1:1 receive withdraws when its decision says no");
ok(calls.some((l) => /if \(!groupDecision\.show && !appIsVisible\(\)\) nativeWithdrawWakeup\(groupWokeAs\)/.test(l)), "2 the group receive withdraws when its decision says no");
// 3522co: the slot is the kind the sender woke with — a picture and a voice message are 'file'.
ok(/const wokeAs = msg\.type === 'file' \|\| msg\.type === 'image' \|\| msg\.type === 'audio' \? 'file' : 'message';/.test(hooks)
  && /const groupWokeAs = msg\.type === 'file' \|\| msg\.type === 'image' \|\| msg\.type === 'audio' \? 'file' : 'message';/.test(hooks),
  "2 a picture or voice message withdraws and enriches the 'file' notice, as the sender woke");
// 3522ct: and its generic wording is the file notice's — a picture rewrote „Neue Datei" to „Neue Nachricht".
ok(/const genericTitle = wokeAs === 'file' \? i18n\.t\('settings\.notifContentGenericFileTitle'\)/.test(hooks)
  && /const groupGenericTitle = groupWokeAs === 'file'/.test(hooks),
  "2 the generic title follows the notice's slot (a picture keeps „Neue Datei“)");

// 3
const notifier = read("desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/WakeupNotifier.kt");
const withdraw = notifier.slice(notifier.indexOf("fun withdraw("), notifier.indexOf("fun withdraw(") + 600);
ok(/if \(enrichedKinds\.contains\(k\)\) return/.test(withdraw), "3 an enriched notice is never withdrawn");
ok(/nm\.cancel\(r\.notificationId\)/.test(withdraw) && /withdrawnAt\[k\] = /.test(withdraw), "3 withdraw cancels the kind's notice and remembers it");
const enrich = notifier.slice(notifier.indexOf("fun enrich("), notifier.indexOf("private fun buildAndNotify"));
ok(/withdrawnAt\.remove\(k\)/.test(enrich) && /WITHDRAWN_REVIVE_MS/.test(enrich) && /enrichedKinds\.add\(k\)/.test(enrich), "3 enrich revives a just-withdrawn notice and marks it enriched");
const show = notifier.slice(notifier.indexOf("fun show("), notifier.indexOf("fun withdraw("));
ok(/enrichedKinds\.remove\(k\)/.test(show) && /withdrawnAt\.remove\(k\)/.test(show), "3 a new wake starts the kind fresh");

// 4
const D = "desktop/tauri-plugin-aregolandnative/";
ok(read(D + "build.rs").includes('"withdraw_wakeup"'), "4 build.rs");
ok(read(D + "permissions/default.toml").includes('"allow-withdraw-wakeup"'), "4 permissions");
ok(read(D + "src/lib.rs").includes("commands::withdraw_wakeup"), "4 lib.rs");
ok(/fn withdraw_wakeup<R: Runtime>/.test(read(D + "src/commands.rs")), "4 commands.rs");
ok(read(D + "src/mobile.rs").includes('"withdrawWakeup"'), "4 mobile.rs");
ok(/fn withdraw_wakeup\(&self, _kind: String\)/.test(read(D + "src/desktop.rs")), "4 desktop.rs");
ok(/fun withdrawWakeup\(invoke: Invoke\)/.test(read(D + "android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandNativePlugin.kt")), "4 plugin");
ok(/native\.dispatch\(cmd\.removePrefix\(PLUGIN_PREFIX\), c\)/.test(read("native/android/app/src/main/java/eu/aregoland/shell/Commands.kt")), "4 Kotlin shell: no command list in front of the dispatcher (3653d)");
ok(/"withdraw_wakeup" -> \{[^}]*WakeupNotifier\.withdraw\(ctx, call\.optStr\("kind"\)\)/.test(read("native/android/app/src/main/java/eu/aregoland/shell/NativeCommands.kt")), "4 Kotlin shell dispatcher");

console.log(`wake-withdraw-muted.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
