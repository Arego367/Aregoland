import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { useActiveSpeaker } from '@/app/hooks/use-active-speaker';
import { NOBODY_SPEAKS, SPEAKER_HOLD_MS, SPEAKER_LOOK_MS, audioEnergyOf, loudnessBetween, nextSpeaker } from '@/app/lib/call-speaker';

/**
 * 6743: the speaking mark of the house and group call goes to who is heard.
 * `energy` — the loudness out of a receiver's reports: sound counts, a muted
 * microphone's silence and a line without new sound are 0; `silent` — with
 * everybody muted nobody is marked; `talking` — the mark goes to the one
 * talking, stays over a short pause, moves to the next and goes out;
 * `drawn` — the same through the hook the call screen uses. No microphone,
 * no call, nothing stored or sent.
 */
function SpeakerProbe6743({ read }: { read: () => Promise<ReadonlyMap<string, number>> }): ReactElement {
  const { speakingId, lastId } = useActiveSpeaker(true, read);
  return createElement('div', { 'data-probe-6743': speakingId ?? 'nobody', 'data-last': lastId ?? 'nobody' });
}

export default scenarioOf({
  id: 'calls.speaking-mark',
  timeoutMs: 30_000,
  async run(ctx) {
    const heard = (a: number, b: number) => new Map([['A', a], ['B', b]]);
    await ctx.step('energy', async () => {
      const report = (energy: number, duration: number) => audioEnergyOf([
        { type: 'codec' },
        { type: 'inbound-rtp', kind: 'video' },
        { type: 'inbound-rtp', kind: 'audio', totalAudioEnergy: energy, totalSamplesDuration: duration },
      ])!;
      const near = (name: string, got: number, want: number) => {
        if (Math.abs(got - want) > 0.0001) throw new Error(`${name}: ${got} instead of ${want}`);
      };
      near('first look', loudnessBetween(undefined, report(5, 10)), 0);
      near('talking', loudnessBetween(report(5, 10), report(5.01, 11)), 0.1);
      near('muted', loudnessBetween(report(5, 10), report(5, 11)), 0);
      near('no new sound', loudnessBetween(report(5, 10), report(5, 10)), 0);
      if (audioEnergyOf([{ type: 'inbound-rtp', kind: 'audio' }]) !== null) throw new Error('a report without energy was read as sound');
    });
    await ctx.step('silent', async () => {
      let mark = NOBODY_SPEAKS;
      for (let at = 1_000; at < 6_000; at += SPEAKER_LOOK_MS) {
        mark = nextSpeaker(mark, heard(0, 0), at);
        if (mark.speakingId) throw new Error(`${mark.speakingId} is marked though everybody is muted`);
      }
    });
    await ctx.step('talking', async () => {
      const want = (name: string, got: string | null, id: string | null) => {
        if (got !== id) throw new Error(`${name}: ${got ?? 'nobody'} instead of ${id ?? 'nobody'}`);
      };
      let mark = nextSpeaker(NOBODY_SPEAKS, heard(0, 0.1), 1_000);
      want('B talks', mark.speakingId, 'B');
      mark = nextSpeaker(mark, heard(0.02, 0), 1_300);
      want('B pauses, A rustles', mark.speakingId, 'B');
      mark = nextSpeaker(mark, heard(0.1, 0), 2_000);
      want('A talks', mark.speakingId, 'A');
      mark = nextSpeaker(mark, heard(0.1, 0.11), 2_300);
      want('both talk alike', mark.speakingId, 'A');
      mark = nextSpeaker(mark, heard(0, 0), 2_300 + SPEAKER_HOLD_MS);
      want('both silent', mark.speakingId, null);
      want('who talked last', mark.lastId, 'A');
      mark = nextSpeaker(nextSpeaker(NOBODY_SPEAKS, heard(0, 0.1), 1_000), new Map([['A', 0]]), 1_100);
      want('B left', mark.speakingId, null);
    });
    await ctx.step('drawn', async () => {
      let levels = heard(0, 0);
      const { host, root, done } = probeRoot(ctx.signal);
      try {
        flushSync(() => root.render(createElement(SpeakerProbe6743, { read: async () => levels })));
        const shows = () => host.querySelector('[data-probe-6743]')?.getAttribute('data-probe-6743');
        const until = async (name: string, id: string) => {
          const end = Date.now() + 5_000;
          while (shows() !== id) {
            if (Date.now() > end) throw new Error(`${name}: ${shows() ?? 'nothing drawn'} instead of ${id}`);
            await new Promise<void>((r) => setTimeout(r, 50));
          }
        };
        await new Promise<void>((r) => setTimeout(r, SPEAKER_LOOK_MS * 3));
        if (shows() !== 'nobody') throw new Error(`everybody muted, but ${shows()} is marked`);
        levels = heard(0, 0.1);
        await until('B talks', 'B');
        levels = heard(0.1, 0);
        await until('A talks', 'A');
        levels = heard(0, 0);
        await until('both silent', 'nobody');
      } finally {
        done();
      }
    });
  },
});
