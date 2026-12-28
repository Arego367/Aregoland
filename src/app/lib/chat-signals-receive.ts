/**
 * 4349: the receiving half of the chat signals (`chat-signals.ts`) — what a
 * correction, a deleted message and a deleted chat do to this device's
 * history, and what becomes of each (the sender's receipt hangs on it, 1844).
 *
 * 3998h: the rules are the core's (card 4 part `signals`,
 * `core/src/cards/people/chat_signals.rs`): whose message changes, what a
 * group's member may touch, which receipt goes out, who may ask for the
 * history back. The core answers a plan; here the history is written, the
 * facts the core asks for are read ({@link ChatFact}) and the reasons have
 * their sentences.
 *
 * Each finds the conversation the way a message does
 * (`resolveCanonicalRoomId`): every device of a contact leads into its one
 * conversation, so a signal a sister device of the author delivers lands
 * where the message lies.
 *
 * The hook (`use-p2p-handlers.ts`) calls these and refreshes the screen.
 */
import { clearChatByContact, correctChatMessage, deleteChatMessages, noteAuthorDeleted, noteTheirsDeleted, wasMessageDeleted } from "@/app/lib/chat-removals";
import { resolveCanonicalRoomId } from "@/app/lib/app-helpers";
import { chatRule } from "@/app/lib/core/people-core";
import type { ChatClearReach } from "@/app/lib/p2p-manager";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { groupRemovedByMe } from "@/app/lib/group-removal";
import { loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import {
  CHAT_SIGNAL_NOT_STORED_WHY, CHAT_SIGNAL_NOT_THEIRS_WHY, EDIT_NO_MESSAGE_WHY, FILED, GROUP_EDIT_NEVER_HERE_WHY, GROUP_SIGNAL_NOT_AUTHOR_WHY, neverFiled, notYetFiled, type ReceiptVerdict,
} from "@/app/lib/receipt-verdict";

/** The core's reasons, each with its sentence (it stays on this device). */
const WHY = {
  noMessage: EDIT_NO_MESSAGE_WHY,
  notTheirs: CHAT_SIGNAL_NOT_THEIRS_WHY,
  notAuthor: GROUP_SIGNAL_NOT_AUTHOR_WHY,
  neverHere: GROUP_EDIT_NEVER_HERE_WHY,
  notStored: CHAT_SIGNAL_NOT_STORED_WHY,
};

/** What the core wants done with a signal, and its receipt. `why`: the reason, or for a write the reason if it fails. */
interface Plan {
  do?: "correct" | "delete" | "noteTheirs" | "noteAuthor";
  filed: ReceiptVerdict["filed"];
  why?: keyof typeof WHY;
  author?: string;
}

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

/** Carry out the core's plan for one message of `roomId`. */
function carryOut(plan: Plan, roomId: string, msgId: string, text = ""): ChatSignalOutcome {
  const out = (verdict: ReceiptVerdict, changed = false): ChatSignalOutcome => ({ verdict, roomId, changed });
  if (plan.do === "correct" || plan.do === "delete") {
    // 7137: stored, and on to the own devices and the Nest.
    const stored = plan.do === "correct" ? correctChatMessage(roomId, msgId, text) !== null : deleteChatMessages(roomId, [msgId]);
    return stored ? out(FILED, true) : out(notYetFiled(WHY[plan.why ?? "notStored"]));
  }
  if (plan.do === "noteTheirs") noteTheirsDeleted(roomId, msgId);
  if (plan.do === "noteAuthor" && plan.author) noteAuthorDeleted(roomId, plan.author, msgId);
  if (plan.filed === "yes") return out(FILED);
  return out((plan.filed === "never" ? neverFiled : notYetFiled)(WHY[plan.why ?? "notStored"]));
}

/** What the web knows about a message of `roomId` and its people. */
const factsOf = (roomId: string, msgId: string) => ({
  deleted: (author?: string) => wasMessageDeleted(roomId, msgId, author),
  groupRemoved: () => groupRemovedByMe(roomId),
  groupSince: () => Date.parse(loadGroupMeta(roomId)?.createdAt ?? ""),
  members: () => loadGroupMembers(roomId).map((m) => m.deviceId),
  proven: isSenderAccountProven,
});

/** A correction: the newest text of a message the sender wrote. */
export function applyIncomingEdit(transportRoomId: string, msgId: string, text: string): ChatSignalOutcome {
  const room = chatRoomOfLine(transportRoomId);
  return carryOut(chatRule<Plan>("signals", { q: "edit", room, id: JSON.stringify(msgId), text: JSON.stringify(text) }, factsOf(room, msgId)), room, msgId, text);
}

/** „Delete for both" of one message the sender wrote. */
export function applyIncomingDelete(transportRoomId: string, msgId: string): ChatSignalOutcome {
  const room = chatRoomOfLine(transportRoomId);
  return carryOut(chatRule<Plan>("signals", { q: "delete", room, id: JSON.stringify(msgId) }, factsOf(room, msgId)), room, msgId);
}

/** 7140: a correction in a group. Only the author's own message changes. */
export function applyIncomingGroupEdit(lineRoomId: string, groupId: string, msgId: string, text: string): ChatSignalOutcome {
  const question = { q: "groupEdit", line: lineRoomId, me: ownIdentityForRoom(lineRoomId)?.deviceId ?? null, group: groupId, id: JSON.stringify(msgId), text: JSON.stringify(text) };
  return carryOut(chatRule<Plan>("signals", question, factsOf(groupId, msgId)), groupId, msgId, text);
}

/** 7140: „Für alle löschen" of a message its author wrote in a group. */
export function applyIncomingGroupDelete(lineRoomId: string, groupId: string, msgId: string): ChatSignalOutcome {
  const question = { q: "groupDelete", line: lineRoomId, me: ownIdentityForRoom(lineRoomId)?.deviceId ?? null, group: groupId, id: JSON.stringify(msgId) };
  return carryOut(chatRule<Plan>("signals", question, factsOf(groupId, msgId)), groupId, msgId);
}

/** „Delete for both" of the whole 1:1 chat. */
export function applyIncomingChatClear(transportRoomId: string, reach: ChatClearReach | null): ChatSignalOutcome {
  const roomId = chatRoomOfLine(transportRoomId);
  if (!clearChatByContact(roomId, reach)) return { verdict: notYetFiled(CHAT_SIGNAL_NOT_STORED_WHY), roomId, changed: false };
  return { verdict: FILED, roomId, changed: true };
}

/**
 * 4349b: the device a history restore ask comes FROM, and the pair room its
 * answer goes over; `null` = refused. The restored history goes to exactly the
 * device that asked.
 */
export function restoreAskerRoom(lineRoomId: string, fromDeviceId: unknown): { asker: string; roomId: string } | null {
  const question = { q: "restoreAsker", line: lineRoomId, me: ownIdentityForRoom(lineRoomId)?.deviceId ?? null, from: typeof fromDeviceId === "string" ? fromDeviceId : null };
  return chatRule("signals", question, { proven: isSenderAccountProven });
}
