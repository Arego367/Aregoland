/**
 * 4175 — the „when" line of the guardian's card for an appointment invitation
 * of his child under 12 (FamilyTab, „Termin-Einladungen für dein Kind"):
 * „7. November 2026 · 10:00 – 11:30", all day „7. November 2026 · Ganztägig",
 * over several days the two dates. The end is computed here from the start and
 * the duration the invitation carries — the same rule the calendar uses.
 */
import { formatClockStamp, formatDate } from "@/app/lib/clock-format";
import { durationMinutesOf } from "@/app/lib/event-span";
import type { CalendarEvent } from "@/app/types";

const LONG: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" };

function longDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isFinite(d.getTime()) ? formatDate(d, LONG) : iso;
}

export function calendarInviteWhen(
  req: { date: string; startTime?: string; duration?: string; customDurationMinutes?: number; endDate?: string },
  allDayLabel: string,
): string {
  const days = req.endDate && req.endDate > req.date ? `${longDate(req.date)} – ${longDate(req.endDate)}` : longDate(req.date);
  if (req.duration === "allday" || !req.startTime) return `${days} · ${allDayLabel}`;
  const hit = /^(\d{1,2}):(\d{2})$/.exec(req.startTime);
  if (!hit) return `${days} · ${formatClockStamp(req.startTime)}`;
  let minutes = 0;
  try {
    minutes = durationMinutesOf((req.duration ?? "1h") as CalendarEvent["duration"], req.customDurationMinutes);
  } catch {
    minutes = 0;
  }
  if (!minutes) return `${days} · ${formatClockStamp(req.startTime)}`;
  const end = (Number(hit[1]) * 60 + Number(hit[2]) + minutes) % (24 * 60);
  const endStamp = `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
  return `${days} · ${formatClockStamp(req.startTime)} – ${formatClockStamp(endStamp)}`;
}
