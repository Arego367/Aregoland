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

import { loadIdentity, loadAlId, normalizeAlId, getSigningKey, type UserIdentity } from '@/app/auth/identity';
import { ensureAccountKeyCert, verifyAccountKeyChain, getAccountKeyCertSig } from '@/app/lib/account-key-cert';
import { getAccountPublicKeyJwk, signWithAccountKey } from '@/app/lib/account-key';
import { hausIdentity, HAUS_KIND, ownIdentityForDevice } from '@/app/lib/identities/haus-identity';
import { readIdentityKeys, furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { bindIdentity, bindingFor, getIdentity, leaveBinding } from '@/app/lib/identities/registry';
import { ownShareableNameAs } from '@/app/lib/app-helpers';
import { sendSpaceSync, requestSpaceSyncFromFounder } from '@/app/lib/spaces-api';
import {
  SPACES_KEY, addRemovedMember, clearRemovedMember, memberRoleList,
  type Space, type SpaceMember,
} from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { wireName } from '@/app/lib/shareable-name';
import { ownBundleOffer, learnPeerBundleOffer, isPeerBundleOffer, type PeerBundleOffer } from '@/app/lib/space-bundle-exchange';
import { loadLocalSignalBundle } from '@/app/lib/signal/local-bundle-mirror';
import { listSpaceSoftBlocks } from '@/app/lib/soft-blocks';
import { signData } from '@/app/auth/crypto';
import { actsForFounder, isFounderDevice, isFounderSender } from "@/app/lib/founder-acting";

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
/** A pending statement is sent again for this long; after that it is dropped. */
const MAX_STATEMENT_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_NAME_LENGTH = 200;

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
  return !!p && typeof p === 'object' && (p as { kind?: unknown }).kind === 'space-member-continue';
}

export function isSpaceMemberContinuedMessage(p: unknown): p is SpaceMemberContinuedMessage {
  return !!p && typeof p === 'object' && (p as { kind?: unknown }).kind === 'space-member-continued';
}

/** Own prefix — no signature of another statement of the same chain reads as this one. */
export function spaceContinueCanonical(spaceId: string, oldId: string, newId: string, at: number): string {
  return `space-member-continue|${spaceId}|${oldId}|${newId}|${at}`;
}

// ── Raw store access (the screen's helpers live in the component) ──────────

function readRawSpaces(): Space[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SPACES_KEY) ?? '[]');
    return Array.isArray(raw) ? raw as Space[] : [];
  } catch { return []; }
}

function writeSpace(next: Space): boolean {
  const spaces = readRawSpaces();
  const idx = spaces.findIndex((s) => s?.id === next.id);
  if (idx < 0) return false;
  const all = spaces.slice();
  all[idx] = next;
  if (!writeLocal(SPACES_KEY, JSON.stringify(all))) return false;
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
  const row = (space.members ?? []).find((m) => m.deviceId === oldId);
  if (!row || !newId || oldId === newId) return null;
  // 3005x/3404: a stored `is_child` from before 3404 is not carried either.
  const { roleGrant: _g, memberDevices: _d, signalBundle: _b, alId: _a, alIdAt: _aa, is_child: _c, ...kept } = row as typeof row & { is_child?: unknown };
  void _g; void _d; void _b; void _a; void _aa; void _c;
  const keepName = space.joinIdentityRequirement === 'fullName' || !row.displayName || !patch.displayName;
  const nextRow: SpaceMember = {
    ...kept,
    deviceId: newId,
    updatedAt: patch.at,
    ...(keepName ? {} : { displayName: wireName(patch.displayName!), displayNameAt: patch.at }),
    ...(patch.alId ? { alId: patch.alId, alIdAt: patch.at } : {}),
  };
  const swap = (id: string | undefined) => (id === oldId ? newId : id);
  const swapList = (ids: string[] | undefined) => (ids ? Array.from(new Set(ids.map((id) => (id === oldId ? newId : id)))) : ids);
  const swapChannels = <C extends { excludedMemberIds?: string[] }>(chs: C[] | undefined): C[] | undefined =>
    chs?.map((ch) => (ch.excludedMemberIds?.includes(oldId) ? { ...ch, excludedMemberIds: swapList(ch.excludedMemberIds) } : ch));
  return {
    ...space,
    members: (space.members ?? []).filter((m) => m.deviceId !== newId).map((m) => (m.deviceId === oldId ? nextRow : m)),
    removedMembers: addRemovedMember(clearRemovedMember(space.removedMembers, newId), oldId, patch.at),
    channels: swapChannels(space.channels) ?? space.channels,
    rooms: (space.rooms ?? []).map((r) => ({
      ...r,
      memberIds: swapList(r.memberIds) ?? [],
      ...(r.creatorId === oldId ? { creatorId: swap(r.creatorId) } : {}),
      ...(r.moderatorId === oldId ? { moderatorId: swap(r.moderatorId) } : {}),
      channels: swapChannels(r.channels) ?? r.channels,
    })),
  };
}

