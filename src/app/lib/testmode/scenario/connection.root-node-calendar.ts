import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { fetchRootSite, fetchUntilAnswered } from '@/app/lib/testmode/scenario-shared';

/**
 * 3791 (card 6.54): subscribing to a house's calendar — the subscriber's half.
 * The founder copies `<page address>/calendar.ics` from „Kalender-Abo"; a
 * calendar app fetches it from the house's NODE, never from us. Read on the
 * root house „Aregoland", whose page comes from its node on the server Haus: the address
 * must answer from the node — the calendar itself (BEGIN:VCALENDAR), or, while
 * its „Termine" block is off, the node's own `not_found`. And our server's old
 * address is gone — 404 since 3791q (410 before it, while a server of the
 * first step still runs): nothing of a house's calendar lies with us any more.
 */
export default scenarioOf({
  id: 'connection.root-node-calendar',
  // 3954: two reads (the node's calendar, our old address), each may take
  // its three asks and the stall probe (3916) — at 30 s a stall in „node"
  // left nothing for „old-gone", and the bare fetch there could hang the run.
  timeoutMs: 60_000,
  async run(ctx) {
    await ctx.step('node', async () => {
      const res = await fetchRootSite('/calendar.ics', { cache: 'no-store' }, ctx.signal);
      if (res.status === 200) {
        const text = await res.text();
        if (!text.startsWith('BEGIN:VCALENDAR')) throw new Error(`HTTP 200 but no calendar (${JSON.stringify(text.slice(0, 40))})`);
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      if (res.status !== 404 || body?.error !== 'not_found') throw new Error(`HTTP ${res.status} ${JSON.stringify(body)} — not the node's calendar`);
    });
    await ctx.step('old-gone', async () => {
      const res = await fetchUntilAnswered(apiUrl(`/spaces/aregoland/calendar.ics?token=${'0'.repeat(32)}`), '/spaces/aregoland/calendar.ics', { cache: 'no-store' }, ctx.signal);
      if (res.status !== 404 && res.status !== 410) throw new Error(`HTTP ${res.status} — our old calendar address still answers`);
    });
  },
});
