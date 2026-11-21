/**
 * The receiving side of a group invitation that may not be taken in yet (1730).
 *
 * Two moments, both on the invited person's own device:
 *
 *  1. **Parking** ({@link parkGroupInvitation}) — an invitation or the first
 *     group message passed every check of its path and stopped only at the
 *     level. It is held here, and whoever may decide about it is asked.
 *  2. **Applying** ({@link applyHeldGroupInvitation}) — after the guardian's
 *     signed yes (`handleChildGroupJoinApproved`), or once the person decides
 *     itself ({@link drainHeldGroupInvitations}). It writes what the invitation
 *     path in `use-p2p-handlers.ts` writes: meta, member mirror, chat card.
 *
 * **Parking happens for every verdict that is not `self`, and asking only for
 * the one where somebody can answer** (1950). Before that, a `none` verdict
 * ended the invitation right there: nothing held, nobody asked, no trace on
 * either side — the invited person saw nothing and the guardian was shown
 * nothing (**P16**). Nothing about the verdict itself changed: `none` still
 * takes nobody into a group, {@link drainHeldGroupInvitations} still asks
 * `mayJoinGroup` before it writes anything. What changed is that the invitation
 * now stands somewhere and says whose move it is (**P14**, **P17**) instead of
 * vanishing.
 *
 * What is not believed at apply time: the founder verdict. The proof travels
 * with the held invitation and is checked again against the anchor in the group
 * identifier (`evaluateGroupFounderBinding`).
 */

import { acceptGroupAvatar } from "./group-avatar";
import { clockStamp } from "@/app/lib/clock-format";
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import {
  retireHeldGroupInvitation,
  groupAdmission,
  markGroupAdmittedByGuardian,
  heldGroupInvitation,
  heldInvitationRosterDigest,
  holdGroupInvitation,
  isGroupInvitationDismissed,
  loadHeldGroupInvitations,
  mayJoinGroup,
  clearGroupAdmission,
  undismissGroupInvitation,
  type HeldGroupInvitation,
} from "@/app/lib/group-guardian-admission";
import { evaluateGroupFounderBinding } from "@/app/lib/group-founder-binding";
import {
  addGroupMember,
  groupArrival,
  loadGroupMembers,
  loadGroupMeta,
  saveGroupMeta,
  upsertGroupMirror,
} from "@/app/lib/menschen-group-members";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { isUnknownSender } from "@/app/lib/menschen-unknown";
import { localWriteRejections } from "@/app/lib/local-store";
import { isSenderAccountProven, isSenderProvenByActorProof } from "@/app/lib/task-invitations";
import { groupRemovedByMe, readmitGroup } from "@/app/lib/group-removal";
import { loadPersistedChats, savePersistedChat } from "@/app/lib/chats";
import { requestGroupJoinApproval } from "@/app/lib/parent-inbox";
import { isSenderMyGuardian } from "@/app/lib/share-consent";
import { applyGroupAreasFromWire } from "@/app/lib/group-area-gate";
import { askGroupCatchUp } from "@/app/lib/group-catch-up";
import type { GroupFounderVerdict, WireMember } from "@/app/lib/group-founder-binding";
import type { GroupArrival, GroupMember, GroupMeta } from "@/app/lib/menschen-group-members";
import type { PersistedChat } from "@/app/lib/chats";
import { houseRoles, houseRolesAsync, houseText, type HouseSyncRules } from "@/app/lib/core/house-core";

/**
 * 4012e: what these functions read and write of OTHER modules — every call in
 * the order the functions make it. `REAL` is the app's; the vector writer
 * hands in its own (`scripts/native-shared/vectors/circle-invitation-apply.ts`).
 */
export interface GroupInvitationDeps {
  mayJoin(groupId: string): boolean;
  admission(): string;
  myGuardian(senderDeviceId: string, transportPeer: string | null): boolean;
  markAdmitted(groupId: string): boolean;
  held(groupId: string): HeldGroupInvitation | null;
  accountProven(claimed: string, transportPeer: string): boolean;
  undismiss(groupId: string): void;
  dismissed(groupId: string): boolean;
  askGuardian(req: Parameters<typeof requestGroupJoinApproval>[0]): boolean;
  digest(inv: HeldGroupInvitation, me: string): string;
  hold(inv: HeldGroupInvitation): void;
  removedByMe(groupId: string): boolean;
  binding(args: Parameters<typeof evaluateGroupFounderBinding>[0]): Promise<GroupFounderVerdict>;
  rejections(): number;
  ended(groupId: string, me: string): boolean;
  readmit(groupId: string): void;
  meta(groupId: string): GroupMeta | null;
  saveMeta(meta: GroupMeta): void;
  avatar(avatar: unknown): string | undefined;
  unknown(senderDeviceId: string, me: string): boolean;
  arrival(by: string, byContact: boolean): GroupArrival;
  iso(): string;
  members(groupId: string): GroupMember[];
  mirror(args: { groupId: string; members: ReadonlyArray<WireMember>; verdict: GroupFounderVerdict; me: { deviceId: string; displayName: ShareableName }; sender: string }): void;
  addMember(groupId: string, member: GroupMember): void;
  hasChat(groupId: string): boolean;
  saveChat(chat: PersistedChat): boolean;
  clock(): string;
  now(): number;
  areas(groupId: string, areas: unknown, senderDeviceId: string): void;
  heldAll(): HeldGroupInvitation[];
  clearAdmission(groupId: string): void;
  retire(groupId: string, applied: AppliedGroupInvitation | null, opts: { attempted: boolean }): boolean;
}

