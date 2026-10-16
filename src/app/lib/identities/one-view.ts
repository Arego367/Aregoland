/**
 * 3301 (H5e): the start into the ONE view.
 *
 * Aras (3217co): one app, one inbox, no switching. Until H5 a separated profile
 * was a namespace of its own — switching put the active one away under
 * `__p_<id>__` and brought another back (`profiles.ts`). The page now runs
 * every identity at once (H1–H4), so the start does two things, once per device
 * and again whenever something is left:
 *
 *  1. {@link returnToMainNamespace} — before anything is loaded: if a separated
 *     profile is the active namespace, the main identity's namespace comes back
 *     (the switch's move machinery, one last time) and the app starts again.
 *     The profile's namespace lies in its stand afterwards like any other.
 *  2. {@link mergeProfileStandsIntoOneView} — after the device sync and every
 *     pot are registered (the merge announces what it adds, `profile-merge.ts`):
 *     every stand is merged with all its classes. A stand whose identity is not
 *     in the registry yet stays and is tried at the next start.
 *
 * From then on the page is always the main identity.
 */

import type { StandKeyClass } from './profile-merge-plan';

const ALL_CLASSES: ReadonlySet<StandKeyClass> = new Set(['identity', 'relation', 'setting', 'shared', 'own', 'union']);

/**
 * Before the identity is loaded. `'switched'` = the main namespace came back
 * and the caller reloads; `'stay'` = the page already is the main identity (or
 * there is no main namespace to come back to — none listed, or its stand is
 * not on this device —, or the device refused the move —
 * then nothing moved and the next start tries again).
 */
export async function returnToMainNamespace(): Promise<'stay' | 'switched'> {
  const profiles = await import('@/app/lib/profiles');
  const active = profiles.getActiveProfileId();
  const listed = profiles.listProfiles();
  const activeMeta = listed.find((p) => p.id === active);
  if (!active || !activeMeta?.isSeparated) return 'stay';
  // The active profile's keys are read from the live namespace while it is
  // still there — after the move they come from its stand.
  profiles.syncIdentityRegistry();
  // 3347f: only a main whose stand lies here. A listed main whose
  // `__p_<id>__` keys are gone would be restored as an empty namespace, and
  // the device would boot as a fresh account (the guard `leaveDeletedProfile`
  // had before H5).
  const hasStand = (id: string) => localStorage.getItem(`${profiles.profileSnapshotPrefix(id)}aregoland_identity`) != null;
  const main = [...listed, ...profiles.listOrphanProfileSnapshots()].find((p) => !p.isSeparated && p.id !== active && hasStand(p.id));
  if (!main) return 'stay';
  try {
    profiles.switchProfile(main.id);
    return 'switched';
  } catch {
    return 'stay';
  }
}

/** What the start merged (for the diagnosis — no content). */
export interface OneViewReport {
  merged: string[];
  waiting: string[];
}

/** After every pot is registered: every stand into the one view. */
export async function mergeProfileStandsIntoOneView(): Promise<OneViewReport> {
  const profiles = await import('@/app/lib/profiles');
  const { mergeStand, standKeyNames } = await import('./profile-merge');
  const { getIdentity } = await import('./registry');
  const report: OneViewReport = { merged: [], waiting: [] };
  const active = profiles.getActiveProfileId();
  const activeMeta = profiles.listProfiles().find((p) => p.id === active);
  // Still inside a profile's namespace (the move back did not go through): wait.
  if (activeMeta?.isSeparated) return report;
  profiles.syncIdentityRegistry();
  const metas = new Map([...profiles.listProfiles(), ...profiles.listOrphanProfileSnapshots()].map((p) => [p.id, p] as const));
  for (const id of profiles.listProfileStandIds()) {
    if (id === active) continue;
    const separated = metas.get(id)?.isSeparated ?? !!getIdentity(id);
    try {
      await mergeStand(id, { separated, classes: ALL_CLASSES });
    } catch { /* this stand waits for the next start */ }
    if (standKeyNames(id).length === 0) report.merged.push(id);
    else report.waiting.push(id);
  }
  return report;
}
