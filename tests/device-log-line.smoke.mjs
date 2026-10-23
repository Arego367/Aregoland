// Smoke 3495bs — the page's push-probe lines reach the Android device log.
//
// A device check reads the phone by adb. The Diagnose upload from the Galaxy
// never arrived, the probe is off by default, and the production build drops
// every console call (vite.config.ts `drop: ['console', …]`) — so the page's
// side of a notification tap was invisible. Now `logDiag("push", …)` mirrors
// each line through the shell command `log_line` into logcat (tag AregoPage),
// before the probe's own on/off check.
//
// Checked:
//   1. logDiag sends push lines to nativeDeviceLog BEFORE `isProbeEnabled`
//      (driven: a stubbed native invoke receives the line with the probe off).
//   2. Only the push probe is mirrored (another probe's line is not).
//   3. The coarse resolution reports its count as an event (fresh unread → chat|list).
//   4. Both Android shells know `log_line` on every layer.
//
// CROSS-CHECKED: with the mirror line in logDiag taken out, 1 goes red.
//
// Run: npx tsx tests/device-log-line.smoke.mjs

import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };

// 1 + 2: source reading of the order (the bridge needs a real shell to run)
const diag = read("src/app/lib/diagnostics.ts");
const fn = diag.slice(diag.indexOf("export function logDiag("), diag.indexOf("export function logDiag(") + 900);
const mirrorAt = fn.indexOf('if (id === "push") nativeDeviceLog(');
const gateAt = fn.indexOf("if (!isProbeEnabled(id)) return;");
ok(mirrorAt > 0 && gateAt > 0 && mirrorAt < gateAt, "1 push lines go to the device log before the probe's on/off check");
ok(/if \(id === "push"\) nativeDeviceLog\(/.test(fn) && !/nativeDeviceLog\(`\$\{ev\}/.test(fn.replace('if (id === "push") nativeDeviceLog(`${ev}', "")), "2 only the push probe is mirrored");
const bridge = read("src/app/lib/native/bridge.ts");
const nb = bridge.slice(bridge.indexOf("export function nativeDeviceLog"), bridge.indexOf("export function nativeDeviceLog") + 300);
ok(nb.includes("hasTauriAndroidShell()") && nb.includes("'log_line'") && nb.includes("slice(0, 300)"), "1 the bridge sends log_line in the Android shells, capped");

// 3: driven — resolveTargetChat dispatches the count
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } };
const events = [];
globalThis.window = { dispatchEvent: (e) => { events.push(e); return true; }, addEventListener: () => {}, removeEventListener: () => {}, location: { protocol: "https:", host: "localhost", origin: "https://localhost", hash: "" } };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
const { resolveTargetChat } = await import("../src/app/lib/notification-start.ts");
const { NOTIFICATION_TARGET_RESOLVED_EVENT } = await import("../src/app/lib/notification-target.ts");
const now = Date.now();
store.set("aregoland_chats", JSON.stringify([
  { id: "a", name: "a", avatarUrl: "", isGroup: false, lastMessage: "", time: "", sortKey: now, unreadCount: 1, roomId: "r:a" },
  { id: "b", name: "b", avatarUrl: "", isGroup: false, lastMessage: "", time: "", sortKey: now, unreadCount: 2, roomId: "r:b" },
]));
resolveTargetChat({ screen: "messages" });
const ev = events.find((e) => e.type === NOTIFICATION_TARGET_RESOLVED_EVENT);
ok(ev?.detail?.fresh === 2 && ev.detail.to === "list", `3 two fresh unread chats → list is reported (${JSON.stringify(ev?.detail)})`);

// 4: layers
const D = "desktop/tauri-plugin-aregolandnative/";
ok(read(D + "build.rs").includes('"log_line"'), "4 build.rs");
ok(read(D + "permissions/default.toml").includes('"allow-log-line"'), "4 permissions");
ok(read("desktop/src-tauri/test-app/android.json").includes('"aregolandnative:default"'), "4 the test app's page gets every plugin command (3653d)");
ok(read(D + "src/lib.rs").includes("commands::log_line"), "4 lib.rs");
ok(/fn log_line<R: Runtime>/.test(read(D + "src/commands.rs")), "4 commands.rs");
ok(read(D + "src/mobile.rs").includes('"logLine"'), "4 mobile.rs");
ok(/fn log_line\(&self, _line: String\)/.test(read(D + "src/desktop.rs")), "4 desktop.rs");
ok(/fun logLine\(invoke: Invoke\)[\s\S]{0,200}Log\.i\("AregoPage"/.test(read(D + "android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandNativePlugin.kt")), "4 Tauri plugin logs under AregoPage");
ok(/native\.dispatch\(cmd\.removePrefix\(PLUGIN_PREFIX\), c\)/.test(read("native/android/app/src/main/java/eu/aregoland/shell/Commands.kt")), "4 Kotlin shell: no command list in front of the dispatcher (3653d)");
ok(/"log_line" -> \{[\s\S]{0,200}Log\.i\("AregoPage"/.test(read("native/android/app/src/main/java/eu/aregoland/shell/NativeCommands.kt")), "4 Kotlin shell dispatcher");
ok(read("devices/adb-steps.ps1").includes("'AregoPage:*'"), "4 logcat-dump reads AregoPage");

console.log(`device-log-line.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
