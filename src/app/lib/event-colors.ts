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

// Since 4460ax the colour rules are card 0's in the core
// (`core/src/cards/app/event_color.rs`, a start-module part beside the
// colour row): the ready colours and their names, a stored colour's value,
// a value's facts (the ready colour it is, its hex, the nearest ready colour
// in OKLab, the words around its name), the lettering and outline of a free
// colour, the records that keep a tone beside a free colour. Here: the CSS
// classes of a tone (presentation), the i18n texts, the legacy tone reading
// (`toPaletteTone`, a VIEW helper of the screens; `colorOf` lets the core read it since 4477ha) and a cache per value —
// every painted appointment asks, so each value is asked once.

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

/** How a ready colour's name is said (the core's branches). */
type NameSpec = { tone: PaletteTone } | { of: string; word: string } | { word: string };

const askColor = <T>(ask: string, args: Record<string, unknown> = {}): T =>
  queryCard<T>(CoreCard.App, { settings: { q: "color", ask, args: JSON.stringify(args) } });

/** A value as the JSON text the core reads (`undefined`: no text). */
const asText = (v: unknown): string | undefined => (v === undefined ? undefined : JSON.stringify(v));

/** A cache per asked value — bounded, a plain glue memo. */
function memo<V>(): (key: string, make: () => V) => V {
  const m = new Map<string, V>();
  return (key, make) => {
    const hit = m.get(key);
    if (hit !== undefined || m.has(key)) return hit as V;
    if (m.size >= 1024) m.clear();
    const v = make();
    m.set(key, v);
    return v;
  };
}

let readyTable: { colors: ReadyColor[]; names: NameSpec[] } | null = null;
function table(): { colors: ReadyColor[]; names: NameSpec[] } {
  if (!readyTable) {
    const rows = askColor<Array<ReadyColor & { name: NameSpec }>>("readyColors");
    readyTable = {
      colors: rows.map(({ value, hex, shade, baseKey }) => ({ value, hex, shade, baseKey })),
      names: rows.map((r) => r.name),
    };
  }
  return readyTable;
}

/** The ready colours: twelve hues in Hell, Kräftig, Dunkel and five greys. */
export function readyColors(): readonly ReadyColor[] {
  return table().colors;
}

/** The row a person starts with: the eight palette tones. */
export const DEFAULT_COLOR_ROW: readonly EventColor[] = PALETTE_TONES;

const normalized = memo<`#${string}` | null>();
/** `#abc`, `abc`, `#AABBCC` → `#AABBCC`; anything else `null`. */
export function normalizeHex(raw: string): `#${string}` | null {
  return normalized(raw, () => askColor<`#${string}` | null>("normalizeHex", { raw }));
}

const colorOfs = memo<{ value: EventColor; free: boolean }>();
function colorOf(stored: unknown): { value: EventColor; free: boolean } {
  const text = asText(stored);
  return colorOfs(text ?? "", () =>
    // 4477ha: the core reads the legacy tone itself (`palette_tone`), as for the native apps.
    askColor("colorOf", { stored: text, lower: typeof stored === "string" ? stored.trim().toLowerCase() : "" }));
}

/** Is the stored value a free colour (hex)? Tone names and legacy forms are not. */
export function isFreeColor(stored: string | null | undefined): boolean {
  return colorOf(stored).free;
}

/**
 * The value an appointment's stored colour stands for: a tone name stays, a hex
 * colour is a free colour, every other legacy form (old colour words,
 * gradients) goes the palette way (`toPaletteTone`).
 */
export function toEventColor(stored: string | null | undefined): EventColor {
  return colorOf(stored).value;
}

const inks = memo<{ ink: "#000000" | "#FFFFFF"; outline: boolean }>();
const inkOf = (hex: string) => inks(hex, () => askColor("ink", { hex }));

/** Lettering on a free colour: black or white, whichever has the higher contrast. */
export function inkFor(hex: string): "#000000" | "#FFFFFF" {
  return inkOf(hex).ink;
}

/** Light enough that the swatch needs an outline to stand off a light surface. */
export function needsOutline(hex: string): boolean {
  return inkOf(hex).outline;
}

type Facts = { ready: number | null; hex: string; nearest: number; name: number; short: string | null; sentence: string };
const factsOf = memo<Facts>();
const facts = (value: EventColor): Facts =>
  factsOf(value, () => askColor<Facts>("colorFacts", { value, upper: value.toUpperCase() }));

/** The ready colour a free one is nearest to (OKLab, the space the palette is defined in). */
export function nearestReady(hex: string): ReadyColor {
  return table().colors[facts(hex as EventColor).nearest];
}

/** The ready colour this value IS, if any. */
export function readyColorOf(value: EventColor): ReadyColor | undefined {
  const f = facts(value);
  return f.ready === null ? undefined : table().colors[f.ready];
}

/** The colour as hex — a tone by its measured „Kräftig“ value. */
export function hexOf(value: EventColor): string {
  return facts(value).hex;
}

type T = (key: string, opts?: Record<string, unknown>) => string;

function sayName(spec: NameSpec, t: T): string {
  if ("tone" in spec) return t(PALETTE_NAME_KEYS[spec.tone]);
  const word = t(spec.word);
  return "of" in spec ? t(spec.of, { name: word }) : word;
}

/** „Rot hell“, „Blau“, „Grau dunkel“ — the full name of a ready colour. */
export function readyName(c: ReadyColor, t: T): string {
  const { colors, names } = table();
  return sayName(names[colors.findIndex((r) => r.value === c.value)], t);
}

/** The name under a swatch: the ready name, or „≈ <nearest>“ for a free colour. */
export function shortColorName(value: EventColor, t: T): string {
  const f = facts(value);
  const name = sayName(table().names[f.name], t);
  return f.short === null ? name : t(f.short, { name });
}

/** „Farbe: Rot hell“ / „Farbe: ähnlich wie Rot hell“. */
export function colorSentence(value: EventColor, t: T): string {
  const f = facts(value);
  return t(f.sentence, { name: sayName(table().names[f.name], t) });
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
  const rec = askColor<{ tone: PaletteTone; color?: `#${string}` }>("toneAndColor", { value, valueTone: toPaletteTone(value) });
  return { tone: rec.tone, color: rec.color };
}

/** The colour such a record stands for: its free colour where valid, else its tone. */
export function colorOfToned(rec: { tone?: string; color?: string }): EventColor {
  const from = askColor<"color" | "tone">("tonedSource", { color: asText(rec.color) });
  return toEventColor(from === "color" ? rec.color : rec.tone);
}

// ── The person's own colour row ──────────────────────────────────────────────

export const COLOR_ROW_KEY = localKey("aregoland_calendar_color_row", { travels: "pot", pot: "setting_calendar_colors" });
export const COLOR_ROW_CHANGED_EVENT = "aregoland-calendar-color-row-changed";
/** Change stamp of the value pot. */
export const COLOR_ROW_SYNC_AT_KEY = localKey("aregoland_app_setting_at_calendar_colors", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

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

/** The row as stored, else the core's starting row (the eight tones). */
export function loadColorRow(): EventColor[] {
  return readColorRowSetting() ?? cleanColorRow(undefined);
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
