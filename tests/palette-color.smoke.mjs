// Smoke-Test für die Palette-Zuordnung (src/app/lib/palette-color.ts).
//
// Warum es diesen Test gibt: Die App hat bis hierher an vier Stellen eine
// BELIEBIGE Farbe zugelassen (natives `type="color"` in Kalender-Einstellungen,
// Kalender, Aufgaben-Editor, Raum-Rollen). Diese Farben liegen als Hex-Strings
// gespeichert. Ab der Farb-Auswahl (`0 App Module.md` 0.1.42) wählt der Nutzer
// nur noch aus acht Tönen — und genau dann entscheidet diese Datei, in welcher
// Farbe die Bestandsdaten weiter erscheinen. Läuft das schief, wird aus dem
// grünen Kalender von gestern still ein pinker.
//
// Abgesichert (reine Rechnung, ohne Browser):
//   • jede der acht Tailwind-Farben landet auf ihrem eigenen Palette-Ton
//   • Kurzform (#abc), fehlende Raute und Großbuchstaben werden gelesen
//   • Unsinn und Grau landen auf dem Rückfall-Ton statt irgendwo
//   • toPaletteTone lässt einen schon gespeicherten Ton-Namen stehen
//   • ein gespeicherter Tailwind-VERLAUF landet auf dem Ton seines from-Teils
//   • die Farbton-Winkel stimmen mit theme.css überein
//
// Läuft als:  npx tsx tests/palette-color.smoke.mjs

import assert from "node:assert";
import { readFileSync } from "node:fs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const {
  PALETTE_TONES,
  PALETTE_HUES,
  FALLBACK_TONE,
  isPaletteTone,
  paletteToneFromHex,
  paletteToneFromGradient,
  toPaletteTone,
} = await import("../src/app/lib/palette-color.ts");

// --- Die acht Töne treffen ihre eigene Ecke des Farbkreises -----------------
// Ausgangsfarben sind die Tailwind-Töne, die heute in den Screens stehen bzw.
// als Vorgabe im nativen Farbwähler auftauchen.
const EXPECTED = [
  ["#f59e0b", "amber"],
  ["#22c55e", "green"],
  ["#14b8a6", "teal"],
  ["#06b6d4", "cyan"],
  ["#3b82f6", "blue"],
  ["#6366f1", "indigo"],
  ["#8b5cf6", "violet"],
  ["#ec4899", "pink"],
];

for (const [hex, tone] of EXPECTED) {
  assert.equal(paletteToneFromHex(hex), tone, `${hex} sollte auf ${tone} fallen`);
}

// Rot gibt es in der Palette nicht (Gefahr ist eine Rolle, kein Palette-Ton) —
// es landet beim nächsten Nachbarn und NICHT auf dem Rückfall.
assert.equal(paletteToneFromHex("#ef4444"), "pink");

// --- Schreibweisen ----------------------------------------------------------
assert.equal(paletteToneFromHex("22c55e"), "green", "Hex ohne Raute wird nicht gelesen");
assert.equal(paletteToneFromHex("#0F0"), "green", "Kurzform/Großbuchstaben werden nicht gelesen");
assert.equal(paletteToneFromHex("  #22c55e  "), "green", "Leerzeichen drumherum stören");

// --- Unsinn und Grau --------------------------------------------------------
for (const bad of ["", "nonsense", "#12345", "rgb(1,2,3)", "#ggghhh"]) {
  assert.equal(paletteToneFromHex(bad), FALLBACK_TONE, `„${bad}" sollte auf den Rückfall fallen`);
}
// Grau hat gar keinen Farbton — ohne die Buntheits-Grenze käme hier Rauschen
// heraus (irgendein Ton, je nach Rundungsfehler).
for (const grey of ["#000000", "#ffffff", "#808080", "#7f7f80"]) {
  assert.equal(paletteToneFromHex(grey), FALLBACK_TONE, `${grey} ist grau, kein Farbton`);
}

// --- Gespeicherter Ton-Name bleibt stehen -----------------------------------
assert.equal(toPaletteTone("teal"), "teal");
assert.equal(toPaletteTone("#22c55e"), "green");
assert.equal(toPaletteTone(null), FALLBACK_TONE);
assert.equal(toPaletteTone(undefined), FALLBACK_TONE);
assert.equal(isPaletteTone("teal"), true);
assert.equal(isPaletteTone("tuerkis"), false);
assert.equal(isPaletteTone(42), false);

// --- Verlaufs-Strings (Haus-Banner, Vorlagen-Kacheln) -----------------------
// Der Bestand hat neben Hex auch Tailwind-Verläufe gespeichert. Aus denen lässt
// sich kein Hex lesen — gelesen wird der Farbname im `from-`-Teil. Ging das
// schief, bekämen alle Bestands-Häuser still denselben Rückfall-Ton.
for (const [gradient, tone] of [
  ["from-pink-600 to-rose-500", "pink"],
  ["from-blue-600 to-cyan-500", "blue"],
  ["from-orange-600 to-amber-500", "amber"],
  ["from-indigo-600 to-violet-500", "indigo"],
  ["from-emerald-600 to-teal-500", "green"],
  ["from-purple-600 to-fuchsia-500", "violet"],
  ["from-red-600 to-orange-500", "pink"],
  ["from-cyan-600 to-blue-500", "cyan"],
  ["from-yellow-500 to-orange-400", "amber"],
  ["from-teal-600 to-green-500", "teal"],
  ["from-gray-600 to-gray-500", FALLBACK_TONE],
]) {
  assert.equal(
    paletteToneFromGradient(gradient),
    tone,
    `Verlauf ${gradient} sollte auf ${tone} zeigen`,
  );
  // Und derselbe Weg über die eine Eingangs-Funktion:
  assert.equal(toPaletteTone(gradient), tone, `toPaletteTone(${gradient})`);
}
// Ohne `from-` ist es kein Verlauf: dann greift der Hex-Weg bzw. der Rückfall.
assert.equal(paletteToneFromGradient("to-cyan-500"), FALLBACK_TONE);
assert.equal(paletteToneFromGradient("from-unbekannt-600"), FALLBACK_TONE);

// --- Die Winkel sind dieselben wie im Stylesheet ----------------------------
// Sonst rechnet die Zuordnung gegen eine Palette, die es gar nicht mehr gibt.
const css = readFileSync(new URL("../src/styles/theme.css", import.meta.url), "utf8");
for (const tone of PALETTE_TONES) {
  const match = css.match(new RegExp(`--icon-${tone}-h:\\s*([0-9.]+)`));
  if (!warnPoint(!!match, `--icon-${tone}-h fehlt in theme.css`)) continue;
  warnPoint(
    Number(match[1]) === PALETTE_HUES[tone],
    `Farbton-Winkel von ${tone} weicht von theme.css ab`,
  );
}

console.log("palette-color: alle Prüfungen bestanden");
