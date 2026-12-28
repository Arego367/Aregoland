import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { DEFAULT_COLOR_ROW, readyColors, eventColorPaint, inkFor, shortColorName, toEventColor } from '@/app/lib/event-colors';
import i18n from '@/i18n/i18n';

/**
 * 4115 (card 5, 5.4/5.27; 0.1.42 „Free colour for appointments“): the colour
 * of an appointment is not limited to the eight tones. The eight tones stay
 * tone names and are the „Kräftig“ ready colours; a hex colour keeps its value;
 * a free colour is named after the nearest ready one; the lettering on it is
 * black or white by contrast. Pure: the person's own colour row is neither
 * read nor written.
 */
export default scenarioOf({
  id: 'calendar.free-colour',
  timeoutMs: 10_000,
  async run(ctx) {
    const t = (key: string, opts?: Record<string, unknown>) => String(i18n.t(key, opts));
    await ctx.step('ready', async () => {
      if (readyColors().length !== 41) throw new Error(`${readyColors().length} ready colours`);
      const strong = readyColors().filter((c) => c.shade === 'strong').map((c) => c.value);
      const missing = DEFAULT_COLOR_ROW.filter((tone) => !strong.includes(tone));
      if (missing.length) throw new Error(`tones not among the ready colours: ${missing.join()}`);
      if (toEventColor('#d55c13') !== '#D55C13' || toEventColor('blue') !== 'blue') throw new Error('a stored colour changed on reading');
    });
    await ctx.step('names', async () => {
      const near = shortColorName('#FCA0A8', t);
      if (!near.startsWith('≈ ') || near.includes('calendar.')) throw new Error(`a free colour is named ${near}`);
      const ready = shortColorName('#FCA0A7', t);
      if (ready.startsWith('≈') || ready.includes('calendar.')) throw new Error(`a ready colour is named ${ready}`);
    });
    await ctx.step('ink', async () => {
      if (inkFor('#FCA0A7') !== '#000000' || inkFor('#17559B') !== '#FFFFFF') throw new Error('the lettering ignores the contrast');
    });
    await ctx.step('paint', async () => {
      const free = eventColorPaint('#FCA0A7');
      if (free.style?.backgroundColor !== '#FCA0A7' || free.style.color !== '#000000') throw new Error(`a free colour paints ${JSON.stringify(free)}`);
      const tone = eventColorPaint('blue');
      if (tone.style || !tone.className.includes('bg-icon-blue-solid')) throw new Error(`a tone paints ${JSON.stringify(tone)}`);
    });
  },
});
