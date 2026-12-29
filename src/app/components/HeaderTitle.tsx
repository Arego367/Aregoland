import { useLayoutEffect, useRef, type ReactNode } from "react";
import { FIT_ROOM, FIT_ROUNDING, FULL_SIZE_COPY, fitSize, watchFit } from "@/app/lib/fit-text";

/** The smallest size a title shrinks to, in pixels as really shown (6910). */
const MIN_SHOWN_PX = 16;
/** The title's line height as a factor of its size; the line count relies on it. */
const LINE_HEIGHT = 1.25;

/**
 * 6865/6910 (card 0.1.1): the page title in the one header.
 *
 * It keeps the person's own text size as long as it is whole: at most two
 * lines, no word split, not higher than the header. Otherwise it takes the
 * largest size at which that holds, down to 16 px as shown on the screen. Only
 * a title too long even for that ends in dots, and only there a word may split.
 * How it is measured stands in `fit-text.ts`.
 *
 * `oneLine` (7189): the chat's contact name, which stays on one line (Vision
 * decision 21) and otherwise shrinks and ends in dots the same way. `after`
 * goes with it: badges that stand right behind the name and keep their width
 * (the house channel's lock and „MLS").
 */
export default function HeaderTitle({ title, inkClass, oneLine = false, after }: { title: string; inkClass?: string; oneLine?: boolean; after?: ReactNode }) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const roomRef = useRef<HTMLSpanElement>(null);
  const copyRef = useRef<HTMLSpanElement>(null);
  const afterRef = useRef<HTMLSpanElement>(null);
  const hasAfter = !!after;

  useLayoutEffect(() => {
    const h1 = titleRef.current;
    const room = roomRef.current;
    const copy = copyRef.current;
    const header = h1?.closest("header");
    if (!h1 || !room || !copy || !header) return;

    // None of the boxes changes with the title's own size.
    const badges = afterRef.current;
    return watchFit(copy, badges ? [room, header, badges] : [room, header], (fullPx) =>
      fitTitle(h1, room.getBoundingClientRect().width - (badges?.getBoundingClientRect().width ?? 0), header.clientHeight, fullPx, oneLine ? 1 : 2));
  }, [title, oneLine, hasAfter]);

  return (
    <div className={`relative flex-1 min-w-0 ${hasAfter ? "flex items-center" : ""}`}>
      <h1
        ref={titleRef}
        className={`min-w-0 text-lg font-bold ${oneLine ? "truncate" : "line-clamp-2 wrap-anywhere"} ${inkClass ?? "text-fg"}`}
        style={{ lineHeight: LINE_HEIGHT }}
      >
        {title}
      </h1>
      {hasAfter && (
        <span ref={afterRef} className="flex shrink-0 items-center gap-1.5 ps-1.5 [@container(max-width:375px)]:gap-[4px] [@container(max-width:375px)]:ps-[4px]">{after}</span>
      )}
      <span ref={roomRef} aria-hidden="true" className={`${FIT_ROOM} inset-x-0`}>
        <span ref={copyRef} data-text={title} className={`${FULL_SIZE_COPY} text-lg`} />
      </span>
    </div>
  );
}

function fitTitle(h1: HTMLElement, width: number, height: number, fullPx: number, maxLines: number): void {
  const { style } = h1;
  // Measured without the clamp and without split words.
  style.display = "block";
  style.overflow = "visible";
  style.overflowWrap = "normal";
  const text = document.createRange();
  text.selectNodeContents(h1);
  const whole = fitSize(h1, "--text-lg", MIN_SHOWN_PX, fullPx, (px) => {
    const box = h1.getBoundingClientRect().height;
    const lines = Math.round(box / (LINE_HEIGHT * px));
    return lines <= maxLines && box <= height + FIT_ROUNDING && text.getBoundingClientRect().width <= width + FIT_ROUNDING;
  });
  style.display = "";
  style.overflow = "";
  // A whole title keeps "normal": it may stand a rounding wider than its room,
  // and with split words allowed WebKitGTK then breaks its last letters off (7033).
  if (!whole) style.overflowWrap = "";
}
