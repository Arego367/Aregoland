import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { loadAlId } from '@/app/auth/identity';
import { ownAccountKnown } from '@/app/lib/testmode/scenario-shared';

/**
 * 5766e (card 2.1.1): one's own AL-ID. The owner-proven `/whoami`
 * (`askAccountTruth` via `ownAccountKnown`, the ask the login makes after `auth_ok`) names a
 * person AL-ID (`AL-…`, never a house's `AL-H-…`, never the device ID); the
 * device mirrors exactly it (`loadAlId`, what profile and QR show); the same
 * address asked without proof answers the bare existence and no AL-ID — the
 * „device ID → AL-ID" lookup stays closed to strangers. Read only, nothing is
 * written.
 */
export default scenarioOf({
  id: 'connection.al-id',
  texts: {
    title: 'Eigene AL-ID',
    steps: {
      proven: 'Der Server nennt mit Nachweis die eigene AL-ID',
      mirror: 'Das Gerät zeigt genau diese AL-ID',
      bare: 'Ohne Nachweis gibt der Server keine AL-ID heraus',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const truth = await ctx.step('proven', async () => {
      // 6026: through ownAccountKnown — a dropped line after a reload is asked again (3569)
      const t = await ownAccountKnown(identity);
      const id = t.alId ?? '';
      if (!id) throw new Error('der nachgewiesene /whoami nennt keine AL-ID');
      if (!id.startsWith('AL-') || id.startsWith('AL-H-')) throw new Error(`die AL-ID „${id}" hat nicht die Form einer Person (AL-…)`);
      if (id === identity.deviceId) throw new Error('als AL-ID steht die Geräte-ID');
      return id;
    });
    await ctx.step('mirror', async () => {
      const local = loadAlId();
      if (local !== truth) throw new Error(`das Gerät zeigt ${local ? `„${local}"` : 'keine AL-ID'} statt „${truth}"`);
    });
    await ctx.step('bare', async () => {
      const r = await fetch(`/whoami/${encodeURIComponent(identity.deviceId)}`);
      if (r.status !== 200) throw new Error(`die Frage ohne Nachweis antwortet ${r.status} statt 200`);
      const body = await r.json() as Record<string, unknown>;
      if ('al_id' in body) throw new Error('ohne Nachweis gibt der Server die AL-ID heraus');
      if ('fsk_stufe' in body) throw new Error('ohne Nachweis gibt der Server die Altersstufe heraus');
    });
  },
});
