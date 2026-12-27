/**
 * What a new appointment starts with (card 5 5.4.3, 4477acn): the person's
 * stored defaults. Reading, writing and the built-in values are the core's
 * (`core/src/cards/day/form_defaults.rs`), one rule for the web's form and the
 * native one; this file is the adapter. They hold for a NEW appointment only.
 */
import { actDay, askDay } from "@/app/lib/day-core";
import { localKey } from "@/app/lib/local-store";
import type { CalendarEvent, EventReminder } from "@/app/types";

/** Declared for the door list (card 0.78); the core names the key itself. */
export const EVENT_DEFAULTS_KEY = localKey("aregoland_calendar_event_defaults", {
  stays: "unserved",
  why: "Die Termin-Voreinstellungen gehören dem Menschen, reisen aber zu keinem seiner anderen Geräte.",
});

export interface EventFormDefaults {
  duration: CalendarEvent["duration"];
  /** What „Eigene Dauer" stands at; only kept with `duration` „custom". */
  customDurationMinutes: number;
  /** None or one row: of several, the first is kept. */
  reminders: EventReminder[];
  repeat: { on: boolean; n: number; unit: "days" | "weeks" | "months" | "years" };
  color: string;
  label: string;
}

export function loadEventDefaults(): EventFormDefaults {
  return askDay<EventFormDefaults>("events", "formDefaults", {});
}

/** `false` when the device's store did not take it. */
export function saveEventDefaults(form: EventFormDefaults): boolean {
  return actDay<boolean>("events", "saveFormDefaults", { ...form });
}
