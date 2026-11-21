/**
 * The classes of the date bar „‹ Datum ›  Heute" (4927o, card 5.3), shared by
 * the calendar and the group timetable's day bar (5182, card 11.31) so both
 * look and hit the same.
 */

/** The ‹ › buttons of the bar — the pre-4111 44-px targets, back since 4927o. */
export const NAV_ARROW_CLS =
  "inline-flex items-center justify-center min-w-[44px] min-h-[44px] shrink-0 text-fg-muted hover:text-fg transition-colors rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

/** The date button of the bar — the calendar's measuring prints carry the same classes. */
export const BAR_DATE_CLS =
  "inline-flex items-center min-h-[44px] px-1 text-sm font-bold whitespace-nowrap rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

/** The „Heute" button: a 44-px target around a small outlined pill. */
export const TODAY_BTN_CLS =
  "group shrink-0 inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
export const TODAY_PILL_CLS =
  "inline-flex items-center px-1.5 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap border border-line text-fg group-hover:bg-fg/10 transition-colors";
