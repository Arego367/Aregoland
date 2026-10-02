// Smoke test for picking a video in the group chat and in Momente (2067).
//
// Two causes, measured on main 22483c1f:
//   • The chat attach input offered no `video/*` in `accept` — the system
//     picker therefore never showed a video to pick.
//   • The Android picker can hand a medium over with `File.type === ""`. Read
//     by `file.type` alone, the Momente sheet sent such a video into the photo
//     branch (it failed there as „Foto"), and the chat sent it as a bare file
//     without a player.
//
// Checked (no browser):
//   • pickedFileMime / withPickedFileMime resolve the MIME from the extension
//     when it is empty, and keep a MIME that is set
//   • every pick site (1:1 chat, Momente, Haus room chat) is driven with an
//     empty-MIME video and must hand on the resolved MIME (2373c), and the
//     chat input accepts video
//
// The system picker itself only the device can show.
//
// Runs as:  npx tsx tests/picked-file-type.smoke.mjs

import assert from "node:assert";
import { code, cut, drive, spy, settle, importsFor } from "./harness/source-reader.mjs";
import { pickedFileMime, withPickedFileMime } from "../src/app/lib/picked-file-type.ts";

// Extension fallback — the Android-shaped case.
assert.strictEqual(pickedFileMime({ type: "", name: "VID_20260924.mp4" }), "video/mp4");
assert.strictEqual(pickedFileMime({ type: "", name: "clip.MOV" }), "video/quicktime");
assert.strictEqual(pickedFileMime({ type: "", name: "clip.3gp" }), "video/3gpp");
assert.strictEqual(pickedFileMime({ type: "", name: "IMG_1.jpg" }), "image/jpeg");
assert.strictEqual(pickedFileMime({ type: "", name: "notes" }), "");
// A MIME that is set wins over the name.
assert.strictEqual(pickedFileMime({ type: "video/webm", name: "x.mp4" }), "video/webm");

// The rewrapped file carries the MIME — that is what readAsDataURL reads.
const bare = new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], "VID_1.mp4");
assert.strictEqual(bare.type, "");
const typed = withPickedFileMime(bare);
assert.strictEqual(typed.type, "video/mp4");
assert.strictEqual(typed.name, "VID_1.mp4");
assert.strictEqual(typed.size, bare.size);
assert.deepStrictEqual(new Uint8Array(await typed.arrayBuffer()), new Uint8Array(await bare.arrayBuffer()));
// Nothing to resolve → the same object back.
const plain = new File(["x"], "a.png", { type: "image/png" });
assert.strictEqual(withPickedFileMime(plain), plain);

// Wiring (2373c): each pick site is cut out of its component and DRIVEN with a
// picked video whose MIME is empty. What reaches the next step (the P2P send,
// the video/photo branch, the Haus send and its large-file confirmation) must
// carry the resolved MIME. A pick site that drops withPickedFileMime — commented
// out, behind `if (false)`, its result ignored, or shadowed locally — hands on
// the bare file and goes red here. Each drive first proves its path ran.
const CHAT = "src/app/components/ChatScreen.tsx";
const KREIS = "src/app/components/KreisScreen.tsx";
const SPACES = "src/app/components/SpacesScreen.tsx";
const bareVideo = () => new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], "VID_2.mp4");
const pickEvent = (f) => ({ target: { files: [f], value: "x" } });

// The chat offers video at all (comments removed, so a commented-out input does not count).
const chat = code(CHAT);
const attachInput = chat.match(/<input ref=\{fileInputRef\}[^>]*>/)?.[0] ?? "";
assert.ok(attachInput, "chat attach input not found");
assert.match(attachInput, /accept="[^"]*video\/\*/, "chat attach input does not accept video");

