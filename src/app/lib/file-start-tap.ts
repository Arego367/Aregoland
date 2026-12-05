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

import { claimNotificationTapFor, noteTapNotRedeemed } from "@/app/lib/notification-tap";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/**
 * 4933c: the rules live in the core (card App part `tappreview`,
 * `core/src/cards/app/tap_preview.rs`): which screens may still redeem — a
 * 1:1 file from the list or the start page, a circle's also from the Kreis —
 * and the notify switch of a file head. The tap itself and its probe stay
 * here.
 */
function ask<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { tappreview: { q, a: JSON.stringify(a) } });
}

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
  const refusal = ask<string | null>("tapGate", {
    chatId: input.chatId ?? null, isGroup: !!input.isGroup, hidden: !!input.hidden,
    wouldNotify: !!input.wouldNotify, screen: String(input.screen),
  });
  if (refusal !== null || !input.chatId) { noteTapNotRedeemed(refusal ?? "no-chat"); return false; }
  return claimNotificationTapFor(input.chatId);
}

/** The notify switch a file head falls under — as the finished message will. */
export function fileStartCategory(fileMime: string | undefined): "files" | "messages" {
  return ask<"files" | "messages">("category", { mime: fileMime ?? null });
}
