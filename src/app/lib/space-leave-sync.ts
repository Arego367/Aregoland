/**
 * 3386: transport and application of the leave request (`space-leave.ts`).
 *
 * MEMBER SIDE. {@link startSpaceLeave} signs the request, parks it and sends
 * it to the founder and the admins of the member's own roster
 * (the core's `leaveTargets`). The server buffers nothing (S2) and relays a house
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
import { hausIdentity, sessionTokenOfOwnDevice } from '@/app/lib/identities/haus-identity';
import { houseLineDevice, onLeftHouseLine, reconcileHouseLines, sendOnHouseLine } from '@/app/lib/house-line';
import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { onIdentityTokenArrived } from '@/app/lib/identities/inbox-identities';
import { localKey, readLocal } from '@/app/lib/local-store';
import { definePot, registerSyncPot, syncRemove, syncUpsert } from '@/app/lib/sync-engine';
import { encryptSpaceSync } from '@/app/lib/space-sync-crypto';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { sendSpaceSyncTo } from '@/app/lib/space-sync-send';
import { verifySpaceDeath } from '@/app/lib/space-death';
import type { SpaceDeathMessage } from '@/app/lib/space-death-sync';
import { memberDeviceIds, saveSpaces, type Space, type SpaceMember } from '@/app/lib/spaces-domain';
import { createSpaceRemoval } from '@/app/lib/space-removal';
import { broadcastSpaceRemoval } from '@/app/lib/space-removal-sync';
import { type SpaceLeave } from '@/app/lib/space-leave';
import { roleRules } from '@/app/lib/space-role-signature';
import { houseRoles, houseRolesAct, houseRolesAsync, houseRolesInOrder, houseText } from '@/app/lib/core/house-core';
import { noteOwnHouseLeft } from '@/app/lib/own-house-mirror';
import { isFounderDevice } from "@/app/lib/founder-acting";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { loadSpaces } from '@/app/lib/spaces-domain';
import { isKeySelfCertifying } from '@/app/lib/learned-identity-keys';

// 4011d: the message shapes, the parked requests, the send run's plan and its
// end, the answer's check and the applier's decision run in the core
// (`core/src/cards/house/leave.rs`). Posting with its time bound, the one-run
// guard, the resend timers, the answer with its brake, the one-decision guard,
// the save and everything an applied leave sets off stay here.
const T = houseText;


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
  return houseRoles<boolean>('isSpaceLeaveMessage', { p: T(p) });
}

export function isSpaceLeaveDoneMessage(p: unknown): p is SpaceLeaveDoneMessage {
  return houseRoles<boolean>('isSpaceLeaveDoneMessage', { p: T(p) });
}

// ── The parked requests (member side) ───────────────────────────────────────

// 4350f: the parked requests travel to the own devices (pot
// `space_leave_pending`), so any device of the leaving member may post one —
// not only the one that signed it. A request signed as a further identity (a
// Haus profile) stays on its device (its keys and line live there only).
const PENDING_KEY = localKey('aregoland_space_leave_pending', { travels: 'pot', pot: 'space_leave_pending' });
const POT_LEAVE = definePot<PendingLeave>('space_leave_pending');

export interface PendingLeave {
  spaceId: string;
  /** 4350f: the leaver's devices at the moment of leaving — any of them may post the request. */
  memberDevices?: string[];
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
 * 4195: the list as the core last read it, with the stored text it came from
 * — a read of an unchanged list compares the text and asks nothing (every
 * proven Haus profile asks whether a request of its own is parked).
 */
let parsed: { raw: string; list: readonly PendingLeave[] } | null = null;

function readPending(): PendingLeave[] {
  const raw = readLocal(PENDING_KEY) ?? '[]';
  if (parsed?.raw !== raw) parsed = { raw, list: houseRoles<PendingLeave[]>('listPendingLeaves', {}) };
  // A copy of the list: a caller filtering or adding changes nothing held here.
  return [...parsed.list];
}

/** 4350f: may this parked request travel to the own devices? Not one of a further identity (the core's rule, 5202c). */
function leaveTravels(p: PendingLeave): boolean {
  return houseRoles<boolean>('leaveTravels', { further: T(furtherIdentityOfDevice(p.leave?.device_id ?? '')) });
}

