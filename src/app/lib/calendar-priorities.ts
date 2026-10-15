/**
 * Kalender-Prioritäten — welche Kalender-Ebene bei einem Konflikt Vorrang hat
 * (Einstellungen → Alltag → Kalender-Prioritäten, `CalendarPrioritiesList`).
 *
 * Bis 3300g lag das in `slot-requests.ts`, zusammen mit den persönlichen
 * Terminanfragen. Die gibt es nicht mehr (5.33); die Prioritäten bleiben und
 * stehen hier für sich. Beim ersten Laden räumt die Datei einmal die beiden
 * Speicher der früheren Terminanfragen weg — Eingang und Ausgang —, damit
 * nichts mehr von ihnen auf dem Gerät liegt (**R6**).
 */

import { writeLocal, localKey, readLocal, dropLocal } from "@/app/lib/local-store";

const PRIORITIES_KEY = localKey("aregoland_calendar_priorities", {
  stays: "unserved",
  why: "Die Reihenfolge der Kalender-Prioritäten ist eine Einstellung des Menschen, bleibt aber lokal.",
});

/** The two stores of the former appointment requests (gone with 3300g). */
const FORMER_SLOT_STORES = ["aregoland_calendar_slot_requests", "aregoland_calendar_slot_outbox"];

/** Once per app start: what the appointment requests left behind goes. */
export function dropFormerSlotRequestStores(): void {
  for (const key of FORMER_SLOT_STORES) dropLocal(key);
}

/**
 * Geordnete Liste von Layer/Subscription-Schlüsseln. Layer-IDs sind plain,
 * Subscriptions werden als `sub:<spaceId>` kodiert. Reihenfolge bestimmt
 * Priorität (vorne = höher).
 */
export function loadCalendarPriorities(): string[] {
  try {
    const raw = JSON.parse(readLocal(PRIORITIES_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : [];
  } catch { return []; }
}

export function saveCalendarPriorities(order: string[]) {
  writeLocal(PRIORITIES_KEY, JSON.stringify(order));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-calendar-priorities-changed"));
  }
}
