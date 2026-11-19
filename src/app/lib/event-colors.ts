/**
 * Free colour for appointments (`0 App Module.md` 0.1.42, „Free colour for
 * appointments“, Aras 4115, sheet `Termin-Fassung6-4115.html`) — since 4319
 * the colour choice of the whole app (sheet `Farbwahl-Ueberall-4319.html`):
 * every place a person picks a colour uses `EventColorField` and this file.
 *
 * The colour of a thing is not limited to the eight palette tones. Aras chose
 * it knowingly (4115f/i): a free colour does not move with
 * light/dark. What it keeps from the palette rules:
 *
 * * the eight palette tones stay tone NAMES in storage — they are the
 *   „Kräftig“ Gelb, Grün, Türkis, Himmelblau, Blau, Indigo, Violett, Pink of the
 *   ready colours and still move with the theme;
 * * every colour has a readable name (0.3) — a ready one its own, a free one
 *   „≈ <nearest ready name>“;
 * * the lettering on a free colour is black or white, whichever holds the
 *   higher contrast — the same light/dark rule as on the Space surface.
 *
 * The person's own colour row (the quick choice in every form — ONE row for
 * the whole app since 4319) travels to their devices in the value pot
 * `setting_calendar_colors` (`settings-sync.ts`). Since 4460b its rules —
 * what a row may hold, when a received row is written — are card 0's in the
 * core (`core/src/cards/app/color_row.rs`, a start-module part: every colour
 * field reads it from the first screen on). This file keeps the store key,
 * its read and write, the JSON reading of the stored text, the change event
 * and the colour math of the paint.
 */

import type { CSSProperties } from "react";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import {
  PALETTE_BORDER_CLASS,
  PALETTE_NAME_KEYS,
  PALETTE_SOFT_CLASS,
  PALETTE_SOLID_CLASS,
  PALETTE_TEXT_CLASS,
  PALETTE_TONES,
  isPaletteTone,
  toPaletteTone,
  type PaletteTone,
} from "@/app/lib/palette-color";

/** A stored appointment colour: a palette tone name or `#RRGGBB`. */
export type EventColor = PaletteTone | `#${string}`;

/** The twelve hues of the ready colours, in their order on the sheet. */
const BASES = [
  "red", "orange", "ochre", "yellow", "yellowGreen", "green",
  "turquoise", "skyBlue", "blue", "indigo", "violet", "pink",
] as const;
const GRAYS = ["white", "lightGray", "gray", "darkGray", "black"] as const;

type Shade = "light" | "strong" | "dark" | "gray";

export interface ReadyColor {
  /** What is stored: a palette tone for the eight „Kräftig“ tones, else hex. */
  value: EventColor;
  /** The colour as hex — the measured value, also for the tones. */
  hex: string;
  shade: Shade;
  /** i18n key of the hue word (`common.colors.<base>`). */
  baseKey: string;
}

// Measured on the sheet (dev build 9858394): Hell, Kräftig, Dunkel, Grautöne.
const HEX: readonly string[] = [
  "#FCA0A7", "#F9A782", "#E7B369", "#C8C26B", "#9FCE85", "#73D4AC", "#57D4D4", "#65CDF3", "#8DC1FF", "#B6B4FF", "#D9A8EF", "#F1A1CE",
  "#D85164", "#D55C13", "#C07200", "#978900", "#559B1B", "#00A46C", "#00A3A6", "#0098D2", "#3186E9", "#7E72E7", "#AC61CB", "#CA549D",
  "#8F2E3D", "#8D3700", "#7E4700", "#615700", "#326402", "#006A42", "#00696B", "#00618B", "#17559B", "#504799", "#703A86", "#853166",
  "#FFFFFF", "#C8C8C8", "#8A8A8A", "#4A4A4A", "#000000",
];

/** The „Kräftig“ hues that ARE a palette tone (index in BASES → tone). */
const TONE_OF_BASE: Partial<Record<(typeof BASES)[number], PaletteTone>> = {
  yellow: "amber", green: "green", turquoise: "teal", skyBlue: "cyan",
  blue: "blue", indigo: "indigo", violet: "violet", pink: "pink",
};

