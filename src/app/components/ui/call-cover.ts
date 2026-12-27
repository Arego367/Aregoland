/**
 * 6766 — a running call's window lies over the whole app (z-[100]), and what it
 * covers is out of reach: no Tab, no screen reader. Without that the keyboard
 * walked on behind the call, into a chat nobody saw, and Enter acted there.
 *
 * Covered is everything beside the window, on every level up to the page's
 * body — wherever the window stands in the tree: the house call inside its
 * screen, the group call in the app's root, the 1:1 call at the body. Free stay
 * the call windows themselves and what is SEEN with them: the banner row above,
 * the incoming-call strip and the toasts ({@link ABOVE_CALL_ATTR}, theirs is set
 * by `above-dialogs.tsx`), and the
 * standing announcement regions. Overlay layers (dialogs, menus) are not touched
 * here: each knows by {@link OverCallContext} whether the call opened it, and
 * withdraws itself if not (`useBehindCover` in `overlay.tsx`).
 */
import { createContext } from "react";

/** On whatever lies above a call window and stays usable with it. */
export const ABOVE_CALL_ATTR = "data-above-call";
/** Set on a call window while it covers the app. */
const CALL_WINDOW_ATTR = "data-call-window";
const FREE = `[${ABOVE_CALL_ATTR}],[${CALL_WINDOW_ATTR}]`;

/** True for what the call window itself draws or opens: its menus and sheets. */
export const OverCallContext = createContext(false);

const windows = new Set<HTMLElement>();
const listeners = new Set<() => void>();
/** Covered element → was it inert by somebody else's will. */
const covered = new Map<Element, boolean>();
let observer: MutationObserver | null = null;
/** Who had the focus when the call came; gets it back once the app shows again. */
let focusBefore: HTMLElement | null = null;

export function subscribeCallCover(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const callCovers = (): boolean => windows.size > 0;

/** Splits the page into what is covered and the levels it stands on. */
function survey(level: Element, layerSelector: string, levels: Element[], below: Set<Element>): void {
  levels.push(level);
  for (const el of Array.from(level.children)) {
    if (el.matches(`script,style,link,template,[data-live-region],${layerSelector},${FREE}`)) continue;
    if (el.querySelector(FREE)) survey(el, layerSelector, levels, below);
    else below.add(el);
  }
}

/** Somebody else set or lifted `inert` on a covered element: that holds again afterwards. */
function noteOthers(records: MutationRecord[]): void {
  for (const { type, target } of records) {
    const el = target as Element;
    if (type === "attributes" && covered.has(el)) covered.set(el, el.hasAttribute("inert"));
  }
}

function focusWindow(): void {
  [...windows].pop()?.focus({ preventScroll: true });
}

function settle(layerSelector: string): void {
  noteOthers(observer?.takeRecords() ?? []);
  observer?.disconnect();
  const levels: Element[] = [];
  const below = new Set<Element>();
  if (windows.size) survey(document.body, layerSelector, levels, below);
  for (const [el, before] of covered) {
    if (below.has(el)) continue;
    if (!before) el.removeAttribute("inert");
    covered.delete(el);
  }
  // Before the browser drops the focus of what becomes inert: into the call.
  const active = document.activeElement;
  const nowhere = !active || active === document.body;
  const lost = [...below].some((el) => el.contains(active)) || (nowhere && !observer);
  for (const el of below) {
    if (!covered.has(el)) covered.set(el, el.hasAttribute("inert"));
    el.setAttribute("inert", "");
  }
  if (!windows.size) {
    observer = null;
    return;
  }
  if (lost) {
    if (!nowhere && active instanceof HTMLElement) focusBefore = active;
    focusWindow();
  } else if (nowhere) {
    // A menu or sheet of the call just closed: its button comes first
    // (`restoreFocusSoon`, one picture later), the window only if nobody took it.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) focusWindow();
    }));
  }
  // The app goes on under the call: a screen changes, a page opens at the body,
  // a lock sets or lifts its own `inert`. Only these levels are watched.
  observer ??= new MutationObserver((records) => {
    noteOthers(records);
    settle(layerSelector);
  });
  for (const level of levels) observer.observe(level, { childList: true });
  for (const el of below) observer.observe(el, { attributes: true, attributeFilter: ["inert"] });
}

/** `node` covers the app until the returned function is called. */
export function coverApp(node: HTMLElement, layerSelector: string): () => void {
  node.setAttribute(CALL_WINDOW_ATTR, "");
  windows.add(node);
  settle(layerSelector);
  for (const listener of listeners) listener();
  return () => {
    // A button of the closing window is nothing to come back to.
    if (node.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    windows.delete(node);
    node.removeAttribute(CALL_WINDOW_ATTR);
    settle(layerSelector);
    for (const listener of listeners) listener();
    // One call window may hand over to the next (accepted → the chat's own).
    requestAnimationFrame(() => {
      if (windows.size) return;
      const target = focusBefore;
      focusBefore = null;
      const active = document.activeElement;
      if (target?.isConnected && (!active || active === document.body)) target.focus({ preventScroll: true });
    });
  };
}
