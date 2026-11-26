// Smoke test: audio as the third medium of a moment (5195, card 11.8/11.9).
//
// Emma picked a voice file and got „Das Video ließ sich nicht lesen": the
// picker took it for a video. Checked (no browser): `pickMedia` is cut out of
// KreisScreen and DRIVEN —
//   • an audio file (MIME set) is stripped of its metadata, read and set as audio
//   • an audio file with an empty MIME (Android picker) is known by its
//     extension (.m4a, .opus, .mp3) and set as audio, never as video or photo
//   • a PDF, a ZIP, a file without type or extension gets the honest sentence
//     („passt nicht in einen Moment"), nothing is read, no photo is drawn
//   • an audio that cannot be read says so for the AUDIO, not for a video
//   • photo and video still go their ways (counter-probe)
//   • `momentPickKind` names photo, video, audio and nothing else
//   • the wire: `moments.ts` carries `audio` through every medium site, the
//     head says `audio` (`p2p-manager.ts`), a small version is never made for it
//
// Runs as:  npx tsx tests/moment-audio-pick.smoke.mjs

import assert from "node:assert";
import { readFileSync } from "node:fs";
import { cut, drive, spy, settle, importsFor } from "./harness/source-reader.mjs";
import { momentPickKind, pickedFileMime } from "../src/app/lib/picked-file-type.ts";

const KREIS = "src/app/components/KreisScreen.tsx";
const fn = cut(KREIS, "pickMedia");
assert.ok(fn.node, "moment pickMedia not found");

async function pick(file, { readFails = false } = {}) {
  const log = [];
  let reads = 0;
  let stripped = 0;
  class FakeReader {
    readAsDataURL(f) {
      reads++;
      if (readFails) { this.error = new Error("nope"); queueMicrotask(() => this.onerror?.()); return; }
      this.result = `data:${f.type};base64,AA`;
      queueMicrotask(() => this.onload?.());
    }
  }
  const scope = {
    ...(await importsFor(KREIS, ["withPickedFileMime", "momentPickKind"])),
    FileReader: FakeReader,
    stripMediaMetadata: async (f) => { stripped++; return f; },
    readPhotoCaptureInfo: async () => null,
    setBusy: () => {}, setCaptured: () => {},
    setPhoto: spy("setPhoto", () => {}, log),
    setMediaError: spy("setMediaError", () => {}, log),
    setVideo: spy("setVideo", () => {}, log),
    setAudio: spy("setAudio", () => {}, log),
    compressPhotoToDataUrl: spy("compressPhotoToDataUrl", async () => "data:image/jpeg;base64,AA", log),
    t: (k) => k,
  };
  await drive(fn.text, scope, { log, name: KREIS }).value(file);
  await settle();
  const calls = (name) => log.filter((e) => e.name === name && e.call).map((e) => e.args[0]);
  return {
    reads, stripped,
    errors: calls("setMediaError").filter((v) => v !== null),
    audio: calls("setAudio").filter((v) => v !== undefined),
    video: calls("setVideo").filter((v) => v !== undefined),
    photo: calls("compressPhotoToDataUrl"),
  };
}

{ // An audio file with its MIME → stripped, read, set as audio.
  const r = await pick(new File([new Uint8Array(64)], "Sprachnachricht.m4a", { type: "audio/mp4" }));
  assert.deepStrictEqual(r.errors, [], "an audio file is refused");
  assert.strictEqual(r.stripped, 1, "an audio file is not stripped of its metadata");
  assert.deepStrictEqual(r.audio, ["data:audio/mp4;base64,AA"], "an audio file is not set as audio");
  assert.deepStrictEqual(r.video, [], "an audio file was set as video");
  assert.strictEqual(r.photo.length, 0, "an audio file fell into the photo branch");
}

