import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { appLocale } from '@/app/lib/clock-format';
import { formatBytes, formatStorage } from '@/app/lib/storage-limit';
import { decimalSeparator } from '@/app/lib/number-field-format';

const KB = 1024;
const MB = KB * 1024;

function same(what: string, got: string, want: string): void {
  if (got !== want) throw new Error(`${what} reads „${got}", not „${want}"`);
}

/**
 * 7348 (Vision, rule 188): sizes stand in the app language. The one formatter
 * (`storage-limit.ts`) in German and English, then both of its kinds in the
 * language this device shows right now. Pure: nothing is read or written.
 */
export default scenarioOf({
  id: 'connection.size-text',
  texts: {
    title: 'Dateigrößen stehen in der Sprache der App',
    steps: {
      german: 'Auf Deutsch mit Komma: 1,5 MB',
      english: 'Auf Englisch mit Punkt: 1.5 MB',
      app: 'In der eingestellten Sprache: Dateien und Speicherplatz',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('german', async () => {
      same('1.5 MB', formatBytes(1.5 * MB, 'de'), '1,5 MB');
      same('2 KB', formatBytes(2 * KB, 'de'), '2 KB');
      same('1023 B', formatBytes(1023, 'de'), '1023 B');
      same('1023 MB', formatBytes(1023 * MB, 'de'), '1023 MB');
      same('nothing', formatBytes(0, 'de'), '0 B');
    });
    await ctx.step('english', async () => {
      same('1.5 MB', formatBytes(1.5 * MB, 'en'), '1.5 MB');
      same('1.2 GB', formatBytes(1.2 * MB * KB, 'en'), '1.2 GB');
    });
    await ctx.step('app', async () => {
      const locale = appLocale();
      const mark = decimalSeparator(locale);
      for (const [what, text] of [['a file', formatBytes(1.5 * MB)], ['a storage', formatStorage(1.5e12)]] as const) {
        if (!text.includes(mark)) throw new Error(`${what} reads „${text}" in ${locale}, without its „${mark}"`);
      }
      same('a file', formatBytes(1.5 * MB), formatBytes(1.5 * MB, locale));
    });
  },
});
