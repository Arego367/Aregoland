import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 6930 (card 2 2.5.20): what this device learned about other people — key,
 * seal certificate, name — does not stay for good (learned-keys-check.ts).
 * `gone` — learned 31 days ago and named nowhere: away; `fresh` — 29 days ago:
 * still there; `named` — 31 days ago but with an open contact request: stays,
 * and goes 30 days after the request is answered. Made-up people, nothing is
 * sent, what lay there before lies there again.
 */
export default scenarioOf({
  id: 'connection.learned-keys',
  texts: {
    title: 'Gelernte Schlüssel – gehen nach 30 Tagen',
    steps: {
      gone: 'Der Schlüssel eines Fremden ist nach 31 Tagen weg',
      fresh: 'Nach 29 Tagen ist er noch da',
      named: 'Bei einer offenen Anfrage bleibt er',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    const { learnedKeysTidied } = await import('@/app/lib/testmode/learned-keys-check');
    const got = learnedKeysTidied();
    await ctx.step('gone', async () => { if (!got.gone) throw new Error('nach 31 Tagen ohne Bezug ist der gelernte Schlüssel noch da'); });
    await ctx.step('fresh', async () => { if (!got.fresh) throw new Error('nach 29 Tagen ist der gelernte Schlüssel schon weg'); });
    await ctx.step('named', async () => {
      if (!got.asked) throw new Error('der Schlüssel einer offenen Anfrage ist weg');
      if (!got.again) throw new Error('nach der Antwort bleibt der Schlüssel nicht genau 30 Tage');
    });
  },
});
