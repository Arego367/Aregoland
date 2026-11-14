// Smoke 3495j — read on one own device, read on all of them.
//
// Aras: a contact's message reaches all my devices; read on one, it should go
// on the others. Device A opens the chat → its read mark (`chat_read`) goes to
// the own devices; device B lowers its unread to the contact's messages after
// the newest one A had, and its notice for that chat goes.
//
// Checked:
//   1. Opening a chat (`clearChatUnread`) sends ONE mark (debounced), with the
//      newest message ids — also when nothing was unread here.
//   2. The same state again sends nothing.
//   3. On B the mark clears the unread; a message B has and A did not stays
//      unread (ids line it up, not B's clock).
//   4. Without a known id the time is asked.
//   5. Nothing unread left on A → one silent `seen` wake to the siblings; with
//      something still unread → none.
//   6. B withdraws: the shell notice of exactly that chat while others are
//      unread, all of them once nothing is unread.
//   7. Server, worker and shell know `seen`: the endpoint sends it silent and
//      only signed, an
//      old app gets `sync`, the worker closes the coarse notices, the FCM
//      service clears without posting, the command is known on every layer.
//   8. A chat opened before the read sync is wired (the seconds after a start,
//      3833) still sends its mark once it is.
//
// CROSS-CHECKED: with `if (left < row.unreadCount) lowerChatUnread(row.id, left);`
// taken out of applyRemoteMark, 3 goes red; with `readsBeforeListener.add(id)`
// taken out of clearChatUnread, 8 goes red.
//
// Run: npx tsx tests/chat-read-sync.smoke.mjs

import { readFileSync } from "node:fs";

let store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log(`✓ ${msg}`); } else { fail++; console.error(`✗ ${msg}`); } };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const ME = "AC-MMMM-1111-2222-3333-4444-0001";
const X = "AC-XXXX-1111-2222-3333-4444-0001";
const Y = "AC-YYYY-1111-2222-3333-4444-0001";
const pair = (a, b) => [a, b].sort().join(":");
const row = (id, unread, sortKey = 1) => ({ id, name: id, avatarUrl: "", isGroup: false, lastMessage: "", time: "", sortKey, unreadCount: unread, roomId: pair(ME, id) });
const m = (id, sender, at) => ({ id, text: id, sender, timestamp: "10:00", at, status: "delivered", type: "text" });

store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
const chats = await import("../src/app/lib/chats.ts");
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
const readSync = await import("../src/app/lib/chat-read-sync.ts");

const sent = [];
let seenWakes = 0;
getDeviceSync().broadcast = async (event) => { sent.push(event); };
getDeviceSync().wakeSeen = () => { seenWakes++; };
const marks = () => sent.filter((e) => e.pot === "chat_read");
chats.setHistoryMirror(null); // the chat mirror is not under test

// 8 — opened before the wiring
const Z = "AC-ZZZZ-1111-2222-3333-4444-0001";
// W stays unread: no seen wake here, its throttle would hold back 5.
store.set("aregoland_chats", JSON.stringify([row(Z, 1, 10), row("AC-WWWW-1111-2222-3333-4444-0001", 1, 5)]));
chats.saveHistory(pair(ME, Z), [m("z1", "them", 10)]);
chats.clearChatUnread(Z);
readSync.initChatReadSync();
(await import("../src/app/lib/sync-engine.ts")).initSyncEngine();
await wait(1700);
ok(marks().length === 1 && marks()[0].item?.id === Z && marks()[0].item.ids.join() === "z1",
  `8 a chat opened before the wiring sends its mark once it stands (got ${marks().length})`);
sent.length = 0;

// ── Device A ────────────────────────────────────────────────────────────────
store.set("aregoland_chats", JSON.stringify([row(X, 2, 300), row(Y, 1, 50)]));
chats.saveHistory(pair(ME, X), [m("x1", "them", 100), m("x2", "them", 200), m("x3", "them", 300)]);
chats.saveHistory(pair(ME, Y), [m("y1", "them", 50)]);

