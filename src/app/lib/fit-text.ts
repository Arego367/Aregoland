/**
 * 6910/6939/7034 — a text that does not fit gets smaller, only until it is
 * whole. The page title (HeaderTitle.tsx), the start tiles' names
 * (DashboardTile.tsx) and the weather button's two lines (WeatherLines.tsx)
 * share this one way.
 *
 * Android enlarges text on top of the page's own sizes, and what a script reads
 * back as `font-size` does not say so reliably. So nothing here trusts that
 * number: the shown size is the measured height of a hidden copy with
 * `line-height: 1`, and the text is only ever scaled relative to its own size
 * variable (`--text-lg`, `--text-sm`).
 */

/** How close the search comes to the largest size that fits, in shown pixels. */
const STEP_PX = 0.25;
/** Layout rounding (1/64 px) must not count as "too large". */
export const FIT_ROUNDING = 0.05;

/**
 * The hidden copy: one line at the person's full size. The text stands in the
 * attribute `data-text`, so it is in the page only once.
 */
export const FULL_SIZE_COPY =
  "absolute top-0 start-0 block w-max whitespace-nowrap font-bold leading-none before:content-[attr(data-text)]";
/** The box around the copy: as wide as the room the text may use, no height. */
export const FIT_ROOM = "absolute top-0 h-0 overflow-hidden invisible pointer-events-none";

/**
 * Calls `fit` with the text's full size in shown pixels, now and whenever the
 * copy (text size, font, language) or one of the boxes changes its size. None
 * of them may change with the fitted text, or fitting would call itself again.
 */
export function watchFit(copy: HTMLElement, boxes: readonly HTMLElement[], fit: (fullPx: number) => void): () => void {
  let known = "";
  const check = () => {
    const shown = copy.getBoundingClientRect();
    const scale = shownScale(copy);
    const natural = { width: shown.width / scale, height: shown.height / scale };
    // Not laid out (a hidden page): measured when it is shown.
    if (natural.height <= 0 || boxes.some((box) => box.offsetWidth <= 0)) return;
    const sizes = boxes.map((box) => getComputedStyle(box)).map((s) => `${s.width}|${s.height}`);
    // Rounded: the scale of a running animation leaves noise in the last digits.
    const key = `${sizes.join("|")}|${natural.width.toFixed(2)}|${natural.height.toFixed(2)}`;
    if (key === known) return;
    known = key;
    fit(natural.height);
  };
  check();
  if (typeof ResizeObserver === "undefined") return () => {};
  const seen = new ResizeObserver(check);
  for (const box of [copy, ...boxes]) seen.observe(box);
  return () => seen.disconnect();
}

/**
 * Gives `el` the largest size between `leastPx` and `fullPx` (shown pixels) at
 * which `whole` holds. False: it does not hold at `leastPx` either, and the
 * text stands at that size.
 */
export function fitSize(
  el: HTMLElement,
  sizeVar: "--text-lg" | "--text-sm",
  leastPx: number,
  fullPx: number,
  whole: (px: number) => boolean,
): boolean {
  return fitScale((scale) => {
    el.style.fontSize = scale === 1 ? "" : `calc(var(${sizeVar}) * ${scale})`;
  }, leastPx, fullPx, whole);
}

/**
 * The search behind `fitSize`, for texts that shrink together: `setScale`
 * gives them a share of their full size, `leastPx` and `fullPx` are the shown
 * sizes of the one that sets the limit.
 */
export function fitScale(
  setScale: (scale: number) => void,
  leastPx: number,
  fullPx: number,
  whole: (px: number) => boolean,
): boolean {
  const setSize = (px: number) => setScale(px >= fullPx ? 1 : px / fullPx);
  const holds = (px: number) => {
    setSize(px);
    return whole(px);
  };
  if (holds(fullPx)) return true;
  let size = Math.min(leastPx, fullPx);
  if (!holds(size)) return false;
  let tooBig = fullPx;
  while (tooBig - size > STEP_PX) {
    const middle = (size + tooBig) / 2;
    if (holds(middle)) size = middle;
    else tooBig = middle;
  }
  setSize(size);
  return true;
}

/** How much larger than laid out `el` is shown: a running animation's `scale`. */
export function shownScale(el: HTMLElement): number {
  const laidOut = parseFloat(getComputedStyle(el).width);
  const shown = el.getBoundingClientRect().width;
  return shown > 0 && laidOut > 0 ? shown / laidOut : 1;
}
