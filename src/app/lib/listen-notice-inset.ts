/**
 * How far down the shut-latch notice reaches — the one number every surface
 * that lies over the app reads, so none of them covers the notice (Deckblatt
 * 1966, finding 1966af, card 0.35).
 *
 * THE PROBLEM. `ListenLatchBanner` is its own row above the screen area. That
 * keeps it out of every screen's scrolling, but a surface fixed to the window —
 * a call window, a dialog backdrop, a sheet, the image viewer — does not care
 * about rows: `inset: 0` lies over the notice. And the notice is exactly what
 * explains why the call in that window does not connect (P14).
 *
 * THE FORM. The same as `--kb-inset` from below (`keyboard-inset.ts`): the
 * notice writes its lower edge as a CSS variable on `<html>`, and the visible
 * area every overlay form computes with runs from there down to the keyboard —
 * `inset-visible` in `tailwind.css`, the dialog and sheet positions in
 * `ui/AppDialog.tsx`, the anchored surfaces in `ui/overlay.tsx`. Without a
 * notice the value is 0 and everything sits where it always sat.
 *
 * THE EXCEPTION is named once, in `tailwind.css` at `inset-gate`: the four
 * locks and the two update constraints cover everything, the notice included.
 * The notice lies under the lock's still layer (`LockShield`, S16) — its reload
 * button could not be pressed there anyway.
 *
 * `tests/listen-notice-cover.smoke.mjs` holds every fixed surface in the source
 * to one of these forms; `tests/listen-latch-banner.spec.ts` measures them.
 */

/** Name of the CSS variable. Whoever reads it finds it here — not by guessing. */
export const LISTEN_NOTICE_BOTTOM_VAR = "--listen-notice-bottom";

/** Written by `ListenLatchBanner` — the notice's lower edge in window px, 0 without notice. */
export function writeListenNoticeBottom(px: number): void {
  if (typeof document === "undefined") return;
  const value = Math.max(0, Math.ceil(px));
  if (value === 0) document.documentElement.style.removeProperty(LISTEN_NOTICE_BOTTOM_VAR);
  else document.documentElement.style.setProperty(LISTEN_NOTICE_BOTTOM_VAR, `${value}px`);
}

/** The notice's lower edge in window px — 0 while no notice stands. */
export function listenNoticeBottom(): number {
  if (typeof document === "undefined") return 0;
  const n = Number.parseFloat(document.documentElement.style.getPropertyValue(LISTEN_NOTICE_BOTTOM_VAR));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
