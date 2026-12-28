import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { checkDiscoverListed, checkDiscoverFounderKey, WHOAMI_BRAKE_WAIT_MS } from '@/app/lib/testmode/virtual-accounts';
import { VIRTUAL_SERVER, virtualWorld } from '@/app/lib/testmode/scenario-shared';

/**
 * 6.15 (6007): „Häuser entdecken" as another adult sees it — the standing test
 * house, kept listed by its founder's heartbeat, is found in the search; and
 * the read right before a join hands the founder's own key, so a request from
 * the search carries name and AL-ID (before 6007 it went out nameless and the
 * founder read „Unbekannt"). Server half only, as scenario accounts.
 */
export default scenarioOf({
  id: 'connection.house-discover',
  texts: {
    title: 'Häuser entdecken: finden und beitreten mit Namen',
    steps: {
      world: 'Szenario-Konten anmelden',
      listed: 'Anderer Erwachsener findet das Prüfhaus in der Haus-Suche',
      'founder-key': 'Vor dem Beitritt kommt der Schlüssel des Gründers mit',
    },
  },
  // 4397: plus one braked /whoami waited out (WHOAMI_BRAKE_WAIT_MS).
  timeoutMs: 60_000 + WHOAMI_BRAKE_WAIT_MS,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    try {
      await ctx.step('listed', () => checkDiscoverListed(VIRTUAL_SERVER, w));
      await ctx.step('founder-key', () => checkDiscoverFounderKey(VIRTUAL_SERVER, w));
    } finally {
      w.close();
    }
  },
});
