/**
 * The state of a sending — the fold from device orders to ONE sign
 * (Card 0.89, surfaces in 0.1.68).
 *
 * THREE STATES, AND NOTHING ELSE. In delivery, delivered, not delivered — plus
 * `null` where this device does not know, and there the surface shows only the
 * time. No fourth state (a „refused", a „blocked"), and no reason beside the
 * state: both would hand the sender something about the other person
 * (**P9**). The result is a bare string on purpose; an object with room for a
 * second field is the first step towards a reason.
 *
 * THE THRESHOLD (1834ad, derived from **P16** and **P9**, not chosen by Aras):
 *
 *  1. devices → person, over `samePerson`: reached as soon as ONE device
 *     acknowledged · ended when EVERY order ended without a receipt · waiting
 *     while one still tries · unknown when nothing of this is known here.
 *  2. persons → sending: any ended → not delivered · else any waiting → in
 *     delivery · else any unknown → no state · else all reached → delivered.
 *
 * Reached stays reached: a reached person never falls back to ended, even if
 * the order for their drawer tablet ends on the seventh day. The fold decides
 * the sign only; it ends nothing.
 *
 * Pure: no storage, no clock of its own. That is what lets the run hold every
 * combination.
 */

/** The three states. There is no fourth — `tests/sending-state.smoke.mjs` reads this union. */
export type SendingState = "in-delivery" | "delivered" | "not-delivered";

