/**
 * 3522cd (P98, card 4): which chat a tapped coarse notice was about.
 *
 * A message/file wake-up carries blinded chat tags (`cn` + `ct`,
 * wake-chat-tag.ts) — made for the muted-chat rule, and the shells now hand them
 * on in the tapped notice's target. Only this device can tell which chat a tag
 * is: it tags the keys of its own chats the way the sender did and compares.
 * Before, a tapped „Neue Datei" from a closed app landed on the list and waited
 * for the file's head to name the chat — on the test Galaxy the head never came
 * within the run, and the person stood on the list. Now the chat opens at once
 * and the file shows in it when it arrives.
 *
 * The keys are the ones `mutedWakeKeys` mirrors into the shells: a group's id
 * (and its room), a 1:1 chat's pair room and every pair room with the contact's
 * devices. Content-free: nothing leaves the device.
 *
 * 4454f: which keys a chat has and which hit a tap opens are the core's (card
 * 0 part `delivery`, `wakeKeys` / `wakePick`, card 0 0.134.8). Here the chats,
 * the contact's device rooms and the hidden mark are read and the tags made.
 */

import { loadIdentity } from "@/app/auth/identity";
import { loadPersistedChats } from "@/app/lib/chats";
import { resolveCallTargets } from "@/app/lib/call-targets";
import { wakeChatTag } from "@/app/lib/signal/wake-chat-tag";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { deliveryAsk } from "@/app/lib/core/delivery-core";

type ChatRow = ReturnType<typeof loadPersistedChats>[number];

/** The keys a wake-up about this chat is tagged with (sender side: message-fanout / App). */
export function wakeKeysOfChat(row: ChatRow | undefined, id: string, me: string): string[] {
  const q = { q: "wakeKeys", id, me, row: row ? { isGroup: row.isGroup, roomId: row.roomId, peerId: row.peerId } : null };
  const first = deliveryAsk<{ keys?: string[]; needs?: string }>(q);
  if (first.needs === undefined) return first.keys ?? [];
  const peerRooms = resolveCallTargets(me, first.needs).map((t) => t.roomId);
  return deliveryAsk<{ keys: string[] }>({ ...q, peerRooms }).keys;
}

/**
 * The one chat the tags name, or null — none of this device's chats, a hidden
 * conversation's (3301 H5b: a tap never leads into it), or more than one chat
 * (a wake-up that stood for several: the list decides then, as before).
 */
export async function chatForWakeTags(nonce: string, tags: readonly string[]): Promise<ChatRow | null> {
  const me = loadIdentity()?.deviceId ?? "";
  const wanted = new Set(tags);
  const hits: ChatRow[] = [];
  for (const row of loadPersistedChats()) {
    for (const key of wakeKeysOfChat(row, row.id, me)) {
      if (wanted.has(await wakeChatTag(nonce, key))) { hits.push(row); break; }
    }
  }
  const pick = deliveryAsk<number | null>({ q: "wakePick", hidden: hits.map((row) => isHiddenConversation(row)) });
  return pick === null ? null : hits[pick];
}
