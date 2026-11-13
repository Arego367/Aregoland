/**
 * 4873 — the column frame (`0 App Module.md` 0.1.120), its arithmetic and its memory.
 *
 * A module names its chain of levels (main view → opened item → what that
 * opens). On a wide window the last n of them stand side by side:
 *
 *   n = min(open levels, max(1, floor(width / 400)), 3)
 *
 * Below 800 px n is 1 — one page after another, as on the phone. Every shown
 * column is at least 400 px wide and has no maximum; a hidden one is a 44 px
 * strip with its title. Widths (a ratio per level) and hidden levels are
 * remembered per module on THIS device only (Aras 4873i).
 *
 * Pure functions here; the component is `components/ColumnFrame.tsx`.
 */
import { localKey, readLocal, writeLocal } from "./local-store";

/** The smallest a shown column may become (Aras 4873i). */
export const COLUMN_MIN_PX = 400;
/** At most this many columns, however wide the window. */
export const COLUMN_MAX = 3;
/** A hidden column's strip. */
export const COLUMN_STRIP_PX = 44;
/** One arrow key press on the grip moves the edge this far. */
export const COLUMN_KEY_STEP_PX = 40;

/** From this width on, a window is wide: two columns fit, and the content frame falls away (0.1.50) — the same 800 px stand in `src/styles/index.css`. */
export const WIDE_WINDOW_PX = 2 * COLUMN_MIN_PX;

export function isWideWindow(width: number): boolean {
  return width >= WIDE_WINDOW_PX;
}

/** How many of `levels` open levels stand side by side on `width` px. */
export function columnCount(width: number, levels: number): number {
  if (levels <= 0) return 0;
  const fit = Math.max(1, Math.floor(width / COLUMN_MIN_PX));
  return Math.min(levels, fit, COLUMN_MAX);
}

/** What a module remembers on this device. */
export interface ColumnMemory {
  /** Width ratio per level id; a missing level counts 1. */
  fr: Record<string, number>;
  /** Level ids shown as a strip. */
  hidden: string[];
}

export const EMPTY_MEMORY: ColumnMemory = { fr: {}, hidden: [] };

/** One cell of the grid. */
export interface ColumnCell {
  id: string;
  /** Index in the module's chain (0 = main view). */
  level: number;
  hidden: boolean;
  fr: number;
}

export interface ColumnLayout {
  /** The shown levels, left to right (the last n of the chain). */
  cells: ColumnCell[];
  /** `grid-template-columns`. */
  template: string;
}

function frOf(mem: ColumnMemory, id: string): number {
  const v = mem.fr[id];
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 1;
}

/**
 * The layout for a chain of level ids on `width` px. The last shown column is
 * never a strip (there must be something to read), and at n = 1 nothing is.
 */
export function columnLayout(width: number, levelIds: readonly string[], mem: ColumnMemory): ColumnLayout {
  const n = columnCount(width, levelIds.length);
  const first = levelIds.length - n;
  const cells: ColumnCell[] = levelIds.slice(first).map((id, i) => ({
    id,
    level: first + i,
    hidden: n > 1 && i < n - 1 && mem.hidden.includes(id),
    fr: frOf(mem, id),
  }));
  const template = cells
    .map((c) => (c.hidden ? `${COLUMN_STRIP_PX}px` : `minmax(${COLUMN_MIN_PX}px, ${round(c.fr)}fr)`))
    .join(" ");
  return { cells, template };
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Move the edge between two neighbours by `dx` px (positive = the left one
 * grows). Only the two share the change, and neither falls below 400 px.
 * Returns the two new ratios, keeping their sum.
 */
export function resizePair(
  frA: number, frB: number, pxA: number, pxB: number, dx: number, min = COLUMN_MIN_PX,
): [number, number] {
  const total = pxA + pxB;
  if (!(total > 0)) return [frA, frB];
  const lo = Math.min(min, total / 2);
  const a = Math.min(total - lo, Math.max(lo, pxA + dx));
  const sum = frA + frB;
  const nextA = (sum * a) / total;
  return [round(nextA), round(sum - nextA)];
}

/** The left neighbour's share of the pair in percent — the grip's `aria-valuenow`. */
export function pairShare(pxA: number, pxB: number): number {
  const total = pxA + pxB;
  return total > 0 ? Math.round((pxA / total) * 100) : 50;
}

// ── Memory ──────────────────────────────────────────────────────────────────

/**
 * All modules in one entry: `{ [module]: ColumnMemory }`. Stays on this
 * device by Aras' own answer (4873i, „Nur auf diesem Gerät") — a width that
 * suits this window means nothing on a phone or another screen.
 */
export const COLUMN_MEMORY_KEY = localKey("aregoland_column_frame", {
  stays: "device",
  why: "Aras 4873i: Spaltenbreiten und ausgeblendete Spalten gelten nur auf diesem Gerät, weil sie zu seiner Fensterbreite gehören.",
});

function readAll(): Record<string, ColumnMemory> {
  try {
    const raw = readLocal(COLUMN_MEMORY_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, ColumnMemory>) : {};
  } catch {
    return {};
  }
}

/** A module's memory; anything malformed reads as nothing remembered. */
export function loadColumnMemory(module: string): ColumnMemory {
  const m = readAll()[module];
  if (!m || typeof m !== "object") return EMPTY_MEMORY;
  const fr: Record<string, number> = {};
  if (m.fr && typeof m.fr === "object") {
    for (const [k, v] of Object.entries(m.fr)) if (typeof v === "number" && Number.isFinite(v) && v > 0) fr[k] = v;
  }
  const hidden = Array.isArray(m.hidden) ? m.hidden.filter((h): h is string => typeof h === "string") : [];
  return { fr, hidden };
}

export function saveColumnMemory(module: string, mem: ColumnMemory): void {
  const all = readAll();
  if (Object.keys(mem.fr).length === 0 && mem.hidden.length === 0) delete all[module];
  else all[module] = { fr: { ...mem.fr }, hidden: [...new Set(mem.hidden)] };
  writeLocal(COLUMN_MEMORY_KEY, JSON.stringify(all));
}

export function withHidden(mem: ColumnMemory, id: string, hidden: boolean): ColumnMemory {
  const rest = mem.hidden.filter((h) => h !== id);
  return { fr: mem.fr, hidden: hidden ? [...rest, id] : rest };
}

/** „Enter or double-click = all equal again": the widths go, hidden stays. */
export function withEqualWidths(mem: ColumnMemory): ColumnMemory {
  return { fr: {}, hidden: mem.hidden };
}
