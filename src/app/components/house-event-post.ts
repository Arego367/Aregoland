/**
 * 4699y (card 0.1.121 „House"): a house appointment (`SpacePost` badge
 * `event`) as the one appointment window's `CalendarEvent` and back. Kept
 * apart from the window so the test-mode scenario `calendar.event-places`
 * can read it without the calendar screen.
 */

import { todayLocal } from "@/app/lib/calendar-grid";
import { resolvePeerName } from "@/app/lib/app-helpers";
import type { CalendarEvent, InviteStatus } from "@/app/types";
import type { SpaceEventInput, SpaceEventLite } from "./SpaceEventManagerSection";

/**
 * 4699y: a house post as the window's appointment. A post of before carries
 * no duration — a start time is one hour, none is all day (the feed's rule,
 * `houseEventTiming`); its people are the invitees, me among them = I attend.
 */
export function houseEventToCalendarEvent(post: SpaceEventLite, myIds: ReadonlySet<string>, nameOf: (id: string) => string | undefined): CalendarEvent {
  const timed = !!post.eventTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(post.eventTime);
  const duration = post.duration ?? (timed ? "1h" : "allday");
  const people = post.people ?? [];
  const others = people.filter((id) => !myIds.has(id));
  return {
    id: post.id,
    title: post.title,
    date: post.eventDate ?? todayLocal(),
    ...(post.endDate ? { endDate: post.endDate } : {}),
    startTime: timed ? post.eventTime! : "09:00",
    duration,
    ...(duration === "custom" && post.customDurationMinutes ? { customDurationMinutes: post.customDurationMinutes } : {}),
    reminder: "none",
    ...(post.reminders ? { reminders: post.reminders } : {}),
    color: post.color ?? "purple",
    ...(post.label ? { label: post.label } : {}),
    ...(post.text ? { note: post.text } : {}),
    ...(post.eventLocation ? { address: post.eventLocation } : {}),
    ...(post.rrule ? { rrule: post.rrule } : {}),
    ...(post.exdates ? { exdates: post.exdates } : {}),
    invitees: others.map((id) => ({ deviceId: id, displayName: resolvePeerName(id, nameOf(id)), status: "accepted" as InviteStatus })),
    // Without people (a post of before) everybody was meant, me too.
    ...(people.length > 0 && !people.some((id) => myIds.has(id)) ? { organizerAttending: false } : {}),
  };
}

/** 4699y: the window's appointment as the house post's fields. */
export function calendarEventToHouseInput(ev: CalendarEvent, me: string, visibleToAll: boolean): SpaceEventInput {
  const people = [...(ev.organizerAttending === false ? [] : [me]), ...(ev.invitees ?? []).map((i) => i.deviceId)];
  return {
    title: ev.title,
    description: ev.note ?? "",
    eventDate: ev.date,
    eventTime: ev.duration === "allday" ? "" : ev.startTime,
    eventLocation: ev.address ?? "",
    duration: ev.duration,
    ...(ev.duration === "custom" && ev.customDurationMinutes ? { customDurationMinutes: ev.customDurationMinutes } : {}),
    ...(ev.endDate ? { endDate: ev.endDate } : {}),
    ...(ev.rrule ? { rrule: ev.rrule } : {}),
    ...(ev.exdates?.length ? { exdates: ev.exdates } : {}),
    ...(ev.reminders?.length ? { reminders: ev.reminders } : {}),
    color: ev.color,
    ...(ev.label ? { label: ev.label } : {}),
    people: [...new Set(people.filter(Boolean))],
    visibleToAll,
  };
}

/**
 * 4009bl: the post fields of the switch „Auf der Webseite zeigen" — the web
 * flag alone, never the guest flag (guests in the app still do not see house
 * appointments, Q803). `undefined` = the window had no switch (the house has
 * no page): nothing changes. Off takes the flag away.
 */
export function houseWebFields(onWeb: boolean | undefined): { webPublic?: true | undefined } {
  return onWeb === undefined ? {} : { webPublic: onWeb ? true : undefined };
}
