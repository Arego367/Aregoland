/**
 * The muted chats, as the shells need them to stay silent (3495cd).
 *
 * A muted chat used to be decided only by the page (`decideNotif`, and the
 * withdraw of 3495c). With the app not in front the page does not run on
 * Android (measured 3495cc), so the phone posted „Neue Nachricht" for a muted
 * chat anyway. Now a message/file wake-up names its chat blinded
 * (`wake-chat-tag.ts`), and the shells match the tags against the keys
 * mirrored from here: the Android shell (`set_muted_chats` →
 * `MutedChatsStore`), the iPhone app (the same command → `NotifShared`) and the
 * service worker (`SET_MUTED_CHATS`, IndexedDB).
 *
 * THE KEYS are what the sender tags with: the pair room for a 1:1 chat — every
 * pair room with the contact's devices, since any of them may write — and the
 * group id for a group. Opaque ids the device holds anyway; no names, and the
 * list never leaves the device.
 */

import { loadIdentity } from "@/app/auth/identity";
import { loadMutedChats, CHAT_MUTE_CHANGED_EVENT } from "@/app/lib/chat-mute";
import { loadPersistedChats } from "@/app/lib/chats";
import { resolveCallTargets } from "@/app/lib/call-targets";
import { isGroupId } from "@/app/lib/menschen-group-members";
import { nativeSetMutedChats } from "@/app/lib/native/bridge";

/** The keys a wake-up for a muted chat is tagged with. */
export function mutedWakeKeys(): string[] {
  const muted = loadMutedChats();
  if (muted.size === 0) return [];
  const me = loadIdentity()?.deviceId ?? "";
  const keys = new Set<string>();
  const rows = loadPersistedChats();
  for (const id of muted) {
    const row = rows.find((c) => c.id === id);
    if (isGroupId(id) || row?.isGroup) {
      keys.add(id);
      if (row?.roomId) keys.add(row.roomId);
      continue;
    }
    if (row?.roomId) keys.add(row.roomId);
    const peer = row?.peerId ?? id;
    if (me && peer) for (const t of resolveCallTargets(me, peer)) keys.add(t.roomId);
  }
  return [...keys];
}

/** Mirror the keys into the shell and the service worker. */
export function syncMutedChatsToShells(): void {
  const payload = JSON.stringify({ keys: mutedWakeKeys() });
  try {
    nativeSetMutedChats(payload);
  } catch {
    /* keine native Hülle */
  }
  try {
    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      void navigator.serviceWorker.ready.then((reg) => {
        reg.active?.postMessage({ type: "SET_MUTED_CHATS", muted: payload });
      });
    }
  } catch {
    /* kein Service-Worker */
  }
}

/**
 * Mirrors once now and again whenever a chat is muted/unmuted or the contacts
 * (their devices, so their pair rooms) change. Returns the cleanup.
 */
export function setupMutedChatsMirror(): () => void {
  const sync = () => syncMutedChatsToShells();
  sync();
  const events = [CHAT_MUTE_CHANGED_EVENT, "aregoland-contacts-changed"];
  for (const e of events) window.addEventListener(e, sync);
  return () => {
    for (const e of events) window.removeEventListener(e, sync);
  };
}
