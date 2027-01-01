/**
 * 7285 (card 4 4.132): the page's half of the wake window on Android — a bridge
 * until the app fetches in the background by itself (4480e removes it).
 *
 * Android's WebView freezes a page one minute after it was hidden: a wake-up
 * push still runs a script in it, but no answer from the network arrives before
 * the app is opened. So for the seconds of a wake-up the shell tells the
 * WebView it is shown, and the page runs again. Nobody looks at it though:
 * everything that asks whether the app is visible (read marks, notices,
 * presence) must go on hearing „hidden". That is done here, in one place: while
 * the window stands, `document.visibilityState` says `hidden` and the engine's
 * `visibilitychange` reaches nobody.
 *
 * The shell opens only after this page answered `held`. An older page or shell,
 * or anything that fails here: no window, the page stays frozen until the app
 * is opened.
 *
 * Loaded first of all modules (`main.tsx`): its listener must stand before every
 * other one.
 */

type Command = 'open' | 'end' | 'shown';

declare global {
  interface Window {
    /** Called by the Android shell (`AregolandNativePlugin.openWakeWindow`). */
    __aregoWakeWindow?: (command: Command) => string;
  }
}

/** Until when a window may stand, for a page that loads anew inside it. */
const UNTIL_KEY = 'aregoland_wake_window_until';
const LONGEST_MS = 60_000;

function install(): void {
  const engine = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState')?.get;
  if (!engine) return;
  const real = () => engine.call(document) as DocumentVisibilityState;
  // `ending`: the shell has closed the window; the engine's own „hidden" is still on its way.
  let held: false | 'open' | 'ending' = false;

  const release = () => {
    held = false;
    try { sessionStorage.removeItem(UNTIL_KEY); } catch { /* no storage */ }
  };
  /** The person really has the app in front: the page hears it, although the engine said it earlier. */
  const shown = () => {
    if (!held) return;
    release();
    if (real() === 'visible') document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  };

  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (held ? 'hidden' : real()) });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => held !== false || real() === 'hidden' });

  window.addEventListener('visibilitychange', (e) => {
    if (!held) return;
    e.stopImmediatePropagation();
    if (held === 'ending' && real() === 'hidden') release();
  }, true);
  // Should the shell's word get lost: a window in focus or under a finger is in front.
  window.addEventListener('focus', () => { if (held && document.hasFocus()) shown(); }, true);
  window.addEventListener('pointerdown', (e) => { if (held && e.isTrusted) shown(); }, true);

  window.__aregoWakeWindow = (command) => {
    if (command === 'shown') {
      shown();
      return 'shown';
    }
    if (command === 'end') {
      if (!held) return 'none';
      if (real() === 'hidden') release();
      else held = 'ending';
      return 'ended';
    }
    // Really in front (a dialog of the system lies over the app): nothing is frozen.
    if (!held && real() !== 'hidden') return 'visible';
    held = 'open';
    try { sessionStorage.setItem(UNTIL_KEY, String(Date.now() + LONGEST_MS)); } catch { /* no storage */ }
    return 'held';
  };

  try {
    const until = Number(sessionStorage.getItem(UNTIL_KEY) ?? 0);
    if (until > Date.now() && until <= Date.now() + LONGEST_MS && !document.hasFocus()) held = 'open';
    else if (until) release();
  } catch { /* no storage */ }
}

// Only the Android app has a shell that opens the window.
if (/Android/i.test(navigator.userAgent) && '__TAURI_INTERNALS__' in window) {
  try { install(); } catch { /* no window: as before */ }
}
