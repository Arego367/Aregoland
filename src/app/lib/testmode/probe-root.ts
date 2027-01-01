/**
 * 5903 — a React root a test scenario draws into, torn down when the run ends,
 * also when it never ends by itself.
 *
 * A scenario that draws a surface (a sheet, a dialog, an off-screen probe)
 * removes it in its own `finally`. When the scenario hangs past its time
 * (kind2's hidden window stops `requestAnimationFrame`), the runner gives up on
 * it and goes on — the `finally` never runs, and the surface stays on the
 * person's screen until the app reloads: 5903, the „Testlauf" sheet of
 * `connection.dialog-centre` (timed out 02:25Z) still stood open 1.5 h later
 * and `connection.device-back` went red on it. The runner aborts `ctx.signal`
 * when the time is up; this root goes with that abort.
 *
 * Every scenario root is made here — `scripts/check-probe-root.mjs` (in
 * `pnpm build`) refuses a `createRoot` anywhere else in the test mode.
 */

import { createRoot, type Root } from 'react-dom/client';

export interface ProbeRoot {
  host: HTMLDivElement;
  root: Root;
  /** Unmounts and removes the host; safe to call more than once. */
  done(): void;
}

export function probeRoot(signal: AbortSignal, css?: string, attrs?: Readonly<Record<string, string>>): ProbeRoot {
  const host = document.createElement('div');
  if (css) host.style.cssText = css;
  for (const [k, v] of Object.entries(attrs ?? {})) host.setAttribute(k, v);
  document.body.appendChild(host);
  const root = createRoot(host);
  let gone = false;
  const done = () => {
    if (gone) return;
    gone = true;
    signal.removeEventListener('abort', done);
    try { root.unmount(); } catch { /* already unmounted */ }
    host.remove();
  };
  if (signal.aborted) queueMicrotask(done);
  else signal.addEventListener('abort', done, { once: true });
  return { host, root, done };
}

/** So long may a check that draws hold the page in one go, and so long is the page free then. */
const HOLD_MS = 500;
const FREE_MS = 300;
const LONG_AGO_MS = 5_000;
let freeAt = -Infinity;

/**
 * 6957: a check that draws many surfaces calls this between two of them. In one
 * go it holds the page for their whole sum: up to 44 call screens held the
 * Linux app for 7 to 14 s, and `connection.page-load` was red for it. The page
 * counts as free only when a pulse of that measuring (every 200 ms) is taken on
 * time, so a bare `setTimeout(0)` does not end the block. Never call it inside
 * the look at one surface: what is measured there belongs to one moment.
 *
 * `rest`: how many times as long as it was held the page is free. A check that
 * works for more than some 10 s in all gives 4: with the short pause alone the
 * page was busy for 27 to 35 % of a minute, and from 25 % on it counts as busy.
 */
export async function breathe(signal: AbortSignal, rest = 0): Promise<void> {
  const held = performance.now() - freeAt;
  if (held < HOLD_MS) return;
  // Long since the last pause: another check ran then, or none.
  const free = held < LONG_AGO_MS ? Math.max(FREE_MS, rest * held) : FREE_MS;
  await new Promise<void>((r) => setTimeout(r, free));
  freeAt = performance.now();
  signal.throwIfAborted();
}
