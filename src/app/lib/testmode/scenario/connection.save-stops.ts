import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7143 (cards 5.4, 5.5, 5.39, 0.1.64): a save that stops at a field shows that
 * field (save-stops-check.ts). The real appointment form and task page, scrolled
 * to their end: the missing date, the wrong „bis" of a series, the same in the
 * closed card „Weitere Angaben", and nothing after the person's own scrolling.
 * Made-up entries, nothing stored or sent.
 */
export default scenarioOf({
  id: 'connection.save-stops',
  texts: {
    title: 'Speichern zeigt das Feld, an dem es hält',
    steps: {
      missing: 'Datum und Uhrzeit fehlen: das Datum rollt in den sichtbaren Teil, auch beim zweiten Drücken',
      series: 'Falsches „bis“ der Wiederholung: es ist zu sehen',
      task: 'Aufgabe: „Weitere Angaben“ geht auf und zeigt das falsche „bis“',
      leave: 'Wer selbst weiterrollt, bleibt, wo er ist',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const { checkSaveStops } = await import('@/app/lib/testmode/save-stops-check');
    for (const step of ['missing', 'series', 'task', 'leave'] as const) {
      await ctx.step(step, () => checkSaveStops(step, ctx.signal));
    }
  },
});
