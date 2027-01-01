import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7240 (card 2.3.13): the wishes for Aregoland on this device's own session
 * against the real server (public-wishes-check.ts). `write` — a listed word is
 * refused by the app and by the server, the wish is seen by its author alone;
 * `release` — then by everybody, and the author has news; `talk` — comment,
 * reply, sub-point, votes, our answer; `pick` — designs at the wish: seen by
 * nobody before they are shown, then picked beside the vote, changed, taken
 * back, over once one is built; `screen` — the real pages show it. The device plays Aras too: the
 * dev server lets a test role do so. On live nothing is written. What a run
 * made it deletes.
 */
export default scenarioOf({
  id: 'connection.public-wishes',
  texts: {
    title: 'Wünsche an Aregoland',
    steps: {
      write: 'Wunsch schreiben, verbotenes Wort',
      release: 'Freigabe und Nachricht',
      talk: 'Kommentar, Antwort, Unterpunkt, Stimmen',
      pick: 'Entwurf aussuchen',
      screen: 'Liste und Wunsch auf dem Bildschirm',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    const check = await import('@/app/lib/testmode/public-wishes-check');
    const why = await check.closedHere();
    if (why) {
      for (const step of ['write', 'release', 'talk', 'pick', 'screen'] as const) ctx.skip(step, why);
      return;
    }
    const run = check.publicWishesRun();
    try {
      await ctx.step('write', () => run.write());
      await ctx.step('release', () => run.release());
      await ctx.step('talk', () => run.talk());
      await ctx.step('pick', () => run.pick());
      await ctx.step('screen', () => run.screen(ctx.signal));
    } finally {
      await run.clear();
    }
  },
});
