import { useLayoutEffect, useRef } from "react";

/** The smallest size a title shrinks to, in pixels as really shown (6910). */
const MIN_SHOWN_PX = 16;
/** The title's line height as a factor of its size; the line count relies on it. */
const LINE_HEIGHT = 1.25;
/** How close the search comes to the largest size that fits, in shown pixels. */
const STEP_PX = 0.25;
/** Layout rounding (1/64 px) must not count as "too wide". */
const ROUNDING = 0.05;

/**
 * 6865/6910 (card 0.1.1): the page title in the one header.
 *
 * It keeps the person's own text size as long as it is whole: at most two
 * lines, no word split, not higher than the header. Otherwise it takes the
 * largest size at which that holds, down to 16 px as shown on the screen. Only
 * a title too long even for that ends in dots, and only there a word may split.
 *
 * Android enlarges text on top of the page's own sizes, and what a script reads
 * back as `font-size` does not say so reliably. So nothing here trusts that
 * number: the shown size is the measured height of a hidden copy with
 * `line-height: 1`, and the title is only ever scaled relative to `--text-lg`.
 */
export default function HeaderTitle({ title, inkClass }: { title: string; inkClass?: string }) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const roomRef = useRef<HTMLSpanElement>(null);
  const copyRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const h1 = titleRef.current;
    const room = roomRef.current;
    const copy = copyRef.current;
    const header = h1?.closest("header");
    if (!h1 || !room || !copy || !header) return;

    let known = "";
    const fit = () => {
      const width = room.getBoundingClientRect().width;
      const height = header.clientHeight;
      const natural = copy.getBoundingClientRect();
      // Not laid out (a hidden page): measured when it is shown.
      if (width <= 0 || height <= 0 || natural.height <= 0) return;
      const key = `${width}|${height}|${natural.width}|${natural.height}`;
      if (key === known) return;
      known = key;
      fitTitle(h1, width, height, natural.height);
    };
    fit();

    if (typeof ResizeObserver === "undefined") return;
    // The room changes with the window and the buttons beside it, the copy with
    // text size, font and language. None of the three changes with the title's
    // own size, so fitting it never calls the observer again.
    const seen = new ResizeObserver(fit);
    seen.observe(room);
    seen.observe(copy);
    seen.observe(header);
    return () => seen.disconnect();
  }, [title]);

  return (
    <div className="relative flex-1 min-w-0">
      <h1
        ref={titleRef}
        className={`text-lg font-bold line-clamp-2 wrap-anywhere ${inkClass ?? "text-fg"}`}
        style={{ lineHeight: LINE_HEIGHT }}
      >
        {title}
      </h1>
      <span ref={roomRef} aria-hidden="true" className="absolute inset-x-0 top-0 h-0 overflow-hidden invisible pointer-events-none">
        {/* The text stands in an attribute, so the title is in the page only once. */}
        <span
          ref={copyRef}
          data-text={title}
          className="absolute top-0 start-0 block w-max whitespace-nowrap text-lg font-bold leading-none before:content-[attr(data-text)]"
        />
      </span>
    </div>
  );
}

function fitTitle(h1: HTMLElement, width: number, height: number, fullPx: number): void {
  const { style } = h1;
  const setSize = (px: number) => {
    style.fontSize = px >= fullPx ? "" : `calc(var(--text-lg) * ${px / fullPx})`;
  };

  // Measured without the clamp and without split words.
  style.display = "block";
  style.overflow = "visible";
  style.overflowWrap = "normal";
  const text = document.createRange();
  text.selectNodeContents(h1);
  const whole = (px: number) => {
    setSize(px);
    const box = h1.getBoundingClientRect().height;
    const lines = Math.round(box / (LINE_HEIGHT * px));
    return lines <= 2 && box <= height + ROUNDING && text.getBoundingClientRect().width <= width + ROUNDING;
  };

  const least = Math.min(MIN_SHOWN_PX, fullPx);
  let size = least;
  if (whole(fullPx)) {
    size = fullPx;
  } else if (whole(least)) {
    let tooBig = fullPx;
    while (tooBig - size > STEP_PX) {
      const middle = (size + tooBig) / 2;
      if (whole(middle)) size = middle;
      else tooBig = middle;
    }
  }
  setSize(size);
  style.display = "";
  style.overflow = "";
  style.overflowWrap = "";
}
