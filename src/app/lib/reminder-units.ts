/**
 * A custom reminder lead time in minutes ⇄ a number and a unit the person
 * reads („2 Stunden"). Shared by the appointment form and the time block
 * editor (moved out of `CalendarScreen`, 3300e).
 */

export type ReminderUnit = 'minutes' | 'hours' | 'days' | 'weeks';

export function reminderUnitKey(unit: ReminderUnit): string {
  return `calendar.unit${unit.charAt(0).toUpperCase()}${unit.slice(1)}`;
}

export function toCustomReminderMinutes(value: number, unit: ReminderUnit): number {
  switch (unit) {
    case 'minutes': return value;
    case 'hours': return value * 60;
    case 'days': return value * 60 * 24;
    case 'weeks': return value * 60 * 24 * 7;
  }
}

export function fromCustomReminderMinutes(minutes: number): { value: number; unit: ReminderUnit } {
  if (minutes >= 10080 && minutes % 10080 === 0) return { value: minutes / 10080, unit: 'weeks' };
  if (minutes >= 1440 && minutes % 1440 === 0) return { value: minutes / 1440, unit: 'days' };
  if (minutes >= 60 && minutes % 60 === 0) return { value: minutes / 60, unit: 'hours' };
  return { value: minutes, unit: 'minutes' };
}
