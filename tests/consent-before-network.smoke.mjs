// Nothing reaches the server before the privacy consent (3412).
//
//   1. `whenPrivacyConsent` waits until the consent is stored, and resolves at
//      once when it already is.
//   2. The start (`App.tsx`) waits on it before the identity goes into the app
//      — every way to the server (WS login, `/whoami`, push token) hangs on
//      that identity. An account whose onboarding is through never waits.
//   3. The notification permission is asked when it is used
//      (`askNotificationPermissionOnUse`): only while unanswered, never for a
//      child account — and no longer at start (BackgroundPiece, calendar load).
//   4. In the phone shells the shell asks (`request_notification_permission`,
//      3412b/d): on use, never for a child, through the push switch; neither
//      shell asks at its own start any more.
//
// Run:  npx tsx tests/consent-before-network.smoke.mjs

import { readFileSync } from "node:fs";

let failed = 0;
const ok = (label, cond, why = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (cond || !why ? "" : ` — ${why}`));
  if (!cond) failed++;
};

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const target = new EventTarget();
globalThis.window = globalThis;
globalThis.addEventListener = target.addEventListener.bind(target);
globalThis.removeEventListener = target.removeEventListener.bind(target);
globalThis.dispatchEvent = target.dispatchEvent.bind(target);

const { whenPrivacyConsent, recordPrivacyConsent, hasPrivacyConsent } = await import("../src/app/lib/privacy-consent.ts");
const { askNotificationPermissionOnUse } = await import("../src/app/lib/notif-permission-ask.ts");
const tick = () => new Promise((r) => setTimeout(r, 0));

// ── 1. the wait ────────────────────────────────────────────────────────────
let resolved = false;
const wait = whenPrivacyConsent().then(() => { resolved = true; });
await tick();
ok("1a no consent → the wait stays open", !resolved && !hasPrivacyConsent());
recordPrivacyConsent();
await wait;
ok("1b consent stored → the wait ends", resolved);
let atOnce = false;
await whenPrivacyConsent().then(() => { atOnce = true; });
ok("1c consent already there → resolves at once", atOnce);

// ── 2. the start waits before the identity goes in ─────────────────────────
const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
const waitAt = app.indexOf("await whenPrivacyConsent();");
const setAt = app.indexOf("setIdentity(existing);");
ok("2a the start awaits the consent before setIdentity(existing)", waitAt > 0 && setAt > waitAt,
  `wait at ${waitAt}, setIdentity at ${setAt}`);
ok("2b only while the onboarding is due (old accounts never wait)",
  /if \(!hasPrivacyConsent\(\) && onboardingDue\(\)\) \{\s*setAwaitingConsent\(true\);/.test(app));
ok("2c the welcome path shows without an identity while waiting",
  app.includes("(Boolean(identity) || awaitingConsent)"));

// ── 3. the notification permission on use ──────────────────────────────────
let asked = 0;
let changed = 0;
globalThis.addEventListener("aregoland:notifications-changed", () => { changed++; });
globalThis.Notification = { permission: "default", requestPermission: async () => { asked++; return "granted"; } };
askNotificationPermissionOnUse();
await tick();
ok("3a unanswered → asked once, push routing told", asked === 1 && changed === 1, `asked ${asked}, changed ${changed}`);
globalThis.Notification.permission = "denied";
askNotificationPermissionOnUse();
ok("3b answered → not asked again", asked === 1);
globalThis.Notification.permission = "default";
store.set("aregoland_identity", JSON.stringify({ is_child: true }));
askNotificationPermissionOnUse();
ok("3c child account → not asked (586at)", asked === 1);
store.delete("aregoland_identity");

const bg = readFileSync(new URL("../src/app/components/BackgroundPiece.tsx", import.meta.url), "utf8");
const cal = readFileSync(new URL("../src/app/components/CalendarScreen.tsx", import.meta.url), "utf8");
ok("3d no request at start (BackgroundPiece, calendar load)",
  !bg.includes("requestPermission") && !cal.includes("Notification.requestPermission"));
ok("3e asked when a reminder is set and a message is sent",
  cal.includes("if (eventHasActiveReminder(ev)) askNotificationPermissionOnUse();")
  && readFileSync(new URL("../src/app/components/ChatScreen.tsx", import.meta.url), "utf8").includes("askNotificationPermissionOnUse();")
  && readFileSync(new URL("../src/app/lib/time-blocks-store.ts", import.meta.url), "utf8").includes("askNotificationPermissionOnUse();"));

// ── 4. the phone shells ask on use, not at start ───────────────────────────
const shellCalls = [];
let shellGrants = true;
globalThis.__TAURI_INTERNALS__ = {
  invoke: async (cmd) => {
    shellCalls.push(cmd);
    if (cmd.endsWith("|shell_info")) return { platform: "ios", pushProvider: "apns" };
    if (cmd.endsWith("|request_notification_permission")) return shellGrants;
    return null;
  },
  transformCallback: () => 1,
};
const { initNativeBridge } = await import("../src/app/lib/native/bridge.ts");
await initNativeBridge();
const asks = () => shellCalls.filter((c) => c.endsWith("|request_notification_permission")).length;
const webAsked = asked;
changed = 0;
askNotificationPermissionOnUse();
await tick(); await tick(); await tick();
ok("4a shell → the shell asks, not the web API; push routing told",
  asks() === 1 && asked === webAsked && changed === 1, `asks ${asks()}, web ${asked - webAsked}, changed ${changed}`);
store.set("aregoland_identity", JSON.stringify({ is_child: true }));
askNotificationPermissionOnUse();
await tick(); await tick();
ok("4b shell, child account → not asked on use (586at)", asks() === 1);
store.delete("aregoland_identity");
const tab = readFileSync(new URL("../src/app/components/settings/NotificationsTab.tsx", import.meta.url), "utf8");
ok("4c the push switch asks the shell when turned on, the test send asks on use",
  tab.includes('if (key === "push" && !notif.push && isNativeShell()) askSystemNotificationPermission();')
  && /const runTest = async \(\) => \{[\s\S]{0,120}askNotificationPermissionOnUse\(\);/.test(tab));
const swift = readFileSync(new URL("../native/ios/AregolandShell/PushWake.swift", import.meta.url), "utf8");
const ipc = readFileSync(new URL("../native/ios/AregolandShell/IpcHandler.swift", import.meta.url), "utf8");
const launch = swift.slice(swift.indexOf("didFinishLaunchingWithOptions"), swift.indexOf("didRegisterForRemoteNotificationsWithDeviceToken"));
ok("4d iPhone: no request at launch, asked through the command",
  launch.length > 0 && !launch.includes("requestAuthorization")
  && ipc.includes('case "plugin:aregolandnative|request_notification_permission":'));
const activity = readFileSync(new URL("../native/android/app/src/main/java/eu/aregoland/shell/MainActivity.kt", import.meta.url), "utf8");
const nativeKt = readFileSync(new URL("../native/android/app/src/main/java/eu/aregoland/shell/NativeCommands.kt", import.meta.url), "utf8");
ok("4e Android shell: no request at start, asked through the command",
  !activity.includes("permission.POST_NOTIFICATIONS") && nativeKt.includes('"request_notification_permission" -> requestNotificationPermission(call)'));

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
