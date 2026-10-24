/**
 * 3386: a member leaves a Haus — the signed leave request.
 *
 * Until now a member or guest could not leave at all; only the founder or an
 * admin could remove someone (card 6.99). Leaving is therefore built as a
 * REQUEST to exactly that circle: the leaving member signs „member M (device D)
 * leaves Haus S at T", and the founder's or an admin's device applies it
 * through the same path as a removal by hand — tombstone, signed removal
 * notice, sender-key rotation, MLS remove, version bump
 * (`space-leave-sync.ts`).
 *
 * WHY A REQUEST AND NOT THE FAREWELL TOMBSTONE. `space-farewell.ts` (account
 * deletion) sends a plain sync with a tombstone on the own id. That works
 * best-effort for a device that is about to vanish, but a tombstone is
 * unsigned: a receiver cannot tell the member's own leave from a co-member
 * claiming it. And it leaves the keys alone — nobody rotates, so the person
 * who left could still read new messages. The request is signed and goes to
 * the one circle that may change the roster and rotate the keys.
 *
 * SIGNED BY THE ACCOUNT KEY of the identity the person has in that Haus
 * (`hausIdentity`), through the same chain as removal, role grant and death
 * (device id → device key → account key, 834). Own prefix `space-leave`, so no
 * signature of another statement of that chain reads as a leave.
 *
 * THE SENDER IS THE MEMBER. `device_id` is the signing device and must be the
 * envelope's authenticated sender and a device of the roster row `member_id`
 * (a member's sibling device may leave for the member, 1221 — with the
 * account all of its devices go, as on a removal).
 *
 * THE FOUNDER CANNOT LEAVE THIS WAY. A Haus never loses its founder by a
 * tombstone (`mergeSpaceRoster`); the founder hands the role over first
 * (6.76) or closes the Haus (6.87). Both create and verify refuse it.
 *
 * A RE-JOIN BEATS AN OLD LEAVE. A request signed before the membership began
 * (a pending leave that arrives after the person was invited again) is stale
 * ({@link leaveIsCurrent}) — the same weighing as for a removal, but against
 * `joinedAt` only: a role change after the request does not make it stale.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from '@/app/lib/account-key-cert';
import { getAccountPublicKeyJwk, signWithAccountKey } from '@/app/lib/account-key';
import { rolesMayRemoveMembers } from '@/app/lib/space-removal';
import { memberDeviceIds, memberHasDevice, memberRoleList, type Space, type SpaceMember } from '@/app/lib/spaces-domain';

/** The signed statement „member M leaves Haus S". Self-carrying. */
export interface SpaceLeave {
  v: 1;
  space_id: string;
  /** The roster row that leaves (the member id). */
  member_id: string;
  /** The signing device — the envelope's sender, a device of `member_id`. */
  device_id: string;
  /** The Haus's founder as the member knew it — the anchor of the check. */
  founder_id: string;
  /** When the member left (ms). In the signed string. */
  left_at: number;
  identity_public_key_jwk: JsonWebKey;
  account_key_jwk: JsonWebKey;
  account_key_cert: string;
  account_signature: string;
}

/** Canonical signing string — own prefix (cross-protocol protection). */
export function spaceLeaveCanonical(
  l: Pick<SpaceLeave, 'space_id' | 'member_id' | 'device_id' | 'founder_id' | 'left_at'>,
): string {
  return `space-leave|${l.space_id}|${l.member_id}|${l.device_id}|${l.founder_id}|${l.left_at}`;
}

/** The same clock slack as for removal and role grants — and for a re-join against a leave. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Signs the leave as this device's identity in that Haus. `null` when it
 * cannot be signed (no account key, touch cancelled) or when the member is
 * the founder.
 */
export async function createSpaceLeave(args: {
  spaceId: string;
  memberId: string;
  founderId: string;
  allowTouch?: boolean;
  now?: number;
}): Promise<SpaceLeave | null> {
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity?.deviceId || !identity.publicKeyJwk || !accountKeyJwk) return null;
  if (!args.spaceId || !args.memberId || !args.founderId) return null;
  if (args.memberId === args.founderId || identity.deviceId === args.founderId) return null;
  const cert = await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? true }, identity.deviceId);
  if (!cert) return null;
  const base = {
    space_id: args.spaceId,
    member_id: args.memberId,
    device_id: identity.deviceId,
    founder_id: args.founderId,
    left_at: typeof args.now === 'number' ? args.now : Date.now(),
  };
  const account_signature = await signWithAccountKey(spaceLeaveCanonical(base), identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    identity_public_key_jwk: identity.publicKeyJwk,
    account_key_jwk: accountKeyJwk,
    account_key_cert: cert,
    account_signature,
  };
}

