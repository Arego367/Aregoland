import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';

/**
 * 3304: the EUDI round trip against the federal sandbox runs on dev (card
 * 2.4.13c). The test world is dev, so its server must say the lever is on and
 * ready (its key still fits the access certificate), and must make the
 * registrar's request with its verifier key — that is what can
 * break without anyone holding a wallet. The round trip itself needs the
 * sandbox wallet and stays a human point (2 Account card, P107).
 */
export default scenarioOf({
  id: 'connection.eudi-sandbox',
  texts: {
    title: 'EU-Wallet-Testumgebung',
    steps: {
      info: 'Schalter und Zertifikat am Testserver prüfen',
      csr: 'Zertifikats-Antrag erzeugen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('info', async () => {
      const res = await fetch(apiUrl('/eudi/sandbox/info'), { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { enabled?: unknown; ready?: unknown };
      if (body.enabled !== true) throw new Error('the sandbox lever is off on the test server');
      // 3304j: the access certificate is in the code; ready false now means the
      // test server's verifier key is no longer the one it was issued for.
      if (body.ready !== true) throw new Error('the access certificate does not fit the test server\'s key');
    });
    await ctx.step('csr', async () => {
      const res = await fetch(apiUrl('/eudi/sandbox/csr'), { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text.startsWith('-----BEGIN CERTIFICATE REQUEST-----')) throw new Error('no certificate request in the answer');
    });
  },
});
