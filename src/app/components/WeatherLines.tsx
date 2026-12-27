import { useLayoutEffect, useRef } from "react";
import { fitScale, shownScale, watchFit } from "@/app/lib/fit-text";

/** The smallest size the second line shrinks to, in pixels as really shown (7034); the first in proportion. */
const MIN_SHOWN_PX = 11;
/** What both lines together may take of the 64 px header. */
const ROOM_PX = 60;
/** Below the layout's own step (1/64 px): a line wider than its room by one step already ends in dots. */
const SLACK = 0.01;
/** The second line's full size. A variable only so that a check can draw the lines enlarged. */
const SECOND_SIZE = "var(--weather-second, 11px)";
const SECOND_CLASS = "text-[length:var(--weather-second,11px)]";
const COPY_LINE = "block w-max whitespace-nowrap leading-none before:content-[attr(data-text)]";

interface WeatherLinesProps {
  first: string;
  second: string;
  /** The temperature: larger than the prompt's first line. */
  large?: boolean;
  /** An old stand (2942): the first line is dimmed. */
  dimmed?: boolean;
}

/**
 * The two lines of the start page's weather button (card 3.4).
 *
 * 7034: they keep the person's own text size as long as each is whole on one
 * line and both together are at most 60 px high. Otherwise both shrink by the
 * same factor, to the largest size at which that holds, until the second line
 * shows as 11 px. Only a line too wide even there ends in dots. How it is
 * measured stands in `fit-text.ts`. The hidden copies stand in the flow, with
 * no height: they give this box the width of the full-size lines, so the room
 * beside the hour preview does not change with the fitted text.
 */
export default function WeatherLines({ first, second, large, dimmed }: WeatherLinesProps) {
  const firstRef = useRef<HTMLParagraphElement>(null);
  const secondRef = useRef<HTMLParagraphElement>(null);
  const roomRef = useRef<HTMLSpanElement>(null);
  const copyRef = useRef<HTMLSpanElement>(null);
  const firstVar = large ? "--text-base" : "--text-sm";
  const firstSize = large ? "text-base" : "text-sm";

  useLayoutEffect(() => {
    const top = firstRef.current;
    const bottom = secondRef.current;
    const room = roomRef.current;
    const copy = copyRef.current;
    if (!top || !bottom || !room || !copy) return;

    return watchFit(copy, [room], () => fitLines(top, bottom, firstVar, room, copy.lastElementChild as HTMLElement));
  }, [first, second, firstVar]);

  return (
    <div className="min-w-0 shrink">
      <p ref={firstRef} className={`${firstSize} font-bold text-fg leading-tight truncate ${dimmed ? "opacity-50" : ""}`}>
        {first}
      </p>
      <p ref={secondRef} className={`${SECOND_CLASS} text-fg-muted truncate`}>
        {second}
      </p>
      <span ref={roomRef} aria-hidden="true" className="block h-0 overflow-hidden invisible pointer-events-none">
        <span ref={copyRef} className="block w-max">
          <span data-text={first} className={`${COPY_LINE} ${firstSize} font-bold`} />
          <span data-text={second} className={`${COPY_LINE} ${SECOND_CLASS}`} />
        </span>
      </span>
    </div>
  );
}

function fitLines(top: HTMLElement, bottom: HTMLElement, firstVar: string, room: HTMLElement, secondCopy: HTMLElement): void {
  const lines = [top, bottom];
  const texts = lines.map((line) => {
    // Measured without the dots.
    line.style.overflow = "visible";
    const text = document.createRange();
    text.selectNodeContents(line);
    return text;
  });
  const shown = shownScale(room);
  const width = room.getBoundingClientRect().width / shown;
  const setScale = (scale: number) => {
    top.style.fontSize = scale === 1 ? "" : `calc(var(${firstVar}) * ${scale})`;
    bottom.style.fontSize = scale === 1 ? "" : `calc(${SECOND_SIZE} * ${scale})`;
  };
  fitScale(setScale, MIN_SHOWN_PX, secondCopy.getBoundingClientRect().height / shown, () =>
    texts.every((text) => text.getBoundingClientRect().width / shown <= width + SLACK)
    && lines.reduce((sum, line) => sum + line.getBoundingClientRect().height, 0) / shown <= ROOM_PX + SLACK);
  for (const line of lines) line.style.overflow = "";
}
