/**
 * What former features left on the device — removed once per app start
 * (**R6**: nothing of a removed feature stays behind).
 *
 * - the two stores of the former appointment requests, inbox and outbox (gone
 *   with 3300g/3300j);
 * - 3382cg: the order of the former „Kalender-Prioritäten" setting. It only
 *   coloured the conflict highlight of those appointment requests, so it went
 *   with them;
 * - 6791bb: the family points (11.24), gone with Vision#124 — a child runs its
 *   own points, a group and a house have theirs. Natively the core's store
 *   removes them as it opens (`FORMER_KEYS`, `store.rs`).
 *
 * Until 3382cg the calendar's lived in `calendar-priorities.ts`, next to the setting.
 */

import { dropLocal } from "@/app/lib/local-store";

/** Stores of removed features (3300g, 3382cg, 6791bb). */
const FORMER_STORES = [
  "aregoland_calendar_slot_requests",
  "aregoland_calendar_slot_outbox",
  "aregoland_calendar_priorities",
  "aregoland_family_rewards",
];

/** Once per app start: what the removed features left behind goes. */
export function dropFormerStores(): void {
  for (const key of FORMER_STORES) dropLocal(key);
}
