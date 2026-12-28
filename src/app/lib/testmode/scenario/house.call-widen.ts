import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import i18n from '@/i18n/i18n';
import { pollFor, standingTesthaus, HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 6765 (card 6.25): a house call goes on unchanged when its window becomes
 * wide. With a channel open, widening adds the channel's column; the call's
 * window sat in the house's column, was mounted anew, started its duration at
 * 00:00 and showed a muted microphone as on. The founder's device holds a real
 * house call in the Testhaus, on the house screen, with its global channel open:
 *  - `free`: the microphone is free and the app in front;
 *  - `call`: joined as the call button does it, the duration runs;
 *  - `narrow`: the starting point at 420 px;
 *  - `wide`: at 860 px house and channel stand side by side, and the call's
 *    view is the same one — duration higher, microphone button unchanged;
 *  - `back`: the same once more at 420 px;
 *  - `leave`: hung up.
 * A page cannot resize its window, so the width is played: `innerWidth`, the
 * root's width and a `resize` event, all put back at the end.
 */
const WIDEN_NARROW_PX = 420;

const WIDEN_WIDE_PX = 860;

const WIDEN_CALL_WAIT_MS = 45_000;

export default scenarioOf({
  id: 'house.call-widen',
  texts: {
    title: 'Haus-Anruf läuft weiter, wenn das Fenster breit wird',
    steps: {
      free: 'Das Mikrofon ist frei',
      call: 'Der Haus-Anruf läuft auf dem Haus-Bildschirm',
      narrow: 'Schmales Fenster: Dauer und Mikrofon-Knopf gelesen',
      wide: 'Breites Fenster: Dauer zählt weiter, Mikrofon-Knopf bleibt',
      back: 'Wieder schmal: Dauer zählt weiter, Mikrofon-Knopf bleibt',
      leave: 'Nach dem Auflegen ist der Anruf vorbei',
    },
  },
  timeoutMs: 480_000,
  async run(ctx) {
    const steps = ['free', 'call', 'narrow', 'wide', 'back', 'leave'];
    if (ctx.role !== TESTHAUS_FOUNDER_ROLE) {
      for (const step of steps) ctx.skip(step, `the Testhaus' founder ${TESTHAUS_FOUNDER_ROLE} holds this call`);
      return;
    }
    const { identity, calls, houseCall } = getTestBridge();
    const sp = standingTesthaus(identity.deviceId);
    if (!sp) {
      for (const step of steps) ctx.skip(step, 'no Testhaus on this device yet — house.testhaus founds it');
      return;
    }
    const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const clock = () => document.querySelector<HTMLElement>('[data-call-duration]');
    const seconds = () => Number(clock()?.dataset.callDuration ?? NaN);
    const micLabel = () => {
      const labels = [i18n.t('call.micOn'), i18n.t('call.micOff')];
      return [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? '').find((l) => labels.includes(l)) ?? null;
    };
    const columns = () => [...document.querySelectorAll<HTMLElement>('[data-column]')].map((el) => el.dataset.column).join(',');
    const root = document.getElementById('root');
    const widthBefore = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    const styleBefore = root?.style.width ?? '';
    const setWidth = (px: number) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => px });
      if (root) root.style.width = `${px}px`;
      window.dispatchEvent(new Event('resize'));
    };
    const putWidthBack = () => {
      if (widthBefore) Object.defineProperty(window, 'innerWidth', widthBefore);
      else delete (window as { innerWidth?: number }).innerWidth;
      if (root) root.style.width = styleBefore;
      window.dispatchEvent(new Event('resize'));
    };
    let seen: { el: HTMLElement; s: number; mic: string } | null = null;
    /** The call's view is the one of the last look, and it went on counting. */
    const sameCall = (want: string) => {
      if (columns() !== want) throw new Error(`die Spalten sind „${columns()}“ statt „${want}“ — die Fensterbreite kam nicht an`);
      const el = clock();
      const mic = micLabel();
      if (!seen || !el || mic === null) throw new Error('das Anruf-Fenster ist weg');
      if (!(seconds() > seen.s)) throw new Error(`die Dauer steht auf ${seconds()} s, vorher ${seen.s} s`);
      if (mic !== seen.mic) throw new Error(`der Mikrofon-Knopf sagt „${mic}“, vorher „${seen.mic}“`);
      if (el !== seen.el) throw new Error('das Anruf-Fenster wurde neu aufgebaut');
      seen = { el, s: seconds(), mic };
    };
    try {
      await ctx.step('free', async () => {
        const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
        while (servingPartnerCall() || calls.inCall() || houseCall?.now()?.state === 'active' || pageHidden()) {
          if (Date.now() >= giveUp || ctx.signal.aborted) {
            throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein anderer Anruf läuft'})`);
          }
          await pause(2000);
        }
        setOwnCall('calling', null);
      });
      await ctx.step('call', async () => {
        if (!houseCall) throw new Error('diese App bietet den Haus-Anruf des Haus-Bildschirms nicht an');
        const channel = sp.channels.find((c) => c.isGlobal) ?? sp.channels[0];
        if (!channel) throw new Error('das Testhaus hat keinen Kanal');
        houseCall.open(sp.id, channel.id);
        const up = await pollFor(async () => {
          const now = houseCall.now();
          return now?.spaceId === sp.id && now.state === 'active' && seconds() >= 5;
        }, WIDEN_CALL_WAIT_MS, ctx.signal);
        const now = houseCall.now();
        if (!up) throw new Error(`der Haus-Anruf kam nicht zustande (${now ? `Zustand ${now.state}${now.error ? `: ${now.error}` : ''}` : 'kein Anruf'}, Dauer ${seconds()}, ${WIDEN_CALL_WAIT_MS / 1000} s gewartet)`);
      });
      await ctx.step('narrow', async () => {
        setWidth(WIDEN_NARROW_PX);
        await pause(1000);
        if (columns() !== 'detail') throw new Error(`die Spalten sind „${columns()}“ statt „detail“ — die Fensterbreite kam nicht an`);
        const el = clock();
        const mic = micLabel();
        if (!el || mic === null) throw new Error('Dauer oder Mikrofon-Knopf fehlt im Anruf-Fenster');
        seen = { el, s: seconds(), mic };
      });
      await ctx.step('wide', async () => {
        setWidth(WIDEN_WIDE_PX);
        await pause(1500);
        sameCall('detail,channel');
      });
      await ctx.step('back', async () => {
        setWidth(WIDEN_NARROW_PX);
        await pause(1500);
        sameCall('detail');
      });
      await ctx.step('leave', async () => {
        houseCall!.leave();
        const over = await pollFor(async () => (houseCall!.now()?.state ?? 'idle') === 'idle' && !clock(), 10_000, ctx.signal);
        if (!over) throw new Error(`nach dem Auflegen steht der Anruf auf „${houseCall!.now()?.state ?? 'idle'}“`);
      });
    } finally {
      putWidthBack();
      if (houseCall?.now()?.spaceId === sp.id) houseCall.leave();
      setOwnCall(null);
    }
  },
});
