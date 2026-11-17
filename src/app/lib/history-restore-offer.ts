/**
 * When does an empty 1:1 chat offer „Verlauf anfragen" (4.85)?
 *
 * An empty chat alone says nothing: a contact made on THIS device a minute ago
 * has an empty chat too, and the card would claim „Neues Gerät? … hat eure
 * gemeinsamen Nachrichten noch" — both untrue. This device may only lack
 * history with a contact who was already a contact BEFORE this device existed:
 * the contact arrived here through the device mirror / pairing with an older
 * own device, carrying its original `addedAt`, while the identity of this
 * device (`UserIdentity.createdAt`) is younger.
 *
 * A contact made on this device always carries `addedAt` ≥ the device's
 * `createdAt` (both are stamped from this device's clock). `addedAt` is also
 * bumped by a re-pairing — then the offer stays hidden, which errs on the
 * quiet side: after a re-pairing both sides talk afresh anyway.
 *
 * Unknown stamps (missing/unparseable) keep the offer: no evidence, no change
 * to the old behaviour.
 *
 * 4457c: the rule runs in the core (card 4, people part `historyRestore`).
 */
import { peopleAsk } from "@/app/lib/core/people-core";

export function mayLackSharedHistory(
  contactAddedAt: string | null | undefined,
  deviceCreatedAt: string | null | undefined,
): boolean {
  return peopleAsk<boolean>("historyRestore", { q: "mayLack", added: contactAddedAt ?? null, created: deviceCreatedAt ?? null });
}
