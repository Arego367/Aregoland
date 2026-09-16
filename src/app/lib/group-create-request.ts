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

import {
  createGroup,
  type GroupMember,
  type GroupMeta,
} from "@/app/lib/menschen-group-members";
import { savePersistedChat } from "@/app/lib/chats";
import {
  dropHeldGroupCreation,
  holdGroupCreation,
  type HeldGroupCreation,
} from "@/app/lib/group-guardian-admission";
import { MAX_GROUP_CREATE_MEMBERS, requestGroupCreateApproval } from "@/app/lib/parent-inbox";

/**
 * Fired with `detail: { groupId }` when a group came into being on the
 * guardian's yes. `App.tsx` announces it to the members — the same step that
 * follows creating directly, only without opening the chat: the child is not
 * looking at the screen at that moment.
 */
export const GROUP_CREATED_BY_APPROVAL_EVENT = "aregoland-group-created-by-approval";

/** Create the group and its chat card. The one place for both entries (sheet and guardian yes). */
export async function createGroupWithCard(args: {
  name: string;
  owner: GroupMember;
  members: GroupMember[];
}): Promise<GroupMeta> {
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
    time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    sortKey: Date.now(),
    unreadCount: 0,
  });
  return meta;
}

/**
 * Why a wish did not go out:
 *  - `too_many`   — more members than a wish can carry whole
 *                   (`MAX_GROUP_CREATE_MEMBERS`); the guardian has to see
 *                   every one he says yes to.
 *  - `not_stored` — the device did not keep the wish (full or locked storage).
 *                   Then nothing is sent: a yes would have nothing to create.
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
  if (!holdGroupCreation(creation)) return { kind: "not_stored" };
  requestGroupCreateApproval({
    requestId: creation.requestId,
    groupName: creation.name,
    members: creation.members,
  });
  return { kind: "held", creation };
}

/**
 * The child takes its wish back. The request to the guardian goes with it
 * (`relayObjectGone`); a yes that still arrives finds nothing to create.
 * `false` = the store did not take the removal, the wish still stands.
 */
export function withdrawGroupCreation(requestId: string): boolean {
  return dropHeldGroupCreation(requestId);
}
