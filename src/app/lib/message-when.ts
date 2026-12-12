/**
 * A message's moment as a date and time — `18.10.2026, 07:51` in the app
 * language (0.1.84), never „Heute"/„Gestern": a kept report must read the same
 * tomorrow (3384, Aras). Without a moment the message's own clock text.
 */
import type { StoredMessage } from "@/app/lib/chats";
import { appLocale } from "@/app/lib/clock-format";
import { parseDate, toDateStr } from "@/app/lib/calendar-grid";

export function messageWhen(m: Pick<StoredMessage, "at" | "timestamp">): string {
  if (typeof m.at !== "number" || !Number.isFinite(m.at)) return m.timestamp;
  return new Date(m.at).toLocaleString(appLocale(), { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** The day alone, for the selection view's day pills. */
export function messageDay(m: Pick<StoredMessage, "at">): string {
  if (typeof m.at !== "number" || !Number.isFinite(m.at)) return "";
  return new Date(m.at).toLocaleDateString(appLocale(), { day: "2-digit", month: "2-digit", year: "numeric" });
}

/**
 * 6261 (4.124): the device-local calendar day of a message (YYYY-MM-DD), the
 * key the chat's day bars are cut by. Without a moment there is no day — an old
 * entry opens no bar of its own; the app never guesses one.
 */
export function messageDayKey(m: Pick<StoredMessage, "at">): string | null {
  if (typeof m.at !== "number" || !Number.isFinite(m.at)) return null;
  return toDateStr(new Date(m.at));
}

/**
 * The day bar's label: today and yesterday by word, any older day as its date
 * in the app language (`08.12.2026`). `today` is the live local day (useToday),
 * so the words move on when midnight passes while the chat stays open.
 */
export function chatDayLabel(dayKey: string, today: string, words: { today: string; yesterday: string }): string {
  if (dayKey === today) return words.today;
  const t = parseDate(today);
  if (dayKey === toDateStr(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 1))) return words.yesterday;
  return parseDate(dayKey).toLocaleDateString(appLocale(), { day: "2-digit", month: "2-digit", year: "numeric" });
}

/**
 * Where the day bars stand, for the drawn messages in their order: the day a
 * bar opens before each one, or null. A bar opens at the first message of a
 * day; a message without a day opens none and does not end the running day.
 */
export function dayBarCuts(days: readonly (string | null)[]): (string | null)[] {
  let last: string | null = null;
  return days.map((day) => {
    if (day === null || day === last) return null;
    last = day;
    return day;
  });
}
