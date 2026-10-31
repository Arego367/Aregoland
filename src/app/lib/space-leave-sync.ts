/**
 * 3386: transport and application of the leave request (`space-leave.ts`).
 *
 * MEMBER SIDE. {@link startSpaceLeave} signs the request, parks it and sends
 * it to the founder and the admins of the member's own roster
 * ({@link leaveTargets}). The server buffers nothing (S2) and relays a house
 * packet only to a device online right now, so the request stays parked until
 * one of them answers with `space-leave-done` — sent again at every login of
 * the inbox line (as soon as the signing identity holds its token there) and
 * every few minutes while the app runs
 * ({@link startSpaceLeaveResends}). The house itself is cleared on this
 * device at once by the caller (card 6.99 purge); the parked request does not
 * need it. The member's other devices learn the leave at once over the
 * device sync and the Nest (`own-house-mirror.ts`, 3505) and clear the house
 * too. It carries the device id it was signed as, and is sent as that
 * identity even after the Haus binding is gone (`purgeSpaceData` lets it go).
 * Its delivery row is `space-leave` in `DELIVERY_RULES`: seven days, a cap of
 * eight DAYS with tries (one post says nothing at `/space-sync`).
 *
 * APPLIER SIDE. {@link applyIncomingSpaceLeave} runs on a device that holds
 * the right to remove members by its OWN roster (founder, admin, a custom role
 * with `removeMembers`). It checks the request against the envelope's
 * authenticated sender and the local roster row, then removes the member the
 * way a removal by hand does (`handleRemoveMember`, SpacesScreen): tombstone,
 * version bump, the new roster to the remaining members, the signed removal
 * notice (so the member's other devices clear the house), sender keys rotated,
 * the reader list republished (founder) and the MLS tree reconciled. Then it
 * answers `space-leave-done`. A repeat (already gone) or a stale request (the
 * person was invited again since) is answered `done` too, so the member stops.
 *
 * Founder and admins may all get the request; whoever applies first changes
 * the roster, the others find the member gone and only answer.
 */

import { loadIdentity } from '@/app/auth/identity';
import { getSessionToken } from '@/app/auth/session-token';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { getIdentitySessionToken, onIdentityTokenArrived } from '@/app/lib/identities/inbox-identities';
import { quietAfterFor, triesUntilFor, tryingEnded } from '@/app/lib/delivery-pipeline';
import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { encryptSpaceSync } from '@/app/lib/space-sync-crypto';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { sendSpaceSyncTo } from '@/app/lib/space-sync-send';
import { isSpaceDead, verifySpaceDeath } from '@/app/lib/space-death';
import type { SpaceDeathMessage } from '@/app/lib/space-death-sync';
import {
  addRemovedMember, findSpaceMember, loadSpaces, memberDeviceIds, memberHasDevice, saveSpaces,
  type Space, type SpaceMember,
} from '@/app/lib/spaces-domain';
import { createSpaceRemoval, removerHoldsRightLocally } from '@/app/lib/space-removal';
import { broadcastSpaceRemoval } from '@/app/lib/space-removal-sync';
import { createSpaceLeave, leaveIsCurrent, leaveTargets, verifySpaceLeave, type SpaceLeave } from '@/app/lib/space-leave';
import { noteOwnHouseLeft } from '@/app/lib/own-house-mirror';
import { isFounderDevice } from "@/app/lib/founder-acting";

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

// ── Messages ─────────────────────────────────────────────────────────────────

/** Member → founder/admins: „I leave". Travels in the house-sync envelope. */
export interface SpaceLeaveMessage {
  kind: 'space-leave';
  space_id: string;
  leave: SpaceLeave;
}

/** Applier → member: the request is taken (applied, already applied, or stale). */
export interface SpaceLeaveDoneMessage {
  kind: 'space-leave-done';
  space_id: string;
  member_id: string;
  left_at: number;
}

export function isSpaceLeaveMessage(p: unknown): p is SpaceLeaveMessage {
  const m = p as SpaceLeaveMessage | null;
  return !!m && typeof m === 'object' && m.kind === 'space-leave'
    && typeof m.space_id === 'string' && !!m.space_id && !!m.leave && typeof m.leave === 'object';
}

