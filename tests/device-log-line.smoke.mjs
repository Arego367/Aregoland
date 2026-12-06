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
//   1. logDiag sends push lines to nativeDeviceLog whatever the probe's switch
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

// The page's globals (an in-memory store; the core runs over it under node).
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } };
const events = [];
// 3642bk: the probe's on/off check runs in the core now — so 1 + 2 are driven:
// an Android shell whose native invoke records the `log_line` calls.
const invoked = [];
globalThis.window = {
  dispatchEvent: (e) => { events.push(e); return true; }, addEventListener: () => {}, removeEventListener: () => {},
  location: { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost", hash: "" },
  __TAURI_INTERNALS__: {
    invoke: async (cmd, args) => { invoked.push({ cmd, args }); return cmd.endsWith("|shell_info") ? { platform: "android", versionName: "0", versionCode: 0 } : undefined; },
    transformCallback: () => 1, unregisterCallback: () => {},
  },
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

// 1 + 2: driven
const { initNativeBridge } = await import("../src/app/lib/native/bridge.ts");
await initNativeBridge();
const { logDiag, setProbeEnabled, probeCount } = await import("../src/app/lib/diagnostics.ts");
setProbeEnabled("push", false);
setProbeEnabled("chat", false);
const before = invoked.length;
logDiag("push", "notification-clicked", "ziel=chat tid=1234 sprung=ja");
logDiag("chat", "sent", "direkt");
await new Promise((r) => setTimeout(r, 20));
const lines = invoked.slice(before).filter((c) => c.cmd.endsWith("|log_line")).map((c) => c.args?.line);
ok(lines.includes("notification-clicked ziel=chat tid=1234 sprung=ja") && probeCount("push") === 0,
  `1 push lines go to the device log even with the probe off (${JSON.stringify(lines)})`);
ok(lines.length === 1, "2 only the push probe is mirrored");
// 6019: driven, not read — 4892ac widened the gate to every phone shell (iPhone too)
// and a comment moved the call out of a fixed text window, so a text match went stale.
const { nativeDeviceLog } = await import("../src/app/lib/native/bridge.ts");
const beforeCap = invoked.length;
nativeDeviceLog("x".repeat(500));
await new Promise((r) => setTimeout(r, 20));
const capped = invoked.slice(beforeCap).filter((c) => c.cmd.endsWith("|log_line")).map((c) => c.args?.line);
ok(capped.length === 1 && capped[0].length === 300, `1 the bridge sends log_line in the Android shells, capped (${capped.map((l) => l?.length)})`);

// 3: driven — resolveTargetChat dispatches the count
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
