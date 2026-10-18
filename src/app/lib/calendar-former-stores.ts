/**
 * What former calendar features left on the device — removed once per app start
 * (**R6**: nothing of a removed feature stays behind).
 *
 * - the two stores of the former appointment requests, inbox and outbox (gone
 *   with 3300g/3300j);
 * - 3382cg: the order of the former „Kalender-Prioritäten" setting. It only
 *   coloured the conflict highlight of those appointment requests, so it went
 *   with them.
 *
 * Until 3382cg this lived in `calendar-priorities.ts`, next to the setting.
 */

import { dropLocal } from "@/app/lib/local-store";

/** Stores of removed calendar features (3300g, 3382cg). */
const FORMER_CALENDAR_STORES = [
  "aregoland_calendar_slot_requests",
  "aregoland_calendar_slot_outbox",
  "aregoland_calendar_priorities",
];

/** Once per app start: what the removed calendar features left behind goes. */
export function dropFormerCalendarStores(): void {
  for (const key of FORMER_CALENDAR_STORES) dropLocal(key);
}