export function isSpaceLeaveDoneMessage(p: unknown): p is SpaceLeaveDoneMessage {
  const m = p as SpaceLeaveDoneMessage | null;
  return !!m && typeof m === 'object' && m.kind === 'space-leave-done'
    && typeof m.space_id === 'string' && !!m.space_id
    && typeof m.member_id === 'string' && typeof m.left_at === 'number';
}

// ── The parked requests (member side) ───────────────────────────────────────

const PENDING_KEY = localKey('aregoland_space_leave_pending', {
  stays: 'transport',
  why: 'Leave requests waiting until the founder or an admin of that Haus answered; this device signed them and sends them again.',
});

export interface PendingLeave {
  spaceId: string;
  /** The Haus's name, for the profile card and the log. */
  spaceName?: string;
  leave: SpaceLeave;
  /** Founder and admins (with their devices) at the moment of leaving. */
  targets: string[];
  parkedAt: number;
  /** When trying ends (`triesUntilFor("space-leave")`). */
  triesUntil: number | null;
  /** The days (YYYY-MM-DD, UTC) with at least one post — the cap counts these. */
  runDays: string[];
}

/**
 * 4195: the list as last parsed, with the stored text it came from — a read
 * of an unchanged list compares the text and parses nothing (every proven
 * Haus profile asks whether a request of its own is parked).
 */
let parsed: { raw: string; list: readonly PendingLeave[] } | null = null;

function readPending(): PendingLeave[] {
  const raw = readLocal(PENDING_KEY) ?? '[]';
  if (parsed?.raw !== raw) {
    let list: PendingLeave[] = [];
    try {
      const value = JSON.parse(raw);
      list = Array.isArray(value) ? (value as PendingLeave[]).filter((p) => p && typeof p.spaceId === 'string' && p.leave) : [];
    } catch { /* unreadable = nothing parked */ }
    parsed = { raw, list };
  }
  // A copy of the list: a caller filtering or adding changes nothing held here.
  return [...parsed.list];
}

function writePending(list: PendingLeave[]): boolean {
  return writeLocal(PENDING_KEY, JSON.stringify(list));
}

/** Every leave request this device still waits on. */
export function listPendingLeaves(): PendingLeave[] {
  return readPending();
}

/** The parked leave of a Haus, if any. */
export function pendingLeaveOf(spaceId: string): PendingLeave | null {
  return readPending().find((p) => p.spaceId === spaceId) ?? null;
}

// ── Sending as the identity that signed ─────────────────────────────────────

/** The session token of one of this device's own ids (page or further identity). */
function sessionTokenOf(deviceId: string): string | null {
  if (loadIdentity()?.deviceId === deviceId) return getSessionToken();
  const further = furtherIdentityOfDevice(deviceId);
  return further ? getIdentitySessionToken(further) : null;
}

/**
 * One sealed envelope to one target, as the own device `fromDeviceId` — the
 * same post as `sendSpaceSync`, but with the sender named instead of read from
 * the Haus binding (which is gone once the house is cleared here). `true` =
 * the server took it; that says nothing about the target (S2).
 */
async function postAs(fromDeviceId: string, target: string, payload: SpaceLeaveMessage): Promise<boolean> {
  try {
    // 4007u: each way it stays undelivered is said — the leave is the one
    // statement whose loss keeps a person in a house they left.
    const token = sessionTokenOf(fromDeviceId);
    if (!token) { console.warn('[space-leave] not sent: no line token yet for', fromDeviceId); return false; }
    const enc = await encryptSpaceSync(fromDeviceId, target, payload);
    if (!enc) { console.warn('[space-leave] not sent: could not seal for', target); return false; }
    const res = await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': token },
      body: JSON.stringify({ target_user_id: target, space_id: payload.space_id, enc }),
    });
    if (!res.ok) console.warn('[space-leave] not sent: the server answered', res.status);
    return res.ok;
  } catch (err) {
    console.warn('[space-leave] not sent:', err);
    return false;
  }
}

/**
 * The two wire calls of this module. Tests replace them (no libsignal in a
 * smoke); the app never does.
 */
