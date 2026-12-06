/**
 * 3301 (U1b, rule A — CEO 3301cl): a member of a Haus continues under another
 * of the person's own identities — the main profile shows itself in a Haus
 * that knew a profile, or a profile takes over a membership the main profile
 * had. The Haus keeps the person: role, points, joinedAt and rewards stay on
 * the roster entry; only its id, name and AL-ID change. Whoever is in that
 * Haus sees that the two names are one person (the hint before the swap says
 * so); nobody in any other Haus learns anything — the statement goes to this
 * Haus's founder only, and only this Haus's binding changes.
 *
 * THE STATEMENT. `space-member-continue|<space>|<old>|<new>|<at>`, signed by
 * the account key of BOTH identities (each through its own chain, device id →
 * device key → account key). Sent from the OLD id (the founder's line to it is
 * a member's line) to the founder, with the new identity's Signal bundle.
 *
 * THE FOUNDER applies it without asking when: both chains hold, the old id is
 * a member and not the founder (the founder's own swap is 3301cs), the new id
 * is neither a member nor removed, the old id carries no active soft block
 * in this Haus (else the swap would leave the block behind), and the server
 * confirms both ids are one person and the new one passes the house's age
 * door (3005x, `POST /space-member-continue/verify` — two valid chains alone
 * prove two willing identities, not one person). Applying:
 * re-key the entry and what in the Haus names the old id, tombstone the old
 * id (ONLY the tombstone — a signed removal would make the person's device
 * clear the Haus), a role grant for the new id, room rights moved, the new
 * bundle learned, the reader list republished, sender keys rotated, MLS
 * reconciled. Then it confirms to the old id.
 *
 * THE MEMBER keeps the statement pending until the founder confirms — the
 * server relays a Haus message only to a founder online right now — and sends
 * it again at every opening of the Haus. On the confirmation it rebinds the
 * Haus (`bindIdentity` / `leaveBinding`), re-keys its own copy the same way,
 * drops the old identity's MLS record and asks the founder for the Haus state.
 * A refusal ends the pending statement with its reason.
 */

import { loadIdentity, normalizeAlId, getSigningKey, type UserIdentity } from '@/app/auth/identity';
import { ensureAccountKeyCert, verifyAccountKeyChain, getAccountKeyCertSig } from '@/app/lib/account-key-cert';
import { getAccountPublicKeyJwk, signWithAccountKey } from '@/app/lib/account-key';
import { hausIdentity, HAUS_KIND, ownIdentityForDevice } from '@/app/lib/identities/haus-identity';
import { readIdentityKeys } from '@/app/lib/identities/keys';
import { bindIdentity, bindingFor, leaveBinding } from '@/app/lib/identities/registry';
import { ownAlIdAs, ownShareableNameAs } from '@/app/lib/app-helpers';
import { sendSpaceSync, requestSpaceSyncFromFounder } from '@/app/lib/spaces-api';
import {
  SPACES_KEY, memberRoleList,
  type Space, type SpaceMember,
} from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { localKey, placeLocal, readLocal } from '@/app/lib/local-store';
import { ownBundleOffer, learnPeerBundleOffer, isPeerBundleOffer, type PeerBundleOffer } from '@/app/lib/space-bundle-exchange';
import { loadLocalSignalBundle } from '@/app/lib/signal/local-bundle-mirror';
import { listSpaceSoftBlocks } from '@/app/lib/soft-blocks';
import { signData } from '@/app/auth/crypto';
import { actsForFounder, isFounderDevice } from "@/app/lib/founder-acting";
import { houseRoles, houseRolesAct, houseRolesAsync, houseText as T, type HouseSyncRules } from '@/app/lib/core/house-core';

// 4010t: the statement, its check, the re-key and the pending list run on the
// core (`core/src/cards/house/member_continue.rs`, card 6 6.141 part 3i).
// Asked of this side: card 2's chain check, an identity's account key
// certificate (made on its first need), its public account key, the
// signature, its name and AL-ID in a house and its Signal bundle offer. The
// identities, the soft-block question, the house sync and the change event
// stay here.
const RULES: HouseSyncRules = {
  fullChain: (sender: string, identity: JsonWebKey, account: JsonWebKey, cert: string, payload: string, sig: string) =>
    verifyAccountKeyChain({ senderDeviceId: sender, identityPublicKeyJwk: identity, accountKeyJwk: account, accountKeyCert: cert, payload, accountSignature: sig }),
  cert: async (allowTouch: boolean, deviceId: string) => getAccountKeyCertSig(deviceId) ?? await ensureAccountKeyCert({ allowTouch }, deviceId),
  // The key and the name cross as JSON text: their members keep their order.
  accountKey: (deviceId: string) => {
    const jwk = getAccountPublicKeyJwk(deviceId);
    return jwk ? JSON.stringify(jwk) : null;
  },
  sign: (canonical: string, deviceId: string) => signWithAccountKey(canonical, deviceId),
  nameOf: (deviceId: string) => {
    const alId = ownAlIdAs(deviceId) ?? undefined;
    return JSON.stringify({ name: ownShareableNameAs(deviceId) ?? '', ...(alId ? { alId } : {}) });
  },
  bundle: (deviceId: string) => {
    const identity = ownIdentityForDevice(deviceId) ?? (loadIdentity()?.deviceId === deviceId ? loadIdentity() : null);
    const offer = identity ? ownBundleOffer(identity, loadLocalSignalBundle(deviceId)) : null;
    return offer ? JSON.stringify(offer) : null;
  },
};

/** The public half of an identity — all the core is handed of it. */
const publicOf = (identity: UserIdentity) => ({ deviceId: identity.deviceId, ...(identity.publicKeyJwk ? { publicKeyJwk: identity.publicKeyJwk } : {}) });

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';


