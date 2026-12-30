/**
 * 7205 — the messages of a chat by keyboard (card 0 App Module 0.3, „One stop
 * for the messages of a chat").
 *
 * A chat draws a hundred messages and more; each as a Tab stop of its own would
 * put the text field a hundred presses away. So the messages share ONE stop:
 * Tab reaches the message one was at last (at first the newest), the up and
 * down arrows go from message to message, Home and End to the oldest and the
 * newest drawn one. What a message holds (a link, a picture, a player) keeps
 * its own stop and its own keys.
 *
 * Only the message that is the stop carries a name (its own content): a screen
 * reader says it when the focus lands there, and does not read every message
 * twice when it walks through the page. The menu is announced by the button each
 * message holds (`ContextMenuButton`), whose name is part of that content.
 */

import { useCallback, useId, useState, type KeyboardEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import { isOwnKey } from "@/app/lib/own-key";

const STOP_ATTR = "data-message-stop";

export interface MessageStop {
  /** Spread on the message's box. */
  propsOf: (id: string) => Record<string, unknown>;
  /** Call before a message is removed: when it held the focus, the next one takes it. */
  beforeRemove: (id: string) => void;
}

/** `ids`: the drawn messages that can be the stop, oldest first. */
export function useMessageStop(ids: string[], areaRef: RefObject<HTMLElement | null>): MessageStop {
  const nameId = useId();
  const [at, setAt] = useState<string | null>(null);
  const stop = at !== null && ids.includes(at) ? at : (ids[ids.length - 1] ?? null);

  const boxes = useCallback(
    () => Array.from(areaRef.current?.querySelectorAll<HTMLElement>(`[${STOP_ATTR}]`) ?? []),
    [areaRef],
  );

  const goTo = useCallback((box: HTMLElement) => {
    // The name has to stand there before the focus comes: that is when it is read.
    flushSync(() => setAt(box.getAttribute(STOP_ATTR)));
    box.focus({ preventScroll: true });
    box.scrollIntoView({ block: "nearest" });
  }, []);

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (!isOwnKey(event) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const all = boxes();
    const here = all.indexOf(event.currentTarget);
    const own = event.currentTarget.getBoundingClientRect();
    const view = areaRef.current?.getBoundingClientRect();
    let next: HTMLElement | undefined;
    switch (event.key) {
      case "ArrowUp":
        // A message taller than the view is read to its edge first: the arrow scrolls.
        if (view && own.top < view.top - 1) return;
        next = all[here - 1];
        break;
      case "ArrowDown":
        if (view && own.bottom > view.bottom + 1) return;
        next = all[here + 1];
        break;
      case "Home":
        next = all[0];
        break;
      case "End":
        next = all[all.length - 1];
        break;
      default:
        return;
    }
    // At the first and the last message the arrow scrolls on to what stands beyond.
    if (!next || next === event.currentTarget) return;
    event.preventDefault();
    goTo(next);
  }, [areaRef, boxes, goTo]);

  const propsOf = (id: string): Record<string, unknown> => ({
    role: "group",
    [STOP_ATTR]: id,
    tabIndex: id === stop ? 0 : -1,
    ...(id === stop ? { id: nameId, "aria-labelledby": nameId } : {}),
    onFocus: () => { if (id !== stop) setAt(id); },
    onKeyDown,
  });

  const beforeRemove = useCallback((id: string) => {
    const all = boxes();
    const here = all.findIndex((box) => box.getAttribute(STOP_ATTR) === id);
    const next = all[here + 1] ?? all[here - 1];
    if (here < 0 || !next) return;
    setAt(next.getAttribute(STOP_ATTR));
    // The menu gives the focus back one picture after closing; its message is gone by then.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const current = document.activeElement;
      if ((!current || current === document.body) && next.isConnected) next.focus({ preventScroll: true });
    }));
  }, [boxes]);

  return { propsOf, beforeRemove };
}
