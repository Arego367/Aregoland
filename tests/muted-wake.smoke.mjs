// A muted chat stays silent on the phone, also with the app closed (3495cd).
//
// Aras: „Jeder stumme Chat und jede stumme Gruppe bleibt am Handy ganz still,
// auch bei geschlossener App" — and the message still arrives. Measured 3495cc:
// with the app not in front the Android page does not run, so it could not take
// the shell's „Neue Nachricht" back. Now the sender tags a message/file wake-up
// with the blinded chat (wake-chat-tag.ts) and the shells match the tag against
// the mirrored muted chats (muted-wake-mirror.ts). Held here:
//
//   1  the tag: shared reference vectors (Kotlin MutedWakeLogicCheck, Swift
//      NotifShared.chatTag), never equal to a call tag;
//   2  the receiver rule: silent only when EVERY tag is a muted chat's; no tag,
//      too many, or a wrong nonce shows the notice;
//   3  the sender: a message/file wake-up carries one nonce and the tags;
//      other kinds and untagged callers carry none;
//   4  the series: an occasion for ANOTHER chat inside the 20-s rhythm is held
//      and knocks as the catch-up with its own tag — the first wake-up may
//      have been silent on the receiver, so it no longer covers it; the SAME
//      chat stays covered (dropped as before) — unless the kind differs: a
//      text's „Neue Nachricht" does not stand for a file (3522am, P98), and a
//      held file is not turned into a text by a later one;
//   5  the wires: 1:1 senders name the pair room, groups their id; the server
//      checks and forwards cn/ct to FCM, APNs and web push; every shell decides
//      before it posts and still hands the wake-up on.
//
// Counter-check (tests/mutants/tests/muted-wake.patch): the `else if` branch
// that holds an uncovered chat in wakeTarget removed
//   -> '4b an occasion for another chat inside 20 s is held, not dropped'
//
// Runs as:  npx tsx tests/muted-wake.smoke.mjs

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
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
// Every wake call ends in `noteWakeupSend`, which dispatches this event — the
// end of the async send (signing, fetch) the fake clock must not run past.
let wakeNotes = 0;
globalThis.dispatchEvent = (e) => { if (e?.type === "aregoland-wakeup-sent") wakeNotes++; return true; };
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const W = await import("../src/app/lib/signal/push-wakeup.ts");
const {
  sendWakeup, clearMessageWakeupThrottle, resetWakeSeriesForTests, wakeSeriesOf, onWakeSeriesEnd,
  MESSAGE_WAKEUP_THROTTLE_MS, WAKE_FIRST_WINDOW_MS, WAKE_MAX_PAUSE_MS, wakePause,
  resetSpaceWakeBudgetForTests,
} = W;

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── A clock and timers this test drives ─────────────────────────────────────
const realSetTimeout = globalThis.setTimeout;
let NOW = 1_800_000_000_000;
Date.now = () => NOW;
let timers = [];
let timerNo = 0;
globalThis.setTimeout = (fn, ms) => { const id = { no: ++timerNo }; timers.push({ id, at: NOW + (ms ?? 0), fn }); return id; };
globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
// Waits on the send's end, not a fixed 15 ms: under gate load the clock lost (2585).
async function wakeDone(before) {
  const bis = performance.now() + 10_000;
  while (wakeNotes === before && performance.now() < bis) await new Promise((r) => realSetTimeout(r, 10));
}
/** Move the clock to `to`, firing every timer due on the way, in order. */
async function advanceTo(to) {
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const next = timers[0];
    if (!next || next.at > to) break;
    timers.shift();
    NOW = next.at;
    const before = wakeNotes;
    next.fn();
    await wakeDone(before);
  }
  NOW = to;
}

let status = 200;
const sent = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init?.body ?? "{}");
  sent.push({ at: NOW, target: body.target_device_id, kind: body.kind, nonce: body.chat_nonce, tags: body.chat_tags });
  return { ok: status >= 200 && status < 300, status, json: async () => ({}) };
};