export const SPACE_CONTINUE_CHANGED_EVENT = 'aregoland-space-continue-changed';

// ── Messages ─────────────────────────────────────────────────────────────────

/** One identity's half of the statement. */
export interface ContinueSide {
  device_id: string;
  identity_public_key_jwk: JsonWebKey;
  account_key_jwk: JsonWebKey;
  account_key_cert: string;
  account_signature: string;
}

export interface SpaceMemberContinueMessage {
  kind: 'space-member-continue';
  v: 1;
  space_id: string;
  at: number;
  old: ContinueSide;
  next: ContinueSide;
  /** The new identity's name and AL-ID in this Haus (a display, like the name message). */
  next_name: string;
  next_al_id?: string;
  /** The new identity's Signal bundle — the founder's line to it. */
  next_bundle?: PeerBundleOffer;
}

export type ContinueRefusal = 'blocked' | 'not-member' | 'taken' | 'founder' | 'invalid';

export interface SpaceMemberContinuedMessage {
  kind: 'space-member-continued';
  space_id: string;
  old_id: string;
  new_id: string;
  at: number;
  status: 'done' | 'refused';
  reason?: ContinueRefusal;
}

export function isSpaceMemberContinueMessage(p: unknown): p is SpaceMemberContinueMessage {
  return houseRoles<boolean>('isSpaceMemberContinueMessage', { p: T(p) });
}

export function isSpaceMemberContinuedMessage(p: unknown): p is SpaceMemberContinuedMessage {
  return houseRoles<boolean>('isSpaceMemberContinuedMessage', { p: T(p) });
}

/** Own prefix — no signature of another statement of the same chain reads as this one. */
export function spaceContinueCanonical(spaceId: string, oldId: string, newId: string, at: number): string {
  return houseRoles<string>('spaceContinueCanonical', { spaceId: T(spaceId), oldId: T(oldId), newId: T(newId), at: T(at) });
}

// ── Raw store access (the screen's helpers live in the component) ──────────

function readRawSpaces(): Space[] {
  try {
    const raw = JSON.parse(readLocal(SPACES_KEY) ?? '[]');
    return Array.isArray(raw) ? raw as Space[] : [];
  } catch { return []; }
}

function writeSpace(next: Space): boolean {
  const spaces = readRawSpaces();
  const idx = spaces.findIndex((s) => s?.id === next.id);
  if (idx < 0) return false;
  const all = spaces.slice();
  all[idx] = next;
  // 6024: a write the store refused but the catch-up shelf took IS the
  // device's Haus — every reader (`readLocal`) sees it and it survives a
  // restart. Calling that "not written" rolled the server back while the
  // device kept the new founder. Only a write that landed nowhere failed.
  if (placeLocal(SPACES_KEY, JSON.stringify(all)) === 'nowhere') return false;
  notifySpacesChanged();
  return true;
}

// ── The re-key (one function for founder and member) ────────────────────────

export interface ContinuePatch {
  displayName?: string;
  alId?: string;
  at: string;
}

/**
 * The Haus after `oldId` continues as `newId`: the entry keeps everything it
 * held (role, roles, points, joinedAt, rewards, last seen) under the new id;
 * what was proven for the old id (role grant, device list, bundle) goes and is
 * built anew for the new one; the old id gets the tombstone. Rooms and channels
 * that name the old id name the new one. A Haus that asks for the full name
 * keeps the typed name. `null` when the old id is no member here.
 */
export function continueMemberInSpace(space: Space, oldId: string, newId: string, patch: ContinuePatch): Space | null {
  return houseRoles<Space | null>('continueMemberInSpace', { space: T(space), oldId: T(oldId), newId: T(newId), patch: T(patch) });
}

// ── Signing (member side) ───────────────────────────────────────────────────

/** The own identity with this id: the page (`null`) or a profile whose keys lie here. */
function ownIdentityOf(identityId: string | null): UserIdentity | null {
  if (!identityId) return loadIdentity();
  const dev = readIdentityKeys(identityId)?.deviceId;
  return dev ? ownIdentityForDevice(dev) : null;
}

/** The new identity's name and AL-ID as they would stand in the Haus. */
function nameAndAlIdOf(identity: UserIdentity): { name: string; alId?: string } {
  const alId = ownAlIdAs(identity.deviceId) ?? undefined;
  return { name: ownShareableNameAs(identity.deviceId) ?? '', ...(alId ? { alId } : {}) };
}

export async function buildContinueStatement(args: {
  spaceId: string;
  from: UserIdentity;
  to: UserIdentity;
  allowTouch?: boolean;
  now?: number;
}): Promise<SpaceMemberContinueMessage | null> {
  const { from, to, ...rest } = args;
  return houseRolesAsync<SpaceMemberContinueMessage | null>('buildContinueStatement', { args: T({ ...rest, from: publicOf(from), to: publicOf(to) }) }, RULES);
}

/** Both halves hold: each id is its key's, each chain signs this very statement. */
export async function verifyContinueStatement(msg: SpaceMemberContinueMessage, now = Date.now()): Promise<boolean> {
  return houseRolesAsync<boolean>('verifyContinueStatement', { msg: T(msg), now: T(now) }, RULES);
}

// ── Pending (member side) ───────────────────────────────────────────────────

const PENDING_KEY = localKey('aregoland_space_continue_pending', {
  stays: 'transport',
  why: 'Eine unterschriebene Fortsetzungs-Aussage, die auf die Bestätigung des Gründers wartet; sie wird von diesem Gerät erneut gesendet.',
});

export interface PendingContinue {
  spaceId: string;
  /** The identity it continues as: a profile id, or `null` for the main profile. */
  toIdentityId: string | null;
  message: SpaceMemberContinueMessage;
  /** Set when the founder refused — the screen says why, then it is dropped. */
  refused?: ContinueRefusal;
}

