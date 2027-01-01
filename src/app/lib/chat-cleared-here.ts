/**
 * 7260 (card 4 4.49): the chats the person cleared with „Nur lokal löschen" ON
 * THIS DEVICE, and how far each clearing reaches.
 *
 * WHY. The dialog says the messages are gone on this device. But another own
 * device and the Nest keep theirs, and every full state they answer with
 * brought the cleared messages back — after linking a new device at the latest.
 * A deletion note (`chat-removals.ts`) is no answer: it travels and would clear
 * the other devices too. So this is a note that stays here. It only turns away
 * what comes FROM an own device; it never takes out what stands here, so a
 * history the person asks the contact for afterwards stays.
 *
 * `mark` is a `clear|…` text as the core writes and reads it (card 4 part
 * `removals`): messages up to the newest one the chat held, call lines up to
 * the clearing. One per conversation, the later clearing replaces the earlier.
 *
 * `seen`: the contact's messages that stood here. A further copy of one may
 * still lie in a mailbox or come as a resend; it is answered as filed. Kept as
 * long as such a copy can live. A message that was never here has no id in it
 * and arrives as usual.
 */
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

export interface ClearedChat {
  mark: string;
  at: number;
  seen: string[];
}

const KEY = localKey("aregoland_chats_cleared_here", {
  stays: "device",
  why: "7260: welche Chats der Mensch mit „Nur lokal löschen“ auf DIESEM Gerät geleert hat und bis wohin. Die anderen eigenen Geräte behalten ihren Verlauf, darum reist es nicht. Nur Kennungen und Zeiten, kein Inhalt.",
});

/** Copies and orders live 7 days; twice that for clocks and late devices. */
export const SEEN_KEEP_MS = 14 * 24 * 60 * 60 * 1000;

export function loadClearedChats(): ClearedChat[] {
  try {
    const v = JSON.parse(readLocal(KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as ClearedChat[]).filter((c) => typeof c?.mark === "string" && typeof c.at === "number" && Array.isArray(c.seen)) : [];
  } catch {
    return [];
  }
}

export function saveClearedChats(list: readonly ClearedChat[]): void {
  const now = Date.now();
  writeLocal(KEY, JSON.stringify(list.map((c) => (c.seen.length && now - c.at > SEEN_KEEP_MS ? { ...c, seen: [] } : c))));
}
