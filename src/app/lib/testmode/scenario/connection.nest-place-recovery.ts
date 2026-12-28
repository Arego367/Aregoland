import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';

/**
 * 5671 (card 10 10.78, 10.22): the account recovery found per place. `state`:
 * on a Nest entered here and reachable now that holds this account's rescue,
 * its state door (account bearer) names the mark. `fetch`: with ONLY that mark
 * as the bearer and no `X-Nest-Place` — as a device that lost everything asks
 * (Nest 1.49 looks across all places) — the sealed vault comes back. `foreign`:
 * a mark no place holds is refused (401). No Nest, none reachable or no rescue
 * held there: only what could run.
 */
export default scenarioOf({
  id: 'connection.nest-place-recovery',
  texts: {
    title: 'Konto-Rettung im Nest nur mit der Marke finden',
    steps: {
      state: 'Nest nennt die Marke der hinterlegten Rettung',
      fetch: 'Rettung kommt allein mit der Marke, ohne Platz-Angabe',
      foreign: 'Fremde Marke wird abgewiesen',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const transport = getNestByteTransport();
    const endpoints = transport.getEndpoints();
    let held: { base: string; recoveryId: string } | null = null;
    await ctx.step('state', async () => {
      for (const ep of endpoints) {
        const s = await transport.fetchRecoveryState(ep.url);
        if (!s || !s.hasVault) continue; // not reachable now, or no rescue held there
        if (!s.recoveryId || !/^[A-Za-z0-9_-]{22,86}$/.test(s.recoveryId)) throw new Error(`das Nest nennt eine Rettung ohne gültige Marke (${ep.url})`);
        held = { base: ep.url.replace(/\/+$/, ''), recoveryId: s.recoveryId };
        return;
      }
    });
    if (!held) return;
    const { base, recoveryId } = held;
    const ask = (mark: string) => fetch(`${base}/nest/recovery`, {
      headers: { Authorization: `Bearer ${mark}` },
      signal: AbortSignal.timeout(15_000),
    });
    await ctx.step('fetch', async () => {
      const res = await ask(recoveryId);
      if (res.status !== 200) throw new Error(`das Nest gibt die Rettung zur eigenen Marke nicht heraus (${res.status})`);
      const body = await res.json().catch(() => null) as { sealed?: unknown } | null;
      if (typeof body?.sealed !== 'string' || !/^[A-Za-z0-9+/=]{40,}$/.test(body.sealed)) throw new Error('die Antwort trägt keinen versiegelten Tresor');
    });
    await ctx.step('foreign', async () => {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const mark = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const res = await ask(mark);
      if (res.status !== 401) throw new Error(`eine fremde Marke bekommt ${res.status} statt 401`);
    });
  },
});
