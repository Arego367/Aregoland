/**
 * 3529: The Android device back follows the in-app back.
 *
 * The app keeps no browser history, so the shell's old „WebView goBack" never
 * had anything to go back to and every back press left the app. Now the page
 * decides first, in both Android shells:
 *   - the Kotlin shell calls `window.__aregolandDeviceBack()` (MainActivity) and
 *     leaves the app itself when the answer is not true;
 *   - the Tauri app hands the press to a `back-button` listener
 *     (`onBackButtonPress`; while one listens, Tauri does nothing on its own)
 *     and the page asks `leave_app` when the answer is false.
 *
 * The page answers by doing exactly what a tap on the visible back arrow does —
 * it presses that arrow, so the target can never drift from the in-app one:
 *
 *   1. an open overlay layer (dialog, sheet, menu — `useOverlayLayer`): its own
 *      back arrow if it shows one, else its Esc exit; a layer without an exit
 *      keeps the press (it would keep Esc, too);
 *   2. a full-screen surface that is no layer (`aria-modal`, `inset-visible`
 *      or `inset-gate`: lock screen, call, picker, onboarding): its back
 *      arrow, or the surface itself when its backdrop carries the mark — none
 *      means it is a top level of its own, and the app leaves;
 *   3. the screen: the innermost visible back arrow ({@link DEVICE_BACK_ATTR},
 *      last in document order — a sub-view's arrow stands after the head's);
 *   4. no arrow on a screen that is not the start page: the start page
 *      ({@link setDeviceBackFallback}). Only the start page leaves the app.
 *
 * iOS and the desktop shells never call it.
 */
import { topOverlayForBack } from "@/app/components/ui/overlay";
import { hasTauriAndroidShell, nativeLeaveApp } from "@/app/lib/native/bridge";

/** Marks a button as the in-app back (or close) of the view it stands in. */
export const DEVICE_BACK_ATTR = "data-device-back";

const BACK_SELECTOR = `[${DEVICE_BACK_ATTR}]`;
// `inset-visible`/`inset-gate` are the two utilities every full-screen surface stands on.
const SCOPE_SELECTOR = `[aria-modal="true"],.inset-visible,.inset-gate`;

let fallback: (() => boolean) | null = null;

/** The last step: the app's own answer when no arrow stands anywhere (start page or not). */
export function setDeviceBackFallback(fn: (() => boolean) | null): void {
  fallback = fn;
}

function shown(el: Element): boolean {
  if (el.closest("[inert]")) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  return el.getClientRects().length > 0;
}

/** The innermost visible back arrow in `root`, leaving out arrows of scopes inside it. */
function backIn(root: Element): HTMLElement | null {
  const all = Array.from(root.querySelectorAll<HTMLElement>(BACK_SELECTOR));
  for (let i = all.length - 1; i >= 0; i--) {
    const el = all[i];
    const scope = el.parentElement?.closest(SCOPE_SELECTOR) ?? null;
    if (scope && scope !== root && root.contains(scope)) continue;
    if (shown(el)) return el;
  }
  return null;
}

function zIndexOf(el: Element): number {
  let node: Element | null = el;
  while (node && node !== document.body) {
    const z = Number.parseInt(getComputedStyle(node).zIndex, 10);
    if (Number.isFinite(z)) return z;
    node = node.parentElement;
  }
  return 0;
}

/** The full-screen surface on top: the highest stack level, the later one on a tie. */
function topScope(): Element | null {
  let best: Element | null = null;
  let bestZ = -Infinity;
  for (const el of Array.from(document.querySelectorAll(SCOPE_SELECTOR))) {
    if (!shown(el)) continue;
    const z = zIndexOf(el);
    if (z >= bestZ) {
      best = el;
      bestZ = z;
    }
  }
  return best;
}

/** One device back press. True: the page took it. False: the app leaves. */
export function handleDeviceBack(): boolean {
  const layer = topOverlayForBack();
  if (layer) {
    const arrow = layer.container ? backIn(layer.container) : null;
    if (arrow) arrow.click();
    else layer.escape?.();
    return true;
  }
  const scope = topScope();
  const arrow = backIn(scope ?? document.body);
  if (arrow) {
    arrow.click();
    return true;
  }
  if (scope?.matches(BACK_SELECTOR)) {
    // A backdrop that closes on a tap carries the mark itself.
    (scope as HTMLElement).click();
    return true;
  }
  if (scope) return false;
  return fallback?.() ?? false;
}

declare global {
  interface Window {
    __aregolandDeviceBack?: () => boolean;
  }
}

let tauriListening = false;

/** Hands the router to the Android shell. */
export function installDeviceBack(): void {
  window.__aregolandDeviceBack = handleDeviceBack;
  if (!hasTauriAndroidShell() || tauriListening) return;
  tauriListening = true;
  // The Kotlin shell has no `app` plugin and refuses the listener — it uses the
  // global above instead.
  void import("@tauri-apps/api/app")
    .then(({ onBackButtonPress }) => onBackButtonPress(() => {
      if (!handleDeviceBack()) nativeLeaveApp();
    }))
    .catch(() => {});
}
