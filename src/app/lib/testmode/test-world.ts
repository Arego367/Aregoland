/**
 * The test world: Aregoland on dev, beside the real one (3461v; Aras 3461l:
 * the switch only changes the server, and nothing done there ever touches the
 * real world).
 *
 * In the browser the test world IS dev.aregoland.<tld> — its own origin, so
 * its own storage by construction: the real account and everything in it stay
 * where they are, and coming back finds them unchanged. An app shell keeps the
 * worlds apart itself (Android 3461w, iOS 3461x, desktop 3461y): it answers
 * `get_world`, and `set_world` takes it into the other world — the page never
 * navigates there. A shell without the pair is not offered the switch
 * (`canSwitchHere`, after `initTestWorld`).
 *
 * dev.aregoland.com is not a way in: nginx sends its API to live's signaling
 * (deploy/nginx/aregoland.conf), so the test world from .com is dev.aregoland.eu.
 */

import { isPlaygroundHost } from '@/app/lib/playground-host';
import { isTauri } from '@/app/lib/tauri-bridge';
import { localKey, writeLocal } from '@/app/lib/local-store';
import { HANDOVER_COPY, isHandoverReady, type OwnCopy } from '@/app/lib/testmode/own-copy';

export function isTestWorld(host: string = location.hostname): boolean {
  return isPlaygroundHost(host);
}

/** The other world's origin for this host: real → test, test → real. */
export function otherWorldOrigin(host: string): string {
  const tld = /\.aregoland\.(eu|de|com)$/.exec(host)?.[1] ?? 'eu';
  if (isPlaygroundHost(host)) return `https://app.aregoland.${tld === 'com' ? 'eu' : tld}`;
  return `https://dev.aregoland.${tld === 'de' ? 'de' : 'eu'}`;
}

/** The shell's answer to `get_world`; null = no shell, or one without worlds. */
let shellWorld: 'live' | 'test' | null = null;

/** Once before the switch is offered: asks a shell whether it keeps worlds apart. */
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

/** Only where the worlds really are apart: the browser, or a shell that keeps them apart. */
export function canSwitchHere(): boolean {
  if (!isTauri()) return true;
  return shellWorld !== null;
}

function go(origin: string, hash = ''): void {
  location.assign(`${origin}/${hash ? `#${hash}` : ''}`);
}

/** The fragment that marks an arrival through the switch (browser). */
export const ARRIVAL_MARK = 'testwelt=1';

/** The shell's key in the TEST world's file store where an arriving copy lies (3461z). */
export const SHELL_COPY_KEY = 'testwelt/kopie.json';

async function shellSetWorld(world: 'live' | 'test', copy?: OwnCopy): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_world', copy ? { world, copy: JSON.stringify(copy) } : { world });
}

/** How long the real world waits for the test world's „ready" (3461bv). */
export const HANDOVER_WAIT_MS = 60_000;

/**
 * Into the test world. The real data stay untouched on this device; `copy`
 * (3461z, own-copy.ts) goes along — in a shell through `set_world`, which lays
 * it into the test world's own file store (`SHELL_COPY_KEY`); in the browser
 * (3461bv) the test world opens in a new window and gets the copy by
 * `postMessage` after its „ready", to its origin only — never in an address.
 * The real app stays as it is in this window.
 */
export type EnterOutcome = 'shell' | 'opened' | 'blocked' | 'not-here';

export async function enterTestWorld(copy?: OwnCopy): Promise<EnterOutcome> {
  if (!canSwitchHere() || isTestWorld()) return 'not-here';
  if (isTauri()) { await shellSetWorld('test', copy); return 'shell'; }
  const origin = otherWorldOrigin(location.hostname);
  // `testwelt=1` marks the arrival as the test mode's (not any visit to the playground); it carries nothing else.
  const win = window.open(`${origin}/#${ARRIVAL_MARK}`, '_blank');
  // A blocked window is said in the dialog (3461cc) — this window stays the real app.
  if (!win) return 'blocked';
  if (!copy) return 'opened';
  const onMessage = (e: MessageEvent) => {
    if (!isHandoverReady({ origin: e.origin, fromOpened: e.source === win, data: e.data }, origin)) return;
    window.removeEventListener('message', onMessage);
    clearTimeout(timer);
    win.postMessage({ kind: HANDOVER_COPY, copy }, origin);
  };
  const timer = setTimeout(() => window.removeEventListener('message', onMessage), HANDOVER_WAIT_MS);
  window.addEventListener('message', onMessage);
  return 'opened';
}

/** Back to the real world, as it was left. */
/**
 * Was this test window opened by the real app's switch (3461cf)? Then it may
 * close itself; one opened by a typed address or a bookmark may not. The
 * opener stays known over a reload, so the back row's sentence is true before
 * the tap.
 */
export function testWindowOpenedByApp(): boolean {
  return typeof window !== 'undefined' && window.opener != null;
}

/**
 * Back to the real world. A shell restarts into it; in the browser (3461cc)
 * the test window closes — the real app is the window that opened it. A test
 * window the app did not open goes to the real app in itself (3461cf).
 */
export async function leaveTestWorld(): Promise<void> {
  if (!isTestWorld()) return;
  if (isTauri()) return shellSetWorld('live');
  if (testWindowOpenedByApp()) {
    window.close();
    // Closing can still be refused; then the window goes, as the other case.
    setTimeout(() => { if (!window.closed) go(otherWorldOrigin(location.hostname)); }, 300);
    return;
  }
  go(otherWorldOrigin(location.hostname));
}
