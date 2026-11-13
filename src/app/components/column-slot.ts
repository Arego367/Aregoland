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
 * 4873n (0.1.120): where a page an earlier level opened over itself stands as
 * its own column (Alltag's task page). Null outside a frame and at one column:
 * the page then hangs at the document as before.
 */
export const ColumnPageContext = createContext<HTMLElement | null>(null);
