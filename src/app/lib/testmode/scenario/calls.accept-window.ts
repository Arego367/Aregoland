import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { CallMachine, RING_TIMEOUT_MS, type CallCommand } from '@/app/lib/call-machine';
import { ringAcceptMaxMs } from '@/app/lib/call-care';

/**
 * 4470 (card 4 4.131): the call's sound output. Everywhere: the rule which
 * control the call bar shows (none / one-tap toggle / menu) and how the
 * shell's answer is read. In the Android app, outside a call: the shell routes
 * into the phone-call mode on the best route there (never the loudspeaker by
 * itself while an earpiece or headset is there), takes a pick, and releases
 * the route again. A shell from before 4470 answers nothing: the device steps
 * stay out. A connected Bluetooth headset is a person's check (P114).
 */
/**
 * 5102i (card 4 4.59): the caller's ring window as this device's call machine
 * holds it — a made-up call between two made-up ids, no media, nothing sent.
 * `ring`: the offer arms the 30-s ring window; `pending`: the callee's
 * „accepted, my line comes" (callaccept, from a lock screen) arms it again and
 * pulls the offer once more; `capped`: past 120 s from the first such signal
 * nothing stretches it any more; `accepted`: the in-call 'accepted' arms a
 * fresh window and stops the offer resend; `timeout`: without either, the ring
 * window ends the call with a hang-up to the callee.
 */
let ringArmed: CallCommand[] = [];

function ringingCaller(): CallMachine {
  const m = new CallMachine();
  m.setDeviceIds('test-caller-5102', 'test-callee-5102');
  m.act({ e: 'start', callType: 'audio' });
  const gen = m.read().gen;
  m.act({ e: 'outgoingPc', gen });
  ringArmed = m.act({ e: 'offerMade', gen, sdp: 'v=0' });
  return m;
}

const armsRing = (cmds: CallCommand[]) => cmds.some((c) => c.c === 'arm' && c.timer === 'ring' && c.ms === RING_TIMEOUT_MS);

export default scenarioOf({
  id: 'calls.accept-window',
  texts: {
    title: 'Klingelfenster beim Annehmen am Sperrbildschirm',
    steps: {
      ring: 'Angebot startet 30 s Klingeln',
      pending: '„Angenommen, Leitung kommt“ verlängert',
      capped: 'Nach 120 s keine Verlängerung mehr',
      accepted: '„Angenommen“ öffnet ein neues Fenster',
      timeout: 'Ohne Antwort legt das Klingeln auf',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const m = ringingCaller();
    await ctx.step('ring', async () => {
      if (m.read().state !== 'ringing') throw new Error(`Anrufer steht auf ${m.read().state}, nicht „klingelt“`);
      if (!armsRing(ringArmed)) throw new Error('das Angebot startet kein 30-s-Klingelfenster');
    });
    await ctx.step('pending', async () => {
      const cmds = m.act({ e: 'acceptPending', now: 1_000 });
      if (!armsRing(cmds)) throw new Error('„angenommen, Leitung kommt“ verlängert das Klingelfenster nicht');
      if (!cmds.some((c) => c.c === 'resendOffer')) throw new Error('„angenommen, Leitung kommt“ schickt das Angebot nicht noch einmal');
      if (!armsRing(m.act({ e: 'acceptPending', now: 60_000 }))) throw new Error('die zweite Meldung nach 59 s verlängert nicht mehr');
    });
    await ctx.step('capped', async () => {
      const cmds = m.act({ e: 'acceptPending', now: 1_000 + ringAcceptMaxMs() + 1 });
      if (armsRing(cmds)) throw new Error('nach 120 s verlängert die Meldung das Klingeln immer noch');
      if (!cmds.some((c) => c.c === 'acceptPendingCapped')) throw new Error('der Deckel nach 120 s sagt nichts');
      if (m.read().state !== 'ringing') throw new Error('der Deckel beendet den Anruf, statt ihn klingeln zu lassen');
    });
    await ctx.step('accepted', async () => {
      const n = ringingCaller();
      const cmds = n.act({ e: 'signal', signal: { action: 'accepted', callType: 'audio' } });
      if (!armsRing(cmds)) throw new Error('„angenommen“ der Gegenseite öffnet kein neues Klingelfenster');
      if (!cmds.some((c) => c.c === 'remoteAccepted')) throw new Error('„angenommen“ der Gegenseite kommt beim Anrufer nicht an');
      if (!cmds.some((c) => c.c === 'clear' && c.timer === 'resend')) throw new Error('nach „angenommen“ geht das Angebot weiter hinaus');
      if (!n.read().remoteAccepted) throw new Error('der Anrufer merkt sich das Annehmen nicht');
    });
    await ctx.step('timeout', async () => {
      const n = ringingCaller();
      const cmds = n.act({ e: 'timer', timer: 'ring' });
      if (!cmds.some((c) => c.c === 'send' && c.signal.action === 'hangup')) throw new Error('das abgelaufene Klingeln legt nicht auf');
      if (n.read().state !== 'idle') throw new Error(`nach dem Klingel-Ende steht der Anruf auf ${n.read().state}`);
    });
  },
});
