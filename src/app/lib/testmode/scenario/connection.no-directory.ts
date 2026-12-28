import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { fetchUntilAnswered } from '@/app/lib/testmode/scenario-shared';

/**
 * 2952mz (card 2.4.6): there is no public people directory — the server
 * answers `/directory` with 404, for a search as for the bare address.
 * 3919: a hung ask is asked again, as the privacy page is (3917) — the
 * iPhone's line stood still for one ask on 26.10 and was green on the next loop.
 */
export default scenarioOf({
  id: 'connection.no-directory',
  texts: {
    title: 'Kein öffentliches Personenverzeichnis',
    steps: {
      bare: 'Verzeichnis-Adresse ist zu',
      search: 'Suche ist zu',
    },
  },
  // 3919: two reads, each up to three asks, the pauses and the stall probe.
  timeoutMs: 60_000,
  async run(ctx) {
    for (const [step, path] of [['bare', '/directory'], ['search', '/directory/search?q=a']] as const) {
      await ctx.step(step, async () => {
        const res = await fetchUntilAnswered(apiUrl(path), path.split('?')[0], { cache: 'no-store' }, ctx.signal);
        if (res.status !== 404) throw new Error(`${path} antwortet HTTP ${res.status} statt 404`);
      });
    }
  },
});
