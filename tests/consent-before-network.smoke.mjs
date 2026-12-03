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
//   5. While a phone shell may not notify, the notification page says so
//      (3547: `notification_permission_state` → `notifCapability()`).
//
//   6. An identity made in this very start sends no boot `/whoami` (5766c):
//      its `user_auth` row comes only with the WS login, the ask read 404.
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
// 3547: starting a call asks too — every way into a call (group or 1:1) runs
// through initiateCall, and the ask stands before the group branch.
const chatSrc = readFileSync(new URL("../src/app/components/ChatScreen.tsx", import.meta.url), "utf8");
const initiate = chatSrc.slice(chatSrc.indexOf("const initiateCall = useCallback("), chatSrc.indexOf("if (isGroup && onStartGroupCall)"));
ok("3f asked when a call is started (3547)", initiate.length > 0 && initiate.includes("askNotificationPermissionOnUse();"));

// ── 4. the phone shells ask on use, not at start ───────────────────────────
const shellCalls = [];
let shellGrants = true;
let shellState = null;
globalThis.__TAURI_INTERNALS__ = {
  invoke: async (cmd) => {
    shellCalls.push(cmd);
    if (cmd.endsWith("|shell_info")) return { platform: "ios", pushProvider: "apns" };
    if (cmd.endsWith("|request_notification_permission")) return shellGrants;
    if (cmd.endsWith("|notification_permission_state")) return shellState === null ? null : { state: shellState };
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
// 5448: the test send (runTest) went in 5036f; only the switch half is left.
ok("4c the push switch asks the shell when turned on",
  tab.includes('if (key === "push" && !notif.push && isNativeShell()) askSystemNotificationPermission();'));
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

// ── 5. the shell's missing permission shows (3547) ─────────────────────────
const { notifCapability, refreshShellNotifPermission } = await import("../src/app/lib/notif-capability.ts");
ok("5a unmeasured shell → ok as before", notifCapability().reason === "ok");
shellState = "default";
await refreshShellNotifPermission();
let cap = notifCapability();
ok("5b never asked → permission-default, nothing shown, still woken",
  cap.reason === "permission-default" && !cap.systemNotifications && cap.wakeWhenClosed && cap.resolvableBy === "user",
  JSON.stringify(cap));
shellState = "denied";
await refreshShellNotifPermission();
ok("5c refused → permission-denied", notifCapability().reason === "permission-denied");
shellState = "granted";
await refreshShellNotifPermission();
ok("5d granted → ok", notifCapability().reason === "ok" && notifCapability().systemNotifications);
shellState = null;
await refreshShellNotifPermission();
ok("5e shell without the command → ok", notifCapability().reason === "ok");
ok("5f the phone's refusal has its own text and the way to the settings",
  tab.includes('t(shell ? "settings.notifDeadDeniedPhone" : "settings.notifDeadDenied")')
  && tab.includes("onClick={nativeOpenNotificationSettings}")
  && ipc.includes('case "plugin:aregolandnative|notification_permission_state":')
  && nativeKt.includes('"notification_permission_state" ->'));

// ── 6. no boot /whoami for an identity made in this start (5766c) ─────────
ok("6a the silent creation marks the identity as made in this start",
  /existing = await createIdentity\(""\);\s*createdThisStart = true;/.test(app));
ok("6b the boot /whoami is skipped for it",
  app.includes("(createdThisStart ? null : buildWhoamiUrl(existing))\n        ?.then("));

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
