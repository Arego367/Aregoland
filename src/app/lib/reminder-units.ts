/**
 * A custom reminder lead time in minutes ⇄ a number and a unit the person
 * reads („2 Stunden"). Shared by the appointment form and the time block
 * editor (moved out of `CalendarScreen`, 3300e). The rules are card 5's core
 * (`core/src/cards/day/reminders.rs`, cover 4021); both forms open on the
 * Day screen, after the cards module stands.
 */
import { askDay } from '@/app/lib/day-core';

export type ReminderUnit = 'minutes' | 'hours' | 'days' | 'weeks';

export function reminderUnitKey(unit: ReminderUnit): string {
  return askDay<string>('reminders', 'unitKey', { unit });
}

export function toCustomReminderMinutes(value: number, unit: ReminderUnit): number {
  return askDay<number>('reminders', 'unitsToMinutes', { value, unit });
}

export function fromCustomReminderMinutes(minutes: number): { value: number; unit: ReminderUnit } {
  return askDay<{ value: number; unit: ReminderUnit }>('reminders', 'unitsFromMinutes', { minutes });
}
