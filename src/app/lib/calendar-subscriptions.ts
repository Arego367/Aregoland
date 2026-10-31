/**
 * The end of the in-app house calendar subscriptions (3791, Aras 3400fd).
 *
 * Until 3791 a device could subscribe to a public house's calendar inside the
 * app: our server kept the house's public events (`calendar_feed`) and an
 * anonymous token per subscription, and the app pulled the feed. Aregoland now
 * keeps nothing of houses — the calendar lies on the house's node, at
 * `<page address>/calendar.ics`, and anyone subscribes to it in any calendar
 * app (card 6.54). There is no in-app subscription any more, and no child asks
 * a guardian for one.
 *
 * What is left here is the one-time cleanup on a device that still holds old
 * subscriptions: they go, with their cached events, and the person sees once
 * that they ended (notice B, Einstellungen › Alltag › „Haus-Termine im Alltag“,
 * sheet Kalender-Abo-Knoten-3791).
 *
 * 4027 (card 5 part 10): the end and the notice's marker run in the core's
 * cards module (part `subs`, `core/src/cards/day/birthdays.rs`); this file is
 * their adapter. Stays here: the keys' declarations (their reach, card 0.78)
 * and the change event. It runs on start once the cards module stands
 * (`use-inbox-listener.ts`) and when the calendar settings open.
 */

import { localKey } from "@/app/lib/local-store";
import { actDay, askDay } from "@/app/lib/day-core";

/** The old subscriptions (with their server token) — only read to remove them. */
const OLD_SUBSCRIPTIONS_KEY = localKey("aregoland_calendar_subscriptions", {
  stays: "cache",
  why: "Alter Stand der Kalender-Abos in der App (bis 3791); wird beim Start einmal geräumt und nie mehr geschrieben.",
});
/** The events the old subscriptions had cached. */
const OLD_SUBSCRIBED_EVENTS_KEY = localKey("aregoland_calendar_subscribed_events", {
  stays: "cache",
  why: "Zwischenspeicher der Termine aus den alten Kalender-Abos (bis 3791); wird beim Start geräumt.",
});

/** A guardian's inbox of children's calendar requests (until 3791). */
const OLD_PARENT_CALENDAR_INBOX_KEY = localKey("aregoland_parent_calendar_inbox", {
  stays: "cache",
  why: "Alte Kalender-Bitten von Kindern an den Verwalter (bis 3791); wird beim Start geräumt.",
});
/** What a child's devices reported as guardian-approved subscriptions (until 3791). */
const OLD_CHILD_CALENDAR_SUBS_KEY = localKey("aregoland_guardian_child_calendar_subs", {
  stays: "cache",
  why: "Alte Meldungen der Kind-Geräte über freigegebene Kalender-Abos (bis 3791); wird beim Start geräumt.",
});

/**
 * „pending" = this device had subscriptions and the notice was not yet
 * acknowledged; „seen" = „Verstanden" was pressed. Absent = nothing ended here.
 */
const SUBS_ENDED_KEY = localKey("aregoland_calendar_subs_ended", {
  stays: "marker",
  why: "Einmal-Merker: auf diesem Gerät wurden Kalender-Abos beendet, und ob der Hinweis dazu bestätigt ist.",
});

export const SUBS_ENDED_EVENT = "aregoland:calendar-subs-ended-changed";

function notify(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SUBS_ENDED_EVENT));
}

// Declared here for the door list (card 0.78); the core names the keys itself.
void [OLD_SUBSCRIPTIONS_KEY, OLD_SUBSCRIBED_EVENTS_KEY, OLD_PARENT_CALENDAR_INBOX_KEY, OLD_CHILD_CALENDAR_SUBS_KEY, SUBS_ENDED_KEY];

/**
 * Removes the old subscriptions and their cached events. Marks the notice when
 * at least one subscription was there. Safe to call on every start.
 */
export function endInAppCalendarSubscriptions(): void {
  if (actDay<boolean>("subs", "end", {})) notify();
}

/** True while the „Abos beendet" notice still stands on this device. */
export function calendarSubsEndedNoticePending(): boolean {
  return askDay("subs", "pending", {});
}

/** „Verstanden" on the notice. */
export function acknowledgeCalendarSubsEnded(): void {
  actDay("subs", "ack", {});
  notify();
}
