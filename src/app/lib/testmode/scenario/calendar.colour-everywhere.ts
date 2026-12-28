import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { DEFAULT_COLOR_ROW, colorOfToned, eventColorTint, toneAndColor } from '@/app/lib/event-colors';
import { spaceSurfacePaint } from '@/app/lib/space-text-color';
import { sanitizeSpaceLook } from '@/app/lib/space-look';
import { ACCENT_L, FREE_ACCENT_L, accentPaint, accentPatch } from '@/app/lib/theme';

/**
 * 4319 (card 0, 0.1.42 „Since 4319“): the free colour is the colour choice of
 * the whole app. A House surface on a free colour letters black or white by
 * contrast unless the House chose; a World tile keeps its nearest tone beside
 * the free colour; a time block tints 30 % of it; a free accent takes only its
 * hue on the safe lightness pair and keeps its nearest tone for older readers;
 * a House look passes a free accent only as #RRGGBB. Pure: nothing of the
 * person's is read or written (no theme is saved or applied).
 */
export default scenarioOf({
  id: 'calendar.colour-everywhere',
  texts: {
    title: 'Farbwahl überall',
    steps: {
      house: 'Haus-Fläche in freier Farbe mit lesbarer Schrift',
      world: 'Welt-Kachel behält den nächsten Ton',
      tint: 'Zeitblock-Tönung in freier Farbe',
      accent: 'Freie Akzentfarbe nimmt nur den Farbton',
      look: 'Haus-Look reicht nur #RRGGBB weiter',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('house', async () => {
      const light = spaceSurfacePaint('#FFF3B0', undefined);
      if (light.style?.backgroundColor !== '#FFF3B0' || !light.className.includes('text-black')) throw new Error(`a light House colour paints ${JSON.stringify(light)}`);
      const chosen = spaceSurfacePaint('#FFF3B0', 'light');
      if (!chosen.className.includes('text-white')) throw new Error('the lettering the House chose was overruled');
      const tone = spaceSurfacePaint('blue', undefined);
      if (tone.style || !tone.className.includes('bg-icon-blue-solid') || !tone.className.includes('text-white')) throw new Error(`a tone House paints ${JSON.stringify(tone)}`);
    });
    await ctx.step('world', async () => {
      const free = toneAndColor('#E8590C');
      if (free.color !== '#E8590C' || !DEFAULT_COLOR_ROW.includes(free.tone)) throw new Error(`a free tile colour stores ${JSON.stringify(free)}`);
      const tone = toneAndColor('teal');
      if (tone.color !== undefined || tone.tone !== 'teal') throw new Error(`a tone tile stores ${JSON.stringify(tone)}`);
      if (colorOfToned({ tone: 'teal', color: 'url(evil)' }) !== 'teal') throw new Error('a broken free tile colour was drawn');
    });
    await ctx.step('tint', async () => {
      const tint = eventColorTint('#E8590C');
      if (tint.style?.backgroundColor !== '#E8590C4D' || tint.style.borderColor !== '#E8590C' || tint.textClass !== 'text-fg') throw new Error(`a free tint paints ${JSON.stringify(tint)}`);
    });
    await ctx.step('accent', async () => {
      const patch = accentPatch('#E8590C');
      if (patch.accentColor !== '#E8590C' || !(DEFAULT_COLOR_ROW as readonly string[]).includes(patch.accent)) throw new Error(`a free accent stores ${JSON.stringify(patch)}`);
      if (accentPatch('pink').accentColor !== undefined) throw new Error('a tone accent kept a free colour');
      const paint = accentPaint({ accent: patch.accent, accentColor: '#E8590C' });
      if (paint.l !== FREE_ACCENT_L || paint.hue < 0 || paint.hue > 359) throw new Error(`a free accent paints ${JSON.stringify(paint)}`);
      if (FREE_ACCENT_L.light > Math.min(...Object.values(ACCENT_L).map((p) => p.light))) throw new Error('the free pair is not the safe end');
      const grey = accentPaint({ accent: 'blue', accentColor: '#8A8A8A' });
      if (grey.l !== ACCENT_L.blue) throw new Error('a grey accent did not fall back to its tone');
    });
    await ctx.step('look', async () => {
      const look = sanitizeSpaceLook({ accent: 'pink', background: 'neutral', accentColor: '#e8590c' });
      if (look?.accentColor !== '#E8590C') throw new Error(`a free House accent arrives as ${JSON.stringify(look)}`);
      const bad = sanitizeSpaceLook({ accent: 'pink', background: 'neutral', accentColor: 'url(evil)' });
      if (!bad || 'accentColor' in bad) throw new Error(`a broken House accent arrives as ${JSON.stringify(bad)}`);
    });
  },
});
