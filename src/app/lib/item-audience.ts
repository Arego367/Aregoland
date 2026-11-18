/**
 * Whom a Kreis item travels to (4115t, card 11 11.13): Pinnwand, Abstimmungen,
 * „Wer bringt was" and „Essen" may be meant for only some of a group's members
 * — the ones ticked in „… zuweisen". The item carries them as `audience` (wire
 * ids: the chosen people's ids and their devices, plus the author's); the core
 * keeps the one stored first (`core/src/cards/circle/area.rs`).
 *
 * Every send of such an item — the first one, and each later vote, claim,
 * edit or removal by whoever makes it — goes through {@link audienceRecipients}
 * inside the item's own `announce…` function. That is the one place, so no
 * caller can send an assigned item to the whole group by passing the group's
 * devices. No audience = an item made for the whole group (or before 4115t):
 * all members, as before.
 *
 * 4458b: both rules run in the core (card 4, part `audience`,
 * `core/src/cards/people/audience.rs` — a recipient rule, in the start
 * module); this file hands in the members' devices.
 */
import { peopleAsk } from "@/app/lib/core/people-core";

/** The given (proven) group devices, narrowed to the item's audience when it has one. */
export function audienceRecipients(recipientDeviceIds: readonly string[], audience?: readonly string[] | null): string[] {
  return peopleAsk<string[]>("audience", { q: "recipients", ids: [...recipientDeviceIds], audience: audience ? [...audience] : null });
}

/**
 * The audience to store for a new item: the chosen members (person ids) with
 * their devices and the author's own ids — or `undefined` when every member
 * is chosen (then the item is the whole group's, and a member who joins later
 * gets its updates too). Order: first seen first, no repeats, empty ids out.
 */
export function audienceOf(
  memberIds: readonly string[],
  chosen: ReadonlySet<string>,
  devicesOf: (memberId: string) => readonly string[],
  authorIds: readonly string[],
): string[] | undefined {
  const r = peopleAsk<string[] | null>("audience", {
    q: "of", members: [...memberIds], chosen: [...chosen], devices: memberIds.map((m) => [...devicesOf(m)]), authors: [...authorIds],
  });
  return r ?? undefined;
}
