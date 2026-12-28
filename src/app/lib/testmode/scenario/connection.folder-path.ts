import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6879 (card 0.1.40, 10.5): the folder path on a phone's width
 * (folder-path-check.ts). `names`: a short parent beside a long current folder
 * stays whole, only long names are cut, nothing runs past the edge. Drawn
 * off-screen, nothing stored or sent.
 */
export default scenarioOf({
  id: 'connection.folder-path',
  texts: {
    title: 'Ordner-Pfad ist auf dem Handy lesbar',
    steps: { names: 'Kurze Ordnernamen bleiben neben langen ganz' },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { checkFolderPath } = await import('@/app/lib/testmode/folder-path-check');
    await ctx.step('names', async () => checkFolderPath(ctx.signal));
  },
});
