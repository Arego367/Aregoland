/**
 * The way into the test world with the person's own copy, and its arrival
 * (3461z, card 0.130). own-copy.ts decides WHAT goes; this file moves it.
 *
 *   enterWithOwnCopy()   real world: build the copy, then `enterTestWorld(copy)`
 *   takeArrivingCopy()   test world, at start: take the copy out of the
 *                        fragment (browser) or the shell's test store, and
 *                        keep it until the new account exists
 *   applyArrivingCopy()  test world, once the new account stands: feed it into
 *                        the merge path, then forget it
 */

import { applySyncState, buildFullState } from '@/app/lib/sync-engine';
import { loadIdentity } from '@/app/auth/identity';
import { dropLocal, localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { appStorageDelete, appStorageGet, isAppStorageAvailable } from '@/app/lib/native/app-storage';
import { copyAsState, HANDOVER_READY, OWN_COPY_POTS, ownCopyFromState, readHandover, readOwnCopy, type OwnCopy } from '@/app/lib/testmode/own-copy';
import { enterTestWorld, initTestWorld, isTestWorld, SHELL_COPY_KEY, type EnterOutcome } from '@/app/lib/testmode/test-world';
import { noteArrival, rememberLoaded } from '@/app/lib/testmode/test-mode-state';
import i18n, { hasChosenLanguage, knowsLanguage, setLanguage } from '@/i18n/i18n';
import { isChildAccount } from '@/app/lib/child-lock';

/** The copy between its arrival and the new account — read once, then dropped. */
const PENDING_COPY_KEY = localKey('aregoland_testwelt_kopie', {
  stays: 'transport',
  why: 'Die Kopie der eigenen Daten auf dem Weg in die Testwelt (3461z): sie liegt nur, bis das neue Testkonto steht, wird dann einmal eingespielt und gelöscht. Sie gehört der Testwelt dieses Geräts und reist nirgends hin.',
});

/** Real world: build the copy and go. */
export async function enterWithOwnCopy(): Promise<EnterOutcome> {
  // 3461bw: a child account never goes into the test world (the switch is not shown; this is the second bolt).
  if (isChildAccount()) return 'not-here';
  const me = loadIdentity()?.deviceId;
  const copy = ownCopyFromState(buildFullState((pot) => OWN_COPY_POTS.has(pot)), new Set(me ? [me] : []), new Date(), i18n.language);
  return enterTestWorld(copy);
}

/**
 * Test world, at start (main-app.tsx, before the language picker is decided).
 * True when a copy arrived and is now kept. Also marks the test mode on an
 * arrival through the switch, and opens the test world in the real world's
 * language.
 */
export async function takeArrivingCopy(): Promise<boolean> {
  if (!isTestWorld()) return false;
  // 3564: the fragment typed into an open tab (Safari on the test Mac) — no reload, no start.
  window.addEventListener('hashchange', () => {
    if (noteArrival(location.hash)) history.replaceState(history.state, '', location.pathname + location.search);
  });
  // A shell says its world before the first paint, so Band 0 knows the test mode at once.
  await initTestWorld();
  let copy: OwnCopy | null = null;
  if (location.hash) {
    const arrived = /(?:^#?|&)testwelt=1(?:&|$)/.test(location.hash);
    noteArrival(location.hash);
    if (arrived) {
      history.replaceState(history.state, '', location.pathname + location.search);
      // 3461bv: the copy comes by postMessage from the real app that opened this window.
      copy = await receiveHandover();
    }
  }
  if (!copy && isAppStorageAvailable()) {
    const bytes = await appStorageGet(SHELL_COPY_KEY).catch(() => null);
    if (bytes) {
      try { copy = readOwnCopy(JSON.parse(new TextDecoder().decode(bytes))); } catch { copy = null; }
      await appStorageDelete(SHELL_COPY_KEY).catch(() => {});
    }
  }
  if (!copy) return false;
  if (copy.lang && !hasChosenLanguage() && knowsLanguage(copy.lang)) await setLanguage(copy.lang).catch(() => {});
  return writeLocal(PENDING_COPY_KEY, JSON.stringify(copy));
}

/** How long the test world waits for its opener's copy before it starts without one. */
const RECEIVE_WAIT_MS = 10_000;

/** Says „ready" to the opener and takes the copy from it — from a live app origin only. */
function receiveHandover(): Promise<OwnCopy | null> {
  const opener = window.opener as Window | null;
  if (!opener) return Promise.resolve(null);
  return new Promise((resolve) => {
    const onMessage = (e: MessageEvent) => {
      const c = readHandover({ origin: e.origin, fromOpener: e.source === opener, data: e.data });
      if (!c) return;
      done(c);
    };
    const timer = setTimeout(() => done(null), RECEIVE_WAIT_MS);
    function done(c: OwnCopy | null) {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(c);
    }
    window.addEventListener('message', onMessage);
    // The „ready" carries nothing; the copy goes back to this origin only.
    opener.postMessage({ kind: HANDOVER_READY }, '*');
  });
}

/** Is a copy waiting for the new account? */
export function hasArrivingCopy(): boolean {
  return readLocal(PENDING_COPY_KEY) !== null;
}

/** Test world, once the new account stands: the copy into the merge path, then gone. */
export async function applyArrivingCopy(): Promise<boolean> {
  const raw = readLocal(PENDING_COPY_KEY);
  if (!raw) return false;
  let copy: OwnCopy | null = null;
  try { copy = readOwnCopy(JSON.parse(raw)); } catch { copy = null; }
  dropLocal(PENDING_COPY_KEY);
  if (!copy) return false;
  await applySyncState(copyAsState(copy), 'testkopie');
  rememberLoaded({ name: null, at: Date.now() });
  return true;
}
