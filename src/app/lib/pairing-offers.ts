/**
 * 1859 — A pairing connects only when this device can show WHY.
 *
 * THE FINDING (1298 step C). `sym_pairing` makes the receiver store the sender
 * as a MUTUAL contact at once — the pair room included, and with it the reason
 * "existing contact" for presence (1377j/k). The receiver never checked that
 * anything had preceded it: anybody who knew a device id could POST
 * `/sym-pairing/<id>` under his own, correctly signed id — or relay the frame
 * without any sign-in — and was in the victim's contact list.
 *
 * A pairing is legitimate in exactly two situations, and this file holds the
 * evidence for both:
 *
 *  1. **The sender redeemed my code.** When this device registers a short code
 *     (QR or typed), it draws a secret and seals it into the code's name blob
 *     (`registerShortCode`) — the blob only opens with the six characters,
 *     and the server hands it out once. Whoever redeems it keeps the secret
 *     for that issuer (`rememberRedeemedPairingKey`) and proves it in his
 *     pairing: an HMAC over both ids, inside the part sealed for me
 *     (`pairing_proof`). The server neither learns nor stores who redeemed
 *     whose code (S2) — the proof runs end to end.
 *  2. **The sender answers my request.** A contact request this device sent
 *     is noted here (`noteAskedContact`). Accepting it, the other side sends a
 *     pairing back — and the frame is attested by the server
 *     (`server-frame-proof.ts`), which checked the sender's signature. "I asked
 *     exactly this id, and the server vouches that this id answers" is the
 *     proof; no secret needs to travel for it.
 *
 * Everything else is no connection. What becomes of it instead is decided in
 * the inbox branch (a request, if the server let a request through).
 *
 * WHY IT STAYS ON THIS DEVICE. The pairing is addressed to the device that
 * showed the code or sent the request. A sibling device that receives it by
 * the multi-device fallback has no evidence and shows a request — visible,
 * resolvable, never a silent connection.
 *
 * 3882b: the evidence store and its rules run in the core (card 4,
 * `core/src/cards/people/offers.rs`, the HMAC included); this file is the
 * adapter. The random secret is drawn here (the platform's source) and
 * whether an id is a further own identity (card 6) goes in with the question.
 */

import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";

/** Exported for the test mode's put-back (6513 `connection.sent-request-stays`). */
export const PAIRING_OFFERS_KEY = localKey("aregoland_pairing_offers", {
  stays: "secret",
  why: "Die Geheimnisse der eigenen Kurzcodes und der eingelösten fremden sind der Nachweis einer Kopplung und gehören dem Gerät, an das sie adressiert ist.",
});

// How long evidence is kept is the core's (`people/offers.rs` `EVIDENCE_MS`):
// as long as the redeemer's outbox tries (seven days, `outbox.rs`), counted
// from the redemption, and one day on top for clocks that disagree. Its copy
// here was read by nothing and went with 4458aa.

// Declared here for the door list (card 0.78); the core names the key itself.
void PAIRING_OFFERS_KEY;

function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A new secret for one of my codes — stored before the code goes out. */
export function mintIssuedPairingKey(now = Date.now()): string {
  return peopleAct<string>("offers", { op: "mint", secret: randomSecret(), now });
}

/** I redeemed a code of `issuer` and found this secret in it (checked in the core). */
export function rememberRedeemedPairingKey(issuer: string, k: unknown, now = Date.now()): void {
  if (k === undefined) return;
  peopleAct("offers", { op: "remember", issuer: issuer ?? "", k: JSON.stringify(k), now });
}

/** The secret of the newest code of `issuer` I redeemed, or null. */
export function redeemedPairingKeyFor(issuer: string, now = Date.now()): string | null {
  return peopleAsk<string | null>("offers", { q: "redeemedFor", issuer: issuer ?? "", now });
}

/** I sent a contact request to `target`. */
export function noteAskedContact(target: string, now = Date.now(), by?: string): void {
  peopleAct("offers", { op: "asked", target: target ?? "", by, now });
}

/**
 * 6660w: the server refused that request — the note no longer says „sent". For
 * a few minutes it still judges the answer to the heal ask that went beside it
 * (4936ax: a target that still holds me pairs back).
 */
export function noteAskRefused(target: string, now = Date.now(), by?: string): void {
  peopleAct("offers", { op: "refused", target: target ?? "", by, now });
}

/**
 * 6513: does this device still hold the note that it asked `target` (as the
 * further identity `by`, absent = the page)? True for the core's `EVIDENCE_MS`;
 * the target's yes connects here a week longer (`ASKED_MS`, 6682bp). A refused
 * ask does not count (6660w), nor one noted before refusals were told: it may
 * never have arrived, so the row lets the person ask again (6853). Nor one
 * from before the contact was last removed (`removedAt`, 0 = never; 7075).
 */
export function hasAskedContact(target: string, now = Date.now(), by?: string, removedAt = 0): boolean {
  return peopleAsk<boolean>("offers", { q: "asked", target: target ?? "", by, removed: removedAt, now });
}

/**
 * 6660: `from` asked this child account for contact and the request went to
 * its guardians. Kept as long as the other side's own note (`EVIDENCE_MS`).
 */
export function noteAskedMe(from: string, now = Date.now()): void {
  peopleAct("offers", { op: "askedMe", from: from ?? "", now });
}

/** 6660: had `from` asked — so my pairing is the answer and connects there? The note goes with it. */
export function takeAskedMe(from: string, now = Date.now()): boolean {
  return peopleAct<boolean>("offers", { op: "takeAskedMe", from: from ?? "", now });
}

/**
 * The proof a redeemer puts into his pairing: bound to both ids, so it proves
 * nothing for another sender and nothing towards another target.
 */
export function pairingProof(k: string, senderId: string, targetId: string): Promise<string> {
  return Promise.resolve(peopleAsk<string>("offers", { q: "proof", k, sender: senderId, target: targetId }));
}

export type PairingEvidence =
  /** The sender proved the secret of one of my codes. */
  | "code"
  /** I asked exactly this sender. Only valid for a frame the server attested. */
  | "asked"
  /** Nothing — no connection comes of this. */
  | "none";

/**
 * 3301 (H5): the pairing notes of a profile's put-away stand — its asked
 * contacts noted for the profile's id (`by`), its issued and redeemed codes
 * kept as they are (a code's proof names the id it was made for).
 */
export function adoptAskedNotes(raw: unknown, byDeviceId: string): boolean {
  return peopleAct<boolean>("offers", { op: "adopt", raw: JSON.stringify(raw ?? null), by: byDeviceId ?? "", now: Date.now() });
}

/**
 * Why may `senderId` become my mutual contact? Never throws; any doubt is
 * `none` (S10). 3301 (H4d): an ask counts only for the id it was made by.
 */
export async function judgePairing(
  senderId: string,
  myId: string,
  proof: unknown,
  now = Date.now(),
  /** When I last removed this contact (0 = never): an ask from before that is no evidence (6682bp). */
  removedAt = 0,
): Promise<PairingEvidence> {
  if (!senderId || !myId) return "none";
  try {
    return peopleAct<PairingEvidence>("offers", {
      op: "judge",
      sender: senderId,
      my: myId,
      proof: proof === undefined ? "null" : JSON.stringify(proof),
      further: !!furtherIdentityOfDevice(myId),
      removed: removedAt,
      now,
    });
  } catch {
    return "none";
  }
}
