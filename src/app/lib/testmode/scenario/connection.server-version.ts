import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { fetchUntilAnswered } from '@/app/lib/testmode/scenario-shared';

/**
 * 3926: a network drop („Failed to fetch") is asked again, as the directory
 * read is (3919) — the kind phone lost one ask on 26.10 and was green on the
 * next loop; a second and third miss name themselves with the stall probe.
 */
export default scenarioOf({
  id: 'connection.server-version',
  texts: {
    title: 'Testserver erreichen',
    steps: {
      request: 'Testserver fragen',
      answer: 'Antwort prüfen',
    },
  },
  // 3926: three asks of ROOT_SITE_ASK_MS, the pauses and the stall probe.
  timeoutMs: 40_000,
  async run(ctx) {
    const res = await ctx.step('request', () =>
      fetchUntilAnswered(apiUrl('/version'), '/version', { cache: 'no-store' }, ctx.signal),
    );
    await ctx.step('answer', async () => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { buildCommit?: unknown };
      if (typeof body.buildCommit !== 'string' || !body.buildCommit) throw new Error('no buildCommit in the answer');
    });
  },
});
