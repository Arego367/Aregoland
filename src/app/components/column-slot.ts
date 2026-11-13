/**
 * 4873 — what the column frame (0.1.120) tells the header of the page that
 * stands in one of its columns. Outside a frame, and at one column, nothing:
 * the header is exactly the one of today.
 */
import { createContext, useContext } from "react";

export interface ColumnSlot {
  /** False: another column further right carries the profile picture (menu). */
  accountMenu: boolean;
  /** Set when this column may be hidden: the header shows „Spalte ausblenden". */
  onHide?: () => void;
}

export const ColumnSlotContext = createContext<ColumnSlot | null>(null);

export function useColumnSlot(): ColumnSlot | null {
  return useContext(ColumnSlotContext);
}

/**
 * 4873 (0.1.120, „Windows over a page"): true while a window's content — a
 * dialog of AppDialog — stands as a column of the frame. The dialog shell then
 * renders its content in place: no portal, no dimming, no focus trap; its own
 * ×/„Abbrechen" closes the level. The shell sets it back to false for what it
 * contains, so a dialog opened from inside stays a dialog.
 */
export const ColumnWindowContext = createContext(false);

/**
 * 4873n/4873ag (0.1.120): where the pages an earlier level opened over itself
 * stand as their own columns (Alltag's task, list and appointment pages), by
 * level id. Null outside a frame and at one column: a page then hangs at the
 * document as before.
 */
export const ColumnPageContext = createContext<Record<string, { el: HTMLElement; slot: ColumnSlot | null }> | null>(null);

/** The column slot of the page level `id`, or null (then: today's page over the screen). */
export function useColumnPage(id: string): HTMLElement | null {
  return useContext(ColumnPageContext)?.[id]?.el ?? null;
}

/**
 * What the frame tells the head of the page standing in column `id` (profile
 * picture only in the rightmost head, „Spalte ausblenden"). The page renders
 * from inside an earlier level, so it must take this instead of that level's.
 */
export function useColumnPageSlot(id: string): ColumnSlot | null {
  return useContext(ColumnPageContext)?.[id]?.slot ?? null;
}

/**
 * 4873ag: a page tells its module that it opened a page of its own (Alltag:
 * the task page's „new list" → level 3). Null outside Alltag.
 */
export const ColumnPageOpenContext = createContext<((id: string, open: boolean) => void) | null>(null);