export const READY_COLORS: readonly ReadyColor[] = HEX.map((hex, i): ReadyColor => {
  if (i >= 36) return { value: hex as EventColor, hex, shade: "gray", baseKey: `common.colors.${GRAYS[i - 36]}` };
  const base = BASES[i % 12];
  const shade: Shade = i < 12 ? "light" : i < 24 ? "strong" : "dark";
  const tone = shade === "strong" ? TONE_OF_BASE[base] : undefined;
  return { value: tone ?? (hex as EventColor), hex, shade, baseKey: `common.colors.${base}` };
});

/** The row a person starts with: the eight palette tones. */
export const DEFAULT_COLOR_ROW: readonly EventColor[] = PALETTE_TONES;

/** `#abc`, `abc`, `#AABBCC` → `#AABBCC`; anything else `null`. */
export function normalizeHex(raw: string): `#${string}` | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return `#${h.toUpperCase()}`;
}

/** Is the stored value a free colour (hex)? Tone names and legacy forms are not. */
export function isFreeColor(stored: string | null | undefined): boolean {
  return typeof stored === "string" && normalizeHex(stored) !== null && stored.trim().startsWith("#");
}

/**
 * The value an appointment's stored colour stands for: a tone name stays, a hex
 * colour is a free colour, every other legacy form (old colour words,
 * gradients) goes the palette way (`toPaletteTone`).
 */