function readPending(): PendingContinue[] {
  return houseRoles<PendingContinue[]>('listPendingContinuations', {});
}

/** The pending list changed (the core wrote it). */
function pendingChanged(): void {
  try { window.dispatchEvent(new CustomEvent(SPACE_CONTINUE_CHANGED_EVENT)); } catch { /* no window */ }
}

// The pending list is written by the core (`keepPending`, `pendingToSend`,
// `dismissContinuation`, `applyContinued`); its key's reach is declared here.
void PENDING_KEY;

/** Every pending (or refused) continuation on this device — for the profile page. */
export function listPendingContinuations(): PendingContinue[] {
  return readPending();
}

/** The pending (or refused) continuation of a Haus, if any. */
export function pendingContinuationOf(spaceId: string): PendingContinue | null {
  return houseRoles<PendingContinue | null>('pendingContinuationOf', { spaceId: T(spaceId) });
}

/** The screen read the refusal — it goes. */
export function dismissContinuation(spaceId: string): void {
  houseRolesAct<boolean>('dismissContinuation', { spaceId: T(spaceId) });
  pendingChanged();
}

export type StartContinueResult = 'sent' | 'waiting' | 'blocked' | 'not-possible';

/**
 * „Show <identity> in this Haus from now on." `toIdentityId` a profile id, or
 * `null` for the main profile. Signs, keeps it pending and sends it to the
 * founder; `waiting` = signed and kept, the founder is not reachable now (sent
 * again at the next opening of the Haus).
 */
export async function startSpaceContinuation(spaceId: string, toIdentityId: string | null): Promise<StartContinueResult> {
  const from = hausIdentity(spaceId);
  const to = ownIdentityOf(toIdentityId);
  // 3510ab: a founder device (any of them) moves as founder, not as member.
  const pre = houseRoles<'not-possible' | 'waiting' | 'go'>('continueStart', { spaceId: T(spaceId), from: T(from?.deviceId ?? null), to: T(to?.deviceId ?? null) });
  if (pre !== 'go' || !from || !to) return pre === 'go' ? 'not-possible' : pre;
  // The old identity may ask for its own blocks (it is their subject).
  try {
    const { listSoftBlocks } = await import('@/app/lib/soft-blocks');
    const own = await listSoftBlocks(from.deviceId, { callerId: from.deviceId, signingKey: getSigningKey(from), publicKeyJwk: from.publicKeyJwk });
    // 5202d: which block counts (this house, active, not run out) is the core's.
    if (houseRoles<boolean>('continueOwnBlocked', { blocks: T(own.blocks), spaceId: T(spaceId), now: T(new Date().toISOString()) })) return 'blocked';
  } catch { /* the founder checks it anyway */ }
  const message = await buildContinueStatement({ spaceId, from, to });
  if (!message) return 'not-possible';
  houseRolesAct<boolean>('keepPending', { spaceId: T(spaceId), toIdentityId: T(toIdentityId), message: T(message) });
  pendingChanged();
  return (await sendPendingContinuation(spaceId)) ? 'sent' : 'waiting';
}

/** Send the pending statement of a Haus again (at every opening). `true` = taken by the server. */
export async function sendPendingContinuation(spaceId: string): Promise<boolean> {
  // Sent from the OLD id: the binding has not moved yet, so the Haus identity is it.
  const out = houseRolesAct<{ to?: string; message?: SpaceMemberContinueMessage; dropped?: boolean }>('pendingToSend', { spaceId: T(spaceId), me: T(hausIdentity(spaceId)?.deviceId ?? null) });
  if (out.dropped) pendingChanged();
  if (!out.to || !out.message) return false;
  const res = await sendSpaceSync(out.to, out.message, { noFanout: true });
  return res.ok === true;
}

// ── Founder side ────────────────────────────────────────────────────────────

const APPLIED_KEY = localKey('aregoland_space_continue_applied', {
  stays: 'marker',
  why: 'Merker des Gründer-Geräts, welche Fortsetzungs-Aussagen es schon angewandt hat — eine erneut gesendete wird nur noch bestätigt.',
});

// 4010z: the applied marks are kept and read by the core (`applyContinuation`).
void APPLIED_KEY;

async function answer(founderSide: SpaceMemberContinueMessage, status: 'done' | 'refused', reason?: ContinueRefusal): Promise<void> {
  // 5202d: the answer's shape is the core's.
  const reply = houseRoles<SpaceMemberContinuedMessage>('continueReply', { msg: T(founderSide), status: T(status), reason: T(reason) });
  await sendSpaceSync(founderSide.old.device_id, reply, { noFanout: true }).catch(() => undefined);
}

/** 3347n: statements being applied right now (founder and member side). */
const inFlight = new Set<string>();

export type ApplyContinueResult = 'applied' | 'confirmed-again' | 'refused' | 'ignored' | 'retry-later';

/**
 * The founder's device: a continuation from `senderDeviceId` (Signal-
 * authenticated). Applies it, or refuses it with a reason; `retry-later` when
 * the soft-block question or the server's same-person check (3005x) got no
 * answer (the member sends it again).
 */
export async function applyIncomingSpaceContinuation(msg: SpaceMemberContinueMessage, senderDeviceId: string): Promise<ApplyContinueResult> {
  // 3347n: one copy at a time. `wasApplied` is read at the start and noted
  // after several awaits — two copies in flight both applied (sender keys
  // rotated and MLS reconciled twice). The second copy leaves it to the first,
  // which answers the member. 5202d: the sender check and the key (the
  // applied mark) are the core's.
  const key = houseRoles<string | null>('continueGuardKey', { msg: T(msg), senderDeviceId: T(senderDeviceId) });
  if (key === null || inFlight.has(key)) return 'ignored';
  inFlight.add(key);
  try {
    return await applyContinuationOnce(msg);
  } finally {
    inFlight.delete(key);
  }
}

