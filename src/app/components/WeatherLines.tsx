import { useLayoutEffect, useRef } from "react";
import { fitScale, shownScale, watchFit } from "@/app/lib/fit-text";

/** The smallest size the second line shrinks to, in pixels as really shown (7034); the first in proportion. */
const MIN_SECOND_PX = 11;
/** The hour preview shrinks to its sizes at normal text: its first row's, the other two in proportion. */
const MIN_HOUR_PX = 9;
/** What the two lines, and the three rows of the preview, may take of the 64 px header. */
const ROOM_PX = 60;
/** Below the layout's own step (1/64 px): a line wider than its room by one step already ends in dots. */
const SLACK = 0.01;

// The sizes hang on two factors, which the fitting sets on the row. The pixel is
// a variable only so that a check can draw everything enlarged.
const SIZE = {
  temperature: "text-[length:calc(var(--text-base)*var(--lines,1))]",
  prompt: "text-[length:calc(var(--text-sm)*var(--lines,1))]",
  second: "text-[length:calc(11*var(--weather-px,1px)*var(--lines,1))]",
  hour: "text-[length:calc(9*var(--weather-px,1px)*var(--hours,1))]",
  hourEmoji: "text-[length:calc(var(--text-base)*var(--hours,1))] leading-normal",
  hourDegrees: "text-[length:calc(10*var(--weather-px,1px)*var(--hours,1))]",
};
const COPY_LINE = "block w-max leading-none before:content-[attr(data-text)]";
const COPY_ROW = "before:content-[attr(data-text)]";

export interface WeatherHour {
  iso: string;
  hour: string;
  emoji: string;
  degrees: string;
}

interface WeatherLinesProps {
  first: string;
  second: string;
  /** The temperature: larger than the prompt's first line. */
  large?: boolean;
  /** An old stand (2942): the first line is dimmed. */
  dimmed?: boolean;
  /** The preview of the next hours, at most as many as the person chose (438). */
  hours?: readonly WeatherHour[];
}

/**
 * What stands beside the emoji in the start page's weather button (card 3.4):
 * two lines and the preview of the next hours.
 *
 * 7034: the lines are whole and every hour shown is whole. What fits keeps the
 * person's own text size. Otherwise the preview gets smaller, down to its sizes
 * at normal text; then the two lines together, until the second shows as 11 px;
 * then the last hour goes, and what remains takes the largest size at which it
 * fits. Lines and preview are at most 60 px high. Only a line too wide even
 * alone at 11 px ends in dots. How it is measured stands in `fit-text.ts`.
 *
 * The hidden copy of everything at full size stands in the flow, with no
 * height: it gives this box its width, so the room does not change with what is
 * fitted into it.
 */