/** 4350f: what this device last told its own devices, per house (the entry as JSON text). */
const mirrored = new Map<string, string>();

/**
 * 4350f: after every write of the parked list — the new or changed requests
 * to the own devices, the ended ones away from them (so a sister device stops
 * as soon as one device got the answer).
 */
function mirrorPendingLeaves(): void {
  if (!potWired) return;
  const now = new Map(readPending().filter(leaveTravels).map((p) => [p.spaceId, p]));
  for (const [id, p] of now) {
    const text = JSON.stringify(p);
    if (mirrored.get(id) !== text) { syncUpsert(POT_LEAVE, p); mirrored.set(id, text); }
  }
  for (const id of [...mirrored.keys()]) {
    if (!now.has(id)) { syncRemove(POT_LEAVE, id); mirrored.delete(id); }
  }
}

let potWired = false;

/** 4350f: the parked requests' pot at the device sync. Idempotent; called once at app start. */
export function initSpaceLeaveSync(): void {
  if (potWired) return;
  potWired = true;
  for (const p of readPending().filter(leaveTravels)) mirrored.set(p.spaceId, JSON.stringify(p));
  registerSyncPot<PendingLeave>({
    pot: POT_LEAVE,
    idOf: (p) => p.spaceId,
    updatedAtOf: (p) => (Number.isFinite(p.parkedAt) ? new Date(p.parkedAt).toISOString() : ''),
    readState: () => readPending().filter(leaveTravels),
    applyUpsert: (p) => {
      const taken = houseRolesAct<boolean>('adoptPendingLeave', { entry: T(p) });
      if (taken) { mirrored.set(p.spaceId, JSON.stringify(pendingLeaveOf(p.spaceId) ?? p)); void sendPendingLeaves().catch(() => 0); }
      return taken;
    },
    applyRemove: (id) => {
      mirrored.delete(id);
      return houseRolesAct<boolean>('dropPendingLeave', { spaceId: T(id) });
    },
  });
}

/** The parked leave of a Haus, if any (looked up in the list as the core read it). */
export function pendingLeaveOf(spaceId: string): PendingLeave | null {
  return readPending().find((p) => p.spaceId === spaceId) ?? null;
}

// ── Sending as the identity that signed ─────────────────────────────────────

/**
 * One sealed envelope to one target, as the own device `fromDeviceId` — the
 * same post as `sendSpaceSync`, but with the sender named instead of read from
 * the Haus binding (which is gone once the house is cleared here). `true` =
 * the server or the house's own node took it; that says nothing about the
 * target (S2).
 *
 * 5530w: the same envelope goes over the house's line too, under the rule of
 * `withHouseLineCopy` (`house-sync-line.ts`): not when the server refused it,
 * and alone when the server gives no answer or this identity has no token
 * there. The line stands also after the house was cleared here
 * (`house-line-left.ts`); it takes only the identity it is logged in as.
 */
async function postAs(fromDeviceId: string, target: string, payload: SpaceLeaveMessage): Promise<boolean> {
  try {
    // 4007u: each way it stays undelivered is said — the leave is the one
    // statement whose loss keeps a person in a house they left.
    const token = sessionTokenOfOwnDevice(fromDeviceId);
    const enc = await encryptSpaceSync(fromDeviceId, target, payload);
    if (!enc) { leaveDiag('house leave not sent', payload.space_id, target, 'no-seal'); return false; }
    // 4015ah: marked like a report (`report: true`, 2961ax): a member the
    // house soft-blocked may no longer post there, but may still leave it —
    // unmarked, `/space-sync` refused the leave with 403 and the member stayed
    // in everyone's members tab for good. The mark passes only encrypted and
    // small, and the receiving app takes nothing out of a marked packet but a
    // report, a sender-key ask or a leave (`reportMarkCarries`).
    const res = token ? await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': token },
      body: JSON.stringify({ target_user_id: target, space_id: payload.space_id, enc, report: true }),
    }).catch(() => null) : null;
    if (res && !res.ok) { leaveDiag('house leave not sent', payload.space_id, target, `status=${res.status}`); return false; }
    const onLine = houseLineDevice(payload.space_id) === fromDeviceId
      && sendOnHouseLine(payload.space_id, { type: 'space_sync', space_id: payload.space_id, target, enc, report: true });
    if (!res && !onLine) leaveDiag('house leave not sent', payload.space_id, target, token ? 'network' : 'no-line-token');
    return !!res || onLine;
  } catch {
    leaveDiag('house leave not sent', payload.space_id, target, 'network');
    return false;
  }
}