// ── Signing (member side) ───────────────────────────────────────────────────

/** The own identity with this id: the page (`null`) or a profile whose keys lie here. */
function ownIdentityOf(identityId: string | null): UserIdentity | null {
  if (!identityId) return loadIdentity();
  const dev = readIdentityKeys(identityId)?.deviceId;
  return dev ? ownIdentityForDevice(dev) : null;
}

async function signSide(identity: UserIdentity, canonical: string, allowTouch: boolean): Promise<ContinueSide | null> {
  if (!identity.publicKeyJwk) return null;
  // First the cert: a profile's account key is made on its first need.
  const cert = getAccountKeyCertSig(identity.deviceId) ?? await ensureAccountKeyCert({ allowTouch }, identity.deviceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity.deviceId);
  if (!cert || !accountKeyJwk) return null;
  const sig = await signWithAccountKey(canonical, identity.deviceId);
  if (!sig) return null;
  return {
    device_id: identity.deviceId,
    identity_public_key_jwk: identity.publicKeyJwk,
    account_key_jwk: accountKeyJwk,
    account_key_cert: cert,
    account_signature: sig,
  };
}

/** The new identity's name and AL-ID as they would stand in the Haus. */
function nameAndAlIdOf(identity: UserIdentity): { name: string; alId?: string } {
  const further = furtherIdentityOfDevice(identity.deviceId);
  const alId = normalizeAlId(further ? getIdentity(further)?.alId ?? null : loadAlId()) ?? undefined;
  return { name: ownShareableNameAs(identity.deviceId) ?? '', ...(alId ? { alId } : {}) };
}

export async function buildContinueStatement(args: {
  spaceId: string;
  from: UserIdentity;
  to: UserIdentity;
  allowTouch?: boolean;
  now?: number;
}): Promise<SpaceMemberContinueMessage | null> {
  const at = typeof args.now === 'number' ? args.now : Date.now();
  const canonical = spaceContinueCanonical(args.spaceId, args.from.deviceId, args.to.deviceId, at);
  const old = await signSide(args.from, canonical, args.allowTouch ?? true);
  const next = old ? await signSide(args.to, canonical, args.allowTouch ?? true) : null;
  if (!old || !next) return null;
  const { name, alId } = nameAndAlIdOf(args.to);
  const bundle = ownBundleOffer(args.to, loadLocalSignalBundle(args.to.deviceId));
  return {
    kind: 'space-member-continue', v: 1, space_id: args.spaceId, at, old, next,
    next_name: name,
    ...(alId ? { next_al_id: alId } : {}),
    ...(bundle ? { next_bundle: bundle } : {}),
  };
}

/** Both halves hold: each id is its key's, each chain signs this very statement. */
export async function verifyContinueStatement(msg: SpaceMemberContinueMessage, now = Date.now()): Promise<boolean> {
  if (!msg || msg.v !== 1 || typeof msg.space_id !== 'string' || !msg.space_id) return false;
  if (typeof msg.at !== 'number' || !Number.isFinite(msg.at)) return false;
  if (msg.at > now + FUTURE_TOLERANCE_MS || msg.at < now - MAX_STATEMENT_AGE_MS) return false;
  const oldId = msg.old?.device_id, newId = msg.next?.device_id;
  if (typeof oldId !== 'string' || typeof newId !== 'string' || !oldId || !newId || oldId === newId) return false;
  const canonical = spaceContinueCanonical(msg.space_id, oldId, newId, msg.at);
  for (const side of [msg.old, msg.next]) {
    const ok = await verifyAccountKeyChain({
      senderDeviceId: side.device_id,
      identityPublicKeyJwk: side.identity_public_key_jwk,
      accountKeyJwk: side.account_key_jwk,
      accountKeyCert: side.account_key_cert,
      payload: canonical,
      accountSignature: side.account_signature,
    });
    if (!ok) return false;
  }
  return true;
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
  try {
    const raw = JSON.parse(readLocal(PENDING_KEY) ?? '[]');
    return Array.isArray(raw) ? raw as PendingContinue[] : [];
  } catch { return []; }
}

