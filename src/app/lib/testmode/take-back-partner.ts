/**
 * 7218 (card 4.89) — the recipient's half of `chat.take-back-pair`: runs inside
 * the partner half (partner-half.ts) on the device the message is for.
 *
 *   `[Testlauf] chat.take-back-pair <nonce>` from a partner → this side waits
 *   until its own round is free and holds it, says `[Testlauf-Spur] <nonce>f
 *   frei`, and then is away for {@link TAKE_BACK_AWAY_MS} as a closed app is:
 *   every socket closed, none opened, the direct line to the partner closed,
 *   nothing fetched from the relay mailbox (away.ts). Meanwhile the partner
 *   writes two texts and deletes one „für mich". Back, this side does what an
 *   app does when it opens (takes what lies on the relay, comes online) and
 *   waits for the text that stays ({@link takeBackText} `bleibt`); once it is
 *   there it looks {@link TAKE_BACK_LOOK_MS} longer for the other one and
 *   answers with the receipt `<nonce>` or `[Testlauf-Spur] <nonce> <why>`.
 *
 * The text that stays is the counter-proof: without it „nothing came" would
 * only say that nothing came at all.
 */
import { deriveRoomId } from '@/app/auth/share';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { awaySwitchInstalled, comeBack, giveAwayTurn, stepAway, takeAwayTurn } from '@/app/lib/testmode/away';
import { holdForHouseCall, isRoundBusy } from '@/app/lib/testmode/partner-half';
import { historyWith, receiptText, sendText } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';
import { takeRelayMail } from '@/app/lib/relay-mailbox';

export const TAKE_BACK_SCENARIO = 'chat.take-back-pair';
/** How long the recipient waits for its own round to end before it takes the order. */
export const TAKE_BACK_FREE_WAIT_MS = 4 * 60_000;
/** Its „frei" gets this long to arrive before it goes. */
export const TAKE_BACK_GOES_MS = 5_000;
/** How long it is away. */
export const TAKE_BACK_AWAY_MS = 60_000;
/** Back: how long the text that stays may take. */
export const TAKE_BACK_ARRIVE_MS = 120_000;
/** After it came: how long the deleted one is still looked for. */
export const TAKE_BACK_LOOK_MS = 15_000;

/** The nonce of the „frei" (its own trail, so the final answer stays apart). */
export function takeBackReadyNonce(nonce: string): string {
  return `${nonce}f`;
}

/** The two probe texts: one is deleted before anybody has it, one stays. */
export function takeBackText(kind: 'weg' | 'bleibt', nonce: string): string {
  return `Prüf-Nachricht ${kind} ${nonce}`;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

export async function takeBackRecipient(peer: string, nonce: string): Promise<void> {
  const say = (why: string) => sendText(peer, trailText(nonce, why));
  const { manager, identity, calls } = getTestBridge();
  if (!awaySwitchInstalled()) return say('dieses Gerät kann nicht vom Server gehen (kein Test-App-Bündel)');
  const giveUp = Date.now() + TAKE_BACK_FREE_WAIT_MS;
  while (isRoundBusy() || calls.inCall() || !takeAwayTurn()) {
    if (Date.now() > giveUp) return say(`das Gerät des Empfängers wurde nicht frei (${calls.inCall() ? 'ein Anruf läuft' : isRoundBusy() ? 'ein eigenes Szenario läuft' : 'ein früherer Auftrag hält es noch vom Server fern'})`);
    await pause(2_000);
  }
  holdForHouseCall(Date.now() + TAKE_BACK_GOES_MS + TAKE_BACK_AWAY_MS + TAKE_BACK_ARRIVE_MS + 60_000);
  const here = (kind: 'weg' | 'bleibt') => historyWith(peer).some((m) => m.sender === 'them' && m.text.trim() === takeBackText(kind, nonce));
  let why: string | null = null;
  try {
    await sendText(peer, trailText(takeBackReadyNonce(nonce), 'frei'));
    await pause(TAKE_BACK_GOES_MS);
    stepAway(TAKE_BACK_AWAY_MS, peer);
    manager.pairChannel(deriveRoomId(identity.deviceId, peer))?.close();
    await pause(TAKE_BACK_AWAY_MS);
    // Something that came while this side was „closed" would make the answer worthless.
    if (here('weg') || here('bleibt')) why = 'das Gerät war nicht wirklich weg: eine Prüf-Nachricht kam schon währenddessen';
    comeBack();
    window.dispatchEvent(new Event('online'));
    void takeRelayMail('open');
    const until = Date.now() + TAKE_BACK_ARRIVE_MS;
    while (!why && !here('bleibt') && Date.now() < until) await pause(1_000);
    if (!why && !here('bleibt')) why = `die Nachricht, die bleiben soll, kam ${TAKE_BACK_ARRIVE_MS / 1000} s nach der Rückkehr nicht an`;
    if (!why) {
      const look = Date.now() + TAKE_BACK_LOOK_MS;
      while (!here('weg') && Date.now() < look) await pause(1_000);
    }
    if (here('weg')) why = why ?? 'die gelöschte Nachricht kam trotzdem an';
  } catch (err) {
    why = err instanceof Error ? err.message : String(err);
  } finally {
    comeBack();
    holdForHouseCall(null);
    giveAwayTurn();
  }
  await (why ? say(why) : sendText(peer, receiptText(nonce)));
}
