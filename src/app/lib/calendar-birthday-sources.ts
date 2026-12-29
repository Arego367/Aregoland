/**
 * Where the birthdays of Alltag come from (5.11, 3300f).
 *
 *  - **From contacts** — read live, never copied: my own note on the contact
 *    (`contact-notes.ts`, „TT.MM.JJJJ") wins, else what the contact shares of
 *    themselves (`shared-contact-profiles.ts`) as long as it names day and
 *    month. Changed at the contact, it is changed here; a contact that goes
 *    takes their birthday along.
 *  - **Entered by hand** — only name and date, for whoever is no contact. They
 *    live in `aregoland_calendar_birthdays` and travel in the `cal_birthday` pot.
 *
 * There is no import any more and no birthday directory. An entry that an
 * older version imported from a contact (`contactId`) stands back as soon as
 * that contact carries a birthday of their own — otherwise the day would
 * show it twice.
 *
 * Settings → Alltag → Geburtstage switches all of them off at once; then none
 * shows and none reminds.
 *
 * 4027 (card 5 part 10): the choice runs in the core's cards module (part
 * `birthdays`, `core/src/cards/day/birthdays.rs`) — the store, which contact
 * birthday counts (only whole numbers in range of what a contact shares) and
 * what the Alltag shows. Stays here: gathering per contact what card 4 knows
 * (the contact, my note, what the contact shares, the name the contact
 * shows), a new entry's id and time, the change event, the sending to the
 * own devices, the source events and the reminder watch.
 */

import type { CalendarBirthday } from "@/app/types";
import { broadcastBirthdayUpsert, broadcastBirthdayRemove } from "@/app/lib/calendar-sync";
import { BIRTHDAYS_KEY } from "@/app/lib/calendar-keys";
import { loadContacts } from "@/app/auth/contacts";
import { loadContactNotes } from "@/app/lib/contact-notes";
import { getSharedContactProfile, SHARED_PROFILES_CHANGED_EVENT } from "@/app/lib/shared-contact-profiles";
import { resolvePeerLabel } from "@/app/lib/app-helpers";
import { actDay, askDay } from "@/app/lib/day-core";
import { loadDayLayout, DAY_LAYOUT_EVENT } from "@/app/lib/day-layout";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { replanAllBirthdayReminders, type ReminderTally } from "@/app/lib/reminder-scheduler";

/** Ids of contact birthdays: never stored, never sent, only the reminder plan sees them. */
export const CONTACT_BIRTHDAY_PREFIX = "contact-";

/** Everything after which the shown birthdays may be different. */
export const BIRTHDAY_SOURCE_EVENTS: readonly string[] = [
  "aregoland-calendar-birthdays-changed",
  "aregoland-calendar-changed",
  "aregoland-contact-notes-changed",
  "aregoland-contacts-changed",
  SHARED_PROFILES_CHANGED_EVENT,
  DAY_LAYOUT_EVENT,
];

// The store's key is declared in `calendar-keys.ts` (its reach); the core names it itself.
void BIRTHDAYS_KEY;

/** The ones entered by hand (and old imported copies whose contact carries no birthday), also while birthdays are switched off. */
export function loadOwnBirthdays(): CalendarBirthday[] {
  return askDay("birthdays", "mine", { contacts: contactSources() });
}

/**
 * A twin of the core's `CONTACT_PREFIX` (`core/src/cards/day/birthdays.rs`):
 * the calendar's views ask it per entry in their render loop (4460dg).
 */
export function isContactBirthday(bd: Pick<CalendarBirthday, "id">): boolean {
  return bd.id.startsWith(CONTACT_BIRTHDAY_PREFIX);
}

/**
 * What card 4 knows per contact: its id, the name it shows, my note's
 * birthday („TT.MM.JJJJ") and what it shares of itself — as stored, the core
 * reads it.
 */
function contactSources(): Array<{ deviceId: string; name: string; note: unknown; shared: unknown }> {
  const notes = loadContactNotes();
  return loadContacts().map((c) => ({
    deviceId: c.deviceId,
    name: resolvePeerLabel(c.deviceId, c.displayName),
    note: notes[c.deviceId]?.birthday,
    shared: getSharedContactProfile(c.deviceId)?.birthday,
  }));
}

/** What the Alltag shows and reminds of — nothing while birthdays are switched off. */
export function shownBirthdays(): CalendarBirthday[] {
  return askDay("birthdays", "shown", { contacts: contactSources() });
}

/** Listen to every source; returns the unsubscribe. */
export function subscribeBirthdaySources(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  for (const e of BIRTHDAY_SOURCE_EVENTS) window.addEventListener(e, onChange);
  return () => {
    for (const e of BIRTHDAY_SOURCE_EVENTS) window.removeEventListener(e, onChange);
  };
}

function notifyOwnBirthdays(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("aregoland-calendar-birthdays-changed"));
}

/** Why a typed birthday was not entered: no name, no such day, or the store refused it. */
export type BirthdayProblem = "name" | "date" | "store";

/**
 * Enter a birthday by hand — a name and a date as typed („TT.MM." or
 * „TT.MM.JJJJ"), read by the core (4477ahf). It travels to the own devices;
 * the reminders come from the rules of the settings, the watch plans them.
 * `null` once it stands.
 */
export function enterOwnBirthday(name: string, typed: string): BirthdayProblem | null {
  let done: { birthday?: CalendarBirthday; problem?: BirthdayProblem };
  try {
    done = actDay("birthdays", "enter", {
      name,
      typed,
      id: `bd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.warn("[birthdays] a birthday was not stored", err);
    return "store";
  }
  if (!done.birthday) return done.problem ?? "store";
  notifyOwnBirthdays();
  broadcastBirthdayUpsert(done.birthday, "add");
  return null;
}

export function removeOwnBirthday(id: string): void {
  if (!actDay<boolean>("birthdays", "remove", { id })) return;
  notifyOwnBirthdays();
  broadcastBirthdayRemove(id);
}

/** Plan every birthday reminder anew from the shown birthdays and the settings' rules. */
export async function replanBirthdayReminders(tally?: ReminderTally): Promise<void> {
  // 3897a: Settings → Alltag is read by the core's cards module.
  if (!cardsReady()) await whenCards();
  await replanAllBirthdayReminders(shownBirthdays(), loadDayLayout().birthdays.reminders, tally);
}

let watchWired = false;
/**
 * Keep the reminder plan in step with every source: a contact who shares a
 * new birthday, a note changed at the contact, a reminder rule added in the
 * settings. Once per app start; changes in one burst plan once.
 */
export function initBirthdayReminderWatch(): void {
  if (watchWired || typeof window === "undefined") return;
  watchWired = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      replanBirthdayReminders().catch(() => {});
    }, 500);
  };
  subscribeBirthdaySources(schedule);
  schedule();
}