/**
 * 4012dc: the leave's way in the `sync` probe — every post with its result,
 * every decision on a founder's or admin's device, every answer taken in. The
 * console lines it had were stripped from the production build, so a leave
 * that never arrived left no trace on either side. Ids shortened, no names.
 */
function leaveDiag(ev: string, spaceId: string, other: string, why?: string): void {
  logDiag('sync', ev, `space=${shortId(spaceId)} peer=${shortId(other)}${why ? ` why=${why}` : ''}`);
}

/**
 * The two wire calls of this module. Tests replace them (no Olm in a
 * smoke); the app never does.
 */
export const leaveTransport = {
  post: postAs,
  answer: (to: string, done: SpaceLeaveDoneMessage): Promise<unknown> => sendSpaceSync(to, done, { noFanout: true }),
};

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
interface LeaveTiming { postTimeoutMs: number; earlyRetriesMs: number[]; resendIntervalMs: number; doneThrottleMs: number }
/** 5202c: the clock is the core's (`leaveTiming`); a test's setting stands over it. */
function timing(): LeaveTiming {
  return houseRoles<LeaveTiming>('leaveTiming', {});
}
const timingSet: { postTimeoutMs?: number; earlyRetriesMs?: number[] } = {};
export const leaveTiming = {
  get postTimeoutMs(): number { return timingSet.postTimeoutMs ?? timing().postTimeoutMs; },
  set postTimeoutMs(ms: number) { timingSet.postTimeoutMs = ms; },
  get earlyRetriesMs(): number[] { return timingSet.earlyRetriesMs ?? timing().earlyRetriesMs; },
  set earlyRetriesMs(ms: number[]) { timingSet.earlyRetriesMs = ms; },
};

function postBounded(from: string, target: string, message: SpaceLeaveMessage): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      leaveDiag('house leave not sent', message.space_id, target, 'timeout');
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
/** One parked request in the send run's plan (`planPendingLeaves`). */
type LeavePlan =
  | { spaceId: string; drop: 'ended' | 'dead' }
  | { spaceId: string; drop?: undefined; from: string; memberDevices?: string[]; targets: string[]; message: SpaceLeaveMessage; newDay: boolean };

/**
 * 4350f: which of this device's own ids posts a parked request — the signing
 * device when it is this one, else an own id the roster named as one of the
 * leaver's devices (a sister device delivers what the other one signed; the
 * applier binds it to the member's row). `null`: nobody of this device may.
 */
export function leavePoster(p: { from: string; memberDevices?: string[] }): string | null {
  // 5202c: the order is the core's; which ids are mine and hold a token is read here.
  const own = [p.from, ...(p.memberDevices ?? [])].filter(isOwnDeviceId);
  return houseRoles<string | null>('leavePoster', { from: T(p.from), memberDevices: T(p.memberDevices), fromToken: T(sessionTokenOfOwnDevice(p.from) !== null), own: T(own) });
}

function isOwnDeviceId(id: string): boolean {
  return !!id && (loadIdentity()?.deviceId === id || !!furtherIdentityOfDevice(id));
}

