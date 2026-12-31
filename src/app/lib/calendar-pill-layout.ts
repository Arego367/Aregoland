/**
 * How an appointment pill is laid out in Alltag's Monat and Woche views (4927,
 * card 5 5.1/5.2, Aras Q792 „Name und Uhrzeit", Q793 „Uhrzeit, Ort und ganzer
 * Name"). Pure rules over sizes in pixels — the views measure, these decide.
 * One place for `CalendarScreen` and for the test-device scenario
 * `calendar.pills` that reads them.
 */
import { isRoomTaskEventId, parseRoomTaskChildEventId } from '@/app/lib/calendar-room-tasks-bridge';
import { isDoneTaskEventId } from '@/app/lib/calendar-done-tasks-bridge';

/** Height of one one-line Monat pill including its gap (`h-4` + `gap-0.5`), px. */
export const MONTH_EVENT_H = 18;
/** One text line of a Monat pill (`text-[11px] leading-[12px]`), px. */
export const MONTH_LINE_H = 12;
/** A Monat cell from which the start time stands before the name instead of above it. */
export const MONTH_WIDE_CELL_W = 72;
/** Most name lines a Monat pill wraps over. */
export const MONTH_NAME_LINES_MAX = 3;

/** From this Woche pill width the start time stands before the name (sheet threshold). */
export const PILL_TIME_MIN_W = 72;
/** From this Woche pill height the place gets its own line (as the one-day mode before 4927). */
export const PILL_ADDR_MIN_H = 42;
/** Line height of the place line (`text-[10px] leading-tight`). */
export const PILL_ADDR_LINE_H = 13;

let textCanvas: CanvasRenderingContext2D | null | undefined;
/** Width of a text in a CSS font, px — a rough guess where no canvas measures. */
export function textWidthPx(text: string, font: string): number {
  if (textCanvas === undefined) {
    try { textCanvas = document.createElement('canvas').getContext('2d'); } catch { textCanvas = null; }
  }
  if (!textCanvas) return text.length * 6.5;
  textCanvas.font = font;
  return textCanvas.measureText(text).width;
}

/** Lines a text wraps over at a width (words first, a too-long word broken, like `break-words`). */
export function wrappedLines(text: string, width: number, font: string, indent = 0): number {
  if (width <= 0) return Number.POSITIVE_INFINITY;
  const space = textWidthPx(' ', font);
  let lines = 1;
  let cur = indent;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let w = textWidthPx(word, font);
    if (cur > 0 && cur + space + w <= width) { cur += space + w; continue; }
    if (cur > 0) lines++;
    while (w > width) { lines++; w -= width; }
    cur = w;
  }
  return lines;
}

/** What a Monat cell needs to know of an appointment. */
export type MonthPillEvent = { id: string; title: string; duration: string; withdrawal?: unknown };

/** How a Monat pill is drawn: its lines, and whether and where the start time stands. */
export type MonthPillShape = { lines: number; time: 'none' | 'above' | 'before' };

/**
 * The fall-back ladder of one Monat cell: names wrap (up to three lines) with
 * the start time — on its own line above the name in a narrow cell, before it
 * in a wide one — while everything fits the cell; then fewer lines; then, as
 * before 4927, one line each without the time and „+N weitere" for the rest.
 * Birthdays (`birthdays`, counted as one line each), done tasks, withdrawn
 * pills and a child's task stay one line. `null` = the cell falls back to the
 * old way.
 */
export function planMonthCell(
  evs: readonly MonthPillEvent[],
  birthdays: number,
  available: number,
  textW: number,
  font: string,
): MonthPillShape[] | null {
  if (available <= 0 || textW <= 0) return null;
  const wide = textW >= MONTH_WIDE_CELL_W;
  const timeW = textWidthPx('00:00 ', font);
  const oneLine = (ev: MonthPillEvent) =>
    !!ev.withdrawal || isDoneTaskEventId(ev.id) || !!parseRoomTaskChildEventId(ev.id);
  for (let max = MONTH_NAME_LINES_MAX; max >= 1; max--) {
    const shapes = evs.map((ev): MonthPillShape => {
      if (oneLine(ev)) return { lines: 1, time: 'none' };
      const icon = isRoomTaskEventId(ev.id) ? 14 : 0;
      const timed = ev.duration !== 'allday';
      if (timed && wide) {
        return { lines: Math.min(max, wrappedLines(ev.title, textW, font, timeW + icon)), time: 'before' };
      }
      const name = Math.min(max, wrappedLines(ev.title, textW, font, icon));
      return timed ? { lines: 1 + name, time: 'above' } : { lines: name, time: 'none' };
    });
    const height = birthdays * MONTH_EVENT_H
      + shapes.reduce((sum, sh) => sum + sh.lines * MONTH_LINE_H + 4 + 2, 0);
    const richer = shapes.some((sh) => sh.lines > 1 || sh.time !== 'none');
    if (height <= available && richer) return shapes;
  }
  return null;
}

/** How a Woche pill is drawn. */
export type WeekPillShape = { showTime: boolean; showAddr: boolean; titleFontPx: number; titleLines: number };

/**
 * A Woche pill in every mode (Q793): the start time before the name when the
 * pill is wide enough (and at least 26 px high), 📍 place as a second line
 * when it is high enough, and the name wrapping over the lines the height
 * leaves. The title font grows with the height (485b), capped; `compact` (the
 * multi-day mode) only sets the font range.
 */
export function weekPillShape(p: { heightPx: number; widthPx: number; hasAddr: boolean; compact: boolean }): WeekPillShape {
  const showTime = p.heightPx >= 26 && p.widthPx >= PILL_TIME_MIN_W;
  const showAddr = p.hasAddr && p.heightPx >= PILL_ADDR_MIN_H;
  const baseFontPx = p.compact ? 11 : 12;
  const maxFontPx = p.compact ? 15 : 18;
  const titleFontPx = Math.round(Math.min(maxFontPx, Math.max(baseFontPx, p.heightPx * 0.16)));
  // `leading-tight` = 1.25; py-0.5 = 2 px above and below.
  const titleLines = Math.max(1, Math.floor((p.heightPx - 4 - (showAddr ? PILL_ADDR_LINE_H : 0)) / (titleFontPx * 1.25)));
  return { showTime, showAddr, titleFontPx, titleLines };
}
