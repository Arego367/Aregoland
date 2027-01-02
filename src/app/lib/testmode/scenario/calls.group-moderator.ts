import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { groupJoinedNonce, setOwnCall } from '@/app/lib/testmode/partner-half';
import { GROUP_LED_BY_CALLER, groupModeratorNonce, groupModeratorText } from '@/app/lib/testmode/group-moderator-partner';
import { CHAT_EVENTS, hasReceipt, historyWith, partnerContact, sendText, waitFor } from '@/app/lib/testmode/peer';
import { readTrailText, receiptText } from '@/app/lib/testmode/test-text';
import { announceCall, pause, withCallTrail } from '@/app/lib/testmode/scenario-shared';

/**
 * 7308 (card 6.25, 11.12): who moderates a group call still does after their
 * line to our server dropped for a moment. The server took the drop for a
 * leave, handed the role to the next one and never gave it back: the partner
 * had the mute and remove buttons, this device had none. A real call over the
 * real server; only the line of this device, which started the call, is cut.
 */
const SEEN_MS = 60_000;
/** The re-join is tried after 0.5, 1.5, 3.5, 7.5 and 15.5 s. */
const BACK_MS = 40_000;
const ANSWER_MS = 45_000;
const SETTLE_MS = 3_000;

export default scenarioOf({
  id: 'calls.group-moderator',
  texts: {
    title: 'Gruppen-Anruf – Leiter bleibt nach kurzem Abbruch',
    steps: {
      partner: 'Partner wählen',
      announce: 'Anruf ankündigen',
      call: 'Gruppen-Anruf starten',
      joined: 'Beide sehen sich im Anruf',
      before: 'Wer anruft, leitet – auf beiden Geräten',
      drop: 'Leitung zum Server bricht ab und kommt wieder',
      after: 'Der Leiter ist derselbe – auf beiden Geräten',
      hangup: 'Auflegen',
    },
  },
  timeoutMs: 600_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const { calls, groupCall, identity } = getTestBridge();
    if (!groupCall?.cutLine) throw new Error('die App bietet keinen Gruppen-Anruf an');
    const me = identity.deviceId;
    try {
      const nonce = await ctx.step('announce', () => announceCall(ctx.signal, p, calls, 'calls.group-moderator'));
      setOwnCall('calling', p.deviceId);
      const since = Date.now();
      const mine = () => groupCall.now()?.moderators ?? [];
      const iLead = () => mine().length === 1 && mine()[0] === me;
      /** Both ends: this device's own screen, then the partner's word on what it draws. */
      const led = async (when: 'before' | 'after') => {
        const at = when === 'before' ? 'vor dem Abbruch' : 'nach dem Abbruch';
        const here = () => {
          if (!iLead()) throw new Error(`${at} leitet hier nicht dieses Gerät (${groupModeratorText(mine(), me)}, der Anrufer ist dieses Gerät)`);
        };
        here();
        const ask = groupModeratorNonce(nonce, when);
        const answer = () => {
          for (const m of historyWith(p.deviceId)) {
            if (m.sender !== 'them') continue;
            const t = readTrailText(m.text.trim(), ask);
            if (t !== null) return t;
          }
          return null;
        };
        await sendText(p.deviceId, receiptText(ask));
        await waitFor(() => answer() !== null, CHAT_EVENTS, ANSWER_MS, ctx.signal, `${p.role} sagte ${at} nicht, wer leitet`);
        if (answer() !== GROUP_LED_BY_CALLER) throw new Error(`${at} bei ${p.role}: ${answer()}`);
        here();
      };
      try {
        await ctx.step('call', async () => {
          calls.leave();
          const refused = groupCall.start([p.deviceId], 'audio');
          if (refused) throw new Error(`der Gruppen-Anruf ging nicht los: ${refused}`);
        });
        await ctx.step('joined', () => withCallTrail(since, waitFor(
          () => (groupCall.now()?.participants.includes(p.deviceId) ?? false) && hasReceipt(p.deviceId, groupJoinedNonce(nonce)),
          CHAT_EVENTS, SEEN_MS, ctx.signal, `${p.role} kam nicht in den Gruppen-Anruf (${groupCall.now()?.state ?? 'kein Anruf mehr'})`,
        ), p.deviceId, ctx.signal));
        await ctx.step('before', () => withCallTrail(since, led('before'), p.deviceId, ctx.signal));
        await ctx.step('drop', () => withCallTrail(since, (async () => {
          groupCall.cutLine?.();
          if (groupCall.now()?.lineStands !== false) throw new Error('die Leitung zum Server brach nicht ab');
          await waitFor(() => groupCall.now()?.lineStands === true, [], BACK_MS, ctx.signal, 'die Leitung zum Server kam nicht wieder');
          await pause(SETTLE_MS, ctx.signal);
          if (!groupCall.now()?.participants.includes(p.deviceId)) throw new Error(`${p.role} fiel beim Abbruch aus dem Anruf`);
        })(), p.deviceId, ctx.signal));
        await ctx.step('after', () => withCallTrail(since, led('after'), p.deviceId, ctx.signal));
        await ctx.step('hangup', async () => {
          groupCall.leave();
          await waitFor(() => groupCall.now() === null, [], 10_000, ctx.signal, 'der eigene Gruppen-Anruf endete nicht');
        });
      } finally {
        groupCall.leave();
        try { calls.hangup(); } catch { /* nothing runs */ }
      }
    } finally {
      setOwnCall(null);
    }
  },
});
