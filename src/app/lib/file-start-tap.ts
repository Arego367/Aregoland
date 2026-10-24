/**
 * 3522: a tapped „Neue Datei" opens its chat when the file STARTS arriving.
 *
 * The wake-up carries no content, so the tap lands on the list and waits
 * (`noteNotificationTap`) for the first message that arrives — 30 s at most.
 * A text is there in a second. A photo is not: measured on Aras' phone
 * (21.10, Support #106/#107), the circle file took 28 s on the line after the
 * reconnect and was complete 32 s after the tap. The reservation had run out,
 * the chat never opened, and the list showed nothing of a file.
 *
 * The file's head (`file_start` / `group_file_start`) names the chat at once.
 * Redeeming the tap there opens the chat while the bytes still travel; the
 * finished file then comes into the open chat and shows at its end.
 *
 * Same conditions as redeeming on the finished message (use-p2p-handlers):
 * a chat this device already has, not hidden, a file that would have notified,
 * and the person still where the tap put them.
 */

import { claimNotificationTapFor, noteTapNotRedeemed } from "@/app/lib/notification-target";

/** Where a tap may still be redeemed: 1:1 from the list or start page, a circle also from the Kreis. */
const SCREENS_1TO1 = ["menschen", "dashboard"];
const SCREENS_GROUP = ["menschen", "dashboard", "kreis"];

export interface FileStartTapInput {
  /** The chat the head belongs to, or null if this device has none for it. */
  chatId: string | null;
  isGroup: boolean;
  /** A hidden identity's conversation leads nowhere (3301 H5b). */
  hidden: boolean;
  /** Would the finished file notify at all (`decideNotif(...).show`)? */
  wouldNotify: boolean;
  /** The screen the person stands on now. */
  screen: string;
}

/** `true` once: the tapped notice meant this chat — the caller opens it. */
export function claimTapOnFileStart(input: FileStartTapInput): boolean {
  // 3522bc: each refusal says why in the probe, if a tap was waiting at all.
  if (!input.chatId) { noteTapNotRedeemed("no-chat"); return false; }
  if (input.hidden) { noteTapNotRedeemed("hidden"); return false; }
  if (!input.wouldNotify) { noteTapNotRedeemed("silent"); return false; }
  const screens = input.isGroup ? SCREENS_GROUP : SCREENS_1TO1;
  if (!screens.includes(input.screen)) { noteTapNotRedeemed(`screen-${input.screen}`); return false; }
  return claimNotificationTapFor(input.chatId);
}

/** The notify switch a file head falls under — as the finished message will. */
export function fileStartCategory(fileMime: string | undefined): "files" | "messages" {
  const mime = fileMime ?? "";
  return mime.startsWith("image/") || mime.startsWith("audio/") ? "messages" : "files";
}