export function sendPendingLeaves(now: number = Date.now()): Promise<number> {
  if (sending) return sending;
  sending = (async () => {
    let posted = 0;
    const drop: string[] = [];
    const postedToday: string[] = [];
    // The core plans from the list as it stands: ended (deadline, cap of days),
    // closed here, or the posts to make.
    const plan = await houseRolesInOrder<LeavePlan[]>('planPendingLeaves', { now: T(now) }, roleRules);
    let carriable: Map<string, PendingLeave> | undefined;
    for (const p of plan) {
      if (p.drop) {
        leaveDiag('house leave dropped', p.spaceId, '-', p.drop);
        drop.push(p.spaceId);
        continue;
      }
      let any = false;
      const from = leavePoster(p);
      if (!from) { leaveDiag('house leave not sent', p.spaceId, '-', 'no-own-device'); continue; }
      for (const target of p.targets) {
        if (await postBounded(from, target, p.message)) { any = true; leaveDiag('house leave sent', p.spaceId, target); }
      }
      // 4895: a request that has no carried copy yet (laid on a sister device
      // without a Nest card at the time, or a key learned since) gets one now.
      const parked = (carriable ??= await carriableLeaves()).get(p.spaceId);
      if (parked) await carryLeaveForOwnNest(parked, loadSpaces().find((s) => s.id === p.spaceId) ?? null).catch(() => 0);
      if (!any) continue;
      posted++;
      // 4086: only a new day changes the list — the freund PC rewrote ~107k
      // characters for every request posted (×120 in 300 s), unchanged.
      if (p.newDay) postedToday.push(p.spaceId);
    }
    // The core reads the list again (an answer or a new leave may have come
    // during the posts) and writes it only when this changed it.
    if (drop.length || postedToday.length) { houseRolesAct('finishPendingLeaves', { now: T(now), drop: T(drop), postedToday: T(postedToday) }); mirrorPendingLeaves(); }
    // 4895: an ended request's carried copies leave my Nest too.
    for (const id of drop) void dropLeaveCarries(id);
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
  // 5202c: whether the death touches a parked request, and whose it must be, the core says.
  const p = houseRoles<{ founderId: string } | null>('leaveDeathFor', { msg: T(msg), envelopeSpaceId: T(envelopeSpaceId) });
  if (!p) return false;
  if (!(await verifySpaceDeath(msg.death, { spaceId: envelopeSpaceId, founderId: p.founderId }))) return false;
  const dropped = houseRolesAct<boolean>('dropPendingLeave', { spaceId: T(envelopeSpaceId) });
  mirrorPendingLeaves();
  void dropLeaveCarries(envelopeSpaceId);
  return dropped;
}

/**
 * 5530w: the house's node holds the house and no longer knows this device as a
 * member — the leave was applied. Its `space-leave-done` could not reach a
 * device that has no line there any more, so the refusal itself ends the
 * parked request.
 */
export function endLeaveByRefusal(spaceId: string): boolean {
  if (!pendingLeaveOf(spaceId)) return false;
  const dropped = houseRolesAct<boolean>('dropPendingLeave', { spaceId: T(spaceId) });
  leaveDiag('house leave answer', spaceId, '-', 'no-member-any-more');
  mirrorPendingLeaves();
  void dropLeaveCarries(spaceId);
  void reconcileHouseLines();
  return dropped;
}

let leftLineOff: (() => void) | null = null;

/** 5530w: the line of a cleared house came open — what still waits for it goes out now. */
function wireLeftHouseLines(): void {
  leftLineOff ??= onLeftHouseLine((spaceId, event) => {
    if (event === 'refused') { endLeaveByRefusal(spaceId); return; }
    if (pendingLeaveOf(spaceId)) sendPendingLeavesSoon();
    void import('@/app/lib/space-death-sync').then((m) => m.flushSpaceDeaths(spaceId)).catch(() => {});
  });
}

// ── 4895: my Nest carries the leave ─────────────────────────────────────────
/**
 * 4895 — my Nest carries the parked leave (card 10 „The Nest sends for its
 * owner", card 6 6.99, ceo 4355d: every kind but calls waits in the send box,
 * and the Nest is just another device).
 *
 * The request is signed before it is parked, so it can travel as an opaque
 * body: per target (founder, admins) ONE order in the travelling pot
 * `delivery_order`, family `relay`, receipt `leave:<house>:<left_at>`, whose
 * carry is the leave message sealed to that target device and signed by this
 * device (`buildCarry`). My Nest hands it as `nest_carry` into
 * `inbox:<target>` — by device id, no contact needed, and not over
 * `/space-sync` (the house's own node of cover 4724 changes nothing here).
 *
 *  - The target's key comes from the house roster (the self-certifying key of
 *    the founder's or admin's row or device), else a contact or learned key —
 *    founder and admins are often no contact of mine.
 *  - The applier takes it in `handleNestCarry` (`nest-carry-receive.ts`): the
 *    carry's author, proven by its key and signature, stands where the
 *    `/space-sync` envelope's sender stood, and `applyIncomingSpaceLeave` holds
 *    it against the roster row of the leaving member as before.
 *  - The target's receipt removes its order; the `space-leave-done` answer
 *    goes as today and removes the parked request (and with it every order a
 *    target no longer waits on) on every own device.
 *  - NOT carried: a leave signed as a further identity (a Haus profile). Its
 *    key lives on that device only and its entries do not travel (3301); my
 *    Nest belongs to my main identity, and my main identity signing for it
 *    would tell the house which person stands behind the profile.
 */
export const LEAVE_CARRY_TAG = 'space_leave';
const LEAVE_ORDER_POT = 'delivery_order';

/** A target device's identity key as the house roster holds it (self-certifying), or null. */
export async function rosterDeviceKey(space: Pick<Space, 'members'> | null | undefined, deviceId: string): Promise<JsonWebKey | null> {
  // 5202c: the rows' keys in the order the core tries them; the check is WebCrypto's.
  const candidates = houseRoles<JsonWebKey[]>('leaveRosterKeys', { space: T(space ?? null), deviceId: T(deviceId) });
  for (const jwk of candidates) {
    if (await isKeySelfCertifying(deviceId, jwk)) return jwk;
  }
  return null;
}

/**
 * Lays the carried orders of a parked leave — one per target that has none
 * yet and was not carried already (its order left with a receipt). Answers
 * how many were laid. Nothing for a further identity's leave, without a Nest,
 * or without a key for the target.
 */
export async function carryLeaveForOwnNest(p: PendingLeave, space: Pick<Space, 'members'> | null): Promise<number> {
  // 5202c: whether and to whom it is carried is the core's: not a further
  // identity's request, and only from a device the applier's roster names for
  // the member; never to an empty target or to this device.
  const me = loadIdentity();
  const plan = houseRoles<{ receipt: string; message: SpaceLeaveMessage; targets: string[] } | null>('leaveCarryPlan', {
    entry: T(p), me: T(me?.deviceId ?? null), further: T(furtherIdentityOfDevice(p.leave?.device_id ?? '')),
  });
  if (!plan || !me) return 0;
  const { getOwnNestCard } = await import('@/app/lib/nest/nest-card');
  await (await import('@/app/lib/core/app-core')).whenCards(); // 4459g: the own card is read by the core
  if (!getOwnNestCard()) return 0;
  const queue = await import('@/app/lib/delivery-queue');
  const { buildCarry, deviceKeyOf } = await import('@/app/lib/nest/nest-carry-send');
  const { deriveRoomId } = await import('@/app/auth/share');
  const { tombstonedAt } = await import('@/app/lib/device-sync-tombstones');
  const { receipt, message } = plan;
  let laid = 0;
  for (const target of plan.targets) {
    if (queue.loadOrders(target).some((o) => o.receipt === receipt && o.carry)) continue;
    if (tombstonedAt(LEAVE_ORDER_POT, queue.orderId(target, receipt)) > 0) continue; // my Nest delivered it already
    const jwk = (await rosterDeviceKey(space, target)) ?? deviceKeyOf(target);
    if (!jwk) { leaveDiag('house leave not carried', p.spaceId, target, 'no-key'); continue; }
    if (!queue.enqueueOrder('relay', null, target, receipt, { source: 'space-leave', spaceId: p.spaceId })) continue;
    if (Number.isFinite(p.triesUntil)) queue.setOrderDeadlines(target, p.triesUntil as number, receipt);
    const carry = await buildCarry({ roomId: deriveRoomId(me.deviceId, target), target, tag: LEAVE_CARRY_TAG, payload: JSON.stringify(message), targetJwk: jwk });
    if (carry && queue.attachCarry(target, [receipt], carry)) { laid++; leaveDiag('house leave carried', p.spaceId, target); }
    else { queue.removeOrders(target, [receipt]); leaveDiag('house leave not carried', p.spaceId, target, 'no-carry'); }
  }
  return laid;
}

/** 4895: the parked requests my Nest could carry — none without a Nest card (the list is then not read). */
async function carriableLeaves(): Promise<Map<string, PendingLeave>> {
  const { getOwnNestCard } = await import('@/app/lib/nest/nest-card');
  await (await import('@/app/lib/core/app-core')).whenCards(); // 4459g: the own card is read by the core
  if (!getOwnNestCard()) return new Map();
  return new Map(readPending().filter(leaveTravels).map((p) => [p.spaceId, p]));
}

/**
 * The carried orders of a house that no target waits on any more: all of
 * them once the request is gone here, else those of a target the request no
 * longer names (an admin answered, 4012cm).
 */
export async function dropLeaveCarries(spaceId: string): Promise<void> {
  try {
    const queue = await import('@/app/lib/delivery-queue');
    // 5202c: which of them go is the core's; the queue is read and changed here.
    const orders = queue.targetsWithOrders().map((target) => [target, queue.loadOrders(target).map((o) => o.receipt)]);
    const gone = houseRoles<[string, string[]][]>('leaveCarriesGone', { spaceId: T(spaceId), pending: T(pendingLeaveOf(spaceId)), orders: T(orders) });
    for (const [target, receipts] of gone) queue.removeOrders(target, receipts);
  } catch { /* the next answer or run drops them */ }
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
  const now = typeof opts?.now === 'number' ? opts.now : Date.now();
  const { result, leave } = await houseRolesAsync<{ result: StartLeaveResult; leave?: SpaceLeave }>(
    'startSpaceLeave', { spaceId: T(spaceId), opts: T(opts) }, roleRules, true,
  );
  if (result !== 'parked' || !leave) return result;
  mirrorPendingLeaves(); // 4350f: the parked request to the own devices
  // 3505: the own devices clear the house too, over the device sync and the
  // Nest — not only once the founder applied it and sent the removal notice.
  noteOwnHouseLeft(spaceId, leave, now);
  // 4895: my Nest carries it while all my devices are off — built now, while
  // the house (and with it the targets' keys in its roster) is still here.
  const parked = pendingLeaveOf(spaceId);
  if (parked) await carryLeaveForOwnNest(parked, loadSpaces().find((s) => s.id === spaceId) ?? null).catch(() => 0);
  void sendPendingLeaves(now).catch(() => 0);
  // 5063: and again shortly after — only while the resends run (the line is
  // logged in); before the login, its first run sends it anyway.
  if (resendTimer) armEarlyLeaveTries();
  return 'parked';
}

let resendTimer: ReturnType<typeof setInterval> | null = null;
let earlyTimers: ReturnType<typeof setTimeout>[] = [];
let tokenUnsub: (() => void) | null = null;

/**
 * Called when the inbox line is logged in: one run now, then every
 * resend interval of the core (`leaveTiming`, five minutes). A request signed as a further identity
 * (the Haus profile) has no token yet at the line's own login — that one goes
 * out the moment the identity is proven on the line (3386h; before, it waited
 * for the first tick, up to five minutes).
 */
export function startSpaceLeaveResends(): void {
  wireLeftHouseLines();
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
  armEarlyLeaveTries();
  resendTimer = setInterval(() => {
    if (readPending().length === 0) return;
    void sendPendingLeaves().catch(() => 0);
  }, timing().resendIntervalMs); // 5202c: the core's resend interval
}

/**
 * 4007u / 5063: the early tries of `leaveTiming` from now — at the line's
 * login and at every leave parked while the app runs. `/space-sync` reaches
 * only a target's live sockets (offline = a wake call, nothing kept, S2), so
 * a founder whose line stood down for a minute while the member left missed
 * the one post of `startSpaceLeave`; the early tries were armed only once at
 * the line's login, and the next post came with the five-minute resend. Three
 * reds in `house.family`/leave (4920, 4995, 5057: freund left, the founder
 * still listed it after 120 s) had this shape. A new arming replaces the
 * tries still pending, so a burst of leaves arms them once.
 */
function armEarlyLeaveTries(): void {
  for (const t of earlyTimers) clearTimeout(t);
  earlyTimers = leaveTiming.earlyRetriesMs.map((ms) => setTimeout(() => {
    if (readPending().length === 0) return;
    sendPendingLeavesSoon();
  }, ms));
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
  const taken = houseRolesAct<boolean>('applyIncomingSpaceLeaveDone', { msg: T(msg), envelopeSpaceId: T(envelopeSpaceId), senderDeviceId: T(senderDeviceId) });
  leaveDiag('house leave answer', envelopeSpaceId, senderDeviceId, taken ? 'taken' : 'not-taken');
  if (taken) {
    mirrorPendingLeaves(); // 4350f: the answered request off the own devices too
    void dropLeaveCarries(envelopeSpaceId); // 4895: and off my Nest — for every target no longer waited on
    void reconcileHouseLines(); // 5530w: nothing waits any more — the cleared house's line ends
  }
  return taken;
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

function answerDone(leave: SpaceLeave, to: string, now: number): void {
  const key = `${to}|${leave.space_id}`;
  // 5202c: the minute's brake and the answer's shape are the core's.
  const done = houseRoles<SpaceLeaveDoneMessage | null>('leaveDoneAnswer', { leave: T(leave), prev: T(lastDone.get(key)), now: T(now) });
  if (!done) return;
  lastDone.set(key, now);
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
  // Before the first await: a request ignored as it came, or one decided right now.
  const key = houseRoles<string | null>('leaveInFlightKey', { msg: T(msg), envelopeSpaceId: T(envelopeSpaceId), senderDeviceId: T(senderDeviceId) });
  // 5135: said too, so a leave that arrived but was not decided leaves a line.
  if (key === null || inFlight.has(key)) { leaveDiag('house leave decided', envelopeSpaceId, senderDeviceId, key === null ? 'ignored-early' : 'in-flight'); return 'ignored'; }
  inFlight.add(key);
  try {
    return await applyLeaveOnce(msg, envelopeSpaceId, senderDeviceId, now);
  } finally {
    inFlight.delete(key);
  }
}

/** The core's decision on a leave request (`decideIncomingSpaceLeave`). */
type LeaveDecision =
  | { result: 'ignored' }
  | { result: 'confirmed-again' }
  | { result: 'apply'; spaces: string; updated: Space; leftRow: SpaceMember; myRow: SpaceMember | null };

async function applyLeaveOnce(msg: SpaceLeaveMessage, envelopeSpaceId: string, senderDeviceId: string, now: number): Promise<ApplyLeaveResult> {
  // The core checks the request against this device's roster, the house as it
  // stands when the checks are answered, and hands back the list to save.
  const d = await houseRolesAsync<LeaveDecision>('decideIncomingSpaceLeave', {
    msg: T(msg), envelopeSpaceId: T(envelopeSpaceId), senderDeviceId: T(senderDeviceId), now: T(now),
  }, roleRules);
  leaveDiag('house leave decided', envelopeSpaceId, senderDeviceId, d.result);
  if (d.result === 'ignored') return 'ignored';
  if (d.result === 'confirmed-again') {
    // Already gone with a tombstone, or invited again after the request: only answered.
    answerDone(msg.leave, senderDeviceId, now);
    return 'confirmed-again';
  }
  const me = hausIdentity(envelopeSpaceId);
  if (!me?.deviceId || !saveSpaces(JSON.parse(d.spaces) as Space[])) { leaveDiag('house leave not applied', envelopeSpaceId, senderDeviceId, me?.deviceId ? 'not-saved' : 'no-identity'); return 'ignored'; }
  await afterLeaveApplied(d.updated, d.leftRow, me, d.myRow);
  answerDone(msg.leave, senderDeviceId, now);
  return 'applied';
}

/** What follows the roster change — the same steps as a removal by hand. */
async function afterLeaveApplied(
  updated: Space,
  leftRow: SpaceMember,
  me: NonNullable<ReturnType<typeof hausIdentity>>,
  myRow: SpaceMember | null,
): Promise<void> {
  // 5202c: my role (any founder device is the founder, 3510ab) and the remaining members the new roster goes to are the core's.
  const after = houseRoles<{ myRole: string; rosterTo: string[] }>('leaveAfterApplied', {
    updated: T(updated), me: T(me.deviceId), founderDevice: T(isFounderDevice(updated, me)), myRow: T(myRow),
  });
  const myRole = after.myRole;
  try {
    const { SpaceVersionStore } = await import('@/app/lib/gossip');
    SpaceVersionStore.increment(updated.id, me.deviceId, myRole);
  } catch { /* the next change bumps it */ }
  // The new roster to the remaining members (as the founder heartbeat does).
  for (const to of after.rosterTo) void sendSpaceSyncTo(to, updated);
  // 5530w: and the house's node, also when nobody else is left to send to — it
  // took the last member's line as a member's until the house changed again.
  void import('@/app/lib/node-house-state').then((m) => m.scheduleHouseStateToNodes(updated.id), () => {});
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
