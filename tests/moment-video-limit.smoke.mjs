// Smoke test for the 3 MB limit on moment videos (2833).
//
// Card 11.9: „hard limit 3 MB … Refusals in `mediaError`: too large →
// `kreis.videoTooBig`". Measured at 2814: nothing compared the size, a video
// of any size was read into a data URL and accepted in the share sheet.
//
// Checked (no browser): `pickMedia` is cut out of KreisScreen and DRIVEN —
//   • a video one byte over 3 MB sets `kreis.videoTooBig`, is never read,
//     never set, and does not fall into the photo branch
//   • a video of exactly 3 MB is still read and set (the limit is inclusive)
//   • an empty-MIME video over the limit (Android picker) is refused as well
//
// Runs as:  npx tsx tests/moment-video-limit.smoke.mjs

import assert from "node:assert";
import { cut, drive, spy, settle, importsFor } from "./harness/source-reader.mjs";
import { MOMENT_VIDEO_MAX_BYTES } from "../src/app/lib/moment-media.ts";

assert.strictEqual(MOMENT_VIDEO_MAX_BYTES, 3 * 1024 * 1024, "moment video limit is not 3 MB");

const KREIS = "src/app/components/KreisScreen.tsx";
const fn = cut(KREIS, "pickMedia");
assert.ok(fn.node, "moment pickMedia not found");

async function pick(file) {
  const log = [];
  let reads = 0;
  class FakeReader {
    readAsDataURL(f) { reads++; this.result = `data:${f.type};base64,AA`; queueMicrotask(() => this.onload?.()); }
  }
  const scope = {
    ...(await importsFor(KREIS, ["withPickedFileMime", "MOMENT_VIDEO_MAX_BYTES"])),
    FileReader: FakeReader,
    setBusy: () => {}, setPhoto: () => {},
    setMediaError: spy("setMediaError", () => {}, log),
    setVideo: spy("setVideo", () => {}, log),
    compressPhotoToDataUrl: spy("compressPhotoToDataUrl", async () => "data:image/jpeg;base64,AA", log),
    t: (k) => k,
  };
  await drive(fn.text, scope, { log, name: KREIS }).value(file);
  await settle();
  const calls = (name) => log.filter((e) => e.name === name && e.call).map((e) => e.args[0]);
  return { reads, errors: calls("setMediaError").filter((v) => v !== null), video: calls("setVideo"), photo: calls("compressPhotoToDataUrl") };
}

{ // One byte over the limit → refused, not read.
  const r = await pick(new File([new Uint8Array(MOMENT_VIDEO_MAX_BYTES + 1)], "big.mp4", { type: "video/mp4" }));
  assert.deepStrictEqual(r.errors, ["kreis.videoTooBig"], "a video over 3 MB is not refused with kreis.videoTooBig");
  assert.strictEqual(r.reads, 0, "a video over 3 MB is still read before it is refused");
  assert.strictEqual(r.video.length, 0, "a video over 3 MB is still set in the sheet");
  assert.strictEqual(r.photo.length, 0, "a video over 3 MB fell into the photo branch");
}

{ // Exactly at the limit → accepted.
  const r = await pick(new File([new Uint8Array(MOMENT_VIDEO_MAX_BYTES)], "ok.mp4", { type: "video/mp4" }));
  assert.deepStrictEqual(r.errors, [], "a video of exactly 3 MB is refused");
  assert.strictEqual(r.reads, 1, "a video of exactly 3 MB is not read (drive did not run the path)");
  assert.deepStrictEqual(r.video, ["data:video/mp4;base64,AA"], "a video of exactly 3 MB is not set");
}

{ // Empty MIME (Android picker), over the limit → refused the same way.
  const r = await pick(new File([new Uint8Array(MOMENT_VIDEO_MAX_BYTES + 1)], "VID_big.mp4"));
  assert.deepStrictEqual(r.errors, ["kreis.videoTooBig"], "an empty-MIME video over 3 MB is not refused");
  assert.strictEqual(r.reads + r.video.length + r.photo.length, 0, "an empty-MIME video over 3 MB is still processed");
}

console.log("moment-video-limit: ok");