const pair = await globalThis.crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await globalThis.crypto.subtle.exportKey("jwk", pair.publicKey);
const key = { privateKeyJwk: await globalThis.crypto.subtle.exportKey("jwk", pair.privateKey) };
const ME = "me000000";
const wake = (target, kind = "message", chats) => sendWakeup(ME, key, target, jwk, kind, chats === undefined ? {} : { chats });

const S = 1000;
function reset() { resetWakeSeriesForTests(); resetSpaceWakeBudgetForTests(); timers = []; sent.length = 0; status = 200; }
const T = await import("../src/app/lib/signal/wake-chat-tag.ts");
const { callRoomTag } = await import("../src/app/lib/signal/call-room-token.ts");
const N = "Tk9OQ0UtMTIzNA";

// ── 1. The tag ──────────────────────────────────────────────────────────────
ok(await T.wakeChatTag(N, "aaaa1111:bbbb2222") === "qe_BWPB6cTFZ9HriNnxw2w", "1a reference vector pair room");
ok(await T.wakeChatTag(N, "group-abc") === "bn8BCLY1k83gBFz0RTRSxQ", "1b reference vector group");
ok(await T.wakeChatTag(N, "aaaa1111:bbbb2222") !== await callRoomTag(N, "aaaa1111:bbbb2222"), "1c a chat tag is never the call tag of the same room");

// ── 2. The receiver rule ────────────────────────────────────────────────────
{
  const tag = (k) => T.wakeChatTag(N, k);
  ok(await T.wakeOnlyMuted(N, [await tag("p1")], ["p1"]) === true, "2a a wake-up for a muted chat is silent");
  ok(await T.wakeOnlyMuted(N, [await tag("g1"), await tag("p1")], ["p1", "g1"]) === true, "2b two muted chats in one wake-up: silent");
  ok(await T.wakeOnlyMuted(N, [await tag("g1"), await tag("x")], ["g1"]) === false, "2c muted plus not muted: the notice shows");
  ok(await T.wakeOnlyMuted(N, [], ["p1"]) === false && await T.wakeOnlyMuted(undefined, [await tag("p1")], ["p1"]) === false, "2d no tag or no nonce (an older sender): the notice shows");
  ok(await T.wakeOnlyMuted("AAAAAAAAAAAAAAAA", [await tag("p1")], ["p1"]) === false, "2e a tag under another nonce matches nothing");
  ok(await T.wakeOnlyMuted(N, [await tag("p1")], []) === false, "2f nothing muted: the notice shows");
  ok(T.mergeWakeChats(["a", "b", "c"], ["d", "e"]) === null, "2g more than four chats in one wake-up = unknown (untagged)");
  ok(T.mergeWakeChats(["a"], null) === null && JSON.stringify(T.mergeWakeChats(["a"], ["b", "a"])) === '["a","b"]', "2h merging: unknown wins, the rest is a union");
}

// ── 3. The sender ───────────────────────────────────────────────────────────
{
  reset();
  await wake("t3", "message", ["room-1"]);
  const m = sent.at(-1);
  ok(typeof m.nonce === "string" && m.nonce.length === 16 && m.tags?.length === 1 && m.tags[0] === await T.wakeChatTag(m.nonce, "room-1"),
    "3a a message wake-up carries a fresh nonce and its chat tag");
  ok(!sent.some((x) => JSON.stringify(x).includes("room-1")), "3b the chat key itself never leaves the device");
  reset();
  await wake("t3b", "calendar", ["room-1"]);
  await advanceTo(NOW + 21 * S);
  await wake("t3b", "message");
  ok(sent.every((x) => x.nonce === undefined && x.tags === undefined), "3c other kinds and untagged callers carry no chat fields");
}