export const REAL: GroupInvitationDeps = {
  mayJoin: (g) => mayJoinGroup(g),
  admission: () => groupAdmission(),
  myGuardian: (s, p) => isSenderMyGuardian(s, p),
  markAdmitted: (g) => markGroupAdmittedByGuardian(g),
  held: (g) => heldGroupInvitation(g),
  accountProven: (c, p) => isSenderAccountProven(c, p),
  undismiss: (g) => { undismissGroupInvitation(g); },
  dismissed: (g) => isGroupInvitationDismissed(g),
  askGuardian: (req) => requestGroupJoinApproval(req),
  digest: (inv, me) => heldInvitationRosterDigest(inv, me),
  hold: (inv) => { holdGroupInvitation(inv); },
  removedByMe: (g) => groupRemovedByMe(g),
  binding: (args) => evaluateGroupFounderBinding(args),
  rejections: () => localWriteRejections(),
  ended: (g, me) => groupMembershipEnded(g, me),
  readmit: (g) => { readmitGroup(g); },
  meta: (g) => loadGroupMeta(g),
  saveMeta: (m) => { saveGroupMeta(m); },
  avatar: (a) => acceptGroupAvatar(a),
  unknown: (s, me) => isUnknownSender(s, me),
  arrival: (by, c) => groupArrival(by, c),
  iso: () => new Date().toISOString(),
  members: (g) => loadGroupMembers(g),
  mirror: ({ groupId, members, verdict, me, sender }) => {
    upsertGroupMirror({
      groupId, members, verdict, me,
      // 2950e: old kind — only the inviter's own owner claim counts.
      isSenderEntry: (id) => id === sender || isSenderProvenByActorProof(id, sender),
    });
    // 5192: the held invitation is in — ask the members for what the group already holds.
    askGroupCatchUp(groupId);
  },
  addMember: (g, m) => { addGroupMember(g, m); },
  hasChat: (g) => !!loadPersistedChats().find((c) => c.id === g),
  saveChat: (c) => savePersistedChat(c),
  clock: () => clockStamp(),
  now: () => Date.now(),
  areas: (g, a, s) => applyGroupAreasFromWire(g, a, s),
  heldAll: () => loadHeldGroupInvitations(),
  clearAdmission: (g) => { clearGroupAdmission(g); },
  retire: (g, r, o) => retireHeldGroupInvitation(g, r, o),
};

const T = houseText;

/**
 * 4012e: the core asks these functions one at a time; each ask carries the
 * number of writes before it as its last argument (dropped here), and each
 * answer crosses as JSON text (a record keeps its member order).
 */
function rulesOf(d: GroupInvitationDeps): HouseSyncRules {
  const out: Record<string, (...a: unknown[]) => unknown> = {};
  for (const [fn, f] of Object.entries(d) as Array<[string, (...a: unknown[]) => unknown]>) {
    out[fn] = (...a: unknown[]) => {
      const r = f(...a.slice(0, -1));
      return r instanceof Promise ? r.then((v) => houseText(v)) : houseText(r);
    };
  }
  return out as HouseSyncRules;
}

/**
 * 3329ar — THE GUARDIAN'S OWN INVITATION IS HIS YES (Aras: „wenn ich als
 * Elternteil das mache, wieso muss ich es nochmal zustimmen? Das sollte sofort
 * klappen … das Kind hat es sofort, wenn Eltern was machen").
 *
 * May this device take the group in now? Yes when it may anyway
 * (`mayJoinGroup`), and also when the invitation comes from one of its own
 * guardians: then the question „does my guardian agree?" is answered by the
 * invitation itself, and asking him again was the double confirmation Aras
 * found unbearable. The yes is stored like a signed one
 * (`markGroupAdmittedByGuardian`, it travels to the child's other devices) so
 * every later way — group message, device sync, a second invitation — finds it.
 *
 * WHO COUNTS as the guardian: `isSenderMyGuardian` — an anchored guardian whose
 * account the sender is PROVEN to belong to (the transport peer, or for a held
 * invitation the sender that was bound to the transport when it was parked),
 * any of his devices, any of the child's guardians. The same bar as the
 * guardian's shares that go in without asking (4.105). Only for the `guardian`
 * verdict: a child without a confirmed guardian (`none`) is not let in by
 * anybody's invitation, and from 12 the child decides itself anyway.
 */