export function toEventColor(stored: string | null | undefined): EventColor {
  if (isPaletteTone(stored)) return stored;
  if (isFreeColor(stored)) return normalizeHex(stored as string)!;
  return toPaletteTone(stored);
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lin(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Lettering on a free colour: black or white, whichever has the higher contrast. */
export function inkFor(hex: string): "#000000" | "#FFFFFF" {
  const l = luminance(hex);
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? "#FFFFFF" : "#000000";
}

/** Light enough that the swatch needs an outline to stand off a light surface. */
export function needsOutline(hex: string): boolean {
  return luminance(hex) > 0.7;
}

function oklab(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** The ready colour a free one is nearest to (OKLab, the space the palette is defined in). */
export function nearestReady(hex: string): ReadyColor {
  const a = oklab(hex);
  let best = READY_COLORS[0];
  let bestD = Infinity;
  for (const c of READY_COLORS) {
    const b = oklab(c.hex);
    const d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

/** The ready colour this value IS, if any. */
export function readyColorOf(value: EventColor): ReadyColor | undefined {
  const v = isPaletteTone(value) ? value : value.toUpperCase();
  return READY_COLORS.find((c) => c.value === v);
}

/** The colour as hex — a tone by its measured „Kräftig“ value. */
export function hexOf(value: EventColor): string {
  return readyColorOf(value)?.hex ?? value.toUpperCase();
}

type T = (key: string, opts?: Record<string, unknown>) => string;

/** „Rot hell“, „Blau“, „Grau dunkel“ — the full name of a ready colour. */
export function readyName(c: ReadyColor, t: T): string {
  if (c.shade === "strong" && isPaletteTone(c.value)) return t(PALETTE_NAME_KEYS[c.value]);
  const word = t(c.baseKey);
  if (c.shade === "light") return t("common.colors.lightOf", { name: word });
  if (c.shade === "dark") return t("common.colors.darkOf", { name: word });
  return word;
}

/** The name under a swatch: the ready name, or „≈ <nearest>“ for a free colour. */
export function shortColorName(value: EventColor, t: T): string {
  const ready = readyColorOf(value);
  if (ready) return readyName(ready, t);
  return t("common.colors.near", { name: readyName(nearestReady(value), t) });
}

/** „Farbe: Rot hell“ / „Farbe: ähnlich wie Rot hell“. */
export function colorSentence(value: EventColor, t: T): string {
  const ready = readyColorOf(value);
  if (ready) return t("common.colors.colorIs", { name: readyName(ready, t) });
  return t("common.colors.colorSimilar", { name: readyName(nearestReady(value), t) });
}

/**
 * How an appointment surface is painted: a tone by its class (it moves with the
 * theme), a free colour by an inline style with its contrast lettering.
 * `textClass` is the lettering for a tone — white, as everywhere on a solid tone.
 */
export function eventColorPaint(stored: string | null | undefined): { className: string; style?: { backgroundColor: string; color: string } } {
  const value = toEventColor(stored);
  if (isPaletteTone(value)) return { className: `${PALETTE_SOLID_CLASS[value]} text-white` };
  return { className: "", style: { backgroundColor: value, color: inkFor(value) } };
}

/** Only the surface — for a dot or a bar that carries no lettering. */
export function eventColorSurface(stored: string | null | undefined): { className: string; style?: { backgroundColor: string } } {
  const value = toEventColor(stored);
  if (isPaletteTone(value)) return { className: PALETTE_SOLID_CLASS[value] };
  return { className: "", style: { backgroundColor: value } };
}

/**
 * A soft tint with a border in the colour (time blocks, birthday pills, 4319):
 * a tone by its classes (tint, border, lettering measured on the tint); a free
 * colour as 30 % of it over the surface, the border in the colour itself and
 * the theme's own lettering — the same as a timetable cell (4316).
 */
export function eventColorTint(stored: string | null | undefined): { className: string; textClass: string; style?: CSSProperties } {
  const value = toEventColor(stored);
  if (isPaletteTone(value)) {
    return { className: `${PALETTE_SOFT_CLASS[value]} ${PALETTE_BORDER_CLASS[value]}`, textClass: PALETTE_TEXT_CLASS[value] };
  }
  return { className: "", textClass: "text-fg", style: { backgroundColor: `${value}4D`, borderColor: value } };
}

/**
 * Lettering or a glyph IN the colour, on the app's own surfaces: only the
 * eight tones are measured for that (0.1.2), so a free colour draws as its
 * nearest tone here — the colour itself shows on its surfaces (dot, bar, tile).
 */
export function eventColorTextClass(stored: string | null | undefined): string {
  return PALETTE_TEXT_CLASS[toPaletteTone(stored)];
}

/**
 * Records that keep a palette tone beside a free colour (World tiles, 4319):
 * `tone` stays the nearest of the eight — what an older app reads and keeps —
 * and `color` carries the free colour; a tone pick drops `color`.
 */
export function toneAndColor(picked: string): { tone: PaletteTone; color: `#${string}` | undefined } {
  const value = toEventColor(picked);
  if (isPaletteTone(value)) return { tone: value, color: undefined };
  return { tone: toPaletteTone(value), color: value };
}

/** The colour such a record stands for: its free colour where valid, else its tone. */
export function colorOfToned(rec: { tone?: string; color?: string }): EventColor {
  return isFreeColor(rec.color) ? toEventColor(rec.color) : toEventColor(rec.tone);
}

// ── The person's own colour row ──────────────────────────────────────────────

export const COLOR_ROW_KEY = localKey("aregoland_calendar_color_row", { travels: "pot", pot: "setting_calendar_colors" });
export const COLOR_ROW_CHANGED_EVENT = "aregoland-calendar-color-row-changed";
/** Change stamp of the value pot. */
export const COLOR_ROW_SYNC_AT_KEY = localKey("aregoland_app_setting_at_calendar_colors", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/** A value as the JSON text the core reads (`undefined`: no text). */
const asText = (v: unknown): string | undefined => (v === undefined ? undefined : JSON.stringify(v));

/** Keep only valid, distinct values; never empty. */
export function cleanColorRow(raw: unknown): EventColor[] {
  return JSON.parse(queryCard<string>(CoreCard.App, { settings: { q: "colorRow", value: asText(raw) } })) as EventColor[];
}

/** The row as stored on this device — `null`: never changed here. */
export function readColorRowSetting(): EventColor[] | null {
  const raw = readLocal(COLOR_ROW_KEY);
  if (!raw) return null;
  try { return cleanColorRow(JSON.parse(raw)); } catch { return null; }
}

export function loadColorRow(): EventColor[] {
  return readColorRowSetting() ?? [...DEFAULT_COLOR_ROW];
}

/** `false` when the store did not take it. */
export function saveColorRow(row: readonly EventColor[]): boolean {
  if (!writeLocal(COLOR_ROW_KEY, JSON.stringify(cleanColorRow(row)))) return false;
  try { window.dispatchEvent(new Event(COLOR_ROW_CHANGED_EVENT)); } catch { /* no window */ }
  return true;
}

/** Receiving side of the pot: the last one set wins (a plain preference). */
export function internalApplyColorRow(value: unknown): void {
  const next = queryCard<string | null>(CoreCard.App, {
    settings: { q: "colorRowApply", value: asText(value), current: JSON.stringify(readColorRowSetting()) },
  });
  if (next !== null) saveColorRow(JSON.parse(next) as EventColor[]);
}