export const leaveTransport = {
  post: postAs,
  answer: (to: string, done: SpaceLeaveDoneMessage): Promise<unknown> => sendSpaceSync(to, done, { noFanout: true }),
};

function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** 3386: one run over the parked requests at a time. */
let sending: Promise<number> | null = null;
/** 4195: a run was asked for while one was under way — one more follows it. */
let again = false;

/**
 * 4007u: the clock of the sends. A post that never settles (a seal or a fetch
 * hanging right after a start) counts as not sent after `postTimeoutMs` —
 * otherwise the one run under way held every later run, the five-minute
 * resend included, for good. `earlyRetriesMs`: after a start the server holds
 * nothing (S2) and the founder's line may come up seconds after this one, so a
 * request goes again shortly after, not only in five minutes. Tests set them.
 */
export const leaveTiming = { postTimeoutMs: 20_000, earlyRetriesMs: [15_000, 45_000, 120_000] as number[] };

function postBounded(from: string, target: string, message: SpaceLeaveMessage): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      console.warn('[space-leave] not sent: the post did not settle in time for', target);
      resolve(false);
    }, leaveTiming.postTimeoutMs);
    leaveTransport.post(from, target, message).then(
      (ok) => { clearTimeout(timer); resolve(ok); },
      () => { clearTimeout(timer); resolve(false); },
    );
  });
}

/**
 * Sends every parked request to its targets once. Drops a request whose trying
 * ended (deadline, or the cap of days without an answer) and one whose house
 * this device holds as closed (nobody applies a leave of a closed house).
 * Returns how many requests were posted to at least one target.
 *
 * 4195: the list is read ONCE per run and written at most once, at its end.
 * The freund PC held ~133k characters of parked requests (test houses left
 * every round) and read and parsed them for every request posted — 372 times
 * in one minute (49.7 M characters) — while its page stood still.
 */
export function sendPendingLeaves(now: number = Date.now()): Promise<number> {
  if (sending) return sending;
  sending = (async () => {
    let posted = 0;
    const cap = quietAfterFor('space-leave');
    const day = dayOf(now);
    const drop = new Set<string>();
    const postedToday = new Set<string>();
    for (const p of readPending()) {
      if (tryingEnded(p.triesUntil, now) || (cap !== null && p.runDays.length >= cap && !p.runDays.includes(day))) {
        console.warn('[space-leave] no founder or admin answered, trying ended', { spaceId: p.spaceId });
        drop.add(p.spaceId);
        continue;
      }
      if (isSpaceDead(p.spaceId)) {
        drop.add(p.spaceId);
        continue;
      }
      const message: SpaceLeaveMessage = { kind: 'space-leave', space_id: p.spaceId, leave: p.leave };
      let any = false;
      for (const target of p.targets) {
        if (await postBounded(p.leave.device_id, target, message)) any = true;
      }
      if (!any) continue;
      posted++;
      // 4086: only a new day changes the list — the freund PC rewrote ~107k
      // characters for every request posted (×120 in 300 s), unchanged.
      if (!p.runDays.includes(day)) postedToday.add(p.spaceId);
    }
    if (drop.size || postedToday.size) {
      // Read again: an answer or a new leave may have come during the posts.
      const list = readPending();
      const next = list
        .filter((x) => !drop.has(x.spaceId))
        .map((x) => (postedToday.has(x.spaceId) && !x.runDays.includes(day) ? { ...x, runDays: [...x.runDays, day] } : x));
      if (next.length !== list.length || next.some((x, i) => x !== list[i])) writePending(next);
    }
    return posted;
  })().finally(() => {
    sending = null;
    if (again) {
      again = false;
      void sendPendingLeaves().catch(() => 0);
    }
  });
  return sending;
}

/**
 * 4195: a run now, or — while one is under way — one more after it, however
 * often this is asked meanwhile. Every further identity proven on the line
 * asked for a run of its own behind the current one (a run per Haus profile).
 */
export function sendPendingLeavesSoon(): void {
  if (sending) { again = true; return; }
  void sendPendingLeaves().catch(() => 0);
}

