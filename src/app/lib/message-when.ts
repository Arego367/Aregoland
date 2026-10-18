/**
 * A message's moment as a date and time — `18.10.2026, 07:51` in the app
 * language (0.1.84), never „Heute"/„Gestern": a kept report must read the same
 * tomorrow (3384, Aras). Without a moment the message's own clock text.
 */
import type { StoredMessage } from "@/app/lib/chats";
import { appLocale } from "@/app/lib/clock-format";

export function messageWhen(m: Pick<StoredMessage, "at" | "timestamp">): string {
  if (typeof m.at !== "number" || !Number.isFinite(m.at)) return m.timestamp;
  return new Date(m.at).toLocaleString(appLocale(), { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The day alone, for the selection view's day pills. */
export function messageDay(m: Pick<StoredMessage, "at">): string {
  if (typeof m.at !== "number" || !Number.isFinite(m.at)) return "";
  return new Date(m.at).toLocaleDateString(appLocale(), { day: "2-digit", month: "2-digit", year: "numeric" });
}
