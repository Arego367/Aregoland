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
//   • both pick sites run through withPickedFileMime, and the chat input
//     accepts video
//
// The system picker itself only the device can show.
//
// Runs as:  npx tsx tests/picked-file-type.smoke.mjs

import assert from "node:assert";
import { readFileSync } from "node:fs";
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

// Wiring: both pick sites resolve the MIME, and the chat offers video at all.
const chat = readFileSync(new URL("../src/app/components/ChatScreen.tsx", import.meta.url), "utf8");
const attachInput = chat.match(/<input ref=\{fileInputRef\}[^>]*>/)?.[0] ?? "";
assert.ok(attachInput, "chat attach input not found");
assert.match(attachInput, /accept="[^"]*video\/\*/, "chat attach input does not accept video");
const chatSelect = chat.slice(chat.indexOf("const handleFileSelect"), chat.indexOf("const handleFileSelect") + 800);
assert.match(chatSelect, /withPickedFileMime\(/, "chat file select does not resolve the MIME");

const kreis = readFileSync(new URL("../src/app/components/KreisScreen.tsx", import.meta.url), "utf8");
const pick = kreis.slice(kreis.indexOf("const pickMedia"), kreis.indexOf("const pickMedia") + 800);
assert.match(pick, /withPickedFileMime\(/, "moment pickMedia does not resolve the MIME");

// Haus room chat (2067j): the same pick, the same resolve — before the
// image/file decision, so the large-file confirmation gets the resolved file too.
const spaces = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
const spacesSelect = spaces.slice(spaces.indexOf("const handleFileSelect"), spaces.indexOf("const confirmLargeFile"));
assert.match(spacesSelect, /const file = withPickedFileMime\(/, "Haus chat file select does not resolve the MIME");
assert.ok(spacesSelect.indexOf("withPickedFileMime(") < spacesSelect.indexOf("setShowLargeFileWarning(file)"), "Haus chat resolves the MIME after the large-file branch");

console.log("picked-file-type: ok");
