// Smoke 3495 — what I say in a group does not go to my own other devices.
//
// Aras wrote in a group on the Windows app; his phone showed „Neue Nachricht"
// for his own message, and the tap opened the Menschen tile. His member entry
// in the group was the phone, and the content fan-out only left out the
// SENDING device — so the PC sent the message to the phone and woke it.
//
// Checked:
//   1. `buildGroupContentRecipients` (message, file) leaves out my member entry
//      when it is another device of my account, and keeps everyone else.
//   2. `buildGroupRecipients` (group events) is unchanged — my other device stays
//      a recipient there; only what I SAY travels by the own-device mirror.
//   3. The send paths of text and file in App.tsx use the content recipients.
//   4. The group receive files a message from my own device as mine, before the
//      unread mark and the notice.
//
// CROSS-CHECKED: with the `isOwnContactPeer` filter taken out of
// `buildGroupContentRecipients`, 1 goes red.
//
// Run: npx tsx tests/group-own-device-recipients.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const { buildGroupRecipients, buildGroupContentRecipients } = await import("../src/app/lib/app-helpers.ts");
const { ROSTER_KEY } = await import("../src/app/lib/account-devices.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const PC = "AC-1111-1111-1111-1111-1111-1111";
const PHONE = "AC-2222-2222-2222-2222-2222-2222";
const BEN = "AC-3333-3333-3333-3333-3333-3333";
const roster = {
  [PC]: { deviceId: PC, publicKeyJwk: {}, isMain: false, updatedAt: "2026-10-21T00:00:00.000Z" },
  [PHONE]: { deviceId: PHONE, publicKeyJwk: {}, isMain: true, updatedAt: "2026-10-21T00:00:00.000Z" },
};
localStorage.setItem(ROSTER_KEY, JSON.stringify(roster));
const members = [
  { deviceId: PHONE, displayName: "Aras", role: "owner" },
  { deviceId: BEN, displayName: "Ben", role: "member" },
];

// 1
const content = buildGroupContentRecipients(PC, members).map((r) => r.deviceId);
ok(content.length === 1 && content[0] === BEN, `1 content recipients from the PC are only Ben, got ${JSON.stringify(content)}`);
const fromPhone = buildGroupContentRecipients(PHONE, members).map((r) => r.deviceId);
ok(fromPhone.length === 1 && fromPhone[0] === BEN, `1 content recipients from the phone are only Ben, got ${JSON.stringify(fromPhone)}`);

// 2
const events = buildGroupRecipients(PC, members).map((r) => r.deviceId).sort();
ok(events.length === 2 && events.includes(PHONE) && events.includes(BEN), `2 event recipients keep my phone, got ${JSON.stringify(events)}`);

// 3
const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
const contentCalls = app.match(/buildGroupContentRecipients\(speaker\.deviceId, members\)/g) ?? [];
ok(contentCalls.length === 2, `3 text and file send through the content recipients, found ${contentCalls.length}`);
ok(!/buildGroupRecipients\(speaker\.deviceId, members\)/.test(app), "3 no send path of text or file keeps my own devices");

// 4
const handlers = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
ok(/const fromOwnDevice = [^;]*isOwnContactPeer\(msg\.senderDeviceId\)/.test(handlers), "4 group receive asks whether the sender is my own device");
ok(/sender: fromOwnDevice \? 'me' : 'them'/.test(handlers), "4 a message from my own device is filed as mine");
const ownBranch = handlers.indexOf("if (fromOwnDevice) {");
const unread = handlers.indexOf("incrementChatUnread(groupRoomId);");
ok(ownBranch > 0 && unread > ownBranch && unread - ownBranch < 400, "4 my own message returns before the unread mark and the notice");

console.log(`group-own-device-recipients.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