export function admitIfInvitedByGuardian(groupId: string, senderDeviceId: string, transportPeer: string | null): boolean {
  return admitIfInvitedByGuardianFrom(REAL, groupId, senderDeviceId, transportPeer);
}

export function admitIfInvitedByGuardianFrom(d: GroupInvitationDeps, groupId: string, senderDeviceId: string, transportPeer: string | null): boolean {
  return houseRoles<boolean>("admitIfInvitedByGuardian", { groupId: T(groupId), senderDeviceId: T(senderDeviceId), transportPeer: T(transportPeer) }, rulesOf(d));
}

/**
 * 3005x: the group-MESSAGE side of 3329ar. A message is not an invitation —
 * the guardian writing in a group says nothing about who else is let in. Before
 * this, ANY message of the guardian admitted the group: X owns a group where the
 * guardian is an ordinary member, X adds the child (held, guardian asked), the
 * guardian writes anything there, and the child's device took that as his yes
 * for X's invitation. So the guardian's message counts only when he is the one
 * who invited: the inviter of the held invitation (`senderDeviceId`, bound to
 * the transport when parked), or — nothing held yet — the owner of the roster
 * the message brings. Matched by account (`isSenderAccountProven`, his second
 * device counts) against the transport peer, never the claimed sender.
 */
export function admitIfGroupMessageFromInvitingGuardian(
  groupId: string,
  senderDeviceId: string,
  transportPeer: string | null,
  broughtMembers: ReadonlyArray<{ deviceId?: unknown; role?: unknown }> | undefined,
): boolean {
  return admitIfGroupMessageFromInvitingGuardianFrom(REAL, groupId, senderDeviceId, transportPeer, broughtMembers);
}

export function admitIfGroupMessageFromInvitingGuardianFrom(
  d: GroupInvitationDeps,
  groupId: string,
  senderDeviceId: string,
  transportPeer: string | null,
  broughtMembers: ReadonlyArray<{ deviceId?: unknown; role?: unknown }> | undefined,
): boolean {
  return houseRoles<boolean>("admitIfGroupMessageFromInvitingGuardian", {
    groupId: T(groupId), senderDeviceId: T(senderDeviceId), transportPeer: T(transportPeer), broughtMembers: T(broughtMembers),
  }, rulesOf(d));
}

/**
 * Hold the invitation, and ask the guardians if there are any who may answer.
 * A second invitation to the same group replaces the held one and asks again
 * (the relay outbox keeps one request per group).
 *
 * **On `none` it is held and nobody is asked** — deliberately, and it is not
 * the same as throwing it away. There is nobody who could say yes today: an
 * account without a guardian, one whose anchored guardian is not confirmed
 * (1346), or one that went through neither door (441i). All three become
 * answerable later — a guardian is linked or confirmed, the person goes through
 * a door, the account reaches 12 — and {@link drainHeldGroupInvitations} picks
 * the invitation up again at exactly that moment. Until then it stands in the
 * Kreis and says whose move it is (**P14**).
 *
 * **And it stands until the person clears it away** (1950o). Whoever did that
 * gets no row back from somebody merely TALKING in the group — a removal that
 * does not hold is not a removal (**P16**). A real new invitation does bring it
 * back and lifts the dismissal, otherwise the clearing away would have turned
 * into a permanent block that nobody chose and nobody can see. That is exactly
 * the line 1599 drew for a group I removed myself, and it is read off the same
 * field (`fromInvitation`) — the one place where both cases meet (**A13**).
 */
export function parkGroupInvitation(
  inv: HeldGroupInvitation,
  opts: { me: string; inviterName: ShareableName },
): void {
  parkGroupInvitationFrom(REAL, inv, opts);
}

// Asked BEFORE the holding, and asked even when holding fails (full storage):
// the guardian's yes then lets the next invitation or group message through.
// `guardianAsked` records the FACT of the answer, not the intention (2025,
// Support #128) — an invitation whose question did not get out is picked up
// again at the next start. The order lives in the core.
export function parkGroupInvitationFrom(
  d: GroupInvitationDeps,
  inv: HeldGroupInvitation,
  opts: { me: string; inviterName: ShareableName },
): void {
  houseRoles<void>("parkGroupInvitation", { inv: T(inv), opts: T(opts) }, rulesOf(d));
}