/**
 * 4195: the founder closed the house — the answer a leave of a closed house
 * gets from the founder's device (`answerWithSpaceDeath`). The death is checked
 * against the founder the request names (the house is cleared here already);
 * a genuine one ends the parked request: nobody will ever apply it. Before,
 * such a request went out every few minutes for seven days, to every target.
 */
export async function endLeaveByDeath(msg: SpaceDeathMessage, envelopeSpaceId: string): Promise<boolean> {
  const p = pendingLeaveOf(envelopeSpaceId);
  if (!p || msg?.space_id !== envelopeSpaceId) return false;
  if (!(await verifySpaceDeath(msg.death, { spaceId: envelopeSpaceId, founderId: p.leave.founder_id }))) return false;
  const list = readPending();
  const next = list.filter((x) => x.spaceId !== envelopeSpaceId);
  return next.length === list.length || writePending(next);
}

export type StartLeaveResult =
  /** Signed, parked and handed to the first send. */
  | 'parked'
  /** The founder does not leave by request (transfer the role first). */
  | 'founder'
  /** This device is not a member of that Haus. */
  | 'not-member'
  /** The request could not be signed (no account key, touch cancelled). */
  | 'not-signed';

/**
 * The member leaves: signs the request as its identity in that Haus, parks it
 * and sends it. The caller clears the house on this device afterwards — the
 * parked request needs nothing of it.
 */
export async function startSpaceLeave(spaceId: string, opts?: { allowTouch?: boolean; now?: number }): Promise<StartLeaveResult> {
  const space = loadSpaces().find((s) => s.id === spaceId);
  const me = hausIdentity(spaceId);
  if (!space || !me?.deviceId) return 'not-member';
  const row = findSpaceMember(space.members, me.deviceId);
  if (!row) return 'not-member';
  if (row.deviceId === space.founderId || me.deviceId === space.founderId) return 'founder';
  const now = typeof opts?.now === 'number' ? opts.now : Date.now();
  const leave = await createSpaceLeave({
    spaceId, memberId: row.deviceId, founderId: space.founderId, allowTouch: opts?.allowTouch ?? true, now,
  });
  if (!leave) return 'not-signed';
  const entry: PendingLeave = {
    spaceId,
    spaceName: space.name,
    leave,
    targets: leaveTargets(space, row.deviceId),
    parkedAt: now,
    triesUntil: triesUntilFor('space-leave', now),
    runDays: [],
  };
  if (!writePending([...readPending().filter((p) => p.spaceId !== spaceId), entry])) return 'not-signed';
  // 3505: the own devices clear the house too, over the device sync and the
  // Nest — not only once the founder applied it and sent the removal notice.
  noteOwnHouseLeft(spaceId, leave, now);
  void sendPendingLeaves(now).catch(() => 0);
  return 'parked';
}

/** How often the parked requests go out again while the app runs. */
export const LEAVE_RESEND_INTERVAL_MS = 5 * 60 * 1000;
let resendTimer: ReturnType<typeof setInterval> | null = null;
let earlyTimers: ReturnType<typeof setTimeout>[] = [];
let tokenUnsub: (() => void) | null = null;

/**
 * Called when the inbox line is logged in: one run now, then every
 * {@link LEAVE_RESEND_INTERVAL_MS}. A request signed as a further identity
 * (the Haus profile) has no token yet at the line's own login — that one goes
 * out the moment the identity is proven on the line (3386h; before, it waited
 * for the first tick, up to five minutes).
 */
export function startSpaceLeaveResends(): void {
  if (readPending().length > 0) void sendPendingLeaves().catch(() => 0);
  if (!tokenUnsub) {
    tokenUnsub = onIdentityTokenArrived((deviceId) => {
      if (!readPending().some((p) => p.leave.device_id === deviceId)) return;
      // After a run still under way (it found no token), not swallowed by it.
      sendPendingLeavesSoon();
    });
  }
  if (resendTimer) return;
  // 4007u: a few early tries after the start (see `leaveTiming`).
  earlyTimers = leaveTiming.earlyRetriesMs.map((ms) => setTimeout(() => {
    if (readPending().length === 0) return;
    sendPendingLeavesSoon();
  }, ms));
  resendTimer = setInterval(() => {
    if (readPending().length === 0) return;
    void sendPendingLeaves().catch(() => 0);
  }, LEAVE_RESEND_INTERVAL_MS);
}

