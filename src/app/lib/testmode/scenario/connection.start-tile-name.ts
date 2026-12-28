import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6939 (card 3.3): with the text 1.7 times as large at 339 px a start tile's
 * name gets smaller until it is whole (start-tile-name-check.ts). `two` and
 * `three` columns: no word split, off the tile's edges. `own`: a 24-letter own
 * name is split, all of it inside the tile. Drawn off-screen, nothing stored
 * or sent.
 */
export default scenarioOf({
  id: 'connection.start-tile-name',
  texts: {
    title: 'Namen der Startkacheln bei größter Schrift ganz lesen',
    steps: {
      two: 'Zwei Spalten: jeder Name ist ganz',
      three: 'Drei Spalten: jeder Name ist ganz',
      own: 'Ein sehr langer eigener Name steht ganz in der Kachel',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { checkStartTileName } = await import('@/app/lib/testmode/start-tile-name-check');
    for (const step of ['two', 'three', 'own'] as const) {
      await ctx.step(step, () => checkStartTileName(step, ctx.signal));
    }
  },
});
