/**
 * Contacts folded into PEOPLE for a picker — one row per person, not per device.
 *
 * A contact row exists per DEVICE, so a person with phone and computer stood in
 * a picker twice, under the same name, with nothing to tell the rows apart
 * (Aras, 1589 / Support #122: „Auch deren Alte Geräte Sichtbar."). The Menschen
 * list folds with `collapsePersons`; every picker whose choice becomes a
 * recipient folds here, so the form is written once (**A22**). Which pickers
 * use it is answered by searching for this module, not by a list in a comment.
 *
 * **Proof mode, not the full index** (1561/1650). What is picked becomes a
 * recipient — the id of a row is a delivery target, not a display value. A
 * claimed device list must therefore not decide which of two real contacts a
 * row is; otherwise a stranger could fold himself into someone else's row by a
 * planted claim. What is only claimed stays unfolded — one row too many is the
 * right price (the same trade as in `collapsePersons`).
 */

import { loadContacts, type StoredContact } from "@/app/auth/contacts";
import { buildPersonIndex } from "@/app/lib/person-identity";

export interface PersonRows {
  /** One contact per proven person — its representative device. */
  rows: StoredContact[];
  /**
   * Whether two device ids are provably the same person. A selection made
   * from `rows` stores one id per person, but a stored selection may carry a
   * sibling id from before the fold — compare through this, never with `===`.
   */
  samePerson(a: string, b: string): boolean;
}

export function contactPersonRows(): PersonRows {
  const index = buildPersonIndex({ provenOnly: true });
  const contacts = loadContacts();
  const seen = new Set<string>();
  const rows: StoredContact[] = [];
  for (const c of contacts) {
    const pid = index.personIdOf(c.deviceId);
    if (seen.has(pid)) continue;
    seen.add(pid);
    // Representative: the main device if it is a contact, else the row at
    // hand. Both are real contact ids, so the row stays addressable — the
    // same rule as in the Menschen list.
    const main = index.devicesOf(c.deviceId).find((d) => index.isMain(d.deviceId))?.deviceId;
    rows.push((main && contacts.find((k) => k.deviceId === main)) || c);
  }
  return {
    rows,
    samePerson(a, b) {
      if (!a || !b) return false;
      return a === b || index.personIdOf(a) === index.personIdOf(b);
    },
  };
}

/**
 * The selection reduced to one id per person, first occurrence wins — for
 * badges and counts, so a legacy selection holding two devices of one person
 * does not show that person twice.
 */
export function onePerPerson(ids: readonly string[], samePerson: PersonRows["samePerson"]): string[] {
  return ids.filter((id, i) => ids.findIndex((x) => samePerson(x, id)) === i);
}

/**
 * Toggle a person in a selection of device ids: picking adds the row's id,
 * unpicking removes EVERY id of that person — otherwise a sibling id from a
 * legacy selection would keep the person selected after the tap.
 */
export function togglePerson(ids: readonly string[], rowId: string, samePerson: PersonRows["samePerson"]): string[] {
  return ids.some((id) => samePerson(id, rowId))
    ? ids.filter((id) => !samePerson(id, rowId))
    : [...ids, rowId];
}
