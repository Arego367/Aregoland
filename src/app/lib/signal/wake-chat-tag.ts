/**
 * Which chat a message wake-up is about — blinded (3495cd).
 *
 * Aras: „Jeder stumme Chat und jede stumme Gruppe bleibt am Handy ganz still,
 * auch bei geschlossener App" — and: „wenn es stumm ist heißt nicht das es
 * keine Nachricht bekommen soll". The phone posts its „Neue Nachricht" the
 * moment the content-free wake-up arrives; the page that knows the chat is
 * frozen or gone on Android by then (measured 3495cc). So the wake-up itself
 * has to say which chat it is about — without telling Google or the server.
 *
 * WHAT TRAVELS: the sender rolls a fresh nonce `cn` per wake-up and adds, for
 * each chat the wake-up stands for, `SHA-256(cn ‖ 0x00 ‖ "chat" ‖ 0x00 ‖ key)`
 * cut to 16 bytes — the same shape as the call room tag (`call-room-token.ts`),
 * under a label of its own so a chat tag never matches as a call tag. The key
 * is the pair room for a 1:1 chat and the group id for a group. To the push
 * provider and the server it is a different random-looking value each time;
 * only a device that knows the chat can compute it again.
 *
 * WHAT THE RECEIVER DOES: the shell (Android `MutedWakeLogic.kt`, iPhone
 * `NotifShared`, the service worker) holds the keys of the muted chats
 * (`muted-wake-mirror.ts`) and posts nothing when EVERY tag of the wake-up
 * belongs to a muted chat. No tag — an older sender, or a wake-up standing for
 * more chats than {@link MAX_WAKE_CHATS} — is an unknown chat, and the notice
 * stays as before. The wake-up itself always goes on: the app still wakes and
 * the message still arrives, it just arrives silently.
 *
 * Reference vector (TS, Kotlin, Swift, service worker): nonce `Tk9OQ0UtMTIzNA`,
 * key `aaaa1111:bbbb2222` → `qe_BWPB6cTFZ9HriNnxw2w`, key `group-abc` →
 * `bn8BCLY1k83gBFz0RTRSxQ`.
 */

import { callRoomTag } from "@/app/lib/signal/call-room-token";

/** The label a chat key is blinded under — never equal to a call tag. */
export const WAKE_CHAT_LABEL = "chat";

/**
 * At most this many chat tags on one wake-up. A wake-up that stands for more
 * goes untagged, and an untagged one always shows its notice.
 */
export const MAX_WAKE_CHATS = 4;

const NONCE_BYTES = 12;

/**
 * The chats one wake-up stands for. `null` = not known (an occasion without a
 * chat, or too many) — such a wake-up goes untagged and is never silenced.
 */
export type WakeChats = readonly string[] | null;

/** The tag of one chat key under `nonce`. */
export function wakeChatTag(nonce: string, key: string): Promise<string> {
  return callRoomTag(nonce, `${WAKE_CHAT_LABEL}\u0000${key}`);
}

/** Two sets of chats as one wake-up: unknown wins, more than the cap is unknown. */
export function mergeWakeChats(a: WakeChats | undefined, b: WakeChats | undefined): WakeChats {
  if (a === undefined) return b ?? null;
  if (b === undefined) return a;
  if (a === null || b === null) return null;
  const all = [...new Set([...a, ...b])];
  return all.length > MAX_WAKE_CHATS ? null : all;
}

/** Does `sent` already cover every chat of `chats`? Unknown covers everything. */
export function wakeChatsCovered(sent: WakeChats | undefined, chats: WakeChats): boolean {
  if (sent === undefined) return false;
  if (sent === null) return true;
  if (chats === null) return false;
  return chats.every((c) => sent.includes(c));
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The fields a wake-up request carries for `chats`, or nothing. One nonce per
 * wake-up; the tags in sorted order, so their order says nothing either.
 */
export async function wakeChatFields(chats: WakeChats): Promise<{ chat_nonce: string; chat_tags: string[] } | Record<string, never>> {
  if (!chats || chats.length === 0 || chats.length > MAX_WAKE_CHATS) return {};
  const raw = new Uint8Array(NONCE_BYTES);
  crypto.getRandomValues(raw);
  const nonce = toBase64Url(raw);
  const tags = await Promise.all(chats.map((c) => wakeChatTag(nonce, c)));
  return { chat_nonce: nonce, chat_tags: tags.sort() };
}

/**
 * The receiver's question: is this wake-up only about muted chats? `true` only
 * when there is at least one tag and every tag matches a muted key.
 */
export async function wakeOnlyMuted(nonce: string | undefined, tags: readonly string[] | undefined, mutedKeys: Iterable<string>): Promise<boolean> {
  if (!nonce || !tags || tags.length === 0) return false;
  const muted = new Set<string>();
  for (const k of new Set(mutedKeys)) if (k) muted.add(await wakeChatTag(nonce, k));
  return tags.every((t) => muted.has(t));
}
