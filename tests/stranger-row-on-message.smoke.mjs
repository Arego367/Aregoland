// 2943bx — the „Unbekannt" row of a non-contact comes with his first REAL
// message, not with the id handshake (a group co-member's pair room opens on
// every start, see id-handshake-known-contact K5).
//
// HOLDS:
//   M1  adult (unknown policy „allow"): a message from a non-contact creates
//       his „Unbekannt" row in the people list
//   M2  a child under 12: the message goes to the guardians
//       (routeStrangerForChildLock) and NO row appears
//   M3  unknown policy „block": no row
//   M4  2943cc: the row carries the name his handshake brought (or a known
//       one) — never the „Unbekannt" placeholder frozen in; without any name
//       it stays empty and the list resolves it
//
// DRIVEN: the real `manager.onMessage` handler is cut out of
// use-p2p-handlers.ts and run with the stores it needs; everything after the
// row (history, notifications) is stubbed.
//
// Runs as:  npx tsx tests/stranger-row-on-message.smoke.mjs

import { cut, drive } from "./harness/source-reader.mjs";

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const ME = "aa11bb22cc33";
const B = "dd44ee55ff66";
const ROOM = [ME, B].sort().join(":");

const handler = cut("src/app/hooks/use-p2p-handlers.ts", { callArg: "manager.onMessage" });
ok(!!handler.node, "stage: onMessage handler is cut out");

function run({ policy, screened, handshakeName = "Prüf-B" }) {
  let chats = [];
  const routed = [];
  const scope = {
    loadIdentity: () => ({ deviceId: ME }),
    ownIdentityForRoom: () => ({ deviceId: ME }),
    // 3301 (H4c): every room here is the page's — no identity conversation.
    identityChatRowFor: () => null,
    findIdentityContact: () => null,
    resolveCanonicalRoomId: (r) => r,
    loadPersistedChats: () => chats,
    savePersistedChat: (c) => { chats = [...chats.filter((x) => x.id !== c.id), c]; return true; },
    getPeerIdFromRoomId: (room, me) => room.split(":").find((p) => p !== me),
    routeStrangerForChildLock: (a) => { routed.push(a.senderId); return screened; },
    resolveShareableSenderName: () => "Unbekannt",
    resolveKnownShareableName: () => null,
    coMemberHandshakeNames: new Map(handshakeName ? [[B, handshakeName]] : []),
    loadUnknownPolicy: () => policy,
    clockStamp: () => "12:00",
    neverFiled: (why) => ({ filed: "never", why }),
    console: { log() {}, warn() {}, error() {} },
  };
  const onMessage = drive(handler.text, scope).value;
  return Promise.resolve()
    .then(() => onMessage(ROOM, { type: "text", text: "Hallo", senderMsgId: "m1" }))
    .catch(() => { /* the stubbed tail may throw; the row is made before it */ })
    .then(() => ({ chats, routed }));
}

{
  const { chats, routed } = await run({ policy: "allow", screened: false });
  const row = chats.find((c) => c.id === B);
  ok(!!row, "M1 adult: the first real message creates the „Unbekannt“ row");
  ok(row?.roomId === ROOM && row?.isGroup === false, "M1 … a 1:1 row in the pair room");
  ok(routed.includes(B), "M1 … the child gate was asked (and said no)");
}
{
  const { chats, routed } = await run({ policy: "allow", screened: true });
  ok(routed.includes(B), "M2 child under 12: the message goes to the guardians");
  ok(!chats.some((c) => c.id === B), "M2 … and no row appears at the child");
}
{
  const { chats } = await run({ policy: "block", screened: false });
  ok(!chats.some((c) => c.id === B), "M3 policy „block“: no row");
}
{
  const { chats } = await run({ policy: "allow", screened: false });
  ok(chats.find((c) => c.id === B)?.name === "Prüf-B", "M4 the row carries the name from his handshake (2943cc)");
}
{
  const { chats } = await run({ policy: "allow", screened: false, handshakeName: null });
  ok(chats.find((c) => c.id === B)?.name === "", "M4 … without any name it stays empty, never „Unbekannt“ frozen in");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
