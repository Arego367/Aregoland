// Palette-Töne der Icon-Palette (`0 App Module.md` 0.1.2) als Daten — plus der
// Weg von einer gespeicherten Hex-Farbe auf den nächstliegenden Ton (0.1.42).
//
// Warum das nötig ist: Bis hierher durfte der Nutzer über das native
// `type="color"` eine BELIEBIGE Farbe wählen (Kalender, Kategorie, Aufgabe,
// Raum-Rolle). Diese Farben liegen als Hex-Strings gespeichert. Die App wählt
// künftig nur noch aus den acht Tönen — die Bestandsdaten müssen aber weiter
// anzeigbar bleiben, und zwar in einem Ton, der dem Gewählten am nächsten
// kommt. Genau das leistet `paletteToneFromHex`.

export const PALETTE_TONES = [
  "amber",
  "green",
  "teal",
  "cyan",
  "blue",
  "indigo",
  "violet",
  "pink",
] as const;

export type PaletteTone = (typeof PALETTE_TONES)[number];

/**
 * Farbton-Winkel je Palette-Ton — dieselben Werte wie `--icon-<t>-h` in
 * `src/styles/theme.css`. Ändert sich dort einer, gehört er hier mitgezogen.
 */
export const PALETTE_HUES: Record<PaletteTone, number> = {
  amber: 70,
  green: 150,
  teal: 180,
  cyan: 215,
  blue: 252,
  indigo: 277,
  violet: 300,
  pink: 350,
};

/** i18n-Schlüssel des lesbaren Namens je Ton (0.3: nie nur Farbe). */
export const PALETTE_NAME_KEYS: Record<PaletteTone, string> = {
  amber: "common.colorAmber",
  green: "common.colorGreen",
  teal: "common.colorTeal",
  cyan: "common.colorCyan",
  blue: "common.colorBlue",
  indigo: "common.colorIndigo",
  violet: "common.colorViolet",
  pink: "common.colorPink",
};

// Volle Klassen-Literale, damit der Tailwind-Scanner sie generiert (keine
// dynamische `bg-icon-${tone}-solid`-Interpolation).
export const PALETTE_SOLID_CLASS: Record<PaletteTone, string> = {
  amber: "bg-icon-amber-solid",
  green: "bg-icon-green-solid",
  teal: "bg-icon-teal-solid",
  cyan: "bg-icon-cyan-solid",
  blue: "bg-icon-blue-solid",
  indigo: "bg-icon-indigo-solid",
  violet: "bg-icon-violet-solid",
  pink: "bg-icon-pink-solid",
};

/** Transparente Tönung — der Grund unter einer Aufschrift im selben Ton. */
export const PALETTE_SOFT_CLASS: Record<PaletteTone, string> = {
  amber: "bg-icon-amber-soft",
  green: "bg-icon-green-soft",
  teal: "bg-icon-teal-soft",
  cyan: "bg-icon-cyan-soft",
  blue: "bg-icon-blue-soft",
  indigo: "bg-icon-indigo-soft",
  violet: "bg-icon-violet-soft",
  pink: "bg-icon-pink-soft",
};

/** Glyph-/Text-Farbe, gemessen auf der weichen Tönung desselben Tons (0.1.2). */
export const PALETTE_TEXT_CLASS: Record<PaletteTone, string> = {
  amber: "text-icon-amber",
  green: "text-icon-green",
  teal: "text-icon-teal",
  cyan: "text-icon-cyan",
  blue: "text-icon-blue",
  indigo: "text-icon-indigo",
  violet: "text-icon-violet",
  pink: "text-icon-pink",
};

/** Ring im selben Ton (Auswahl, Fokus). */
export const PALETTE_RING_CLASS: Record<PaletteTone, string> = {
  amber: "ring-icon-amber",
  green: "ring-icon-green",
  teal: "ring-icon-teal",
  cyan: "ring-icon-cyan",
  blue: "ring-icon-blue",
  indigo: "ring-icon-indigo",
  violet: "ring-icon-violet",
  pink: "ring-icon-pink",
};

/** Rand im selben Ton, halbtransparent — passt zur weichen Tönung. */
export const PALETTE_BORDER_CLASS: Record<PaletteTone, string> = {
  amber: "border-icon-amber/30",
  green: "border-icon-green/30",
  teal: "border-icon-teal/30",
  cyan: "border-icon-cyan/30",
  blue: "border-icon-blue/30",
  indigo: "border-icon-indigo/30",
  violet: "border-icon-violet/30",
  pink: "border-icon-pink/30",
};

/** Ist der gespeicherte Wert schon ein Ton-Name (und keine alte Hex-Farbe)? */
export function isPaletteTone(value: unknown): value is PaletteTone {
  return typeof value === "string" && (PALETTE_TONES as readonly string[]).includes(value);
}

/** `#abc` / `#aabbcc` / `aabbcc` → 0…1-Kanäle. `null`, wenn es keine Hex-Farbe ist. */
function parseHex(hex: string): [number, number, number] | null {
  const raw = hex.trim().replace(/^#/, "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16) / 255,
    parseInt(full.slice(2, 4), 16) / 255,
    parseInt(full.slice(4, 6), 16) / 255,
  ];
}

