/**
 * 6251q — the founder's half of `house.absence-sick-consent` (card 6 6.11,
 * P203): runs inside the partner half (partner-half.ts) on every test device
 * and answers only where the partner's report came in.
 *
 *   `[Testlauf] house.absence-sick-consent <nonce>` from a member device of the
 *   standing Testhaus → this side waits until that member's report with the
 *   note {@link absenceTestNote} stands in its store (it came the way every
 *   member's report goes: `reportAbsence` → relay to the founder devices →
 *   `handleAbsenceRelay`), and its board names it „Krank" (`shownAbsenceType`
 *   = `sick`, the consent kept with it). The report the member tried without
 *   consent ({@link absenceTestNoteRefused}) must not stand here. Then the
 *   receipt `<nonce>`; anything else is said as `[Testlauf-Spur] <nonce> <why>`.
 *
 * The member withdraws its test report right after the receipt.
 */

import { ABSENCE_CHANGED_EVENT, getAbsencesBySpace, shownAbsenceType } from '@/app/lib/member-absence';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { receiptText, sendText, waitFor } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';

export const ABSENCE_ARRIVES_SCENARIO = 'house.absence-sick-consent';
/** How long the founder waits for the member's report; the member waits a little longer. */
export const ABSENCE_ARRIVE_WAIT_MS = 90_000;

/** The note of the consented test report — never one a person writes. */
export function absenceTestNote(nonce: string): string {
  return `[Testlauf] ${nonce}`;
}

/** The note of the report tried without consent. */
export function absenceTestNoteRefused(nonce: string): string {
  return `[Testlauf] ${nonce} ohne`;
}

function findByNote(note: string) {
  for (const s of loadSpaces()) {
    const hit = getAbsencesBySpace(s.id).find((a) => a.note === note);
    if (hit) return hit;
  }
  return null;
}

/** `house.absence-sick-consent` from `peer`: answered once its consented report stands here as „Krank". */
export async function absenceArrived(peer: string, nonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  try {
    await waitFor(() => findByNote(absenceTestNote(nonce)) !== null, [ABSENCE_CHANGED_EVENT], ABSENCE_ARRIVE_WAIT_MS,
      new AbortController().signal, 'die Meldung kam beim Gründer nicht an');
  } catch (err) {
    return say(err instanceof Error ? err.message : String(err));
  }
  const got = findByNote(absenceTestNote(nonce));
  if (!got) return say('die Meldung verschwand wieder');
  if (!got.sickConsentAt) return say('die Meldung kam ohne ihre Einwilligung an');
  const shown = shownAbsenceType(got);
  if (shown !== 'sick') return say(`das Board des Gründers zeigt ${shown} statt „Krank"`);
  if (findByNote(absenceTestNoteRefused(nonce))) return say('die Meldung ohne Einwilligung kam beim Gründer an');
  await sendText(peer, receiptText(nonce));
}
