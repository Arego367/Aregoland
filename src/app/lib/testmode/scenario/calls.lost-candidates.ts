import { type CallSignal } from '@/app/lib/p2p-manager';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { loadCallPiece, pollFor, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 6169 (card 4 4.136; diagnosis #385/#386, 08.12): the caller's candidates
 * were lost while it rang — the callee's line was coming back — but their
 * nonces were burnt at the far end. The resends after the answer carried the
 * same nonces, the far end dropped every one as a double, its path stayed
 * „new" and the call ended after 30 s. Two calls of this page talk over a
 * line that does what the p2p line does (a nonce on each signal that has
 * none, doubles dropped) and loses every caller candidate sent while it rings
 * (and candidate lines in the SDP). The callee's own candidates reach the
 * caller only as relay ones: a relay end lets a check in only from an address
 * it knows, a host end answers any — so the call stands only when the callee
 * learns the caller's candidates from the resends, which go as new signals.
 */
const LOST_CANDIDATES_WAIT_MS = 25_000;

export default scenarioOf({
  id: 'calls.lost-candidates',
  texts: {
    title: 'Anruf: beim Klingeln verlorene Kandidaten kommen nach',
    steps: {
      free: 'Mikrofon frei',
      lost: 'Kandidaten des Anrufers gehen beim Klingeln verloren',
      connected: 'Neu gesendete Kandidaten verbinden den Anruf',
    },
  },
  timeoutMs: 240_000,
  async run(ctx) {
    const { calls } = getTestBridge();
    const { CallManager } = await ctx.step('free', async () => {
      const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
      while (servingPartnerCall() || calls.inCall() || pageHidden()) {
        if (Date.now() >= giveUp || ctx.signal.aborted) {
          throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      const piece = await loadCallPiece();
      setOwnCall('calling', null);
      return piece;
    });
    const a = new CallManager();
    const b = new CallManager();
    a.setDeviceIds('testlauf-a', 'testlauf-b');
    b.setDeviceIds('testlauf-b', 'testlauf-a');
    let lost = 0;
    let doubles = 0;
    const noCandidates = (sdp: string | undefined) => sdp?.split(/\r\n/).filter((l) => !l.startsWith('a=candidate:')).join('\r\n');
    const relayOnly = (sdp: string | undefined) => sdp?.split(/\r\n/).filter((l) => !l.startsWith('a=candidate:') || / typ relay/.test(l)).join('\r\n');
    // As the p2p line: a nonce on the sender's own signal object, doubles dropped at the far end.
    const line = (from: 'a' | 'b', to: typeof a, back: () => (s: CallSignal) => Promise<boolean>) => {
      const seen = new Set<string>();
      return async (s: CallSignal) => {
        if (!s.nonce) s.nonce = `${from}-${Math.random().toString(36).slice(2)}`;
        const copy = JSON.parse(JSON.stringify(s)) as CallSignal;
        if (from === 'a') {
          if (copy.sdp) copy.sdp = noCandidates(copy.sdp);
          if (copy.action === 'ice' && a.getState() === 'ringing') {
            seen.add(copy.nonce!); // it arrived over there and was lost after (the burnt nonce)
            lost++;
            return true;
          }
        } else {
          if (copy.sdp) copy.sdp = relayOnly(copy.sdp);
          if (copy.action === 'ice' && !/ typ relay/.test(copy.candidate?.candidate ?? '')) return true;
        }
        if (seen.has(copy.nonce!)) { doubles++; return true; }
        seen.add(copy.nonce!);
        setTimeout(() => { void to.handleSignal(copy, back()); }, 0);
        return true;
      };
    };
    const sendA: (s: CallSignal) => Promise<boolean> = line('a', b, () => sendB);
    const sendB: (s: CallSignal) => Promise<boolean> = line('b', a, () => sendA);
    const bothActive = () => a.getState() === 'active' && b.getState() === 'active';
    try {
      await ctx.step('lost', async () => {
        void a.startCall('audio', sendA);
        if (!await pollFor(async () => b.getState() === 'incoming', LOST_CANDIDATES_WAIT_MS, ctx.signal)) {
          throw new Error(`der Anruf klingelte nicht (A ${a.getState()}, B ${b.getState()})`);
        }
        // the candidates gather while it rings
        await pollFor(async () => lost > 0, 5_000, ctx.signal);
        if (lost === 0) throw new Error('beim Klingeln ging kein Kandidat des Anrufers hinaus');
        await b.acceptCall();
      });
      await ctx.step('connected', async () => {
        if (!await pollFor(async () => bothActive(), LOST_CANDIDATES_WAIT_MS, ctx.signal)) {
          throw new Error(`der Anruf kam ohne die verlorenen Kandidaten nicht zustande (A ${a.getState()}, B ${b.getState()}; ${lost} verloren, ${doubles} Doppel verworfen; A: ${await a.iceReport()}; B: ${await b.iceReport()})`);
        }
        ctx.figures?.({ lostCandidates: lost, droppedDoubles: doubles });
      });
    } finally {
      try { a.hangup(); } catch { /* nothing runs */ }
      try { b.hangup(); } catch { /* nothing runs */ }
      await new Promise((r) => setTimeout(r, 300));
      a.destroy();
      b.destroy();
      setOwnCall(null);
    }
  },
});