function writePending(list: PendingContinue[]): boolean {
  const ok = writeLocal(PENDING_KEY, JSON.stringify(list));
  try { window.dispatchEvent(new CustomEvent(SPACE_CONTINUE_CHANGED_EVENT)); } catch { /* no window */ }
  return ok;
}

/** Every pending (or refused) continuation on this device — for the profile page. */
export function listPendingContinuations(): PendingContinue[] {
  return readPending();
}

/** The pending (or refused) continuation of a Haus, if any. */
export function pendingContinuationOf(spaceId: string): PendingContinue | null {
  return readPending().find((p) => p.spaceId === spaceId) ?? null;
}

/** The screen read the refusal — it goes. */
export function dismissContinuation(spaceId: string): void {
  writePending(readPending().filter((p) => p.spaceId !== spaceId));
}

export type StartContinueResult = 'sent' | 'waiting' | 'blocked' | 'not-possible';

/**
 * „Show <identity> in this Haus from now on." `toIdentityId` a profile id, or
 * `null` for the main profile. Signs, keeps it pending and sends it to the
 * founder; `waiting` = signed and kept, the founder is not reachable now (sent
 * again at the next opening of the Haus).
 */
export async function startSpaceContinuation(spaceId: string, toIdentityId: string | null): Promise<StartContinueResult> {
  const space = readRawSpaces().find((s) => s?.id === spaceId);
  const from = hausIdentity(spaceId);
  const to = ownIdentityOf(toIdentityId);
  if (!space || !from || !to || from.deviceId === to.deviceId) return 'not-possible';
  // 3510ab: a founder device (any of them) moves as founder, not as member.
  if (!space.founderId || isFounderSender(space, from.deviceId)) return 'not-possible';
  if (!(space.members ?? []).some((m) => m.deviceId === from.deviceId)) return 'not-possible';
  if (pendingContinuationOf(spaceId) && !pendingContinuationOf(spaceId)?.refused) return 'waiting';
  // The old identity may ask for its own blocks (it is their subject).
  try {
    const { listSoftBlocks } = await import('@/app/lib/soft-blocks');
    const own = await listSoftBlocks(from.deviceId, { callerId: from.deviceId, signingKey: getSigningKey(from), publicKeyJwk: from.publicKeyJwk });
    const nowIso = new Date().toISOString();
    if (own.blocks.some((b) => b.scope_target === spaceId && b.status === 'active' && b.expires_at > nowIso)) return 'blocked';
  } catch { /* the founder checks it anyway */ }
  const message = await buildContinueStatement({ spaceId, from, to });
  if (!message) return 'not-possible';
  writePending([...readPending().filter((p) => p.spaceId !== spaceId), { spaceId, toIdentityId, message }]);
  return (await sendPendingContinuation(spaceId)) ? 'sent' : 'waiting';
}

/** Send the pending statement of a Haus again (at every opening). `true` = taken by the server. */
export async function sendPendingContinuation(spaceId: string): Promise<boolean> {
  const pending = pendingContinuationOf(spaceId);
  if (!pending || pending.refused) return false;
  const space = readRawSpaces().find((s) => s?.id === spaceId);
  if (!space?.founderId) return false;
  if (pending.message.at < Date.now() - MAX_STATEMENT_AGE_MS) {
    dismissContinuation(spaceId);
    return false;
  }
  // Sent from the OLD id: the binding has not moved yet, so the Haus identity is it.
  if (hausIdentity(spaceId)?.deviceId !== pending.message.old.device_id) return false;
  const res = await sendSpaceSync(space.founderId, pending.message, { noFanout: true });
  return res.ok === true;
}

// ── Founder side ────────────────────────────────────────────────────────────

const APPLIED_KEY = localKey('aregoland_space_continue_applied', {
  stays: 'marker',
  why: 'Merker des Gründer-Geräts, welche Fortsetzungs-Aussagen es schon angewandt hat — eine erneut gesendete wird nur noch bestätigt.',
});

