/**
 * Where the app's content begins: the lower edge of the shell's banner row —
 * the one number every surface that lies over the app reads, so none of them
 * covers a standing banner (Deckblatt 1966, findings 1966af/1966an, card 0.35).
 *
 * WHAT THE ROW IS. `App.tsx` renders every app-wide banner in one row above the
 * screen area (`BannerRow.tsx`): the shut-latch notice, the two update banners,
 * „dieses Gerät steht nicht in der Liste", the missing ownership proof, the
 * missing account certification. They stand where the user is, on every screen,
 * and the screen below gets shorter instead of covered.
 *
 * WHY A NUMBER. A surface fixed to the window does not care about rows: `inset: 0`
 * lies over the banner — and the banner is exactly what explains why the call in
 * that window does not connect (P14). So the row writes its lower edge as a CSS
 * variable on `<html>`, and the visible area every overlay form computes with runs
 * from there down to the keyboard (`--kb-inset`, `keyboard-inset.ts`): the same
 * form from above that the keyboard has from below. Without a banner the value is
 * 0 and everything sits where it always sat.
 *
 * THE EXCEPTION is named once, in `tailwind.css` at `inset-gate`: the four locks
 * and the two update constraints cover everything, the banners included. They lie
 * under the lock's still layer (`LockShield`, S16) — their buttons could not be
 * pressed there anyway.
 * While one of them stands the row is not on the screen, so what lies above the
 * lock (ringing strip, call window, toasts) starts at the top (7172): `app-lock.css`
 * leaves the row out of `--visible-top`, and {@link bannerRowBottom} answers 0.
 *
 * A smoke held every fixed surface in the source to one of these forms and two
 * specs measured them in the running app; the cut 2870a69d deleted all three,
 * so nothing checks it any more.
 */

/** Name of the CSS variable. Whoever reads it finds it here — not by guessing. */
export const BANNER_ROW_BOTTOM_VAR = "--banner-row-bottom";

/** Written by `BannerRow` — the row's lower edge in px from the shell's top edge, 0 while it is empty. */
export function writeBannerRowBottom(px: number): void {
  if (typeof document === "undefined") return;
  const value = Math.max(0, Math.ceil(px));
  if (value === 0) document.documentElement.style.removeProperty(BANNER_ROW_BOTTOM_VAR);
  else document.documentElement.style.setProperty(BANNER_ROW_BOTTOM_VAR, `${value}px`);
}

/** The row's lower edge in px from the shell's top edge — 0 while no banner stands or a lock covers it (7172). */
export function bannerRowBottom(): number {
  if (typeof document === "undefined" || document.querySelector(".inset-gate")) return 0;
  const n = Number.parseFloat(document.documentElement.style.getPropertyValue(BANNER_ROW_BOTTOM_VAR));
  return Number.isFinite(n) && n > 0 ? n : 0;
}
