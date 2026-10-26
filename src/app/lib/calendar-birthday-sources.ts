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
 */

import type { CalendarBirthday } from "@/app/types";
import { readLocalList, writeLocal } from "@/app/lib/local-store";
import { stampUpdatedAt, broadcastBirthdayUpsert, broadcastBirthdayRemove } from "@/app/lib/calendar-sync";
import { BIRTHDAYS_KEY } from "@/app/lib/calendar-keys";
import { loadContacts } from "@/app/auth/contacts";
import { loadContactNotes } from "@/app/lib/contact-notes";
import { getSharedContactProfile, SHARED_PROFILES_CHANGED_EVENT } from "@/app/lib/shared-contact-profiles";
import { parseBirthdayDE } from "@/app/lib/calendar-birthdays";
import { resolvePeerLabel } from "@/app/lib/app-helpers";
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

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** The ones entered by hand (and old imported copies), as stored. */
export function loadOwnBirthdays(): CalendarBirthday[] {
  return readLocalList<CalendarBirthday>(BIRTHDAYS_KEY);
}

export function isContactBirthday(bd: Pick<CalendarBirthday, "id">): boolean {
  return bd.id.startsWith(CONTACT_BIRTHDAY_PREFIX);
}

/** One entry per contact that carries a birthday with day and month. */
export function contactBirthdays(): CalendarBirthday[] {
  const notes = loadContactNotes();
  const out: CalendarBirthday[] = [];
  for (const c of loadContacts()) {
    const own = notes[c.deviceId]?.birthday;
    let day: number | undefined;
    let month: number | undefined;
    let year: number | undefined;
    const parsed = own ? parseBirthdayDE(own) : null;
    if (parsed) {
      ({ day, month, year } = parsed);
    } else {
      const shared = getSharedContactProfile(c.deviceId)?.birthday;
      if (shared?.day && shared.month) {
        day = shared.day;
        month = shared.month;
        year = shared.year;
      }
    }
    if (!day || !month) continue;
    out.push({
      id: `${CONTACT_BIRTHDAY_PREFIX}${c.deviceId}`,
      name: resolvePeerLabel(c.deviceId, c.displayName),
      date: `${pad2(month)}-${pad2(day)}`,
      ...(year ? { year } : {}),
      contactId: c.deviceId,
      reminders: [],
    });
  }
  return out;
}

/** What the Alltag shows and reminds of — nothing while birthdays are switched off. */
export function shownBirthdays(): CalendarBirthday[] {
  if (!loadDayLayout().birthdays.show) return [];
  const fromContacts = contactBirthdays();
  const covered = new Set(fromContacts.map((b) => b.contactId));
  const own = loadOwnBirthdays().filter((b) => !b.contactId || !covered.has(b.contactId));
  return [...fromContacts, ...own];
}

/** Listen to every source; returns the unsubscribe. */
export function subscribeBirthdaySources(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  for (const e of BIRTHDAY_SOURCE_EVENTS) window.addEventListener(e, onChange);
  return () => {
    for (const e of BIRTHDAY_SOURCE_EVENTS) window.removeEventListener(e, onChange);
  };
}

function writeOwnBirthdays(next: CalendarBirthday[]): boolean {
  const ok = writeLocal(BIRTHDAYS_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new Event("aregoland-calendar-birthdays-changed"));
  return ok;
}

/**
 * Enter a birthday by hand — only name and date („MM-DD", the year when
 * known). It travels to the own devices; the reminders come from the rules
 * of the settings, the watch plans them.
 */
export function addOwnBirthday(input: { name: string; date: string; year?: number }): CalendarBirthday | null {
  const name = input.name.trim();
  if (!name) return null;
  const bd = stampUpdatedAt<CalendarBirthday>({
    id: `bd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    date: input.date,
    ...(input.year ? { year: input.year } : {}),
    reminders: [],
  });
  if (!writeOwnBirthdays([...loadOwnBirthdays(), bd])) return null;
  broadcastBirthdayUpsert(bd, "add");
  return bd;
}

export function removeOwnBirthday(id: string): void {
  const all = loadOwnBirthdays();
  const next = all.filter((b) => b.id !== id);
  if (next.length === all.length) return;
  writeOwnBirthdays(next);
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
