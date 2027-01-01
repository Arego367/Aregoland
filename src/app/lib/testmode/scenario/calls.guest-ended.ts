import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import { HouseCallWire } from '@/app/lib/testmode/house-call-wire';
import { newNonce } from '@/app/lib/testmode/peer';
import { HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';
import { guestCallGone, keptGuestCall, noteGuestCall, setGuestCallHere } from '@/app/lib/guest-call-return';
import { isGuestLine } from '@/app/lib/house-line';

/**
 * 5686 (card 6 6.25): how a guest's house call ends when the house's node ends
 * it. One real call of this page on a stand-in for its line (house-call-wire.ts).
 *  - `ended`: „over" from the node reaches the app before the call is gone; the
 *    call kept for the way back goes at once, and no line to the node is opened
 *    again to ask for it.
 *  - `refused`: a refused join names its reason before the call is gone, and
 *    there is a sentence for it.
 * A device that keeps a real guest call skips `ended`.
 */
const ASKED_AGAIN_WITHIN_MS = 6_000; // the way back asks after 3 s

export default scenarioOf({
  id: 'calls.guest-ended',
  texts: {
    title: 'Haus-Anruf als Gast – beendet oder abgelehnt',
    steps: {
      free: 'Mikrofon frei',
      ended: 'Nach dem Ende wird der Haus-Server nicht noch einmal gefragt',
      refused: 'Eine Absage nennt ihren Grund, bevor der Anruf weg ist',
    },
  },
  timeoutMs: 330_000,
  async run(ctx) {
    const { calls } = getTestBridge();
    await ctx.step('free', async () => {
      const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
      while (servingPartnerCall() || calls.inCall() || pageHidden()) {
        if (Date.now() >= giveUp || ctx.signal.aborted) {
          throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      setOwnCall('calling', null);
    });
    const wire = new HouseCallWire(`testlauf-${newNonce()}`);
    const me = 'testlauf-gast';
    let said: string[] = [];
    const call = new SpaceCallManager({
      onStateChange: (s) => { said.push(s); }, onParticipantsChange: () => {}, onLocalStream: () => {},
      onError: (e) => { said.push(`error:${e.code}`); },
      onEnded: () => { said.push('ended'); guestCallGone(); },
      onModeratorsChange: () => {}, onKicked: () => {}, onMutedByModerator: () => {}, onScreenShareChange: () => {},
    }, wire.open);
    const until = async (what: string) => {
      for (const end = Date.now() + 15_000; !said.includes(what);) {
        if (Date.now() >= end || ctx.signal.aborted) throw new Error(`„${what}“ kam nicht (${said.join(', ')})`);
        await new Promise((r) => setTimeout(r, 50));
      }
    };
    let noted = false;
    try {
      if (keptGuestCall()) ctx.skip('ended', 'a real guest call is kept on this device');
      else await ctx.step('ended', async () => {
        await call.join(wire.spaceId, me, 'audio', wire.e2ee(me));
        await until('active');
        setGuestCallHere(true);
        noted = true;
        noteGuestCall({ callId: wire.spaceId, houseName: 'Prüfhaus', inviter: 'pruef-einlader', callType: 'audio', me });
        wire.tell(me, 'space_call_ended');
        await until('idle');
        if (said.slice(-2).join() !== 'ended,idle') throw new Error(`die App erfuhr das Ende so: ${said.join(', ')}`);
        if (keptGuestCall()) throw new Error('der beendete Anruf blieb für den Rückweg gespeichert');
        for (const end = Date.now() + ASKED_AGAIN_WITHIN_MS; Date.now() < end && !ctx.signal.aborted;) {
          if (isGuestLine(wire.spaceId)) throw new Error('nach dem Ende ging noch einmal eine Leitung zum Haus-Server auf');
          await new Promise((r) => setTimeout(r, 200));
        }
      });
      await ctx.step('refused', async () => {
        said = [];
        wire.refuse = 'fsk_zu_niedrig';
        // Not awaited: a refused join never settles, the call is simply over.
        void call.join(wire.spaceId, me, 'audio', wire.e2ee(me));
        await until('idle');
        if (said.join() !== 'joining,error:fsk_zu_niedrig,idle') throw new Error(`die App erfuhr die Absage so: ${said.join(', ')}`);
        if (!i18n.exists('spaceCall.error_fsk_zu_niedrig')) throw new Error('für die Absage gibt es keinen Satz');
      });
    } finally {
      if (noted && keptGuestCall()?.callId === wire.spaceId) guestCallGone();
      else if (noted) setGuestCallHere(false);
      if (call.getState() !== 'idle') await call.leave().catch(() => {});
      call.destroy();
      setOwnCall(null);
    }
  },
});