{ // 1:1 chat — handleFileSelect → sendP2PFile(file, name, mime, …)
  const fn = cut(CHAT, "handleFileSelect");
  assert.ok(fn.node, "chat handleFileSelect not found");
  const log = [];
  const sent = [];
  const scope = {
    ...(await importsFor(CHAT, ["withPickedFileMime"])),
    externalizeMedia: async (m) => m,
    appendOwnMessage: spy("appendOwnMessage", () => {}, log),
    onLastMessageRef: { current: null },
    sendP2PFile: async (file, name, mime) => { sent.push({ file, name, mime }); return true; },
    setMessages: () => {},
  };
  await drive(fn.text, scope, { log, name: CHAT }).value(pickEvent(bareVideo()));
  await settle();
  assert.strictEqual(sent.length, 1, "chat handleFileSelect did not reach sendP2PFile (drive did not run the path)");
  assert.strictEqual(sent[0].mime, "video/mp4", "chat file select does not resolve the MIME");
  assert.strictEqual(sent[0].file.type, "video/mp4", "chat file select sends the unresolved file");
  const own = log.find((e) => e.name === "appendOwnMessage" && e.call)?.args[0];
  assert.strictEqual(own?.fileMime, "video/mp4", "chat stores the own message with the unresolved MIME");
}

{ // Momente — pickMedia: a video goes to the video branch, not into the photo compressor
  const fn = cut(KREIS, "pickMedia");
  assert.ok(fn.node, "moment pickMedia not found");
  const log = [];
  class FakeReader {
    readAsDataURL(f) { this.result = `data:${f.type};base64,AA`; queueMicrotask(() => this.onload?.()); }
  }
  const scope = {
    ...(await importsFor(KREIS, ["withPickedFileMime", "MOMENT_VIDEO_MAX_BYTES"])),
    FileReader: FakeReader,
    setMediaError: () => {}, setBusy: () => {}, setPhoto: () => {},
    setVideo: spy("setVideo", () => {}, log),
    compressPhotoToDataUrl: spy("compressPhotoToDataUrl", async () => "data:image/jpeg;base64,AA", log),
    t: (k) => k,
  };
  await drive(fn.text, scope, { log, name: KREIS }).value(bareVideo());
  await settle();
  const video = log.filter((e) => e.name === "setVideo" && e.call);
  const photo = log.filter((e) => e.name === "compressPhotoToDataUrl" && e.call);
  assert.ok(video.length + photo.length > 0, "moment pickMedia reached neither branch (drive did not run the path)");
  assert.strictEqual(photo.length, 0, "moment pickMedia does not resolve the MIME — a video fell into the photo branch");
  assert.strictEqual(video[0]?.args[0], "data:video/mp4;base64,AA", "moment pickMedia reads the video without its resolved MIME");
}

{ // Haus room chat (2067j) — resolved before the image/file decision AND before
  // the large-file confirmation, so both carry the resolved file.
  const fn = cut(SPACES, "handleFileSelect");
  assert.ok(fn.node, "Haus chat handleFileSelect not found");
  const log = [];
  const scope = {
    ...(await importsFor(SPACES, ["withPickedFileMime"])),
    setShowLargeFileWarning: spy("setShowLargeFileWarning", () => {}, log),
    handleSendFile: spy("handleSendFile", () => {}, log),
  };
  const run = drive(fn.text, scope, { log, name: SPACES }).value;
  run(pickEvent(bareVideo()));
  const send = log.find((e) => e.name === "handleSendFile" && e.call);
  assert.ok(send, "Haus chat handleFileSelect did not reach handleSendFile (drive did not run the path)");
  assert.strictEqual(send.args[0].type, "video/mp4", "Haus chat file select does not resolve the MIME");
  log.length = 0;
  run(pickEvent(new File([new Uint8Array(50 * 1024 * 1024 + 1)], "VID_big.mp4")));
  const warn = log.find((e) => e.name === "setShowLargeFileWarning" && e.call);
  assert.ok(warn, "Haus chat did not take the large-file branch for a file over 50 MB");
  assert.strictEqual(warn.args[0].type, "video/mp4", "Haus chat resolves the MIME after the large-file branch");
}

console.log("picked-file-type: ok");
