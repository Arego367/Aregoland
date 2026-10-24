// 3522cd (P98, card 4) — a tapped coarse „Neue Datei" opens the chat at once.
//
// On the test Galaxy the tapped notice from a swiped-away app landed on the
// list and waited for the file's head to name the chat; the head did not come
// within the run. The wake-up already carries blinded chat tags (`cn`/`ct`,
// for the muted-chat rule); the Android shell now puts them into the notice's
// target, and the page finds the chat they name among its own and opens it.
//   1  the target keeps well-formed tags and drops anything else;
//   2  the page finds the one chat the tags name (1:1 by its pair room, a group
//      by its id), and no chat when none or several match;
//   3  the Android notice puts the wake's tags into the target (both apps use
//      the plugin's WakeupNotifier); the App opens the chat from the list;
//   4  the muted-chat mirror and the tap use the same keys.
//
// Counter-check (tests/mutants/tests/wake-target-chat.smoke.mjs.patch): the
// App's open-from-tags removed → 3b goes red.
//
// Runs as:  npx tsx tests/wake-target-chat.smoke.mjs

import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

const { decodeNotificationTarget } = await import("../src/app/lib/notification-target.ts");
const { chatForWakeTags } = await import("../src/app/lib/wake-target-chat.ts");
const { wakeChatTag } = await import("../src/app/lib/signal/wake-chat-tag.ts");
const { savePersistedChat } = await import("../src/app/lib/chats.ts");

const N = "Tk9OQ0UtMTIzNA";

// ── 1 ──
{
  const t = decodeNotificationTarget(JSON.stringify({ screen: "messages", cn: N, ct: "qe_BWPB6cTFZ9HriNnxw2w.bn8BCLY1k83gBFz0RTRSxQ" }));
  ok("1a the tags come through", t?.screen === "messages" && t.cn === N && t.ct?.length === 2);
  ok("1b a broken tag field is dropped, the coarse target stays", JSON.stringify(decodeNotificationTarget(JSON.stringify({ screen: "messages", cn: "x<y", ct: "a" }))) === '{"screen":"messages"}');
  ok("1c without tags as before", JSON.stringify(decodeNotificationTarget('{"screen":"messages"}')) === '{"screen":"messages"}');
}

// ── 2 ──
{
  const row = (id, roomId, isGroup = false) => ({ id, name: id, avatarUrl: "", isGroup, lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId });
  savePersistedChat(row("anna", "aaaa1111:bbbb2222"));
  savePersistedChat(row("bert", "aaaa1111:cccc3333"));
  savePersistedChat(row("group-xyz", "group-xyz", true));
  const tag = (k) => wakeChatTag(N, k);
  ok("2a the 1:1 chat its pair room names", (await chatForWakeTags(N, [await tag("aaaa1111:cccc3333")]))?.id === "bert");
  ok("2b the group its id names", (await chatForWakeTags(N, [await tag("group-xyz")]))?.id === "group-xyz");
  ok("2c a tag of no chat here: none (the list decides)", (await chatForWakeTags(N, [await tag("zzzz:yyyy")])) === null);
  ok("2d tags of two chats: none (the list decides)", (await chatForWakeTags(N, [await tag("aaaa1111:bbbb2222"), await tag("group-xyz")])) === null);
}

// ── 3 ──
{
  const kt = read("desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/WakeupNotifier.kt");
  const fcm = read("desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandFcmService.kt");
  ok("3a the Android notice carries the wake's tags in its target",
    /target = taggedTarget\(k, chatNonce, chatTags\)/.test(kt) && /\{"screen":"messages","cn":"\$chatNonce","ct":"\$chatTags"\}/.test(kt)
    && /WakeupNotifier\.show\(applicationContext, kind, sounds, data\["cn"\], data\["ct"\]\)/.test(fcm));
  const app = read("src/app/App.tsx");
  ok("3b the App opens the chat the tags name, from the list",
    /if \(target\.screen === "messages" && target\.cn && target\.ct\) \{\s*void chatForWakeTags\(target\.cn, target\.ct\)\.then\(\(row\) => \{/.test(app));
}

// ── 3c: the tap goes through the tap activity (3522cj) ──
// Where Android re-created the app's activity in a task from the recent apps,
// the tap's intent never reached the plugin (four P98 runs without a target).
{
  const base = "desktop/tauri-plugin-aregolandnative/android/src/main/";
  const kt = read(base + "java/eu/aregoland/plugin/nativebridge/WakeupNotifier.kt");
  const tap = read(base + "java/eu/aregoland/plugin/nativebridge/NotificationTapActivity.kt");
  const manifest = read(base + "AndroidManifest.xml");
  const plugin = read(base + "java/eu/aregoland/plugin/nativebridge/AregolandNativePlugin.kt");
  const shell = read("native/android/app/src/main/java/eu/aregoland/shell/NativeCommands.kt");
  ok("3c the notice opens the tap activity", /val intent = Intent\(ctx, NotificationTapActivity::class\.java\)/.test(kt));
  ok("3d the tap activity keeps the target and opens the app", /TappedTargetStore\.put\(applicationContext, target\)/.test(tap) && /startActivity\(launch\)/.test(tap));
  ok("3e it is declared, not exported, outside the recent apps", /android:name="eu\.aregoland\.plugin\.nativebridge\.NotificationTapActivity"[\s\S]{0,120}android:exported="false"[\s\S]{0,80}android:excludeFromRecents="true"/.test(manifest));
  ok("3f both Android shells take the stored target when the page is ready",
    (plugin.match(/TappedTargetStore\.take\(/g) ?? []).length === 1 && (shell.match(/TappedTargetStore\.take\(/g) ?? []).length === 1);
}

// ── 4 ──
ok("4 the mirror of muted chats uses the same keys", /wakeKeysOfChat\(rows\.find\(\(c\) => c\.id === id\), id, me\)/.test(read("src/app/lib/muted-wake-mirror.ts")));

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
process.exit(0);
