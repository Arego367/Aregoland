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
 */

import { loadIdentity } from "@/app/auth/identity";
import { loadPersistedChats } from "@/app/lib/chats";
import { resolveCallTargets } from "@/app/lib/call-targets";
import { isGroupId } from "@/app/lib/menschen-group-members";
import { wakeChatTag } from "@/app/lib/signal/wake-chat-tag";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";

type ChatRow = ReturnType<typeof loadPersistedChats>[number];

/** The keys a wake-up about this chat is tagged with (sender side: message-fanout / App). */
export function wakeKeysOfChat(row: ChatRow | undefined, id: string, me: string): string[] {
  const keys = new Set<string>();
  if (isGroupId(id) || row?.isGroup) {
    keys.add(id);
    if (row?.roomId) keys.add(row.roomId);
    return [...keys];
  }
  if (row?.roomId) keys.add(row.roomId);
  const peer = row?.peerId ?? id;
  if (me && peer) for (const t of resolveCallTargets(me, peer)) keys.add(t.roomId);
  return [...keys];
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
  if (hits.length !== 1) return null;
  return isHiddenConversation(hits[0]) ? null : hits[0];
}