// ── 4. The series ───────────────────────────────────────────────────────────
{
  reset();
  const T0 = NOW;
  await wake("t4", "message", ["muted-room"]);
  await advanceTo(T0 + 5 * S);
  const r = await wake("t4", "message", ["group-open"]);
  ok(r === "gedrosselt" && sent.length === 1, "4a inside 20 s the second wake-up does not go at once");
  await advanceTo(T0 + 21 * S);
  const second = sent[1];
  ok(sent.length === 2 && second.at === T0 + 20 * S && second.tags?.[0] === await T.wakeChatTag(second.nonce, "group-open"),
    "4b an occasion for another chat inside 20 s is held, not dropped — it knocks with its own tag when the rhythm opens");

  reset();
  const T1 = NOW;
  await wake("t4b", "message", ["room-a"]);
  await advanceTo(T1 + 5 * S);
  await wake("t4b", "message", ["room-a"]);
  await advanceTo(T1 + 60 * S);
  ok(sent.length === 1, "4c the same chat inside 20 s stays covered — dropped as before");

  reset();
  const T2 = NOW;
  await wake("t4c", "message", ["room-a"]);
  await advanceTo(T2 + 5 * S);
  await wake("t4c", "message", ["room-b"]);
  await advanceTo(T2 + 8 * S);
  await wake("t4c", "file", ["room-c"]);
  await advanceTo(T2 + 30 * S);
  const c = sent[1];
  const want = new Set(await Promise.all(["room-b", "room-c"].map((k) => T.wakeChatTag(c?.nonce ?? "", k))));
  ok(sent.length === 2 && c.tags?.length === 2 && c.tags.every((t) => want.has(t)), "4d two held chats knock once, naming both");

  reset();
  const T3 = NOW;
  await wake("t4d", "message");
  await advanceTo(T3 + 5 * S);
  await wake("t4d", "message", ["room-x"]);
  await advanceTo(T3 + 60 * S);
  ok(sent.length === 1, "4e after an untagged wake-up (its notice showed) nothing more is needed");

  // 3522am (P98): a text's wake-up does not cover a file for the same chat.
  reset();
  const T4 = NOW;
  await wake("t4f", "message", ["room-a"]);
  await advanceTo(T4 + 5 * S);
  await wake("t4f", "file", ["room-a"]);
  await advanceTo(T4 + 30 * S);
  ok(sent.length === 2 && sent[1].kind === "file" && sent[1].at === T4 + 20 * S,
    "4f a file for the same chat inside 20 s after a text is held and knocks as „file\" when the rhythm opens");

  reset();
  const T5 = NOW;
  await wake("t4g", "message", ["room-a"]);
  await advanceTo(T5 + 5 * S);
  await wake("t4g", "file", ["room-a"]);
  await advanceTo(T5 + 8 * S);
  await wake("t4g", "message", ["room-b"]);
  await advanceTo(T5 + 30 * S);
  ok(sent.length === 2 && sent[1].kind === "file", "4g a held file stays „file\" when a text is held after it");
}

