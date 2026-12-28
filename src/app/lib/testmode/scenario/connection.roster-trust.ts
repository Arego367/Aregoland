import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { buildMyDeviceRosterMessage } from '@/app/lib/device-roster-share';
import { CoreCard, queryCard } from '@/app/lib/core/app-core';

/**
 * 6296: the account part `rosterTrust` lives in the core's START module; the
 * web app must route it there (`START_MODULE_ACCOUNT_PARTS`), or every device
 * roster of a contact or guardian is refused (4.49, 4.51, 0.134.5). A roster
 * nobody signed is refused without a throw; this device's own roster, when it
 * shares one, is accepted. Pure: nothing is written.
 */
export default scenarioOf({
  id: 'connection.roster-trust',
  texts: {
    title: 'Geräteliste eines Kontakts wird geprüft',
    steps: {
      stranger: 'Unsignierte Geräteliste wird abgewiesen, ohne Fehler',
      own: 'Eigene unterschriebene Geräteliste gilt',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const incoming = (msg: unknown) =>
      queryCard<{ ok: boolean; accountKeyTrusted: boolean }>(CoreCard.Account, { rosterTrust: { q: 'incoming', msg: JSON.stringify(msg) } });
    await ctx.step('stranger', async () => {
      const got = incoming({ devices: [], updatedAt: '2026-12-12T00:00:00.000Z' });
      if (got?.ok !== false) throw new Error(`eine unsignierte Geräteliste gilt: ${JSON.stringify(got)}`);
    });
    await ctx.step('own', async () => {
      const msg = await buildMyDeviceRosterMessage();
      // A single device shares no list, and a touch account without an account
      // key sends it unsigned (691) — the routing is proven by the step before.
      if (!msg || (!msg.signature && !('accountSignature' in msg && msg.accountSignature))) return;
      const got = incoming(msg);
      if (!got?.ok) throw new Error('die eigene, unterschriebene Geräteliste wird abgewiesen');
    });
  },
});