async function applyContinuationOnce(msg: SpaceMemberContinueMessage): Promise<ApplyContinueResult> {
  // 4010z: every check, the re-key on the house as it stands at the end, the
  // role grant and the applied mark are the core's (`applyContinuation`).
  const space = readRawSpaces().find((s) => s?.id === msg.space_id);
  const me = hausIdentity(msg.space_id);
  // 3510ab: the founder device that acts right now applies it — one of them, not each.
  const acts = !!space && !!me && actsForFounder(space, me);
  const rules: HouseSyncRules = {
    ...RULES,
    blocks: async (oldId: string, spaceId: string) =>
      me ? listSpaceSoftBlocks(oldId, spaceId, { callerId: me.deviceId, signingKey: getSigningKey(me), publicKeyJwk: me.publicKeyJwk }) : null,
    confirm: (statement: SpaceMemberContinueMessage) => (me ? confirmContinuationOnServer(statement, me) : 'unconfirmed'),
    alId: (raw: unknown) => normalizeAlId(raw ?? null),
    learnBundle: async (newId: string, bundle: unknown) => {
      if (isPeerBundleOffer(bundle)) await learnPeerBundleOffer(newId, bundle);
      return null;
    },
    // The role the entry carries, proven for the new id (no touch here; the
    // founder's next opening signs what is missing).
    grant: async (spaceId: string, targetDeviceId: string, roles: string[]) => {
      const { createRoleGrant } = await import('@/app/lib/space-role-signature');
      const g = await createRoleGrant({ spaceId, targetDeviceId, roles: roles as never, allowTouch: false }).catch(() => null);
      return g ? JSON.stringify(g) : null;
    },
    founderDevice: (latest: Space) => !!me && isFounderDevice(latest, me),
  };
  const out = await houseRolesAsync<{ ret: ApplyContinueResult; reply?: 'done' | 'refused'; reason?: ContinueRefusal; space?: Space }>(
    'applyContinuation', { msg: T(msg), me: T(me?.deviceId ?? null), acts: T(acts) }, rules, true);
  if (out.ret === 'applied' && out.space && me) {
    notifySpacesChanged();
    await afterApply(out.space, me, msg.old.device_id, msg.next.device_id);
  }
  if (out.reply) await answer(msg, out.reply, out.reason);
  return out.ret;
}

/**
 * 3005x: asks the server whether the statement's two ids are one person and
 * the new one may pass the house's age door. `refused` only on the server's
 * own no (not one person, not allowed, a broken or expired statement); any
 * other answer — no line, the anchor not (yet) on this device, a limit —
 * is `unconfirmed`.
 */
