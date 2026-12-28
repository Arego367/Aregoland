import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { ensureSealCert, getOwnSealCert } from '@/app/lib/device-seal-key';
import { SEAL_PATHS, sealAndOpen, sealTarget } from '@/app/lib/testmode/seal-key-open';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 2952ni (the 2952mc checks): a guardian's setting, a sealed join name and a
 * foreign owner's cloud file, each sealed to this device as its sender does and
 * opened with the app's opener — on a hardware or passkey device through the
 * seal key (seal-key-open.ts). A red step names the envelope that stayed shut.
 */
export default scenarioOf({
  id: 'connection.seal-key-open',
  texts: {
    title: 'Umschläge an dieses Gerät gehen auf',
    steps: {
      target: 'Siegel-Schlüssel wie ein Absender prüfen',
      guardian: 'Einstellung des Verwalters',
      join: 'Name in der Beitrittsanfrage',
      cloud: 'Datei eines fremden Eigentümers',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const target = await ctx.step('target', async () => sealTarget(identity, identity.privateKeyJwk ? null : (getOwnSealCert() ?? await ensureSealCert())));
    const nonce = newNonce();
    for (const path of SEAL_PATHS) await ctx.step(path, () => sealAndOpen(path, identity, target, nonce));
  },
});
