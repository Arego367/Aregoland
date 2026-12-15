// 5986b: the rules of a switch run (`auto-switch.ts`) — when the founder's
// device stops before the MLS work and with which answer, which group work a
// membership reconcile does and in which order (removes before adds, 586be),
// and how a run's outcome is named. The MLS calls, the key packages and the
// per-house in-flight set stay in `auto-switch.ts`; the decisions are the
// core's (`core/src/cards/house/mls_switch.rs`, asked as house roles).

import { houseRoles, houseText as T } from '@/app/lib/core/house-core';

/** Which run asks: the bootstrap (1216/340a) or the membership reconcile (340c). */
export type MlsSwitchRun = 'bootstrap' | 'reconcile';

/** The answer a run stops with — `{triggered, reason, …}`, as `auto-switch.ts` returns it. */
export interface MlsSwitchStop {
  triggered: boolean;
  reason: string;
  addedDevices?: number;
  removedDevices?: number;
  newEpoch?: number;
  pendingMembers?: number;
}

/** One piece of group work of a reconcile, in the order it runs. */
export interface MlsReconcileWork {
  do: 'remove' | 'add';
  deviceIds: string[];
}

/**
 * Before anything is asked of the stores: the run's own gates. `acting` =
 * this device acts for the founder now; `eligible` = the switch's own
 * condition (`shouldRunSwitch`), read only for the bootstrap; `inFlight` =
 * a run on this house is going already (only the reconcile asks it).
 * `null` = go on.
 */
export function mlsSwitchGate(args: {
  run: MlsSwitchRun;
  acting: boolean;
  eligible?: boolean;
  encryptionProtocol?: unknown;
  inFlight?: boolean;
}): MlsSwitchStop | null {
  return houseRoles<MlsSwitchStop | null>('mlsSwitchGate', { run: T(args.run), acting: T(args.acting), eligible: T(args.eligible), encryptionProtocol: T(args.encryptionProtocol), inFlight: T(args.inFlight) }) ?? null;
}

/** Whether this device holds the house's group: the bootstrap stops when it does, the reconcile when it does not. */
export function mlsSwitchGroup(run: MlsSwitchRun, hasGroup: boolean): MlsSwitchStop | null {
  return houseRoles<MlsSwitchStop | null>('mlsSwitchGroup', { run: T(run), hasGroup: T(hasGroup) }) ?? null;
}

/** The bootstrap's own key package: without one, nothing is started. */
export function mlsBootstrapOwnKey(ownPublic: string | undefined): MlsSwitchStop | null {
  return houseRoles<MlsSwitchStop | null>('mlsBootstrapOwnKey', { ownPublic: T(ownPublic) }) ?? null;
}

/** The bootstrap's answer once its own group stands: `adds` devices got a leaf (`newEpoch` their commit's). */
export function mlsBootstrapDone(args: { adds: number; newEpoch?: number; pending: number }): MlsSwitchStop {
  return houseRoles<MlsSwitchStop>('mlsBootstrapDone', { adds: T(args.adds), newEpoch: T(args.newEpoch), pending: T(args.pending) });
}

/**
 * The reconcile's work from its plan (`planMlsMembership`): nothing when
 * nothing is missing and nothing stale (`stop`), else first the removes
 * (forward secrecy first — the one who left falls out of the key path as
 * early as can be), then the adds.
 */
export function mlsReconcileWork(args: {
  missing: string[];
  stale: string[];
  pending: number;
}): { stop: MlsSwitchStop | null; work: MlsReconcileWork[] } {
  return houseRoles<{ stop: MlsSwitchStop | null; work: MlsReconcileWork[] }>('mlsReconcileWork', { missing: T(args.missing), stale: T(args.stale), pending: T(args.pending) });
}

/** The reconcile's answer: `added`/`removed` devices, `newEpoch` the last commit's. */
export function mlsReconcileDone(args: {
  added: number;
  removed: number;
  newEpoch?: number;
  pending: number;
}): MlsSwitchStop {
  return houseRoles<MlsSwitchStop>('mlsReconcileDone', { added: T(args.added), removed: T(args.removed), newEpoch: T(args.newEpoch), pending: T(args.pending) });
}

// ── 5986c: the founder's hand-over (3301 U1b, 3347e) ───────────────────────

/** Which half of the hand-over: the old founder adds his successor, or the new one removes the old leaf. */
export type MlsHandoverWay = 'add' | 'remove';

/**
 * A hand-over's steps. `add`: lock → load (the old founder's group record) →
 * key (the successor's key package) → commit (the add; `true` = it gave a
 * Welcome) → publish → join (the successor joins here) and, when that fails,
 * removeSuccessor (its leaf goes again). `remove`: lock → load (the new
 * founder's record) → removeOld (`'none'` = the old one held no leaf) →
 * dropOld (his local group state). Rollbacks: restoreBefore (the record as
 * loaded), restorePublished (the record the members hold, the add).
 */
export type MlsHandoverAt =
  | 'lock' | 'load' | 'key' | 'commit' | 'publish' | 'join' | 'removeSuccessor'
  | 'removeOld' | 'dropOld' | 'restoreBefore' | 'restorePublished';

/** What comes after step `at` ended with `outcome`: the next step, or none and the hand-over's answer. */
export function mlsHandoverNext(args: {
  way: MlsHandoverWay;
  at: MlsHandoverAt;
  outcome: boolean | 'none';
}): { then: MlsHandoverAt | null; answer: boolean } {
  return houseRoles<{ then: MlsHandoverAt | null; answer: boolean }>('mlsHandoverNext', { way: T(args.way), at: T(args.at), outcome: T(args.outcome) });
}
