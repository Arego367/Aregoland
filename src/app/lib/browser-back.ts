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
 *
 * 5303h (P106): a reload keeps the history and its entries' state, but the new
 * page starts knowing nothing. It stood on our entry and laid a second one on
 * top; the first back then landed on the old entry, read its mark as „our own
 * entry came back" and did nothing — it took two presses. Every entry now
 * carries its own token: at the start the page takes over the entry it stands
 * on when that one is marked, and only the entry with the CURRENT token is
 * „ours"; landing on an older marked one is a back press like any other.
 */
import { handleDeviceBack } from "@/app/lib/device-back";

const MARK = "aregolandBack";

let armed = false;
let installed = false;
let awayFromHome: () => boolean = () => false;
/** The token of the entry this page laid (or took over); null while none. */
let token: string | null = null;

function newToken(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function currentState(): Record<string, unknown> {
  const state = window.history.state;
  return state && typeof state === "object" ? state : {};
}

function arm(): void {
  if (armed) return;
  armed = true;
  token = newToken();
  window.history.pushState({ ...currentState(), [MARK]: token }, "", window.location.href);
}

/** After a reload: the marked entry the page stands on is its own again. */
function adoptCurrentEntry(): void {
  if (!currentState()[MARK]) return;
  token = newToken();
  window.history.replaceState({ ...currentState(), [MARK]: token }, "", window.location.href);
  armed = true;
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
  adoptCurrentEntry();
  const onPop = () => {
    // Only the step off our entry is a back press (a hash link's own entry
    // coming back lands ON it). An older marked entry under ours is a step off.
    if (!armed || (token !== null && currentState()[MARK] === token)) return;
    armed = false;
    token = null;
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
    armed = false;
    token = null;
    awayFromHome = () => false;
  };
}
