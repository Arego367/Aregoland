/**
 * The words around the emergency hotlines (card 1 2.3.4, 6785) in the app's
 * language. The list also stands on locks that come up without a connection:
 * if the language file never came, no key is shown — the name as the
 * organisation writes it and the number stay, the rest is left out.
 */

import i18n from '@/i18n/i18n';
import type { TFunction } from '@/i18n/lookup';
import type { EmergencyContact } from '@/app/data/emergencyContacts';

/** A title, a description or hours; empty when the language has no text for it. */
export function emergencyText(t: TFunction, key: string | undefined): string {
  return key && i18n.exists(key) ? t(key) : '';
}

export function emergencyName(t: TFunction, contact: Pick<EmergencyContact, 'name' | 'nameKey'>): string {
  return emergencyText(t, contact.nameKey) || contact.name;
}

export function emergencyHours(t: TFunction, contact: Pick<EmergencyContact, 'hours' | 'hoursKey'>): string {
  return contact.hours ?? emergencyText(t, contact.hoursKey);
}
