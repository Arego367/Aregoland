/**
 * 7071 (0.1.56, 0.1.64) — a refusal is SEEN where it was pressed. It stands below
 * the button or field, and in a surface that scrolls (a sheet taller than the
 * window) that place may lie outside: the person pressed „Sperren" and nothing
 * seemed to happen. So the assertive region (LiveRegion) brings itself into
 * view, as far as needed and no further, when it answers a press.
 *
 * Not every sentence does: one that comes while typing stands beside the finger,
 * one that comes from the background must not pull the page away. Hence the press
 * is remembered, and scrolling or typing by the person ends it.
 *
 * A form whose save stops at a field calls `saveStopped()` (7143): the sentence
 * may have stood there before the press, or in a card that opens only now.
 *
 * No app vocabulary in here: the public pages carry it too (InlineErrorCore).
 */

/** A server's answer may take this long; an older press asked for nothing here. */
const PRESS_MS = 60_000;
const SURFACE = '[role="dialog"], [role="alertdialog"]';

let press: { target: Element; at: number } | null = null;
/** The regions that say something right now. */
const standing = new Set<HTMLElement>();
/** Filled in this commit; several fields may refuse at once. */
const arrived = new Set<HTMLElement>();

/** The control the sentence belongs to: `aria-describedby` names its line. */
function controlOf(region: HTMLElement): Element | null {
  for (const { id } of region.querySelectorAll('[id]')) {
    const control = document.querySelector(`[aria-describedby~="${CSS.escape(id)}"]`);
    if (control) return control;
  }
  return null;
}

function scrollTo(region: HTMLElement): void {
  // The control first, then the sentence: scrolled upwards, the field would
  // otherwise stay hidden above its own error.
  controlOf(region)?.scrollIntoView({ block: 'nearest' });
  region.scrollIntoView({ block: 'nearest' });
}

/** The on-screen keyboard has come or gone after this, on a slow phone too. */
const HOLD_MS = 1500;
let endHold = (): void => {};

/**
 * Shown, and kept in view while the surface still changes its height (7071g): a
 * refused save puts the cursor into its field, the keyboard comes, the sheet
 * shrinks — and the sentence would be cut off again right after it was shown.
 */
function bringIntoView(region: HTMLElement): void {
  endHold();
  scrollTo(region);
  if (typeof ResizeObserver === 'undefined') return;
  const sizes = new ResizeObserver(() => { if (region.isConnected) scrollTo(region); });
  for (let el = region.parentElement; el; el = el.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(el).overflowY)) sizes.observe(el);
  }
  const timer = setTimeout(() => endHold(), HOLD_MS);
  endHold = () => { clearTimeout(timer); sizes.disconnect(); endHold = () => {}; };
}

/** Does it answer the last press? In another surface it does not; a closed one (a confirmation) counts. */
function answersPress(region: HTMLElement): boolean {
  if (!press || performance.now() - press.at > PRESS_MS) return false;
  return !press.target.isConnected || press.target.closest(SURFACE) === region.closest(SURFACE);
}

function showFirstArrived(): void {
  const regions = [...arrived].filter((region) => region.isConnected && answersPress(region));
  arrived.clear();
  if (regions.length === 0) return;
  press = null; // One press, one answer: a sentence that counts down stays where it is.
  bringIntoView(regions.reduce((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING ? b : a)));
}

/**
 * A region says something. `arrives`: it was there before its sentence — one that
 * came together with its page pulls nothing. Returns what to call when the
 * sentence goes or changes.
 */
export function refusalStands(region: HTMLElement, arrives: boolean): () => void {
  standing.add(region);
  if (arrives) {
    if (arrived.size === 0) queueMicrotask(showFirstArrived);
    arrived.add(region);
  }
  return () => { standing.delete(region); arrived.delete(region); };
}

function onPress(event: Event): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  endHold();
  press = { target, at: performance.now() };
  // Pressed again with the same outcome: the sentence does not change, so none
  // arrives — the one that stands is shown again.
  const button = target.closest('button[aria-describedby]');
  if (!button) return;
  setTimeout(() => {
    for (const region of standing) if (region.isConnected && controlOf(region) === button) { bringIntoView(region); return; }
  }, 0);
}

/** A card that opens takes 0.18 s; after this the field is shown as it stands. */
const OPENING_MS = 600;
let stop = 0;

/** Still cut off by a card that is opening (it hides what it has no height for yet). */
function cutOff(region: HTMLElement): boolean {
  for (let el = region.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY === 'hidden') return true;
  }
  return false;
}

/**
 * The save of a form stopped at a field (7143): the first field of the pressed
 * form that refuses comes into view with its sentence, on every press. The form
 * is the dialog, or the page marked `data-save-form`; a field counts when its
 * sentence hangs on it by `aria-describedby`. Call it where the save returns.
 */
export function saveStopped(): void {
  const form = press?.target.closest(`[data-save-form], ${SURFACE}`);
  if (!form) return;
  const mine = ++stop;
  const until = performance.now() + OPENING_MS;
  const look = () => {
    if (mine !== stop || !form.isConnected) return;
    const refusing = [...standing].flatMap((region) => {
      const control = form.contains(region) ? controlOf(region) : null;
      return control && !(control instanceof HTMLButtonElement) ? [{ region, control }] : [];
    });
    const first = refusing.length > 0
      ? refusing.reduce((a, b) => (a.control.compareDocumentPosition(b.control) & Node.DOCUMENT_POSITION_PRECEDING ? b : a))
      : null;
    if ((!first || cutOff(first.region)) && performance.now() < until) { setTimeout(look, 16); return; }
    if (first) bringIntoView(first.region);
  };
  setTimeout(look, 0);
}

/** The person moves on by themselves: nothing is brought into view any more. */
function endPress(): void { press = null; stop += 1; endHold(); }

if (typeof window !== 'undefined') {
  const quiet = { capture: true, passive: true } as const;
  window.addEventListener('click', onPress, quiet);
  // Enter in a field submits without a click where there is no form.
  window.addEventListener('keydown', (event) => { if (event.key === 'Enter') onPress(event); }, quiet);
  for (const own of ['wheel', 'touchmove', 'input'] as const) window.addEventListener(own, endPress, quiet);
}
