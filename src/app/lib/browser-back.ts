/**
 * 4114: the browser's back follows the in-app back, as the Android device back
 * does (device-back.ts).
 *
 * The app keeps no history entry per screen, so the browser's back used to
 * leave the app from any screen. Now, while the app stands anywhere but its
 * start page, ONE extra entry on the same address lies on top of the history.
 * Back takes that entry away — a move inside the same document, so it arrives
 * here as `popstate` — and the page answers it exactly like a device back
 * press: {@link handleDeviceBack} presses the visible back arrow. Is the app
 * still away from its start page afterwards, the entry comes back. On the
 * start page there is no entry, and back leaves the app as before.
 *
 * The demo has its own back trap (demo-boot.ts) and is left out.
 */
import { handleDeviceBack } from "@/app/lib/device-back";

const MARK = "aregolandBack";

let armed = false;
let installed = false;
let awayFromHome: () => boolean = () => false;

function arm(): void {
  if (armed) return;
  armed = true;
  const state = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
  window.history.pushState({ ...state, [MARK]: true }, "", window.location.href);
}

/** Lays the extra entry while the app is away from its start page. */
export function syncBrowserBack(): void {
  if (!installed) return;
  if (awayFromHome()) arm();
}

/** Starts listening; `away` answers whether the app stands off its start page. */
export function installBrowserBack(away: () => boolean): () => void {
  if (installed) return () => {};
  installed = true;
  awayFromHome = away;
  const onPop = () => {
    // Only the step off our entry is a back press (a hash link's own entry
    // coming back lands ON it).
    if (!armed || window.history.state?.[MARK]) return;
    armed = false;
    if (!handleDeviceBack()) {
      // Nothing in the page took it (start page, a top level of its own):
      // back leaves, one entry further.
      window.history.back();
      return;
    }
    // The press may only have closed a sheet; the screen change it caused
    // has rendered by the next task.
    window.setTimeout(syncBrowserBack, 0);
  };
  window.addEventListener("popstate", onPop);
  return () => {
    window.removeEventListener("popstate", onPop);
    installed = false;
    awayFromHome = () => false;
  };
}
