/**
 * 6251aq — the receiver's half of `media.picture`'s step `delete-both` (card
 * 4 P38, 4.72 „Für beide löschen"): runs inside the partner half
 * (partner-half.ts) on every test device and answers only the partner that
 * asks.
 *
 *   `[Testlauf] media.picture-gone <nonce>g` from a partner → this side waits
 *   until the partner's test picture `testlauf-media.picture-<nonce>.png` no
 *   longer stands in its history with that partner (the delete came the way
 *   every „Für beide löschen" comes: `deleteMessageForBoth` → the delivery
 *   door → `message-delete` here). Then the receipt `<nonce>g`; anything else is said as
 *   `[Testlauf-Spur] <nonce>g <why>`.
 */

import { CHAT_EVENTS, historyWith, receiptText, sendText, testFileName, waitFor } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';

export const PICTURE_GONE_SCENARIO = 'media.picture-gone';
/** How long the receiver waits for the delete; the sender waits for the receipt longer. */
export const PICTURE_GONE_WAIT_MS = 90_000;

/** The nonce of the gone question for the picture sent under `nonce`. */
export function pictureGoneNonce(nonce: string): string {
  return `${nonce}g`;
}

/** The picture's nonce a gone question names, or null. */
function pictureNonceOf(goneNonce: string): string | null {
  return goneNonce.endsWith('g') && goneNonce.length > 1 ? goneNonce.slice(0, -1) : null;
}

/**
 * `media.picture-gone` from `peer`: answered once its test picture is gone
 * here. The sender asks only after the picture's receipt, so it came first.
 */
export async function pictureGone(peer: string, goneNonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(goneNonce, why));
  const nonce = pictureNonceOf(goneNonce);
  if (!nonce) return say('die Frage nennt kein Bild');
  const name = testFileName('media.picture', nonce);
  const stands = (file: string) => historyWith(peer).some((m) => m.sender === 'them' && m.fileName === file);
  try {
    await waitFor(() => !stands(name), CHAT_EVENTS, PICTURE_GONE_WAIT_MS, new AbortController().signal,
      'das Bild steht beim Empfänger noch nach „Für beide löschen"');
  } catch (err) {
    return say(err instanceof Error ? err.message : String(err));
  }
  await sendText(peer, receiptText(goneNonce));
}