// ── 5. The wires ────────────────────────────────────────────────────────────
{
  const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
  const fanout = read("src/app/lib/message-fanout.ts");
  // 4349: the chat signals (edit, delete one message, delete for both — `fanOutChatSignal`) wake for that same 1:1 chat.
  ok((fanout.match(/sendDeliveryWake\(waker, t, how, \{ chat: t\.roomId \}\)/g) ?? []).length === 3, "5a 1:1 text, file and the chat signals name the pair room");
  const app = read("src/app/App.tsx");
  ok((app.match(/sendDeliveryWake\(waker\(speaker\), t, how, \{ chat: data\.roomId \}\)/g) ?? []).length === 2, "5b group text and file name the group id");
  ok(/chats: opts\?\.chat \? \[opts\.chat\] : null/.test(read("src/app/lib/delivery-push.ts")), "5c delivery-push hands the chat to sendWakeup");
  ok(/sendMessageWakeup\(me\.deviceId, getSigningKey\(me\), peerDeviceId, me\.publicKeyJwk, \{ chats: \[kreis\?\.groupId \?\? roomId\] \}\)/.test(read("src/app/hooks/use-p2p-handlers.ts")),
    "5c the wake-up after a missing receipt names its chat too (group or pair room)");
  const server = read("signaling-server/server.js");
  ok(/function wakeChatTags\(body\)/.test(server) && /\{16\}\$\/\.test\(nonce\)/.test(server) && /\{22\}\$\/\.test\(t\)/.test(server), "5d the server checks nonce and tags");
  ok(/sendFcmWakeup\(token, wakeKind, isTest, .*, quiet, wakeChat\)/.test(server) && /data\.cn = chat\.cn; data\.ct = chat\.ct;/.test(server), "5e FCM gets cn/ct");
  ok(/sendApnsWake\(provider, token, \{ kind: wakeKind, test: isTest, quiet, chat: wakeChat[,\s}]/.test(server) && /cn: chat\.cn, ct: chat\.ct/.test(read("signaling-server/apns.js")), "5f APNs gets cn/ct");
  ok(/wakeChat \? \{ cn: wakeChat\.cn, ct: wakeChat\.ct \}/.test(server), "5g web push gets cn/ct");
  const fcm = read("desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandFcmService.kt");
  const muteAt = fcm.indexOf("MutedWakeLogic.onlyMuted(data[\"cn\"], data[\"ct\"]");
  ok(muteAt > 0 && /&& !mutedOnly\s*\n\s*&& !AppVisibility/.test(fcm), "5h Android: the FCM service decides before it posts");
  ok(fcm.indexOf("sendBroadcast", muteAt) > muteAt, "5i Android: the wake-up still goes on to the WebView (the message arrives)");
  ok(/"set_muted_chats" -> \{ MutedChatsStore\.save\(ctx, call\.str\("mutedJson"\)\)/.test(read("native/android/app/src/main/java/eu/aregoland/shell/NativeCommands.kt")), "5j Kotlin shell takes set_muted_chats");
  ok(/fun setMutedChats\(invoke: Invoke\)/.test(read("desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/AregolandNativePlugin.kt")), "5k Tauri plugin takes setMutedChats");
  const D = "desktop/tauri-plugin-aregolandnative/";
  ok(read(D + "build.rs").includes('"set_muted_chats"') && read(D + "src/lib.rs").includes("commands::set_muted_chats")
    && read(D + "permissions/default.toml").includes('"allow-set-muted-chats"') && read(D + "src/mobile.rs").includes('"setMutedChats"')
    && /fn set_muted_chats\(&self, _muted_json: String\)/.test(read(D + "src/desktop.rs")), "5l Rust plugin plumbing");
  ok(/isMutedOnly\(nonce: content\.userInfo\["cn"\]/.test(read("native/ios/AregolandNotifications/NotificationService.swift"))
    && read("native/ios/AregolandShell/IpcHandler.swift").includes('"plugin:aregolandnative|set_muted_chats"'), "5m iPhone: the extension decides, the app takes the command");
  const sw = read("src/sw.ts");
  ok(sw.includes('data.type === "SET_MUTED_CHATS"') && /if \(!typeOn \|\| mutedOnly\)/.test(sw), "5n service worker: stores the keys and shows only the silent neutral notice");
  const mirror = read("src/app/lib/muted-wake-mirror.ts");
  ok(/nativeSetMutedChats\(payload\)/.test(mirror) && /SET_MUTED_CHATS/.test(mirror) && /CHAT_MUTE_CHANGED_EVENT/.test(mirror), "5o the page mirrors the keys on start and on every mute change");
  ok(/dispatchEvent\(new Event\(CHAT_MUTE_CHANGED_EVENT\)\)/.test(read("src/app/lib/chat-mute.ts")), "5p muting a chat announces it");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall muted-wake checks passed");
process.exit(0);