/** sRGB-Kanal (mit Gamma) → linear. */
function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Farbton und Buntheit einer Hex-Farbe in OKLCH — demselben Farbraum, in dem
 * die Palette definiert ist (`oklch(l c h)` in `theme.css`). Über den Umweg RGB
 * → HSL zu gehen wäre einfacher, träfe aber daneben: HSL-Winkel und
 * OKLCH-Winkel meinen nicht dasselbe (Gelb liegt in HSL bei 60°, in OKLCH bei
 * ~110°), die Zuordnung landete also systematisch beim falschen Nachbarn.
 */
function oklchOf(r: number, g: number, b: number): { hue: number; chroma: number } {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const hue = (Math.atan2(bb, a) * 180) / Math.PI;
  return { hue: (hue + 360) % 360, chroma: Math.sqrt(a * a + bb * bb) };
}

/** Kürzester Abstand zweier Farbton-Winkel auf dem Kreis (0…180). */
function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Die Grenze, unter der eine Farbe praktisch grau ist. Grau hat gar keinen
 * Farbton — `atan2` liefert dort trotzdem eine Zahl, und die ist reines
 * Rauschen. Solche Werte laufen auf den Rückfall-Ton, statt zufällig irgendwo
 * in der Palette zu landen.
 */
const GREY_CHROMA = 0.02;

/** Rückfall, wenn sich aus dem Gespeicherten kein Farbton lesen lässt. */
export const FALLBACK_TONE: PaletteTone = "blue";

/**
 * Nächstliegender Palette-Ton zu einer gespeicherten Hex-Farbe. Kein gültiges
 * Hex oder praktisch grau → `FALLBACK_TONE` (Blau, der Ton der Akzent-Rolle).
 */
export function paletteToneFromHex(hex: string): PaletteTone {
  const rgb = parseHex(hex);
  if (!rgb) return FALLBACK_TONE;
  const { hue, chroma } = oklchOf(rgb[0], rgb[1], rgb[2]);
  if (chroma < GREY_CHROMA) return FALLBACK_TONE;

  let best: PaletteTone = FALLBACK_TONE;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const tone of PALETTE_TONES) {
    const d = hueDistance(hue, PALETTE_HUES[tone]);
    if (d < bestDistance) {
      bestDistance = d;
      best = tone;
    }
  }
  return best;
}

/**
 * The OKLCH hue of a hex colour (4319: a free accent takes only its hue) —
 * `null` where it is no hex or practically grey (no hue to read).
 */
export function hueOfHex(hex: string): number | null {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const { hue, chroma } = oklchOf(rgb[0], rgb[1], rgb[2]);
  return chroma < GREY_CHROMA ? null : Math.round(hue);
}

/**
 * Tailwind-Farbnamen → Palette-Ton. Der Bestand hat neben Hex-Farben auch
 * **Verlaufs-Strings** gespeichert (`"from-blue-600 to-cyan-500"`, Haus-Banner
 * und Vorlagen-Kacheln). Aus denen lässt sich kein Hex lesen — dort steht der
 * Farbname selbst. Gelesen wird der `from-`-Teil: er gibt den Verlauf an.
 *
 * Rot gibt es in der Palette nicht (Gefahr ist eine ROLLE, kein Palette-Ton) und
 * landet wie bei `paletteToneFromHex` beim nächsten Nachbarn (Pink).
 */
const TAILWIND_NAME_TONE: Record<string, PaletteTone> = {
  amber: "amber", yellow: "amber", orange: "amber",
  green: "green", emerald: "green", lime: "green",
  teal: "teal",
  cyan: "cyan", sky: "cyan",
  blue: "blue",
  indigo: "indigo",
  violet: "violet", purple: "violet", fuchsia: "violet",
  pink: "pink", rose: "pink", red: "pink",
};

/**
 * Palette-Ton zu einem gespeicherten Tailwind-Verlauf. Zieht den Farbnamen aus
 * dem `from-`-Teil (`"from-emerald-600 to-teal-500"` → `green`). Ohne `from-`
 * oder mit unbekanntem Namen → `FALLBACK_TONE`.
 */
export function paletteToneFromGradient(gradient: string): PaletteTone {
  const m = /from-([a-z]+)-\d/.exec(gradient);
  if (!m) return FALLBACK_TONE;
  return TAILWIND_NAME_TONE[m[1]] ?? FALLBACK_TONE;
}

/**
 * Der eine Weg von einem gespeicherten Wert zum Ton: schon ein Ton-Name bleibt
 * stehen, ein Verlaufs-String wird über seinen Farbnamen gelesen, ein blosser
 * Farbname ebenso, alles andere als Hex. Damit kommt eine Seite mit
 * Bestandsdaten ohne eigene Fallunterscheidung aus — und es gibt nur EINE
 * Stelle, die das entscheidet (vorher lag der Verlaufs-Weg als `toneFromColor`
 * in `HausSettingsTab.tsx`).
 *
 * Der blosse Farbname ist der Kalender-Bestand: dort wählte der Nutzer aus
 * sechs eigenen Namen (`blue`, `purple`, `pink`, `green`, `orange`, `teal`).
 * Vier heissen in der Palette genauso, `purple` und `orange` nicht — ohne die
 * Zuordnung fielen ein lila und ein oranger Bestands-Termin auf den
 * Rückfall-Ton, statt ihre Farbe zu behalten.
 */
export function toPaletteTone(stored: string | null | undefined): PaletteTone {
  if (isPaletteTone(stored)) return stored;
  if (typeof stored !== "string") return FALLBACK_TONE;
  if (stored.includes("from-")) return paletteToneFromGradient(stored);
  const named = TAILWIND_NAME_TONE[stored.trim().toLowerCase()];
  if (named) return named;
  return paletteToneFromHex(stored);
}
