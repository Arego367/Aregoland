// 5986e: the rules of taking an MLS Welcome (`welcome.ts`, 380a/3510ac/
// 3510dd/3301): which Welcome is looked at, what the sender's verdict leads
// to, how long and how many Welcomes are held until their house is known, and
// the gates before the join (only the identity this device is in that house,
// never over a group state already held). The held list's entries, the
// timers, the Signal store and the MLS calls stay in `welcome.ts`; the rules
// are the core's (`core/src/cards/house/mls_welcome_hold.rs`, house roles).

import { houseRoles, houseText as T } from '@/app/lib/core/house-core';

/** A Welcome is held this long waiting for its house (10 min) and at most this many at once (20). */
export function welcomeHoldLimits(): { ms: number; max: number } {
  return houseRoles<{ ms: number; max: number }>('welcomeHoldLimits', {});
}

/**
 * A Welcome to hold: the entry of the same house and sender it replaces
 * (`replace`, -1 = none), how many of the oldest go after it is added
 * (`shift`), and until when it is held (`until`).
 */
export function welcomeHoldAdd(held: Array<[string, string]>, spaceId: string, sender: string, now: number): { replace: number; shift: number; until: number } {
  return houseRoles<{ replace: number; shift: number; until: number }>('welcomeHoldAdd', { held: T(held), spaceId: T(spaceId), sender: T(sender), now: T(now) });
}

/** A held Welcome whose time ran out is let go without being judged. */
export function welcomeHoldExpired(until: number, now: number): boolean {
  return houseRoles<boolean>('welcomeHoldExpired', { until: T(until), now: T(now) });
}

/**
 * What a sender's verdict leads to: `join`, `hold` (the house is not known
 * yet) or `ignore` (not the founder). `held` = the Welcome was held already
 * (then only `founder` joins).
 */
export function welcomeVerdictAct(verdict: string, held: boolean): 'join' | 'hold' | 'ignore' {
  return houseRoles<'join' | 'hold' | 'ignore'>('welcomeVerdictAct', { verdict: T(verdict), held: T(held) });
}

/**
 * Whether a Welcome is looked at at all: its form (`shapeOk`, the core's
 * `isMlsWelcomeInner`) and — over a pair room — a sender, or — from the
 * house's node — the house it was sent for.
 */
export function welcomeTakeGate(args: { shapeOk: boolean; from: 'pair' | 'node'; senderDeviceId?: unknown; innerSpaceId?: unknown; spaceId?: unknown }): boolean {
  return houseRoles<boolean>('welcomeTakeGate', { args: T(args) });
}

/**
 * The gates before the join, in turn: `identity` — only the identity this
 * device is in that house takes it (`other-identity`); `group` — never over a
 * group state already held (`held`, the Welcome counts as taken). `go` = on.
 */
export function welcomeJoinGate(args: { at: 'identity'; myDeviceId: string; houseDeviceId: string | null } | { at: 'group'; hasGroup: boolean }): 'other-identity' | 'held' | 'go' {
  return houseRoles<'other-identity' | 'held' | 'go'>('welcomeJoinGate', { args: T(args) });
}
