import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7166 (card 0, 0.91): a file saved in an app says where it lies
 * (file-save-check.ts). A browser and an older app do not learn it.
 */
export default scenarioOf({
  id: 'connection.file-saved',
  texts: {
    title: 'Gespeicherte Dateien: Die App sagt, wo sie liegen',
    steps: {
      row: 'Eine Datei aus einem Chat: der Satz steht direkt unter ihrer Zeile',
      gallery: 'Eine Datei aus der Galerie der Wolke: der Satz steht unter der Reihe ihrer Kachel',
      several: 'Zwei Dateien zugleich: ein Satz für beide',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    const steps = ['row', 'gallery', 'several'] as const;
    const { shellTellsEnds } = await import('@/app/lib/testmode/recording-sign-check');
    if (!(await shellTellsEnds())) {
      for (const step of steps) ctx.skip(step, 'this app does not learn how a save ended');
      return;
    }
    const { checkFileSaved } = await import('@/app/lib/testmode/file-save-check');
    for (const step of steps) await ctx.step(step, () => checkFileSaved(step, ctx.signal));
  },
});
