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
