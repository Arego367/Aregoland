/**
 * The test world: Aregoland on dev, beside the real one (3461v; Aras 3461l:
 * nothing done there ever touches the real world).
 *
 * In the browser the test world IS dev.aregoland.<tld> — its own origin, so
 * its own storage. Since 3653 no real app leads there (Aras 3653a: no test part
 * on a person's device): a browser member opens dev with the arrival mark, the
 * test app's shell (its own app beside the real one, `eu.aregoland.app.test`
 * and its kin) loads dev's page and answers `get_world` = `test`.
 *
 * dev.aregoland.com is not a way in: nginx sends its API to live's signaling
 * (deploy/nginx/aregoland.conf), so the test world from .com is dev.aregoland.eu.
 */

import { isPlaygroundHost } from '@/app/lib/playground-host';
import { isTauri } from '@/app/lib/tauri-bridge';
import { localKey, writeLocal } from '@/app/lib/local-store';

export function isTestWorld(host: string = location.hostname): boolean {
  return isPlaygroundHost(host);
}

/** The shell's answer to `get_world`; null = no shell, or one without worlds. */
let shellWorld: 'live' | 'test' | null = null;

/** Once at start: asks a test app's shell for its world. */
export async function initTestWorld(): Promise<void> {
  if (!isTauri()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const w = await invoke<string>('get_world');
    shellWorld = w === 'live' || w === 'test' ? w : null;
    // 3461ec: whoever shows the test mode (Band 0's playground line, the host) reads it again —
    // on the iPhone the dev page kept „Spielwiese" until something else changed.
    if (shellWorld === 'test' && typeof window !== 'undefined') window.dispatchEvent(new Event(TEST_MODE_EVENT));
  } catch (err) {
    shellWorld = null; // an older shell: `command get_world not found`
    // 3461db: on dev inside a shell this is a failed test world — keep the
    // reason where a tester can read it on the device (the page's own storage),
    // with the boot restore's, since nothing else reaches the outside then.
    if (isPlaygroundHost(typeof location !== 'undefined' ? location.hostname : '')) {
      const w = window as unknown as { __aregolandRestoreError?: string };
      writeLocal(SHELL_ERROR_KEY, JSON.stringify({
        at: new Date().toISOString(),
        getWorld: String((err as Error)?.message ?? err).slice(0, 300),
        restore: w.__aregolandRestoreError ?? null,
      }));
    }
  }
}

/** 3461db: why the shell did not answer on the test world's page (read on the device, never sent). */
const SHELL_ERROR_KEY = localKey('aregoland_testwelt_fehler', {
  stays: 'diagnostics',
  why: 'Warum die App-Hülle der Testwelt-Seite nicht antwortete (Fehlertext von get_world und der Start-Rückholung) — nur auf diesem Gerät, damit ein Prüfer ihn dort lesen kann (3461db).',
});

/** Fired when what decides the test mode changed (test-mode-state.ts re-exports it). */
export const TEST_MODE_EVENT = 'aregoland-testmode-changed';

/** What the shell said at `initTestWorld` — `test` when this start runs in a shell's test world. */
export function shellWorldNow(): 'live' | 'test' | null {
  return shellWorld;
}

/** The fragment that marks a browser member's arrival in the test world. */
export const ARRIVAL_MARK = 'testwelt=1';