// 1
chats.clearChatUnread(X);
chats.clearChatUnread(X);
await wait(1700);
ok(marks().length === 1, `1 opening the chat sends one mark (got ${marks().length})`);
const mark = marks()[0]?.item;
ok(mark?.id === X && mark.roomId === pair(ME, X) && mark.ids.join() === "x1,x2,x3" && mark.upTo === 300, "1 the mark names the chat, its room, the newest ids and time");
ok(seenWakes === 0, "5 Y is still unread on A — no seen wake");

// 2
chats.clearChatUnread(X);
await wait(1700);
ok(marks().length === 1, "2 the same state again sends nothing");

// 5
chats.clearChatUnread(Y);
await wait(1700);
ok(marks().length === 2 && seenWakes === 1, `5 nothing unread on A any more — one seen wake (got ${seenWakes})`);

// ── Device B ────────────────────────────────────────────────────────────────
store = new Map();
store.set("aregoland_identity", JSON.stringify({ deviceId: "AC-MMMM-1111-2222-3333-4444-0002", displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
store.set("aregoland_chats", JSON.stringify([row(X, 4, 400), row(Y, 1, 50)]));
// B's clock clamped x3 to 310; x4 came to B only.
chats.saveHistory(pair(ME, X), [m("x1", "them", 100), m("x2", "them", 200), m("x3", "them", 310), m("x4", "them", 320)]);
chats.saveHistory(pair(ME, Y), [m("y1", "them", 50)]);
const unread = (id) => chats.loadPersistedChats().find((c) => c.id === id)?.unreadCount;

const apply = async (item) => {
  getDeviceSync().injectEvent({ type: "sync_change", pot: "chat_read", op: "upsert", id: item.id, item, updatedAt: item.updatedAt, origin: "A", ts: item.updatedAt }, "AC-MMMM-1111-2222-3333-4444-0001");
  await wait(50);
};

// 3
await apply(mark);
ok(unread(X) === 1, `3 B keeps only x4 unread (got ${unread(X)})`);
ok(unread(Y) === 1, "3 the other chat stays as it was");

// 4
store.set("aregoland_chats", JSON.stringify([row(X, 4, 400), row(Y, 1, 50)]));
await apply({ id: X, roomId: pair(ME, X), ids: ["unknown"], upTo: 315, updatedAt: new Date(Date.now() + 1000).toISOString() });
ok(unread(X) === 1, `4 no known id — the time says x4 alone is after it (got ${unread(X)})`);

// 3 (unread never rises)
store.set("aregoland_chats", JSON.stringify([row(X, 0, 400), row(Y, 1, 50)]));
await apply({ id: X, roomId: pair(ME, X), ids: ["x1"], upTo: 100, updatedAt: new Date(Date.now() + 2000).toISOString() });
ok(unread(X) === 0, "3 a mark never raises the unread");

// 6 (source reading: the shell side is Kotlin; since 3882c the core answers
// the row and whether nothing is unread — `rowId`, `noneUnread`)
const mod = read("src/app/lib/chat-read-sync.ts");
const withdraw = mod.slice(mod.indexOf("function withdrawNotices"), mod.indexOf("/** A mark from another own device"));
ok(/closeAppNotifications\(`aregoland-msg-\$\{rowId\}`\)/.test(withdraw), "6 the page notice of that chat closes");
ok(/if \(noneUnread\)[\s\S]*nativeClearReadWakeup\(\);[\s\S]*else[\s\S]*nativeClearReadWakeup\(encodeNotificationTarget\(targetForChat\(rowId\)\)\)/.test(withdraw),
  "6 the shell clears that chat's notice, or all once nothing is unread");
const bridge = read("src/app/lib/native/bridge.ts");
const fn = bridge.slice(bridge.indexOf("export function nativeClearReadWakeup"), bridge.indexOf("export function nativeClearReadWakeup") + 300);
ok(fn.includes("hasTauriAndroidShell()") && fn.includes("'clear_read_wakeup'"), "6 the bridge sends clear_read_wakeup in the Android shell only");
const notifier = read("desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/WakeupNotifier.kt");
const clear = notifier.slice(notifier.indexOf("fun clearRead("), notifier.indexOf("fun clearRead(") + 700);
ok(/if \(target != null && enrichedTarget\[k\] != target\) continue/.test(clear) && /nm\.cancel\(r\.notificationId\)/.test(clear), "6 clearRead cancels the matching notice, or all without a target");
ok(/else enrichedTarget\[k\] = target/.test(notifier.slice(notifier.indexOf("fun enrich("))), "6 enrich remembers the chat its notice leads to");

// 7
const server = read("signaling-server/server.js");
const ep = server.slice(server.indexOf("req.url === '/push/sync-wakeup'"), server.indexOf("req.url === '/push/sync-wakeup'") + 9000);
ok(/const syncKind = syncBody\.seen === true \? 'seen' : 'sync';/.test(ep) && /sendFcmWakeup\(token, syncKind\)/.test(ep) && /kind: syncKind \}, vapidKeys/.test(ep), "7 the endpoint sends seen silent to FCM and web push");
ok(/syncKind === 'seen' \? \[device_id, target_device_id, timestamp, 'seen'\]/.test(ep) && /opts\.seen \? \[deviceId, targetDeviceId, timestamp, 'seen'\]/.test(read("src/app/lib/signal/push-wakeup.ts")),
  "7 seen is signed as a fourth field on both sides");
const seal = await import("../signaling-server/wake-seal.js");
ok(seal.legacyWakeKind("seen") === "sync", "7 an app from before 3407 gets the plain sync wake");
const sw = read("src/sw.ts");
ok(/if \(data\.kind === "seen"\) \{[\s\S]{0,300}getNotifications\(\{ tag \}\)[\s\S]{0,120}n\.close\(\)/.test(sw), "7 the worker closes the coarse notices on seen");
const fcm = read("desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandFcmService.kt");
ok(/if \(kind == "seen"\) WakeupNotifier\.clearRead\(applicationContext, null\)/.test(fcm) && /kind != "deliver" && kind != "seen"/.test(fcm), "7 the FCM service clears on seen and posts nothing");
// 4454aw: the rule lives in the core now (`should_wake_back`), the page asks it.
ok(/matches!\(kind, Some\("deliver" \| "revoke" \| "sync" \| "seen"\)\)/.test(read("core/src/transport/delivery/wake_back.rs")), "7 seen wakes nobody back");
const D = "desktop/tauri-plugin-aregolandnative/";
ok(read(D + "build.rs").includes('"clear_read_wakeup"'), "7 build.rs");
ok(read(D + "permissions/default.toml").includes('"allow-clear-read-wakeup"'), "7 permissions");
ok(read("desktop/src-tauri/test-app/android.json").includes('"aregolandnative:default"'), "7 the test app's page gets every plugin command (3653d)");
ok(read(D + "src/lib.rs").includes("commands::clear_read_wakeup"), "7 lib.rs");
ok(/fn clear_read_wakeup<R: Runtime>/.test(read(D + "src/commands.rs")), "7 commands.rs");
ok(read(D + "src/mobile.rs").includes('"clearReadWakeup"'), "7 mobile.rs");
ok(/fn clear_read_wakeup\(&self, _target: Option<String>\)/.test(read(D + "src/desktop.rs")), "7 desktop.rs");
ok(/fun clearReadWakeup\(invoke: Invoke\)/.test(read(D + "android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandNativePlugin.kt")), "7 plugin");
ok(/native\.dispatch\(cmd\.removePrefix\(PLUGIN_PREFIX\), c\)/.test(read("native/android/app/src/main/java/eu/aregoland/shell/Commands.kt")), "7 Kotlin shell: no command list in front of the dispatcher (3653d)");
ok(/"clear_read_wakeup" -> \{[^}]*WakeupNotifier\.clearRead\(ctx/.test(read("native/android/app/src/main/java/eu/aregoland/shell/NativeCommands.kt")), "7 Kotlin shell dispatcher");

console.log(`chat-read-sync.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
