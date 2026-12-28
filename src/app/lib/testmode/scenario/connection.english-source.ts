import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadLocaleFromBundle } from '@/i18n/locale-loader';

/**
 * 6503 (card 0.30): English is the source language (rule 25) — every interface
 * text stands in English in en.json, and the build never has to put a German
 * text into the English bundle. The test app's English bundle names each key
 * it took from German at build (`testmode.filledFromSource`, gen-locales.ts);
 * `source`: that list is there and empty, else red with the first keys.
 * `plural`: a count text's English forms stand beside each other as in German
 * (a key with `_one` also has `_other`). Only read, nothing kept.
 */
export default scenarioOf({
  id: 'connection.english-source',
  timeoutMs: 10_000,
  async run(ctx) {
    const en = await loadLocaleFromBundle('en');
    await ctx.step('source', async () => {
      const filled = ((en.testmode ?? {}) as Record<string, unknown>).filledFromSource;
      if (!Array.isArray(filled)) throw new Error('the English bundle does not say what it took from German (no testmode.filledFromSource)');
      if (filled.length) {
        throw new Error(`English reads the German text for ${filled.length} key(s): ${filled.slice(0, 12).join(', ')}${filled.length > 12 ? ' …' : ''}`);
      }
    });
    await ctx.step('plural', async () => {
      const lonely: string[] = [];
      const walk = (node: Record<string, unknown>, path: string) => {
        for (const [key, value] of Object.entries(node)) {
          if (value && typeof value === 'object' && !Array.isArray(value)) {
            if (key !== 'testmode') walk(value as Record<string, unknown>, path ? `${path}.${key}` : key);
            continue;
          }
          const m = /^(.+)_one$/.exec(key);
          if (m && !(`${m[1]}_other` in node) && !(m[1] in node)) lonely.push(path ? `${path}.${key}` : key);
        }
      };
      walk(en as Record<string, unknown>, '');
      if (lonely.length) throw new Error(`English count text without its other form: ${lonely.slice(0, 12).join(', ')}`);
    });
  },
});