export default function WeatherLines({ first, second, large, dimmed, hours = [] }: WeatherLinesProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const roomRef = useRef<HTMLSpanElement>(null);
  const copyRef = useRef<HTMLSpanElement>(null);
  const firstSize = large ? SIZE.temperature : SIZE.prompt;
  const hoursKey = hours.map((h) => `${h.iso} ${h.hour} ${h.emoji} ${h.degrees}`).join("|");

  useLayoutEffect(() => {
    const row = rowRef.current;
    const room = roomRef.current;
    const copy = copyRef.current;
    if (!row || !room || !copy) return;

    return watchFit(copy, [room], () => fitRow(row, room, copy));
  }, [first, second, firstSize, hoursKey]);

  return (
    <div className="min-w-0 shrink">
      <div ref={rowRef} className="flex items-center gap-3">
        <div className="min-w-0">
          <p className={`${firstSize} font-bold text-fg leading-tight truncate ${dimmed ? "opacity-50" : ""}`}>
            {first}
          </p>
          <p className={`${SIZE.second} text-fg-muted truncate`}>
            {second}
          </p>
        </div>
        {hours.length > 0 && (
          <div className="flex items-center gap-2 ms-1 shrink-0 whitespace-nowrap" aria-hidden="true" data-hours="">
            <span className="w-px self-stretch my-1 bg-line shrink-0" />
            {hours.map((h) => (
              <div key={h.iso} className="flex flex-col items-center leading-none shrink-0">
                <span className={`${SIZE.hour} text-fg-muted tabular-nums`}>{h.hour}</span>
                <span className={SIZE.hourEmoji}>{h.emoji}</span>
                <span className={`${SIZE.hourDegrees} font-semibold text-fg tabular-nums`}>{h.degrees}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <span ref={roomRef} aria-hidden="true" className="block h-0 overflow-hidden invisible pointer-events-none">
        <span ref={copyRef} className="flex w-max gap-3 whitespace-nowrap">
          <span>
            <span data-text={first} className={`${COPY_LINE} ${firstSize} font-bold`} />
            <span data-text={second} data-copy="second" className={`${COPY_LINE} ${SIZE.second}`} />
          </span>
          {hours.length > 0 && (
            <span className="flex gap-2 ms-1">
              <span className="w-px shrink-0" />
              {hours.map((h) => (
                <span key={h.iso} className="flex flex-col items-center leading-none shrink-0">
                  <span data-text={h.hour} data-copy="hour" className={`${COPY_ROW} ${SIZE.hour} tabular-nums`} />
                  <span data-text={h.emoji} className={`${COPY_ROW} ${SIZE.hourEmoji}`} />
                  <span data-text={h.degrees} className={`${COPY_ROW} ${SIZE.hourDegrees} font-semibold tabular-nums`} />
                </span>
              ))}
            </span>
          )}
        </span>
      </span>
    </div>
  );
}

function fitRow(row: HTMLElement, room: HTMLElement, copy: HTMLElement): void {
  const shown = shownScale(room);
  const width = (el: Element | Range) => el.getBoundingClientRect().width / shown;
  const height = (el: Element) => el.getBoundingClientRect().height / shown;
  const fullPx = (name: string) => {
    const line = copy.querySelector(`[data-copy="${name}"]`);
    return line ? height(line) : 0;
  };
  const roomPx = width(room) + SLACK;
  const secondPx = fullPx("second");
  const hourPx = fullPx("hour");

  const lines = [...row.querySelectorAll("p")];
  const texts = lines.map((line) => {
    // Measured without the dots.
    line.style.overflow = "visible";
    const text = document.createRange();
    text.selectNodeContents(line);
    return text;
  });
  const preview = row.querySelector<HTMLElement>("[data-hours]");
  const hours = preview ? [...preview.querySelectorAll<HTMLElement>(":scope > div")] : [];

  const setLines = (scale: number) => setFactor(row, "--lines", scale);
  const setHours = (scale: number) => setFactor(row, "--hours", scale);
  const linesWidth = () => Math.max(...texts.map(width));
  const linesStand = () => lines.reduce((sum, line) => sum + height(line), 0) <= ROOM_PX + SLACK;

  for (let count = hours.length; ; count--) {
    hours.forEach((hour, i) => { hour.style.display = i < count ? "" : "none"; });
    if (preview) preview.style.display = count > 0 ? "" : "none";
    setHours(1);
    // The lines alone: as large as header and room allow.
    fitScale(setLines, MIN_SECOND_PX, secondPx, () => linesStand() && linesWidth() <= roomPx);
    if (!preview || count === 0) break;

    const gap = parseFloat(getComputedStyle(row).columnGap) + parseFloat(getComputedStyle(preview).marginInlineStart);
    const beside = () => linesWidth() + gap + width(preview) <= roomPx;
    if (fitScale(setHours, MIN_HOUR_PX, hourPx, () => height(preview) <= ROOM_PX + SLACK && beside())) break;
    if (fitScale(setLines, MIN_SECOND_PX, secondPx, () => linesStand() && beside())) break;
  }
  for (const line of lines) line.style.overflow = "";
}

function setFactor(row: HTMLElement, name: string, scale: number): void {
  if (scale === 1) row.style.removeProperty(name);
  else row.style.setProperty(name, String(scale));
}
