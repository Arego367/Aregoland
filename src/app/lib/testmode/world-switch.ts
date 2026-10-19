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
import { copyAsState, copyFromFragment, OWN_COPY_POTS, ownCopyFromState, readOwnCopy, type OwnCopy } from '@/app/lib/testmode/own-copy';
import { enterTestWorld, isTestWorld, SHELL_COPY_KEY } from '@/app/lib/testmode/test-world';

/** The copy between its arrival and the new account — read once, then dropped. */
const PENDING_COPY_KEY = localKey('aregoland_testwelt_kopie', {
  stays: 'transport',
  why: 'Die Kopie der eigenen Daten auf dem Weg in die Testwelt (3461z): sie liegt nur, bis das neue Testkonto steht, wird dann einmal eingespielt und gelöscht. Sie gehört der Testwelt dieses Geräts und reist nirgends hin.',
});

/** Real world: build the copy and go. */
export async function enterWithOwnCopy(): Promise<void> {
  const me = loadIdentity()?.deviceId;
  const copy = ownCopyFromState(buildFullState((pot) => OWN_COPY_POTS.has(pot)), new Set(me ? [me] : []));
  await enterTestWorld(copy);
}

/** Test world, at start. True when a copy arrived and is now kept. */
export async function takeArrivingCopy(): Promise<boolean> {
  if (!isTestWorld()) return false;
  let copy: OwnCopy | null = null;
  if (location.hash) {
    copy = copyFromFragment(location.hash);
    // The fragment goes out of the address at once — not left in the history.
    if (copy) history.replaceState(history.state, '', location.pathname + location.search);
  }
  if (!copy && isAppStorageAvailable()) {
    const bytes = await appStorageGet(SHELL_COPY_KEY).catch(() => null);
    if (bytes) {
      try { copy = readOwnCopy(JSON.parse(new TextDecoder().decode(bytes))); } catch { copy = null; }
      await appStorageDelete(SHELL_COPY_KEY).catch(() => {});
    }
  }
  if (!copy) return false;
  return writeLocal(PENDING_COPY_KEY, JSON.stringify(copy));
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
  return true;
}
