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
 *
 * 4458b: the fold, the representative, one id per person and the toggle run
 * in the core (card 4, part `persons`, `core/src/cards/people/persons.rs`).
 * This file gathers the proven index's inputs, keeps the contact rows the
 * core points at, and answers `samePerson` off the core's persons; the
 * caller's `samePerson` is asked per pair and its answers handed in.
 */


import { loadContacts, type StoredContact } from "@/app/auth/contacts";
import { foldWire, gatherPersonInputs } from "@/app/lib/person-identity";
import { peopleAsk } from "@/app/lib/core/people-core";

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
  const contacts = loadContacts();
  const r = peopleAsk<{ rows: number[]; persons: [string, string[]][] }>("persons", {
    q: "picker", ids: JSON.stringify(contacts.map((c) => c.deviceId)), ...foldWire(gatherPersonInputs()),
  });
  const personOf = new Map<string, string>();
  for (const [personId, members] of r.persons) for (const m of members) personOf.set(m, personId);
  return {
    rows: r.rows.map((i) => contacts[i]),
    samePerson(a, b) {
      if (!a || !b) return false;
      return a === b || (personOf.get(a) ?? a) === (personOf.get(b) ?? b);
    },
  };
}

/**
 * The selection reduced to one id per person, first occurrence wins — for
 * badges and counts, so a legacy selection holding two devices of one person
 * does not show that person twice.
 */
export function onePerPerson(ids: readonly string[], samePerson: PersonRows["samePerson"]): string[] {
  const kept = peopleAsk<number[]>("persons", { q: "onePer", same: ids.map((id) => ids.map((x) => samePerson(x, id))) });
  return kept.map((i) => ids[i]);
}

/**
 * Toggle a person in a selection of device ids: picking adds the row's id,
 * unpicking removes EVERY id of that person — otherwise a sibling id from a
 * legacy selection would keep the person selected after the tap.
 */
export function togglePerson(ids: readonly string[], rowId: string, samePerson: PersonRows["samePerson"]): string[] {
  return peopleAsk<string[]>("persons", { q: "toggle", ids: [...ids], row: rowId, hits: ids.map((id) => samePerson(id, rowId)) });
}
