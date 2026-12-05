// Aufgabe 3522 (card 0.1.111) — a file on its way shows in the chat.
//
// From the file's head until the finished message stands in the chat, the
// chat shows one bubble per file, in the order the heads came, with how much
// has arrived. 20 s without a piece say „Angehalten bei …"; a new piece brings
// „Wird übertragen" back; the bubble never vanishes on its own — only when the
// file was handed to the chat (or refused for good).
//
// Gegenproben (rot ohne den Fix):
//   • The stall, progress and kind rules are the core's (card App part
//     `incoming`, 4933d/5595b) — their counter-tests are the core mutants
//     tests/mutants/core/tests/vectors_incoming_transfers.rs.patch and
//     tests/mutants/core/tests/attack_incoming_transfers.rs.patch
//     (exactly 20 s not yet stopped; a piece running the count back).
//   • In incoming-transfers.ts `startTransfer` without the `same` lookup →
//     „the same file from a second device is one bubble" goes red.
//
// Lauf:  npx tsx tests/incoming-transfers.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const T = await import("../src/app/lib/incoming-transfers.ts");
const { transferLabel } = T;

const t = (k, o = {}) => `${k}|${Object.entries(o).map(([a, b]) => `${a}=${b}`).join(",")}`;
const MB = 1024 * 1024;
const head = (over = {}) => ({
  chatRoomId: "room-1", msgId: "m1", lineKey: "line-a|m1", kind: "image", fileName: "IMG_1.jpg",
  senderName: "Karin", size: 5 * MB, totalChunks: 100, ...over,
});

let now = 1_000_000;
T.resetTransfersForTest();
let heard = 0;
T.subscribeTransfers(() => heard++);
T.startTransfer(head(), now);
ok("the head shows at once", T.transfersFor("room-1").length === 1 && heard === 1);
ok("only in its own chat", T.transfersFor("room-2").length === 0);

T.progressTransfer("line-a|m1", 42, now + 1000);
const one = T.transfersFor("room-1")[0];
ok("42 of 100 pieces → 42 %", T.transferPercent(one) === 42);
ok("bytes follow the pieces", T.transferredBytes(one) === Math.round(5 * MB * 0.42));
ok("running label is the Momente text", transferLabel(t, one, now + 2000).startsWith("kreis.momentMediaTransferring|"));

ok("19 s without a piece still runs", !T.isTransferStalled(one, now + 1000 + 19_000));
ok("20 s without a piece: Angehalten", T.isTransferStalled(one, now + 1000 + 20_000)
  && transferLabel(t, one, now + 1000 + 20_000).startsWith("chat.transit.stalled|"));
T.progressTransfer("line-a|m1", 43, now + 30_000);
ok("a new piece brings it back", !T.isTransferStalled(T.transfersFor("room-1")[0], now + 30_500));
ok("progress never runs backwards", (T.progressTransfer("line-a|m1", 10, now + 31_000), T.transfersFor("room-1")[0].received === 43));
ok("it does not vanish on its own", T.transfersFor("room-1").length === 1);

// Several files: one bubble each, in head order.
T.startTransfer(head({ msgId: "m2", lineKey: "line-a|m2" }), now + 40_000);
T.startTransfer(head({ msgId: "m3", lineKey: "line-a|m3", kind: "file", fileName: "a.pdf" }), now + 41_000);
ok("three files, three bubbles in head order", T.transfersFor("room-1").map((x) => x.msgId).join() === "m1,m2,m3");

// A resend of the same file (resume): the bubble stays where it was.
T.startTransfer(head(), now + 50_000);
ok("a resend keeps its place and its progress", T.transfersFor("room-1").map((x) => x.msgId).join() === "m1,m2,m3"
  && T.transfersFor("room-1")[0].received === 43);
// The same file from another device of the sender: still one bubble.
T.startTransfer(head({ lineKey: "line-b|m1" }), now + 51_000);
ok("the same file from a second device is one bubble", T.transfersFor("room-1").filter((x) => x.msgId === "m1").length === 1);

T.endTransfer("line-b|m1");
ok("handed to the chat: its bubble goes", T.transfersFor("room-1").map((x) => x.msgId).join() === "m2,m3");

// Without a size (older sender): the percent form.
T.startTransfer(head({ msgId: "m4", lineKey: "line-a|m4", size: null, totalChunks: 4 }), now);
T.progressTransfer("line-a|m4", 1, now);
const m4 = T.transfersFor("room-1").find((x) => x.msgId === "m4");
ok("no size: percent form", transferLabel(t, m4, now) === "kreis.momentMediaTransferringPercent|percent=25");
ok("no size, stopped: percent form", transferLabel(t, m4, now + 20_000) === "chat.transit.stalledPercent|percent=25");

// Kinds as the finished message will show.
ok("jpeg is a picture", T.transferKind("image/jpeg", "x.jpg") === "image");
ok("voice.webm is a voice message", T.transferKind("audio/webm", "voice.webm") === "voice" && T.transferKind("", "voice.webm") === "voice");
ok("mp4 is a video", T.transferKind("video/mp4", "a.mp4") === "video");
ok("pdf is a file", T.transferKind("application/pdf", "a.pdf") === "file");

T.resetTransfersForTest();
if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks green");
