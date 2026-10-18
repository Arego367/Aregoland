/**
 * Creating a group — at once, or as a wish that waits for the guardian (1730o).
 *
 * Aras (1730n): „Unter 12 durch Verwalter, über 12 selber." Creating asks the
 * same question as being taken in (`groupAdmission`, `group-guardian-admission.ts`):
 *
 *  - `self`     — {@link createGroupWithCard}: the group exists, the caller
 *                 announces it (`App.tsx`, `handleGroupCreated`).
 *  - `guardian` — {@link requestGroupCreation}: a wish is held and the guardians
 *                 are asked. Nothing else happens — no identifier, no group
 *                 store, no announcement, no chat card (**P16**).
 *  - `none`     — creating is not offered (`KreisScreen`).
 *
 * After the guardian's signed yes, `handleChildGroupCreateApproved` creates the
 * group with {@link createGroupWithCard} and asks the app to announce it
 * ({@link GROUP_CREATED_BY_APPROVAL_EVENT}).
 */

import { clockStamp } from "@/app/lib/clock-format";
import {
  createGroup,
  type GroupMember,
  type GroupMeta,
} from "@/app/lib/menschen-group-members";
import { savePersistedChat } from "@/app/lib/chats";
import {
  dropHeldGroupCreation,
  groupAdmission,
  holdGroupCreation,
  type HeldGroupCreation,
} from "@/app/lib/group-guardian-admission";
import { MAX_GROUP_CREATE_MEMBERS, groupCreateWishFits, requestGroupCreateApproval, sendGroupCreateWithdrawal } from "@/app/lib/parent-inbox";

/**
 * Fired with `detail: { groupId }` when a group came into being on the
 * guardian's yes. `App.tsx` announces it to the members — the same step that
 * follows creating directly, only without opening the chat: the child is not
 * looking at the screen at that moment.
 */
export const GROUP_CREATED_BY_APPROVAL_EVENT = "aregoland-group-created-by-approval";

/**
 * Thrown by {@link createGroupWithCard} when the group may not come into being
 * here: `admission` — the account may not create (`groupAdmission`), or it is a
 * child account and this is not the guardian's yes; `too_many` — more than
 * {@link MAX_GROUP_CREATE_MEMBERS} members besides the founder.
 */
export class GroupCreateRefused extends Error {
  constructor(readonly reason: "admission" | "too_many") {
    super(`group create refused: ${reason}`);
    this.name = "GroupCreateRefused";
  }
}

/**
 * Create the group and its chat card. The one place for both entries (sheet and
 * guardian yes). 2950f: the admission is asked HERE, not only in the sheet —
 * `self` creates; a child account (`guardian`) creates only on the guardian's
 * checked yes (`opts.guardianYes`, `handleChildGroupCreateApproved`); `none`
 * never. The 30-member cap belongs to the guardian path (the whole list
 * travels to the guardian, 11.34); an adult group's size is the sheet's rule.
 */
export async function createGroupWithCard(args: {
  name: string;
  owner: GroupMember;
  members: GroupMember[];
}, opts: { guardianYes?: boolean } = {}): Promise<GroupMeta> {
  const admission = groupAdmission();
  if (!(admission === "self" || (admission === "guardian" && opts.guardianYes === true))) {
    throw new GroupCreateRefused("admission");
  }
  if (opts.guardianYes === true && args.members.length > MAX_GROUP_CREATE_MEMBERS) {
    throw new GroupCreateRefused("too_many");
  }
  // 1380: the identifier is bound to the own account and the founder proof is
  // issued at once — the announcement right after carries it.
  const meta = await createGroup(args);
  savePersistedChat({
    id: meta.id,
    name: meta.name,
    avatarUrl: meta.avatar ?? "",
    isGroup: true,
    lastMessage: "",
    roomId: meta.id,
    time: clockStamp(),
    sortKey: Date.now(),
    unreadCount: 0,
  });
  return meta;
}

/**
 * Why a wish did not go out:
 *  - `too_many`   — more members than a wish can carry whole; the guardian has
 *                   to see every one he says yes to, and a shortened list is
 *                   not the list. Two bounds, both asked: the outer cap
 *                   (`MAX_GROUP_CREATE_MEMBERS`) and the envelope itself
 *                   (`groupCreateWishFits`, 2025 — the narrower of the two,
 *                   and until then not asked at all).
 *  - `not_stored` — the device did not keep the wish (full or locked storage),
 *                   or the guardians could not be asked. Then nothing stands:
 *                   a yes would have nothing to create, and a wish nobody was
 *                   asked about would wait for ever (**P16**).
 */
export type GroupCreationRequestResult =
  | { kind: "held"; creation: HeldGroupCreation }
  | { kind: "too_many" }
  | { kind: "not_stored" };

export function requestGroupCreation(args: {
  name: string;
  members: HeldGroupCreation["members"];
}): GroupCreationRequestResult {
  if (args.members.length > MAX_GROUP_CREATE_MEMBERS) return { kind: "too_many" };
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const creation: HeldGroupCreation = {
    requestId: Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""),
    name: args.name,
    members: args.members,
    requestedAt: Date.now(),
  };
  const bitte = {
    requestId: creation.requestId,
    groupName: creation.name,
    members: creation.members,
  };
  // 2025: GEFRAGT, BEVOR DER WUNSCH ENTSTEHT. Ein Wunsch, der nicht in den
  // Umschlag passt, stünde sonst auf dem Gerät und bäte um etwas, wovon der
  // Verwalter nie erführe — und das Kind wartete auf eine Antwort, die niemand
  // geben kann (**P16**). Die Zahl oben allein reichte dafür nicht: sie ließ
  // dreißig Mitglieder durch, von denen schon neunzehn den Umschlag sprengen.
  if (!groupCreateWishFits(bitte)) return { kind: "too_many" };
  if (!holdGroupCreation(creation)) return { kind: "not_stored" };
  if (!requestGroupCreateApproval(bitte)) {
    // Die Bitte ging nicht raus — dann bleibt auch kein Wunsch stehen, der auf
    // sie wartet. Zurückgenommen, statt ihn stumm warten zu lassen.
    dropHeldGroupCreation(creation.requestId);
    return { kind: "not_stored" };
  }
  return { kind: "held", creation };
}

/**
 * The child takes its wish back. A request still waiting in the queue goes with
 * it (`relayObjectGone`); one the guardian already holds is taken back by the
 * withdrawal notice (3382ao, `group_create_withdrawn`) — before, only the
 * child's own resends stopped and the guardian kept the row with working
 * buttons. A yes that still arrives finds nothing to create.
 * `false` = the store did not take the removal, the wish still stands (and no
 * notice goes out: the guardian may still decide about a wish that stands).
 */
export function withdrawGroupCreation(requestId: string): boolean {
  if (!dropHeldGroupCreation(requestId)) return false;
  // 3382ao: the wish is gone here either way; a notice that did not reach the
  // queue leaves a stale row whose yes the child acknowledges without creating
  // anything (`handleChildGroupCreateApproved`) — logged by the outbox door.
  sendGroupCreateWithdrawal(requestId);
  return true;
}