export function stopSpaceLeaveResends(): void {
  if (resendTimer) clearInterval(resendTimer);
  resendTimer = null;
  for (const t of earlyTimers) clearTimeout(t);
  earlyTimers = [];
  tokenUnsub?.();
  tokenUnsub = null;
}

/**
 * Member side: the founder's or an admin's answer. Counts only from a target
 * the request was sent to (the envelope's authenticated sender) and only for
 * the request parked here.
 */
export function applyIncomingSpaceLeaveDone(msg: SpaceLeaveDoneMessage, envelopeSpaceId: string, senderDeviceId: string): boolean {
  if (!isSpaceLeaveDoneMessage(msg) || msg.space_id !== envelopeSpaceId || !senderDeviceId) return false;
  const p = pendingLeaveOf(envelopeSpaceId);
  if (!p || !p.targets.includes(senderDeviceId)) return false;
  if (p.leave.member_id !== msg.member_id || p.leave.left_at !== msg.left_at) return false;
  return writePending(readPending().filter((x) => x.spaceId !== envelopeSpaceId));
}

// ── Applier side ────────────────────────────────────────────────────────────

export type ApplyLeaveResult =
  /** The member is removed here, and the member was answered. */
  | 'applied'
  /** The member was already gone (or the request is stale) — only answered. */
  | 'confirmed-again'
  /** Not for this device, not genuine, or the founder — nothing happens. */
  | 'ignored';

/** Requests being applied right now (two copies, founder and admin, the same device twice). */
const inFlight = new Set<string>();
/** Last answer per `peer|haus` — a member that keeps sending gets one a minute. */
const lastDone = new Map<string, number>();
export const DONE_THROTTLE_MS = 60 * 1000;

function answerDone(leave: SpaceLeave, to: string, now: number): void {
  const key = `${to}|${leave.space_id}`;
  const prev = lastDone.get(key);
  if (prev !== undefined && now - prev < DONE_THROTTLE_MS) return;
  lastDone.set(key, now);
  const done: SpaceLeaveDoneMessage = {
    kind: 'space-leave-done', space_id: leave.space_id, member_id: leave.member_id, left_at: leave.left_at,
  };
  void leaveTransport.answer(to, done).catch(() => undefined);
}

/**
 * The founder's or an admin's device: a leave request from `senderDeviceId`
 * (Signal-authenticated) in the Haus of the envelope.
 */
export async function applyIncomingSpaceLeave(
  msg: SpaceLeaveMessage,
  envelopeSpaceId: string,
  senderDeviceId: string,
  now: number = Date.now(),
): Promise<ApplyLeaveResult> {
  if (!isSpaceLeaveMessage(msg) || !envelopeSpaceId || msg.space_id !== envelopeSpaceId) return 'ignored';
  const leave = msg.leave;
  if (!senderDeviceId || leave?.space_id !== envelopeSpaceId || leave.device_id !== senderDeviceId) return 'ignored';
  const key = `${envelopeSpaceId}|${leave.member_id}`;
  if (inFlight.has(key)) return 'ignored';
  inFlight.add(key);
  try {
    return await applyLeaveOnce(leave, senderDeviceId, now);
  } finally {
    inFlight.delete(key);
  }
}

