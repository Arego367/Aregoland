import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { housesNotMirrored, ownHouseTravels, scanOwnHouses } from '@/app/lib/own-house-mirror';

/**
 * 3505: every house on this device is offered to the own devices — the pot
 * `own_house` travels (device sync and Nest), and after a scan each house's
 * current state stands in it. The other half (a sibling takes it, a leave
 * clears the house there) needs a second device of this account; the test
 * world has none — card 6.140 P151–P154 runs it on two linked devices.
 */
export default scenarioOf({
  id: 'connection.house-mirror',
  texts: {
    title: 'Häuser auf allen eigenen Geräten',
    steps: {
      travels: 'Häuser reisen zu den eigenen Geräten',
      entries: 'Jedes Haus ist angeboten',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('travels', async () => {
      if (!ownHouseTravels()) throw new Error('die Häuser bleiben auf diesem Gerät (Topf own_house reist nicht)');
    });
    await ctx.step('entries', async () => {
      scanOwnHouses();
      const missing = housesNotMirrored();
      if (missing.length) throw new Error(`nicht an die eigenen Geräte angeboten: ${missing.join(', ')}`);
    });
  },
});