/**
 * The applier's check against its OWN Haus state: the founder it knows, the
 * roster row it has, and the envelope's authenticated sender. Nothing that
 * travelled with the request decides who the member is.
 *
 * `row` is the local roster row of `member_id`, or null when this device has
 * none any more (already applied) — then only the signature chain is checked,
 * so that a repeat can be confirmed.
 */
export async function verifySpaceLeave(
  leave: SpaceLeave | null | undefined,
  expected: {
    spaceId: string;
    founderId: string | undefined;
    senderDeviceId: string;
    row: SpaceMember | null | undefined;
    now?: number;
  },
): Promise<boolean> {
  const l = leave;
  if (!l || l.v !== 1) return false;
  if (!expected.spaceId || !expected.founderId || !expected.senderDeviceId) return false;
  if (l.space_id !== expected.spaceId) return false;
  if (l.founder_id !== expected.founderId) return false;
  if (typeof l.member_id !== 'string' || !l.member_id) return false;
  if (l.device_id !== expected.senderDeviceId) return false;
  // The founder does not leave by request.
  if (l.member_id === l.founder_id || l.device_id === l.founder_id) return false;
  if (typeof l.left_at !== 'number' || !Number.isFinite(l.left_at)) return false;
  const now = typeof expected.now === 'number' ? expected.now : Date.now();
  if (l.left_at > now + FUTURE_TOLERANCE_MS) return false;
  if (expected.row) {
    if (expected.row.deviceId !== l.member_id) return false;
    if (!memberHasDevice(expected.row, l.device_id)) return false;
    if (memberRoleList(expected.row).includes('founder')) return false;
  }
  return verifyStoredAccountKeyChain({
    senderDeviceId: l.device_id,
    identityPublicKeyJwk: l.identity_public_key_jwk,
    accountKeyJwk: l.account_key_jwk,
    accountKeyCert: l.account_key_cert,
    payload: spaceLeaveCanonical(l),
    accountSignature: l.account_signature,
  });
}

/**
 * Was the request signed during THIS membership? A membership that began
 * after the request (re-invited) makes it stale. Without a `joinedAt` the
 * request counts.
 *
 * 3773: `joinedAt` is the approver's clock, `left_at` the leaver's — two
 * devices. A leave seconds after the join (house.family: approve, receipt,
 * leave) from a device whose clock ran a few seconds behind read as „signed
 * before the membership": answered `done`, the member kept in the roster. So
 * the membership has to have begun more than the clock slack after the
 * request; a re-invite inside that window is not one a leave request can
 * outrun (it needs the leave applied, a new code and a new approval).
 */
export function leaveIsCurrent(leave: Pick<SpaceLeave, 'left_at'>, row: { joinedAt?: string } | null | undefined): boolean {
  const joined = row?.joinedAt ? Date.parse(row.joinedAt) : NaN;
  if (!Number.isFinite(joined)) return true;
  return joined <= leave.left_at + FUTURE_TOLERANCE_MS;
}

/**
 * Who may apply a leave: the founder and every member whose roles carry
 * `removeMembers` by the LOCAL rights table — each with all of its devices,
 * without the leaving member's own. The same circle that may press „remove".
 */
export function leaveTargets(space: Pick<Space, 'founderId' | 'members' | 'customRoles'>, leavingMemberId: string): string[] {
  const out = new Set<string>();
  const members = space.members ?? [];
  const leaving = members.find((m) => m?.deviceId === leavingMemberId);
  const own = new Set(leaving ? memberDeviceIds(leaving) : [leavingMemberId]);
  for (const m of members) {
    if (!m?.deviceId || m.deviceId === leavingMemberId) continue;
    const may = m.deviceId === space.founderId || rolesMayRemoveMembers(memberRoleList(m), space.customRoles);
    if (!may) continue;
    for (const id of memberDeviceIds(m)) {
      if (id && id !== 'aregoland' && !own.has(id)) out.add(id);
    }
  }
  // The founder is the anchor even when its row is missing from this copy.
  if (space.founderId && !own.has(space.founderId)) out.add(space.founderId);
  return [...out];
}