async function applyLeaveOnce(leave: SpaceLeave, senderDeviceId: string, now: number): Promise<ApplyLeaveResult> {
  const spaceId = leave.space_id;
  const space = loadSpaces().find((s) => s.id === spaceId);
  const me = hausIdentity(spaceId);
  if (!space || !me?.deviceId || isSpaceDead(spaceId)) return 'ignored';
  const myRow = findSpaceMember(space.members, me.deviceId);
  const myMemberId = me.deviceId === space.founderId ? me.deviceId : myRow?.deviceId;
  // Only the circle that may press „remove" applies a leave — by this device's roster.
  if (!myMemberId || !removerHoldsRightLocally({ remover_id: myMemberId }, {
    founderId: space.founderId, members: space.members, customRoles: space.customRoles,
  })) {
    return 'ignored';
  }
  if (leave.member_id === myMemberId) return 'ignored';

  const row = (space.members ?? []).find((m) => m.deviceId === leave.member_id) ?? null;
  if (!(await verifySpaceLeave(leave, { spaceId, founderId: space.founderId, senderDeviceId, row, now }))) return 'ignored';
  if (!row) {
    // Already applied (here or by another admin): only a tombstoned member is confirmed.
    if (!(space.removedMembers ?? []).some((t) => t.deviceId === leave.member_id)) return 'ignored';
    answerDone(leave, senderDeviceId, now);
    return 'confirmed-again';
  }
  if (!leaveIsCurrent(leave, row)) {
    // Invited again after the request: the membership stays, the old request ends.
    answerDone(leave, senderDeviceId, now);
    return 'confirmed-again';
  }

  // The removal, on the Haus as it stands NOW (the verification awaited).
  const latest = loadSpaces().find((s) => s.id === spaceId);
  const latestRow = latest?.members?.find((m) => m.deviceId === leave.member_id);
  if (!latest || !latestRow) return 'ignored';
  const stamp = new Date(now).toISOString();
  const updated: Space = {
    ...latest,
    members: latest.members.filter((m) => m.deviceId !== leave.member_id),
    removedMembers: addRemovedMember(latest.removedMembers, leave.member_id, stamp),
  };
  if (!saveSpaces(loadSpaces().map((s) => (s.id === spaceId ? updated : s)))) return 'ignored';
  await afterLeaveApplied(updated, latestRow, me, myRow ?? null);
  answerDone(leave, senderDeviceId, now);
  return 'applied';
}

/** What follows the roster change — the same steps as a removal by hand. */
async function afterLeaveApplied(
  updated: Space,
  leftRow: SpaceMember,
  me: NonNullable<ReturnType<typeof hausIdentity>>,
  myRow: SpaceMember | null,
): Promise<void> {
  const myRole = isFounderDevice(updated, me) ? 'founder' : (myRow?.role ?? 'guest'); // 3510ab: any founder device
  try {
    const { SpaceVersionStore } = await import('@/app/lib/gossip');
    SpaceVersionStore.increment(updated.id, me.deviceId, myRole);
  } catch { /* the next change bumps it */ }
  // The new roster to the remaining members (as the founder heartbeat does).
  for (const m of updated.members) {
    if (m.deviceId && !memberHasDevice(m, me.deviceId) && m.deviceId !== 'aregoland') void sendSpaceSyncTo(m.deviceId, updated);
  }
  // Card 6.99: the signed removal notice — the member's other devices clear the house.
  try {
    const removal = await createSpaceRemoval({
      spaceId: updated.id,
      removedDeviceId: leftRow.deviceId,
      founderId: updated.founderId,
      myGrant: myRow?.roleGrant ?? null,
      allowTouch: false,
    });
    if (removal) {
      await broadcastSpaceRemoval({
        removal, members: updated.members, myDeviceId: me.deviceId, removedDevices: memberDeviceIds(leftRow),
      });
    }
  } catch (err) { console.warn('[space-leave] removal notice not sent', err); }
  if (isFounderDevice(updated, me)) { // 3510ab: publishFounderAcls lets only the acting one through
    try {
      const { publishFounderAcls } = await import('@/app/lib/space-acl');
      await publishFounderAcls(updated, me);
    } catch (err) { console.warn('[space-leave] reader list not published', err); }
  }
  try {
    const { reconcileSpaceSenderKeys } = await import('@/app/lib/sender-key-distribution');
    await reconcileSpaceSenderKeys({ myDeviceId: me.deviceId, spaceId: updated.id, channels: updated.channels, members: updated.members, rotate: true });
  } catch (err) { console.warn('[space-leave] sender keys not rotated', err); }
  try {
    const { getActiveEncryptionMode } = await import('@/app/lib/mls/mode');
    if (getActiveEncryptionMode(updated) === 'mls') {
      const { reconcileMlsMembershipForSpace } = await import('@/app/lib/mls/auto-switch');
      await reconcileMlsMembershipForSpace({ space: updated, identity: me });
    }
  } catch (err) { console.warn('[space-leave] MLS not reconciled', err); }
}