async function confirmContinuationOnServer(msg: SpaceMemberContinueMessage, me: UserIdentity): Promise<'ok' | 'refused' | 'unconfirmed'> {
  try {
    const timestamp = Date.now();
    // 5202d: the signed string and the statement sent (without its bundle) are the core's.
    const { canonical, statement } = houseRoles<{ canonical: string; statement: unknown }>('continueVerifyBody', { me: T({ deviceId: me.deviceId }), msg: T(msg), timestamp: T(timestamp) });
    const signature = await signData(getSigningKey(me), canonical);
    const res = await fetch(`${BASE}/space-member-continue/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caller_id: me.deviceId, timestamp, signature, public_key_jwk: me.publicKeyJwk, statement }),
    });
    const data = await res.json().catch(() => ({})) as unknown;
    return houseRoles<'ok' | 'refused' | 'unconfirmed'>('continueVerifyAnswer', { ok: T(res.ok), data: T(data ?? null) });
  } catch {
    return 'unconfirmed';
  }
}

/** What follows the founder's roster change: rights, keys, reader list, MLS. */
async function afterApply(space: Space, me: UserIdentity, oldId: string, newId: string, opts: { moveRights?: boolean } = {}): Promise<void> {
  try {
    const { SpaceVersionStore } = await import('@/app/lib/gossip');
    SpaceVersionStore.increment(space.id, me.deviceId, 'founder');
  } catch { /* the next change bumps it */ }
  if (opts.moveRights !== false) try {
    const rights = await import('@/app/lib/space-room-rights-sync');
    const moving = houseRoles<ReturnType<typeof rights.readRoomRights>>('continueRightsToMove', { rights: T(rights.readRoomRights(space.id)), oldId: T(oldId) });
    for (const r of moving) {
      await rights.setMemberRoomRights(space.id, r.roomId, newId, { canSee: r.canSee, canUpload: r.canUpload, canDelete: r.canDelete });
      await rights.removeMemberRoomRights(space.id, r.roomId, oldId);
    }
  } catch (err) { console.warn('[space-continue] room rights not moved', err); }
  try {
    const { publishFounderAcls } = await import('@/app/lib/space-acl');
    await publishFounderAcls(space, me);
  } catch (err) { console.warn('[space-continue] reader list not published', err); }
  try {
    const { reconcileSpaceSenderKeys } = await import('@/app/lib/sender-key-distribution');
    await reconcileSpaceSenderKeys({ myDeviceId: me.deviceId, spaceId: space.id, channels: space.channels, members: space.members, rotate: true });
  } catch (err) { console.warn('[space-continue] sender keys not rotated', err); }
  try {
    const { getActiveEncryptionMode } = await import('@/app/lib/mls/mode');
    if (getActiveEncryptionMode(space) === 'mls') {
      const { reconcileMlsMembershipForSpace } = await import('@/app/lib/mls/auto-switch');
      await reconcileMlsMembershipForSpace({ space, identity: me });
    }
  } catch (err) { console.warn('[space-continue] MLS not reconciled', err); }
}

// ── Member side: the founder's answer ───────────────────────────────────────

/**
 * The founder confirmed or refused. Only from this Haus's founder, only for
 * the statement this device keeps pending.
 */
export async function applyIncomingSpaceContinued(msg: SpaceMemberContinuedMessage, senderDeviceId: string): Promise<boolean> {
  // 3347n: one copy of the founder's answer at a time (see the founder side); 5202d: its key is the core's.
  const key = houseRoles<string | null>('continuedGuardKey', { msg: T(msg) });
  if (key === null || inFlight.has(key)) return false;
  inFlight.add(key);
  try {
    return await applyContinuedOnce(msg, senderDeviceId);
  } finally {
    inFlight.delete(key);
  }
}

async function applyContinuedOnce(msg: SpaceMemberContinuedMessage, senderDeviceId: string): Promise<boolean> {
  // 4010z: the checks, the refusal kept, the re-key of the own copy on the
  // house as it stands and the pending one dropped are the core's
  // (`applyContinued`); the MLS record, the binding and the state request here.
  const rules: HouseSyncRules = {
    ...RULES,
    // The old identity's MLS record goes (its registration id, read while bound).
    mlsReg: async (spaceId: string) => {
      try {
        const { getMlsRegistrationId } = await import('@/app/lib/mls/index');
        return await getMlsRegistrationId(spaceId);
      } catch { return null; }
    },
    // Rebind: the Haus knows the person under the new identity from now on.
    rebind: (spaceId: string, toIdentityId: string | null, name: string) => {
      if (bindingFor(HAUS_KIND, spaceId)) leaveBinding(HAUS_KIND, spaceId, name);
      if (toIdentityId) bindIdentity(toIdentityId, HAUS_KIND, spaceId);
      return null;
    },
    alId: (raw: unknown) => normalizeAlId(raw ?? null),
  };
  const out = await houseRolesAsync<{ ret: boolean; oldRegistration?: number | null; founderId?: string }>(
    'applyContinued', { msg: T(msg), senderDeviceId: T(senderDeviceId) }, rules, true);
  if (!out.ret) return false;
  pendingChanged();
  if (!out.founderId) return true;
  notifySpacesChanged();
  if (typeof out.oldRegistration === 'number') {
    try {
      const { deleteMlsGroupRecord } = await import('@/app/lib/mls/group-store');
      await deleteMlsGroupRecord(msg.space_id, out.oldRegistration);
    } catch { /* nothing kept */ }
  }
  void requestSpaceSyncFromFounder(msg.space_id, out.founderId).catch(() => false);
  return true;
}

// ── The founder seat's decisions (4010aa) ──────────────────────────────────
// They run on the core (`member_continue.rs`, card 6 6.141 part 3k); the
// hand-over, the server's approval, the signatures and MLS stay below.

/** Whether a founder may continue as `toId` in this house (3301cs): the founder, another identity, not in the house yet. */
export function founderContinueStart(space: Space | null | undefined, fromId: string | null, toId: string | null): 'go' | 'not-possible' {
  return houseRoles<'go' | 'not-possible'>('founderContinueStart', { space: T(space ?? null), fromId: T(fromId), toId: T(toId) });
}

/** Whether the founder's seat may move to this device (3510bh): why not, or the seat's old id. */
export function seatMoveStart(space: Space | null | undefined, meId: string | null, founderDevice: boolean): { go: true; oldId: string } | { go: false; why: string } {
  return houseRoles('seatMoveStart', { space: T(space ?? null), meId: T(meId), founderDevice: T(founderDevice) });
}

/**
 * The house after the founder's seat moved to `newFounderId`: the re-keyed
 * roster, founder id, hand-over and its chain, the last-seen stamp; the old
 * founder's role grants name him and are signed anew afterwards.
 */
export function founderSeatNext(space: Space, rekeyed: Space, newFounderId: string, handOver: NonNullable<Space['founderTransfer']>, at: string): Space {
  return houseRoles<Space>('founderSeatNext', { space: T(space), rekeyed: T(rekeyed), newFounderId: T(newFounderId), handOver: T(handOver), at: T(at) });
}

/** The houses whose seat `leavingId` holds and that are alive (3510bh). */
export function seatSpaceIds(spaces: readonly (Space | null | undefined)[], leavingId: string, dead: (spaceId: string) => boolean): string[] {
  return houseRoles<string[]>('seatSpaceIds', { spaces: T(spaces), leavingId: T(leavingId) }, { dead: (spaceId: string) => dead(spaceId) });
}

/** The members whose role grant the new founder signs anew: every one but himself with a role beyond guest and founder. */
export function resignTargets(space: Space, meId: string): Array<{ deviceId: string; roles: ReturnType<typeof memberRoleList> }> {
  return houseRoles('resignTargets', { space: T(space), meId: T(meId) });
}

/** The house with the fresh role grants on their members. */
export function withGrants(space: Space, grants: Record<string, unknown>): Space {
  return houseRoles<Space>('withGrants', { space: T(space), grants: T(grants) });
}

// ── The founder's own continuation (3301cs) ─────────────────────────────────

export type FounderContinueResult =
  /** Done: the Haus knows the founder under the new identity, members follow. */
  | 'done'
  /** Not this way: not the founder, the same identity, or the new one is already in the Haus. */
  | 'not-possible'
  /** The server could not be reached — nothing changed. */
  | 'unreachable'
  /** The server or the check said no — nothing changed. */
  | 'refused';

/**
 * The founder shows himself under another of his own identities in his Haus.
 * The way of every founder change: a hand-over signed by the old founder,
 * carrying OUR approval — which the server gives without a person here
 * because it sees that both identities are one person
 * (`POST /space-founder-continue`; it also swings the anchor, with the FSK
 * approval and the invite codes). In an MLS Haus the group follows (the old
 * founder adds the new identity, it joins here, it removes the old leaf).
 * Members follow through the hand-over: the
 * new id's syncs are admitted by it (`space-sync-admission`, reason
 * `founder-transfer`) and `resolveIncomingFounderId` takes the change.
 *
 * Here, on the founder's device: rebind the Haus, re-key the own entry as in
 * a member's continuation (role founder, points, joinedAt kept; the old id
 * tombstoned), founder id + hand-over + chain on the Haus; then everything
 * that names the founder is signed anew as the new id (role grants, room
 * rights, role matrix, the Haus's AL-ID and FSK grants), the reader lists
 * published, sender keys rotated, and the state sent to every member.
 */
export async function startFounderContinuation(spaceId: string, toIdentityId: string | null): Promise<FounderContinueResult> {
  const space = readRawSpaces().find((s) => s?.id === spaceId);
  const from = hausIdentity(spaceId);
  const to = ownIdentityOf(toIdentityId);
  if (founderContinueStart(space, from?.deviceId ?? null, to?.deviceId ?? null) !== 'go' || !space || !from || !to) return 'not-possible';
  const { getActiveEncryptionMode } = await import('@/app/lib/mls/mode');
  const isMls = getActiveEncryptionMode(space) === 'mls';

  // The new founder signs everything in the Haus afterwards: its account key
  // and cert first (a profile's is made on its first need) — without them
  // nothing starts.
  if (!(getAccountKeyCertSig(to.deviceId) ?? await ensureAccountKeyCert({ allowTouch: true }, to.deviceId))) return 'not-possible';
  const { createFounderTransfer, verifyFounderTransfer } = await import('@/app/lib/space-role-signature');
  const transfer = await createFounderTransfer({ spaceId, newFounderId: to.deviceId, allowTouch: true });
  if (!transfer) return 'not-possible';

  // 3301 (CEO 3301cv): an MLS Haus — the old founder adds the new identity to
  // the group first (his line, while the house still knows him), the new
  // identity joins here; the old leaf goes once the house knows the new one.
  let mls: { from: { deviceId: string; registrationId: number }; to: { deviceId: string; registrationId: number } } | null = null;
  if (isMls) {
    try {
      const { getMlsRegistrationId } = await import('@/app/lib/mls/index');
      const { initializeSignal } = await import('@/app/lib/signal');
      const { signalStoreScope } = await import('@/app/lib/identities/haus-identity');
      const fromReg = await getMlsRegistrationId(spaceId);
      const toReg = (await initializeSignal(signalStoreScope(to.deviceId))).registrationId;
      mls = { from: { deviceId: from.deviceId, registrationId: fromReg }, to: { deviceId: to.deviceId, registrationId: toReg } };
      const { addSuccessorToMlsGroup } = await import('@/app/lib/mls/auto-switch');
      if (!(await addSuccessorToMlsGroup({ spaceId, from: mls.from, to: mls.to }))) return 'unreachable';
    } catch (err) {
      // The group could not be reached (no line, no store): nothing changed.
      console.warn('[space-continue] MLS hand-over not started', err);
      return 'unreachable';
    }
  }
  /** Undo the MLS step 1 when the change does not happen after all. */
  const undoMls = async () => {
    if (!mls) return;
    const { removePredecessorFromMlsGroup } = await import('@/app/lib/mls/auto-switch');
    await removePredecessorFromMlsGroup({ spaceId, to: mls.from, fromDeviceId: mls.to.deviceId, fromRegistrationId: mls.to.registrationId }).catch(() => false);
  };

  // 3347e: the re-key is pure — made BEFORE the server swings the anchor, so
  // it cannot be the reason a change the server already took fails here.
  const at = new Date().toISOString();
  const { name, alId } = nameAndAlIdOf(to);
  const rekeyed = continueMemberInSpace(space, from.deviceId, to.deviceId, { displayName: name || undefined, alId, at });
  if (!rekeyed) {
    await undoMls();
    return 'refused';
  }

  const { continueFounderOnServer, initSpaceSubscription } = await import('@/app/lib/spaces-api');
  const fromAuth = { deviceId: from.deviceId, signingKey: getSigningKey(from), publicKeyJwk: from.publicKeyJwk };
  const toAuth = { deviceId: to.deviceId, signingKey: getSigningKey(to), publicKeyJwk: to.publicKeyJwk };
  // 5202d: how the server's answer reads is the core's (`founderServerAnswer`).
  const readAnswer = (a: unknown, canAnchor: boolean) => houseRoles<'go' | 'anchor' | 'unreachable' | 'refused'>('founderServerAnswer', { answer: T(a), canAnchor: T(canAnchor) });
  let answerOf = await continueFounderOnServer(spaceId, fromAuth, toAuth);
  let read = readAnswer(answerOf, true);
  if (read === 'anchor') {
    // A Haus the server has no anchor for yet: anchor it (as the founder does
    // at every opening), then ask again.
    await initSpaceSubscription(spaceId, from.deviceId, fromAuth, space.name).catch(() => null);
    answerOf = await continueFounderOnServer(spaceId, fromAuth, toAuth);
    read = readAnswer(answerOf, false);
  }
  if (read !== 'go' || !answerOf.ok) {
    await undoMls();
    return read === 'unreachable' ? 'unreachable' : 'refused';
  }
  /**
   * 3347e: the server has swung the anchor, but this device cannot follow.
   * Left like that, the device stays on the old founder id while the server
   * knows the new one, and every retry ends on `not_anchor`. The same
   * continuation backwards (both identities are still one person) swings it
   * back; the MLS step 1 is undone and the binding put back as it was.
   */
  const bindingBefore = bindingFor(HAUS_KIND, spaceId);
  const rollBack = async (): Promise<'refused'> => {
    const back = await continueFounderOnServer(spaceId, toAuth, fromAuth);
    if (!back.ok) console.warn('[space-continue] anchor not swung back', back.error);
    if (bindingBefore) bindIdentity(bindingBefore.identityId, HAUS_KIND, spaceId);
    else if (bindingFor(HAUS_KIND, spaceId)) leaveBinding(HAUS_KIND, spaceId, space.name);
    await undoMls();
    return 'refused';
  };
  const handOver = { ...transfer, approval: answerOf.approval };
  if (!(await verifyFounderTransfer(handOver, { spaceId, currentFounderId: from.deviceId, newFounderId: to.deviceId }))) return rollBack();

  // From here on the Haus knows the founder as the new identity.
  if (bindingBefore) leaveBinding(HAUS_KIND, spaceId, space.name);
  if (toIdentityId) bindIdentity(toIdentityId, HAUS_KIND, spaceId);

  // The old founder's role grants name him — they are signed anew below.
  let next: Space = founderSeatNext(space, rekeyed, to.deviceId, handOver, at);
  if (!writeSpace(next)) return rollBack();
  await resignAsFounder(next, to);
  next = readRawSpaces().find((s) => s?.id === spaceId) ?? next;
  await afterApply(next, to, from.deviceId, to.deviceId, { moveRights: false });
  if (mls) {
    // The house knows the new founder now (anchor, reader lists): the old
    // leaf goes. If it does not go out, the group keeps working with it and
    // the next reconcile removes it.
    const { removePredecessorFromMlsGroup } = await import('@/app/lib/mls/auto-switch');
    await removePredecessorFromMlsGroup({ spaceId, to: mls.to, fromDeviceId: mls.from.deviceId, fromRegistrationId: mls.from.registrationId }).catch(() => false);
  }
  // Every member hears it now; who is not online asks later (any member's
  // answer carries the hand-over).
  try {
    const { sendSpaceSyncTo } = await import('@/app/lib/space-sync-send');
    for (const id of houseRoles<string[]>('founderRosterTo', { space: T(next), me: T(to.deviceId) })) void sendSpaceSyncTo(id, next);
  } catch { /* the next sync carries it */ }
  return 'done';
}

/** 3510gg/3510gh: why a seat did not move — said in the log, for the diagnosis. */
function seatNot<R extends FounderContinueResult>(result: R, spaceId: string, why: string): R {
  console.warn('[space-continue] founder seat not moved', spaceId, why);
  return result;
}

/**
 * 3510bh (Aras 3510bf: „Haus soll an Konto gebunden sein, nicht an einem
 * Gerät"): the founder's seat moves to THIS device, from another device of the
 * founder's account that is leaving it (removed, lost, replaced). Run before
 * the founding device is removed — while the account key it certified still
 * holds, so the hand-over can be signed in its name (`createFounderTransfer`,
 * founder-signing.ts); the server approves it because both devices are the
 * founder's account (`/space-founder-continue` without the old signature).
 * Then as in a founder continuation: the founder entry re-keyed to this device
 * (its old device proof goes — it named the leaving device), founder id +
 * hand-over on the Haus, everything the founder signs signed anew, the lists
 * published, sender keys rotated, MLS reconciled (the leaving device's leaf
 * goes), and the state sent to every member. Members follow through the
 * hand-over, as for every founder change; nobody has to do anything.
 */
export async function moveFounderSeatHere(spaceId: string): Promise<FounderContinueResult> {
  const space = readRawSpaces().find((s) => s?.id === spaceId);
  const me = hausIdentity(spaceId);
  const startOf = seatMoveStart(space, me?.deviceId ?? null, !!space && !!me && isFounderDevice(space, me));
  if (!startOf.go || !space || !me) return seatNot('not-possible', spaceId, startOf.go ? 'no house' : startOf.why);
  const oldId = startOf.oldId;
  if (!(getAccountKeyCertSig(me.deviceId) ?? await ensureAccountKeyCert({ allowTouch: true }, me.deviceId))) return seatNot('not-possible', spaceId, 'no account key certificate');
  const { createFounderTransfer, verifyFounderTransfer } = await import('@/app/lib/space-role-signature');
  const transfer = await createFounderTransfer({ spaceId, newFounderId: me.deviceId, allowTouch: true });
  if (!transfer) return seatNot('not-possible', spaceId, 'hand-over not signed');
  const at = new Date().toISOString();
  const { name, alId } = nameAndAlIdOf(me);
  const rekeyed = continueMemberInSpace(space, oldId, me.deviceId, { displayName: name || undefined, alId, at });
  if (!rekeyed) return seatNot('refused', spaceId, 'member entry not continued');
  const { continueFounderOnServer } = await import('@/app/lib/spaces-api');
  const meAuth = { deviceId: me.deviceId, signingKey: getSigningKey(me), publicKeyJwk: me.publicKeyJwk };
  const answer = await continueFounderOnServer(spaceId, { deviceId: oldId }, meAuth);
  // 5202d: the core reads the server's answer (no anchoring here: the founder's own house is anchored).
  const read = houseRoles<'go' | 'anchor' | 'unreachable' | 'refused'>('founderServerAnswer', { answer: T(answer), canAnchor: T(false) });
  if (read !== 'go' || !answer.ok) return seatNot(read === 'unreachable' ? 'unreachable' : 'refused', spaceId, `server: ${(answer as { error?: string }).error ?? 'refused'}`);
  const handOver = { ...transfer, approval: answer.approval };
  if (!(await verifyFounderTransfer(handOver, { spaceId, currentFounderId: oldId, newFounderId: me.deviceId }))) {
    // The server took the move, the hand-over does not hold here (it cannot be
    // swung back — that would need the leaving device's own signature). The
    // server's anchor already names this device; the house waits for the next
    // try of the screen and says so.
    console.warn('[space-continue] seat move approved but the hand-over does not verify', spaceId);
    return 'refused';
  }
  let next: Space = founderSeatNext(space, rekeyed, me.deviceId, handOver, at);
  if (!writeSpace(next)) return seatNot('refused', spaceId, 'house not stored');
  await resignAsFounder(next, me);
  next = readRawSpaces().find((s) => s?.id === spaceId) ?? next;
  await afterApply(next, me, oldId, me.deviceId, { moveRights: true });
  try {
    const { reconcileOwnMemberDevicesForSpace } = await import('@/app/lib/space-member-devices-sync');
    await reconcileOwnMemberDevicesForSpace(spaceId);
  } catch { /* the next opening builds the device proof */ }
  try {
    const { sendSpaceSyncTo } = await import('@/app/lib/space-sync-send');
    for (const id of houseRoles<string[]>('founderRosterTo', { space: T(next), me: T(me.deviceId) })) void sendSpaceSyncTo(id, next);
  } catch { /* the next sync carries it */ }
  return 'done';
}

/**
 * 3510bh: before `leavingId` is removed from the account, every house it
 * founds moves its seat to this device. `ok` false names the houses whose
 * move did not happen — the removal then waits (after the account key turns
 * over, the move can no longer be signed in the leaving device's name).
 */
export async function moveFounderSeatsFrom(leavingId: string): Promise<SeatMoveOutcome> {
  const results: Array<{ name: string; id: string; result: FounderContinueResult }> = [];
  const { isSpaceDead } = await import('@/app/lib/space-death');
  const all = readRawSpaces();
  for (const id of seatSpaceIds(all, leavingId, isSpaceDead)) {
    const sp = all.find((s) => s?.id === id)!;
    const result = await moveFounderSeatHere(id).catch(() => 'refused' as const);
    results.push({ name: sp.name, id: sp.id, result });
  }
  // 5202d: which failed, and which only for want of a network, is the core's.
  return houseRoles<SeatMoveOutcome>('seatMovesOutcome', { results: T(results) });
}

/** 3510bz: what became of the seat moves before a removal; `unreachable` ⊆ `failed` (no network). */
export interface SeatMoveOutcome { ok: boolean; failed: string[]; unreachable: string[] }

/**
 * 3510bz — may the removal go on? A LOST or STOLEN phone must always be
 * removable: a house that will not move (its rekey or the server's answer
 * refused) must not keep the phone linked with its keys. So:
 *  - every house moved → `go`;
 *  - a house failed only for want of a network → `retry` (the move will work
 *    in a moment, and after the removal it could not be signed any more);
 *  - a house refused → `ask`: the person decides, told the plain consequence
 *    (those houses keep the removed device as founder), and may remove anyway.
 */
export function removalAfterSeatMoves(outcome: SeatMoveOutcome, removeAnyway = false): 'go' | 'retry' | 'ask' {
  return houseRoles<'go' | 'retry' | 'ask'>('removalAfterSeatMoves', { outcome: T(outcome), removeAnyway: T(removeAnyway) });
}

/** Everything in the Haus the founder signs, signed anew as the new founder. */
async function resignAsFounder(space: Space, me: UserIdentity): Promise<void> {
  const { createRoleGrant } = await import('@/app/lib/space-role-signature');
  // 5202d: what is signed anew, and with which arguments, is the core's.
  const plan = houseRoles<{
    targets: ReturnType<typeof resignTargets>;
    alIdGrant: { spaceId: string; alId: string; founderId: string; previousIssuedAt?: number } | null;
    fskGrant: { spaceId: string; founderId: string; previousIssuedAt?: number };
  }>('founderResignPlan', { space: T(space), me: T(me.deviceId) });
  const grants: Record<string, unknown> = {};
  for (const t of plan.targets) {
    const grant = await createRoleGrant({ spaceId: space.id, targetDeviceId: t.deviceId, roles: t.roles, allowTouch: true }).catch(() => null);
    if (grant) grants[t.deviceId] = grant;
  }
  let next: Space = withGrants(space, grants);
  try {
    const { signSpaceRoleMatrix } = await import('@/app/lib/space-role-matrix-signature');
    const matrix = await signSpaceRoleMatrix(next, { allowTouch: true });
    if (matrix) next = { ...next, roleMatrix: matrix };
  } catch { /* the screen signs it at the next opening */ }
  try {
    if (plan.alIdGrant) {
      const { createSpaceAlIdGrant } = await import('@/app/lib/space-al-id-grant');
      const g = await createSpaceAlIdGrant({ ...plan.alIdGrant, allowTouch: true });
      if (g) next = { ...next, alIdGrant: g };
    }
  } catch { /* the screen signs it at the next opening */ }
  try {
    const { createSpaceFskGrant, grantableFskLevels } = await import('@/app/lib/space-fsk-grant');
    const f = plan.fskGrant;
    const g = await createSpaceFskGrant({ spaceId: f.spaceId, levels: grantableFskLevels(next), founderId: f.founderId, previousIssuedAt: f.previousIssuedAt, allowTouch: true });
    if (g) next = { ...next, fskGrant: g };
  } catch { /* the screen signs it at the next opening */ }
  writeSpace(next);
  // Room rights the old founder signed: signed again, same rights.
  try {
    const rights = await import('@/app/lib/space-room-rights-sync');
    for (const r of rights.readRoomRights(space.id)) {
      await rights.setMemberRoomRights(space.id, r.roomId, r.memberDeviceId, { canSee: r.canSee, canUpload: r.canUpload, canDelete: r.canDelete });
    }
  } catch (err) { console.warn('[space-continue] room rights not signed anew', err); }
}
