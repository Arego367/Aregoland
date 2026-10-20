/**
 * Saving the test data of this device as a profile of its role, and loading
 * one back („wie aus einem Nest“, Aras 3461l; designer 3461ck). A profile is
 * the same kind of copy as the switch's (own-copy.ts): profile, settings,
 * own appointments, own notes — never other people's.
 */

import { applySyncState, buildFullState } from '@/app/lib/sync-engine';
import { loadIdentity } from '@/app/auth/identity';
import { OWN_COPY_POTS, ownCopyFromState, profileLoadState, readOwnCopy } from '@/app/lib/testmode/own-copy';
import { fetchProfile, saveProfileOnServer } from '@/app/lib/testmode/roles-api';
import { rememberLoaded } from '@/app/lib/testmode/test-mode-state';

function currentCopy() {
  const me = loadIdentity()?.deviceId;
  return ownCopyFromState(buildFullState((pot) => OWN_COPY_POTS.has(pot)), new Set(me ? [me] : []));
}

export async function saveCurrentAsProfile(name: string): Promise<boolean> {
  return saveProfileOnServer(name.trim(), currentCopy());
}

/** Replaces this device's test data by profile `name`. False when it could not be had. */
export async function loadProfile(name: string, now = new Date()): Promise<boolean> {
  const copy = readOwnCopy(await fetchProfile(name));
  if (!copy) return false;
  await applySyncState(profileLoadState(currentCopy().pots, copy, now.toISOString()), 'testprofil');
  rememberLoaded({ name, at: now.getTime() });
  return true;
}
