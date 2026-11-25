// Smoke test: moment videos have NO size limit (1490l).
//
// Card 11.9: the 3 MB limit from 2833 is gone on Aras' word — a video of any
// size is read and set in the share sheet, and the receiving door checks the
// medium's form only.
//
// Checked (no browser): `pickMedia` is cut out of KreisScreen and DRIVEN —
//   • a video far over the old 3 MB is read and set, no refusal
//   • an empty-MIME video over the old limit (Android picker) is read as video
//   • the receiving door (`moments.ts`) carries no media size limit (source)
//
// Runs as:  npx tsx tests/moment-video-limit.smoke.mjs

import assert from "node:assert";
import { readFileSync } from "node:fs";
import { cut, drive, spy, settle, importsFor } from "./harness/source-reader.mjs";

const KREIS = "src/app/components/KreisScreen.tsx";
const fn = cut(KREIS, "pickMedia");
assert.ok(fn.node, "moment pickMedia not found");
assert.ok(!/videoTooBig|MOMENT_VIDEO_MAX_BYTES/.test(readFileSync(KREIS, "utf8")), "a moment video limit is back in KreisScreen");
assert.ok(!/MOMENT_MEDIA_MAX_CHARS|MOMENT_VIDEO_MAX_BYTES/.test(readFileSync("src/app/lib/moments.ts", "utf8")), "a moment media limit is back at the receiving door");

const BIG = 20 * 1024 * 1024;

async function pick(file) {
  const log = [];
  let reads = 0;
  class FakeReader {
    readAsDataURL(f) { reads++; this.result = `data:${f.type};base64,AA`; queueMicrotask(() => this.onload?.()); }
  }
  const scope = {
    ...(await importsFor(KREIS, ["withPickedFileMime", "momentPickKind"])),
    FileReader: FakeReader,
    // 3405: metadata stripping is its own test (media-metadata); here the file passes through unchanged.
    stripMediaMetadata: async (f) => f,
    setBusy: () => {}, setPhoto: () => {}, setAudio: () => {},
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

{ // Far over the old 3 MB → read and set.
  const r = await pick(new File([new Uint8Array(BIG)], "big.mp4", { type: "video/mp4" }));
  assert.deepStrictEqual(r.errors, [], "a large video is refused");
  assert.strictEqual(r.reads, 1, "a large video is not read");
  assert.deepStrictEqual(r.video, ["data:video/mp4;base64,AA"], "a large video is not set");
  assert.strictEqual(r.photo.length, 0, "a large video fell into the photo branch");
}

{ // Empty MIME (Android picker), large → read as video.
  const r = await pick(new File([new Uint8Array(BIG)], "VID_big.mp4"));
  assert.deepStrictEqual(r.errors, [], "an empty-MIME large video is refused");
  assert.strictEqual(r.video.length, 1, "an empty-MIME large video is not set as video");
}

console.log("moment-video-limit: ok");
