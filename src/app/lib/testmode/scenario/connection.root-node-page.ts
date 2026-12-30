import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { extractSlug } from '@/public-root';
import { verifyNodeProof, type PageData } from '@/app/lib/page-report';
import { fetchRootSite } from '@/app/lib/testmode/scenario-shared';

/**
 * 3400 (cards 6.73, 0.1.104): the root house comes from its node on the server Haus —
 * nginx passes its data and its report door there (3400br). The page data must
 * carry the node's signature and it must hold (`verifyNodeProof`, the check a
 * kept report and the check page make), and `POST /report` must reach the
 * node: a body that is no JSON gets the node's own `bad_body`, so nothing is
 * stored and nobody is told. Read from the live root like root-house.
 */
export default scenarioOf({
  id: 'connection.root-node-page',
  texts: {
    title: 'Haus auf aregoland.eu vom Knoten',
    steps: {
      page: 'Haus-Seite holen',
      proof: 'Unterschrift des Knotens stimmt',
      report: 'Melden erreicht den Knoten',
    },
  },
  // 3953: three reads of the live root (two in „page", one in „report"),
  // each may take its three asks and the stall probe (3916) — at 30 s the
  // scenario's own timeout cut a stall off before the read could name it.
  timeoutMs: 90_000,
  async run(ctx) {
    const data = await ctx.step('page', async () => {
      const root = await fetchRootSite('/public-root', { cache: 'no-store' }, ctx.signal);
      if (!root.ok) throw new Error(`/public-root HTTP ${root.status}`);
      const named = (await root.json()) as { slug?: unknown };
      const slug = typeof named.slug === 'string' ? extractSlug(named.slug) : null;
      if (!slug) throw new Error(`no house on the root (slug ${JSON.stringify(named.slug ?? null)})`);
      const res = await fetchRootSite(`/public-space/${encodeURIComponent(slug)}`, { cache: 'no-store' }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${slug}`);
      return (await res.json()) as PageData;
    });
    await ctx.step('proof', async () => {
      const ok = await verifyNodeProof(data);
      if (ok === null) throw new Error('the page carries no node signature — not served by its node');
      if (!ok) throw new Error(`the signature of ${data.node_proof?.node_id ?? '?'} does not hold`);
    });
    await ctx.step('report', async () => {
      const res = await fetchRootSite('/report', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'testlauf',
      }, ctx.signal);
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      if (res.status !== 400 || body?.error !== 'bad_body') throw new Error(`HTTP ${res.status} ${JSON.stringify(body)} — not the node's report door`);
    });
  },
});
