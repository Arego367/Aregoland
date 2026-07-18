// Smoke-Test für die Spiegelbild-Klassifizierung (src/app/lib/media-preview.ts,
// Aufgabe 851 Stufe 2). Nur die reine Logik ohne Browser:
//   • previewKindForMime: image/* → image, video/* → video, sonst null.
//   • shouldMakePreview: nur Foto/Video UND nur ab Mindestgröße.
// (Die eigentliche Canvas-/Video-Erzeugung ist Browser-only wie
//  compressPhotoToDataUrl und wird vom Tester am Gerät geprüft.)
//
// Läuft als:  npx tsx tests/media-preview.smoke.mjs

import assert from "node:assert";

const {
  previewKindForMime,
  shouldMakePreview,
  PREVIEW_MIN_ORIGINAL_BYTES,
} = await import("../src/app/lib/media-preview.ts");

// ── previewKindForMime ───────────────────────────────────────────────────────
assert.equal(previewKindForMime("image/jpeg"), "image");
assert.equal(previewKindForMime("image/png"), "image");
assert.equal(previewKindForMime("IMAGE/HEIC"), "image", "MIME case-insensitiv");
assert.equal(previewKindForMime("video/mp4"), "video");
assert.equal(previewKindForMime("video/quicktime"), "video");
assert.equal(previewKindForMime("application/pdf"), null);
assert.equal(previewKindForMime("audio/mpeg"), null, "Audio hat kein Spiegelbild");
assert.equal(previewKindForMime(""), null);
console.log("✓ previewKindForMime");

// ── shouldMakePreview ────────────────────────────────────────────────────────
const big = PREVIEW_MIN_ORIGINAL_BYTES;
const small = PREVIEW_MIN_ORIGINAL_BYTES - 1;
// Große Foto/Video → Vorschau lohnt.
assert.equal(shouldMakePreview("image/jpeg", big), true);
assert.equal(shouldMakePreview("video/mp4", big * 20), true);
// Kleines Bild → keine Vorschau (Original ist selbst schon klein).
assert.equal(shouldMakePreview("image/png", small), false);
// Dokument/Audio → nie eine Vorschau, egal wie groß.
assert.equal(shouldMakePreview("application/pdf", big * 100), false);
assert.equal(shouldMakePreview("audio/mpeg", big * 100), false);
console.log("✓ shouldMakePreview");

console.log("\nAlle Spiegelbild-Klassifizierungs-Checks bestanden.");