/**
 * 2950x: a guardian yes came that does not cover the held roster — it names no
 * roster (signed by an app before 2950, or in flight across the update) or
 * another one (a request from before 2950 with more members than the guardian
 * was shown). Dropping it alone would leave the child waiting for good: the
 * guardian's card is answered and gone, and `guardianAsked` keeps the next
 * drain from asking. So the guardian is asked again, about exactly the roster
 * held here — once per roster. `true` = a new question went out.
 */
export function reaskGuardianForHeldInvitation(groupId: string, me: string): boolean {
  return reaskGuardianForHeldInvitationFrom(REAL, groupId, me);
}

export function reaskGuardianForHeldInvitationFrom(d: GroupInvitationDeps, groupId: string, me: string): boolean {
  return houseRoles<boolean>("reaskGuardianForHeldInvitation", { groupId: T(groupId), me: T(me) }, rulesOf(d));
}

export interface AppliedGroupInvitation {
  name: string;
  avatar: string;
  /** The chat card did not exist before — the caller shows „added to the group". */
  chatWasNew: boolean;
}

/**
 * 2950e: the storage did not take what the invitation writes. Not „no group":
 * the held invitation stays and the next attempt (the next drain, or the
 * guardian's outbox delivering his yes again) writes it then. Before, this
 * case answered success and the invitation was used up over a group that
 * was not there.
 */
export const INVITATION_NOT_STORED = "not_stored" as const;

/**
 * Write a held invitation into the group stores. `null` = nothing written: the
 * founder proof no longer holds, or I removed this group myself and what is held
 * is only a group message, not an invitation (1599).
 */
export async function applyHeldGroupInvitation(
  inv: HeldGroupInvitation,
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation | null | typeof INVITATION_NOT_STORED> {
  return applyHeldGroupInvitationFrom(REAL, inv, me);
}

// The order (the proof checked again, the meta, the mirror or the rejoin, the
// chat card, the store check, the areas) lives in the core.
export async function applyHeldGroupInvitationFrom(
  d: GroupInvitationDeps,
  inv: HeldGroupInvitation,
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation | null | typeof INVITATION_NOT_STORED> {
  return houseRolesAsync("applyHeldGroupInvitation", { inv: T(inv), me: T(me) }, rulesOf(d));
}

/**
 * Pick every held invitation up again — asked when the level changes and once
 * per start. Two things happen here, and which one depends on what this device
 * may do NOW, not on what it could do when the invitation arrived:
 *
 *  - `mayJoinGroup` says yes (the person reached 12, went through a door, or a
 *    guardian's yes arrived whose apply did not finish) → the invitation is
 *    applied and used up.
 *  - it says no, but there is a guardian who may answer and he was never asked
 *    → he is asked now. That is the case a `none` verdict left behind: the
 *    invitation arrived while nobody could decide, and a guardian was linked or
 *    confirmed afterwards. Without this line it would wait for a question
 *    nobody ever asks (**P16**).
 *
 * An invitation that is still answerable by nobody stays where it is, visible
 * in the Kreis.
 */
// 2950e: one drain at a time. Start, the level event and the profile event can
// fire within the same second; two runs applied the same invitation twice
// (two toasts, two writes) and the slower one retired what the other had just
// re-held. A call during a run asks for exactly one more run after it.
let drainRun: Promise<AppliedGroupInvitation[]> | null = null;
let drainAgain = false;

export function drainHeldGroupInvitations(
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation[]> {
  if (drainRun) { drainAgain = true; return drainRun.then(() => []); }
  drainRun = (async () => {
    const all: AppliedGroupInvitation[] = [];
    try {
      do { drainAgain = false; all.push(...await drainOnce(me)); } while (drainAgain);
    } finally {
      drainRun = null;
    }
    return all;
  })();
  return drainRun;
}

async function drainOnce(
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation[]> {
  return drainOnceFrom(REAL, me);
}

// 3329ar/3347q/2170/1705s: what the drain does per held invitation — let in
// by my guardian's own invitation, its guardian asked when he never was, a
// yes this very run stored taken back when the proof no longer holds, a
// refused store keeping it held — lives in the core.
export async function drainOnceFrom(
  d: GroupInvitationDeps,
  me: { deviceId: string; displayName: ShareableName },
): Promise<AppliedGroupInvitation[]> {
  return houseRolesAsync("drainHeldGroupInvitations", { me: T(me) }, rulesOf(d));
}
