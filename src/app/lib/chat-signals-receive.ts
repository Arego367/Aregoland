/**
 * 4349: the receiving half of the chat signals (`chat-signals.ts`) — what a
 * correction, a deleted message and a deleted chat do to this device's
 * history, and what becomes of each (the sender's receipt hangs on it, 1844).
 *
 * Each finds the conversation the way a message does
 * (`resolveCanonicalRoomId`): every device of a contact leads into its one
 * conversation, so a signal a sister device of the author delivers lands
 * where the message lies — before 4349 it looked under the line's own room,
 * where a message from the contact's other device never lay. And each
 * changes only a message the sender's side wrote (`sender: 'them'`): before
 * 4349 a peer could correct or delete MY message by naming its id.
 *
 * The hook (`use-p2p-handlers.ts`) calls these and refreshes the screen.
 */
import { loadHistory } from "@/app/lib/chats";
import { clearChatByContact, correctChatMessage, deleteChatMessages, noteAuthorDeleted, noteTheirsDeleted, wasMessageDeleted, writtenBy } from "@/app/lib/chat-removals";
import { getPeerIdFromRoomId, resolveCanonicalRoomId } from "@/app/lib/app-helpers";
import type { ChatClearReach } from "@/app/lib/p2p-manager";
import { deriveRoomId } from "@/app/auth/share";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { groupRemovedByMe } from "@/app/lib/group-removal";
import { loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import {
  CHAT_SIGNAL_NOT_STORED_WHY, CHAT_SIGNAL_NOT_THEIRS_WHY, EDIT_NO_MESSAGE_WHY, FILED, GROUP_EDIT_NEVER_HERE_WHY, GROUP_SIGNAL_NOT_AUTHOR_WHY, neverFiled, notYetFiled, type ReceiptVerdict,
} from "@/app/lib/receipt-verdict";

/** The conversation a signal on this line belongs to. */
export function chatRoomOfLine(transportRoomId: string): string {
  return resolveCanonicalRoomId(transportRoomId, ownIdentityForRoom(transportRoomId)?.deviceId);
}

export interface ChatSignalOutcome {
  verdict: ReceiptVerdict;
  /** The conversation it was filed in. */
  roomId: string;
  /** Whether the history changed (the open chat then follows). */
  changed: boolean;
}

/** A correction: the newest text of a message the sender wrote. */
export function applyIncomingEdit(transportRoomId: string, msgId: string, text: string): ChatSignalOutcome {
  const roomId = chatRoomOfLine(transportRoomId);
  const history = loadHistory(roomId);
  const idx = history.findIndex((m) => m.id === msgId);
  // 7137: deleted here meanwhile — nothing left to correct, and no reason to ask again.
  if (idx === -1 && wasMessageDeleted(roomId, msgId)) return { verdict: FILED, roomId, changed: false };
  if (idx === -1) return { verdict: notYetFiled(EDIT_NO_MESSAGE_WHY), roomId, changed: false };
  if (history[idx].sender !== "them") return { verdict: neverFiled(CHAT_SIGNAL_NOT_THEIRS_WHY), roomId, changed: false };
  // The same text again (a resend whose receipt was lost) is filed as it stands.
  if (history[idx].text === text && history[idx].isEdited) return { verdict: FILED, roomId, changed: false };
  // 7137: stored, and on to the own devices and the Nest.
  if (!correctChatMessage(roomId, msgId, text)) return { verdict: notYetFiled(CHAT_SIGNAL_NOT_STORED_WHY), roomId, changed: false };
  return { verdict: FILED, roomId, changed: true };
}

/** „Delete for both" of one message the sender wrote. */
export function applyIncomingDelete(transportRoomId: string, msgId: string): ChatSignalOutcome {
  const roomId = chatRoomOfLine(transportRoomId);
  const history = loadHistory(roomId);
  const hit = history.find((m) => m.id === msgId);
  // Nothing here under that id: nothing to delete — filed. A message its
  // sender deleted no longer goes out from any of its devices (the deletion
  // takes it out of the pot first). 7137: another own device or the Nest may
  // hold it — they hear of it, bound to this conversation and to THEIR messages.
  if (!hit) {
    noteTheirsDeleted(roomId, msgId);
    return { verdict: FILED, roomId, changed: false };
  }
  if (hit.sender !== "them") return { verdict: neverFiled(CHAT_SIGNAL_NOT_THEIRS_WHY), roomId, changed: false };
  // 7137: here, on the own devices and in the Nest.
  if (!deleteChatMessages(roomId, [msgId])) {
    return { verdict: notYetFiled(CHAT_SIGNAL_NOT_STORED_WHY), roomId, changed: false };
  }
  return { verdict: FILED, roomId, changed: true };
}

// ── 7140: the same two for a message in a group ──────────────────────────────

/** The member at the other end of this line. */
function memberOfLine(lineRoomId: string): string | null {
  const me = ownIdentityForRoom(lineRoomId)?.deviceId;
  return me ? getPeerIdFromRoomId(lineRoomId, me) : null;
}

/** Two clocks need not agree on when this device got the group. */
const GROUP_CLOCK_SLACK_MS = 10 * 60_000;

/** Was the message (its id is the moment it was sent) written before this device had the group? */
function olderThanGroupHere(groupId: string, msgId: string): boolean {
  const here = Date.parse(loadGroupMeta(groupId)?.createdAt ?? "");
  return /^\d{13}$/.test(msgId) && Number(msgId) < here - GROUP_CLOCK_SLACK_MS;
}

/**
 * A correction in a group. Only the author's own message changes: in a group
 * „not mine" is not „theirs", every member writes there.
 */
export function applyIncomingGroupEdit(lineRoomId: string, groupId: string, msgId: string, text: string): ChatSignalOutcome {
  const out = (verdict: ReceiptVerdict, changed = false): ChatSignalOutcome => ({ verdict, roomId: groupId, changed });
  const author = memberOfLine(lineRoomId);
  const hit = loadHistory(groupId).find((m) => m.id === msgId);
  if (!author) return out(neverFiled(GROUP_SIGNAL_NOT_AUTHOR_WHY));
  if (!hit) {
    if (wasMessageDeleted(groupId, msgId, author)) return out(FILED);
    return out(groupRemovedByMe(groupId) || olderThanGroupHere(groupId, msgId) ? neverFiled(GROUP_EDIT_NEVER_HERE_WHY) : notYetFiled(EDIT_NO_MESSAGE_WHY));
  }
  if (hit.sender !== "them" || !writtenBy(hit.senderDeviceId, author)) return out(neverFiled(GROUP_SIGNAL_NOT_AUTHOR_WHY));
  if (hit.text === text && hit.isEdited) return out(FILED);
  return correctChatMessage(groupId, msgId, text) ? out(FILED, true) : out(notYetFiled(CHAT_SIGNAL_NOT_STORED_WHY));
}

/** „Für alle löschen" of a message its author wrote in a group. */
export function applyIncomingGroupDelete(lineRoomId: string, groupId: string, msgId: string): ChatSignalOutcome {
  const out = (verdict: ReceiptVerdict, changed = false): ChatSignalOutcome => ({ verdict, roomId: groupId, changed });
  const author = memberOfLine(lineRoomId);
  if (!author) return out(neverFiled(GROUP_SIGNAL_NOT_AUTHOR_WHY));
  const hit = loadHistory(groupId).find((m) => m.id === msgId);
  if (!hit) {
    // Another own device or the Nest may hold it. Noted for a member only: nobody else fills this account with notes.
    if (loadGroupMembers(groupId).some((m) => writtenBy(m.deviceId, author))) noteAuthorDeleted(groupId, author, msgId);
    return out(FILED);
  }
  if (hit.sender !== "them" || !writtenBy(hit.senderDeviceId, author)) return out(neverFiled(GROUP_SIGNAL_NOT_AUTHOR_WHY));
  return deleteChatMessages(groupId, [msgId]) ? out(FILED, true) : out(notYetFiled(CHAT_SIGNAL_NOT_STORED_WHY));
}

/** „Delete for both" of the whole 1:1 chat. */
export function applyIncomingChatClear(transportRoomId: string, reach: ChatClearReach | null): ChatSignalOutcome {
  const roomId = chatRoomOfLine(transportRoomId);
  if (!clearChatByContact(roomId, reach)) return { verdict: notYetFiled(CHAT_SIGNAL_NOT_STORED_WHY), roomId, changed: false };
  return { verdict: FILED, roomId, changed: true };
}

/**
 * 4349b: the device a history restore ask comes FROM, and the pair room its
 * answer goes over. The ask names the asking device (`fromDeviceId`); a sister
 * device of that person may deliver it (the travelling pot). Taken only from
 * the line's own device or a proven device of the same account — anything else
 * is `null` (refused): the restored history goes to exactly the device that asked.
 */
export function restoreAskerRoom(lineRoomId: string, fromDeviceId: unknown): { asker: string; roomId: string } | null {
  const me = ownIdentityForRoom(lineRoomId)?.deviceId;
  const peer = me ? getPeerIdFromRoomId(lineRoomId, me) : null;
  if (!me || !peer) return null;
  const asker = typeof fromDeviceId === "string" && fromDeviceId ? fromDeviceId : peer;
  if (asker === peer) return { asker, roomId: lineRoomId };
  if (!isSenderAccountProven(asker, peer)) return null;
  return { asker, roomId: deriveRoomId(me, asker) };
}