function appliedKey(m: SpaceMemberContinueMessage): string {
  return `${m.space_id}|${m.old.device_id}|${m.next.device_id}|${m.at}`;
}

function wasApplied(m: SpaceMemberContinueMessage): boolean {
  try { return (JSON.parse(readLocal(APPLIED_KEY) ?? '[]') as string[]).includes(appliedKey(m)); } catch { return false; }
}

function noteApplied(m: SpaceMemberContinueMessage): void {
  let list: string[] = [];
  try { list = JSON.parse(readLocal(APPLIED_KEY) ?? '[]') as string[]; } catch { /* fresh */ }
  writeLocal(APPLIED_KEY, JSON.stringify([...list.filter((k) => k !== appliedKey(m)), appliedKey(m)].slice(-200)));
}

async function answer(founderSide: SpaceMemberContinueMessage, status: 'done' | 'refused', reason?: ContinueRefusal): Promise<void> {
  const reply: SpaceMemberContinuedMessage = {
    kind: 'space-member-continued',
    space_id: founderSide.space_id,
    old_id: founderSide.old.device_id,
    new_id: founderSide.next.device_id,
    at: founderSide.at,
    status,
    ...(reason ? { reason } : {}),
  };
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
  if (!isSpaceMemberContinueMessage(msg) || !senderDeviceId || msg.old?.device_id !== senderDeviceId) return 'ignored';
  // 3347n: one copy at a time. `wasApplied` is read at the start and noted
  // after several awaits — two copies in flight both applied (sender keys
  // rotated and MLS reconciled twice). The second copy leaves it to the first,
  // which answers the member.
  const key = `continue|${appliedKey(msg)}`;
  if (inFlight.has(key)) return 'ignored';
  inFlight.add(key);
  try {
    return await applyContinuationOnce(msg);
  } finally {
    inFlight.delete(key);
  }
}