for (const [name, mime] of [["PTT-20261121.opus", "audio/ogg"], ["Aufnahme.m4a", "audio/mp4"], ["lied.MP3", "audio/mpeg"]]) {
  // Emma's case: the Android picker hands the voice file over without a MIME.
  const r = await pick(new File([new Uint8Array(64)], name));
  assert.deepStrictEqual(r.errors, [], `${name} without MIME is refused`);
  assert.deepStrictEqual(r.audio, [`data:${mime};base64,AA`], `${name} without MIME is not set as audio`);
  assert.deepStrictEqual(r.video, [], `${name} without MIME was taken for a video`);
}

for (const file of [
  new File([new Uint8Array(8)], "Rechnung.pdf", { type: "application/pdf" }),
  new File([new Uint8Array(8)], "fotos.zip"),
  new File([new Uint8Array(8)], "ohne-endung"),
  new File([new Uint8Array(8)], "brief.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
]) {
  const r = await pick(file);
  assert.deepStrictEqual(r.errors, ["kreis.momentFileNotFit"], `${file.name}: not the honest sentence`);
  assert.strictEqual(r.reads + r.photo.length, 0, `${file.name}: was read anyway`);
}

{ // An audio that cannot be read says so for the audio.
  const r = await pick(new File([new Uint8Array(8)], "kaputt.mp3", { type: "audio/mpeg" }), { readFails: true });
  assert.deepStrictEqual(r.errors, ["kreis.momentAudioFailed"], "an unreadable audio is named as a video or photo");
}

{ // Counter-probe: photo and video keep their ways.
  const v = await pick(new File([new Uint8Array(8)], "VID.mp4"));
  assert.deepStrictEqual(v.video, ["data:video/mp4;base64,AA"], "a video is no longer a video");
  assert.deepStrictEqual(v.audio, [], "a video was set as audio");
  const p = await pick(new File([new Uint8Array(8)], "IMG.jpg", { type: "image/jpeg" }));
  assert.strictEqual(p.photo.length, 1, "a photo is no longer drawn");
  assert.deepStrictEqual(p.errors, [], "a photo is refused");
}

assert.strictEqual(momentPickKind("image/heic"), "photo");
assert.strictEqual(momentPickKind("video/quicktime"), "video");
assert.strictEqual(momentPickKind("audio/ogg"), "audio");
assert.strictEqual(momentPickKind("application/pdf"), null);
assert.strictEqual(momentPickKind(""), null);
assert.strictEqual(pickedFileMime({ name: "a.webm", type: "" }), "video/webm", ".webm stays a video");
assert.strictEqual(pickedFileMime({ name: "a.wav", type: "" }), "audio/wav");

// The wire and the store carry the audio (source probes).
const moments = readFileSync("src/app/lib/moments.ts", "utf8");
assert.ok(/audio\?: string;/.test(moments), "Moment has no audio field");
assert.ok(/if \(kind === "audio"\) return null;/.test(moments), "a small version is made for an audio");
assert.ok(!/moment\.photo \?\? moment\.video(?! \?\? moment\.audio)/.test(moments), "a medium site in moments.ts forgets the audio");
const p2p = readFileSync("src/app/lib/p2p-manager.ts", "utf8");
assert.ok(/moment\.photo \? 'photo' : moment\.video \? 'video' : moment\.audio \? 'audio'/.test(p2p), "the moment head does not name an audio");
// 4931i: the medium's field is the core's (`momentrx` `postField`); the original is filed under it.
assert.ok(/momentRx<'photo' \| 'video' \| 'audio'>\('postField', \{ small: !!buf\.small, kind: buf\.mediaKind \}\)/.test(p2p) && /\{ \.\.\.buf\.moment, \[field\]: media \}/.test(p2p), "the received chunks of an audio are not filed as audio");
{
  const { CoreCard, queryCard } = await import("../src/app/lib/core/app-core.ts");
  assert.strictEqual(queryCard(CoreCard.App, { momentrx: { q: "postField", a: JSON.stringify({ small: false, kind: "audio" }) } }), "audio", "the received chunks of an audio are not filed as audio");
}

console.log("moment-audio-pick: ok");
