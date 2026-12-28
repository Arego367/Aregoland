import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { extractSlug } from '@/public-root';
import { fetchRootSite } from '@/app/lib/testmode/scenario-shared';

export default scenarioOf({
  id: 'connection.root-house',
  texts: {
    title: 'Haus auf aregoland.eu',
    steps: {
      root: 'Haus der Wurzel lesen',
      house: 'Haus-Seite trägt',
    },
  },
  // 3916: each of the two reads may take its three asks and the stall probe.
  timeoutMs: 60_000,
  async run(ctx) {
    const slug = await ctx.step('root', async () => {
      const res = await fetchRootSite('/public-root', { cache: 'no-store' }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { slug?: unknown };
      const s = typeof body.slug === 'string' ? extractSlug(body.slug) : null;
      if (!s) throw new Error(`no house on the root (slug ${JSON.stringify(body.slug ?? null)})`);
      return s;
    });
    await ctx.step('house', async () => {
      const res = await fetchRootSite(`/public-space/${encodeURIComponent(slug)}`, { cache: 'no-store' }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${slug}`);
      const body = (await res.json()) as { space?: unknown };
      if (!body.space) throw new Error(`no house behind ${slug}`);
    });
  },
});