async function applyContinuationOnce(msg: SpaceMemberContinueMessage): Promise<ApplyContinueResult> {
  const space = readRawSpaces().find((s) => s?.id === msg.space_id);
  const me = hausIdentity(msg.space_id);
  // 3510ab: the founder device that acts right now applies it — one of them, not each.
  if (!space || !me || !actsForFounder(space, me)) return 'ignored';
  const oldId = msg.old.device_id, newId = msg.next.device_id;
  if (wasApplied(msg)) {
    await answer(msg, 'done');
    return 'confirmed-again';
  }
  if (!(await verifyContinueStatement(msg))) { await answer(msg, 'refused', 'invalid'); return 'refused'; }
  if (oldId === space.founderId) { await answer(msg, 'refused', 'founder'); return 'refused'; }
  const members = space.members ?? [];
  if (!members.some((m) => m.deviceId === oldId)) { await answer(msg, 'refused', 'not-member'); return 'refused'; }
  // A removed id does not come back through a swap; a member id is not taken twice.
  if (members.some((m) => m.deviceId === newId) || (space.removedMembers ?? []).some((t) => t.deviceId === newId)) {
    await answer(msg, 'refused', 'taken');
    return 'refused';
  }
  const blocks = await listSpaceSoftBlocks(oldId, space.id, { callerId: me.deviceId, signingKey: getSigningKey(me), publicKeyJwk: me.publicKeyJwk });
  if (blocks === null) return 'retry-later';
  if (blocks.length > 0) { await answer(msg, 'refused', 'blocked'); return 'refused'; }
  // 3005x: one person, and the new id may pass the house's door — only the
  // server can say. No answer: nothing applied, the member sends again.
  const confirmed = await confirmContinuationOnServer(msg, me);
  if (confirmed === 'unconfirmed') return 'retry-later';
  if (confirmed === 'refused') { await answer(msg, 'refused', 'invalid'); return 'refused'; }

  const name = typeof msg.next_name === 'string' ? msg.next_name.trim().slice(0, MAX_NAME_LENGTH) : '';
  const alId = normalizeAlId(msg.next_al_id ?? null) ?? undefined;
  const at = new Date().toISOString();
  let next = continueMemberInSpace(space, oldId, newId, { displayName: name || undefined, alId, at });
  if (!next) return 'ignored';
  if (msg.next_bundle && isPeerBundleOffer(msg.next_bundle)) await learnPeerBundleOffer(newId, msg.next_bundle);
  // The role the entry carries, proven for the new id (no touch here; the
  // founder's next opening signs what is missing).
  const row = next.members.find((m) => m.deviceId === newId);
  const roles = row ? memberRoleList(row) : [];
  let grant: Awaited<ReturnType<typeof import('@/app/lib/space-role-signature').createRoleGrant>> | null = null;
  if (row && roles.some((r) => r !== 'guest' && r !== 'founder')) {
    const { createRoleGrant } = await import('@/app/lib/space-role-signature');
    grant = await createRoleGrant({ spaceId: next.id, targetDeviceId: newId, roles, allowTouch: false }).catch(() => null);
  }
  // 3347n: the Haus as it stands NOW — the copy read at the start is several
  // awaits old, and writing it back whole lost what changed meanwhile (a sync,
  // a post, another member's change). The re-key is pure, so it is made again
  // on the current state; the grant goes on only if the roles are the same.
  const latest = readRawSpaces().find((s) => s?.id === msg.space_id);
  if (!latest || !isFounderDevice(latest, me)) return 'ignored';
  const current = continueMemberInSpace(latest, oldId, newId, { displayName: name || undefined, alId, at });
  if (!current) return 'ignored';
  next = current;
  const nowRow = next.members.find((m) => m.deviceId === newId);
  if (grant && nowRow && JSON.stringify(memberRoleList(nowRow)) === JSON.stringify(roles)) {
    const g = grant;
    next = { ...next, members: next.members.map((m) => (m.deviceId === newId ? { ...m, roleGrant: g } : m)) };
  }
  if (!writeSpace(next)) return 'retry-later';
  noteApplied(msg);
  await afterApply(next, me, oldId, newId);
  await answer(msg, 'done');
  return 'applied';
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
    const canonical = `space-member-continue-verify|${me.deviceId}|${msg.space_id}|${msg.old.device_id}|${msg.next.device_id}|${msg.at}|${timestamp}`;
    const signature = await signData(getSigningKey(me), canonical);
    const { next_bundle: _nb, ...statement } = msg;
    void _nb;
    const res = await fetch(`${BASE}/space-member-continue/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caller_id: me.deviceId, timestamp, signature, public_key_jwk: me.publicKeyJwk, statement }),
    });
    const data = await res.json().catch(() => ({})) as { ok?: unknown; error?: unknown };
    if (res.ok && data?.ok === true) return 'ok';
    const error = typeof data?.error === 'string' ? data.error : '';
    return ['not_same_person', 'not_allowed', 'invalid_statement', 'statement_expired'].includes(error) ? 'refused' : 'unconfirmed';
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
    for (const r of rights.readRoomRights(space.id).filter((x) => x.memberDeviceId === oldId)) {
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
  if (!isSpaceMemberContinuedMessage(msg)) return false;
  // 3347n: one copy of the founder's answer at a time (see the founder side).
  const key = `continued|${msg.space_id}|${msg.old_id}|${msg.new_id}|${msg.at}`;
  if (inFlight.has(key)) return false;
  inFlight.add(key);
  try {
    return await applyContinuedOnce(msg, senderDeviceId);
  } finally {
    inFlight.delete(key);
  }
}

async function applyContinuedOnce(msg: SpaceMemberContinuedMessage, senderDeviceId: string): Promise<boolean> {
  const space = readRawSpaces().find((s) => s?.id === msg.space_id);
  if (!space?.founderId || senderDeviceId !== space.founderId) return false;
  const pending = pendingContinuationOf(msg.space_id);
  if (!pending || pending.refused) return false;
  const m = pending.message;
  if (m.old.device_id !== msg.old_id || m.next.device_id !== msg.new_id || m.at !== msg.at) return false;
  if (msg.status === 'refused') {
    writePending(readPending().map((p) => (p.spaceId === msg.space_id ? { ...p, refused: msg.reason ?? 'invalid' } : p)));
    return true;
  }
  if (msg.status !== 'done') return false;
  // The old identity's MLS record goes (its registration id, read while bound).
  let oldRegistration: number | null = null;
  try {
    const { getMlsRegistrationId } = await import('@/app/lib/mls/index');
    oldRegistration = await getMlsRegistrationId(msg.space_id);
  } catch { /* no MLS here */ }
  // Rebind: the Haus knows the person under the new identity from now on.
  const before = bindingFor(HAUS_KIND, msg.space_id);
  if (before) leaveBinding(HAUS_KIND, msg.space_id, space.name);
  if (pending.toIdentityId) bindIdentity(pending.toIdentityId, HAUS_KIND, msg.space_id);
  // The own copy follows the founder's at once (the founder's sync agrees).
  // 3347n: on the Haus as it stands now, not the copy read before the await.
  const latest = readRawSpaces().find((s) => s?.id === msg.space_id) ?? space;
  const next = continueMemberInSpace(latest, msg.old_id, msg.new_id, {
    displayName: m.next_name || undefined,
    alId: normalizeAlId(m.next_al_id ?? null) ?? undefined,
    at: new Date().toISOString(),
  });
  if (next) writeSpace(next);
  writePending(readPending().filter((p) => p.spaceId !== msg.space_id));
  if (oldRegistration !== null) {
    try {
      const { deleteMlsGroupRecord } = await import('@/app/lib/mls/group-store');
      await deleteMlsGroupRecord(msg.space_id, oldRegistration);
    } catch { /* nothing kept */ }
  }
  void requestSpaceSyncFromFounder(msg.space_id, space.founderId).catch(() => false);
  return true;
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
  if (!space || !from || !to || from.deviceId === to.deviceId) return 'not-possible';
  if (space.founderId !== from.deviceId) return 'not-possible';
  if ((space.members ?? []).some((m) => m.deviceId === to.deviceId)) return 'not-possible';
  const { getActiveEncryptionMode } = await import('@/app/lib/mls/mode');
  const isMls = getActiveEncryptionMode(space) === 'mls';

  // The new founder signs everything in the Haus afterwards: its account key
  // and cert first (a profile's is made on its first need) — without them
  // nothing starts.
  if (!(getAccountKeyCertSig(to.deviceId) ?? await ensureAccountKeyCert({ allowTouch: true }, to.deviceId))) return 'not-possible';
  const { createFounderTransfer, verifyFounderTransfer, appendFounderTransferChain } = await import('@/app/lib/space-role-signature');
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
  let answerOf = await continueFounderOnServer(spaceId, fromAuth, toAuth);
  if (!answerOf.ok && answerOf.error === 'unknown_space') {
    // A Haus the server has no anchor for yet: anchor it (as the founder does
    // at every opening), then ask again.
    await initSpaceSubscription(spaceId, from.deviceId, fromAuth, space.name).catch(() => null);
    answerOf = await continueFounderOnServer(spaceId, fromAuth, toAuth);
  }
  if (!answerOf.ok) {
    await undoMls();
    return answerOf.error === 'network_error' ? 'unreachable' : 'refused';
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

  let next: Space = {
    ...rekeyed,
    founderId: to.deviceId,
    founderTransfer: handOver,
    founderTransferChain: appendFounderTransferChain(space.founderTransferChain, [space.founderTransfer, handOver], spaceId),
    founderLastSeen: at,
    // The old founder's role grants name him — they are signed anew below.
    members: rekeyed.members.map((m) => {
      const { roleGrant: _g, ...rest } = m;
      void _g;
      return rest as SpaceMember;
    }),
  };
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
    for (const m of next.members) if (m.deviceId !== to.deviceId) void sendSpaceSyncTo(m.deviceId, next);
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
  if (!space?.founderId || !me || space.founderId === me.deviceId) return seatNot('not-possible', spaceId, 'no house, no identity or already founder');
  const { isFounderDevice } = await import('@/app/lib/founder-acting');
  if (!isFounderDevice(space, me)) return seatNot('not-possible', spaceId, 'not a founder device');
  const oldId = space.founderId;
  if (!(getAccountKeyCertSig(me.deviceId) ?? await ensureAccountKeyCert({ allowTouch: true }, me.deviceId))) return seatNot('not-possible', spaceId, 'no account key certificate');
  const { createFounderTransfer, verifyFounderTransfer, appendFounderTransferChain } = await import('@/app/lib/space-role-signature');
  const transfer = await createFounderTransfer({ spaceId, newFounderId: me.deviceId, allowTouch: true });
  if (!transfer) return seatNot('not-possible', spaceId, 'hand-over not signed');
  const at = new Date().toISOString();
  const { name, alId } = nameAndAlIdOf(me);
  const rekeyed = continueMemberInSpace(space, oldId, me.deviceId, { displayName: name || undefined, alId, at });
  if (!rekeyed) return seatNot('refused', spaceId, 'member entry not continued');
  const { continueFounderOnServer } = await import('@/app/lib/spaces-api');
  const meAuth = { deviceId: me.deviceId, signingKey: getSigningKey(me), publicKeyJwk: me.publicKeyJwk };
  const answer = await continueFounderOnServer(spaceId, { deviceId: oldId }, meAuth);
  if (!answer.ok) return seatNot(answer.error === 'network_error' ? 'unreachable' : 'refused', spaceId, `server: ${answer.error ?? 'refused'}`);
  const handOver = { ...transfer, approval: answer.approval };
  if (!(await verifyFounderTransfer(handOver, { spaceId, currentFounderId: oldId, newFounderId: me.deviceId }))) {
    // The server took the move, the hand-over does not hold here (it cannot be
    // swung back — that would need the leaving device's own signature). The
    // server's anchor already names this device; the house waits for the next
    // try of the screen and says so.
    console.warn('[space-continue] seat move approved but the hand-over does not verify', spaceId);
    return 'refused';
  }
  let next: Space = {
    ...rekeyed,
    founderId: me.deviceId,
    founderTransfer: handOver,
    founderTransferChain: appendFounderTransferChain(space.founderTransferChain, [space.founderTransfer, handOver], spaceId),
    founderLastSeen: at,
    members: rekeyed.members.map((m) => {
      const { roleGrant: _g, ...rest } = m;
      void _g;
      return rest as SpaceMember;
    }),
  };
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
    for (const m of next.members) if (m.deviceId !== me.deviceId) void sendSpaceSyncTo(m.deviceId, next);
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
  const failed: string[] = [];
  const unreachable: string[] = [];
  for (const sp of readRawSpaces()) {
    if (!sp?.id || sp.founderId !== leavingId) continue;
    const { isSpaceDead } = await import('@/app/lib/space-death');
    if (isSpaceDead(sp.id)) continue;
    const r = await moveFounderSeatHere(sp.id).catch(() => 'refused' as const);
    if (r === 'done') continue;
    failed.push(sp.name || sp.id);
    if (r === 'unreachable') unreachable.push(sp.name || sp.id);
  }
  return { ok: failed.length === 0, failed, unreachable };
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
  if (outcome.ok) return 'go';
  if (outcome.unreachable.length > 0) return 'retry';
  return removeAnyway ? 'go' : 'ask';
}

/** Everything in the Haus the founder signs, signed anew as the new founder. */
async function resignAsFounder(space: Space, me: UserIdentity): Promise<void> {
  const { createRoleGrant } = await import('@/app/lib/space-role-signature');
  const grants = new Map<string, NonNullable<Awaited<ReturnType<typeof createRoleGrant>>>>();
  for (const m of space.members) {
    if (m.deviceId === me.deviceId) continue;
    if (!memberRoleList(m).some((r) => r !== 'guest' && r !== 'founder')) continue;
    const grant = await createRoleGrant({ spaceId: space.id, targetDeviceId: m.deviceId, roles: memberRoleList(m), allowTouch: true }).catch(() => null);
    if (grant) grants.set(m.deviceId, grant);
  }
  let next: Space = { ...space, members: space.members.map((m) => (grants.has(m.deviceId) ? { ...m, roleGrant: grants.get(m.deviceId) } : m)) };
  try {
    const { signSpaceRoleMatrix } = await import('@/app/lib/space-role-matrix-signature');
    const matrix = await signSpaceRoleMatrix(next, { allowTouch: true });
    if (matrix) next = { ...next, roleMatrix: matrix };
  } catch { /* the screen signs it at the next opening */ }
  try {
    if (next.alId) {
      const { createSpaceAlIdGrant } = await import('@/app/lib/space-al-id-grant');
      const g = await createSpaceAlIdGrant({ spaceId: next.id, alId: next.alId, founderId: me.deviceId, previousIssuedAt: next.alIdGrant?.issued_at, allowTouch: true });
      if (g) next = { ...next, alIdGrant: g };
    }
  } catch { /* the screen signs it at the next opening */ }
  try {
    const { createSpaceFskGrant, grantableFskLevels } = await import('@/app/lib/space-fsk-grant');
    const g = await createSpaceFskGrant({ spaceId: next.id, levels: grantableFskLevels(next), founderId: me.deviceId, previousIssuedAt: next.fskGrant?.issued_at, allowTouch: true });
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
