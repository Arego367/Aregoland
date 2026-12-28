import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { signData, verifyAnyIdentitySignature } from '@/app/auth/crypto';
import { getSigningKey, requiresTouchToSign } from '@/app/auth/identity';
import { buildMyDeviceRosterMessage } from '@/app/lib/device-roster-share';
import { checkChildNotice, signChildNotice } from '@/app/lib/child-notice-signing';
import { getAccountPublicKeyJwk } from '@/app/lib/account-key';
import { ensureAccountKeyCert } from '@/app/lib/account-key-cert';
import { deviceCertHintCase } from '@/app/lib/device-cert-hint';

/**
 * 3712 (cards 4.36, 4.49, 2.5, 10.27, 6.100): an Android Keystore identity is
 * no touch account — it signs in the background without a prompt, so the
 * contact outbox resends, the device roster, a child's notice, the account key
 * certificate (house on all own devices, Nest hand-over) all carry their
 * signature. Run while the app is in front, so the phone is unlocked. Any
 * other key has nothing to check here.
 */
export default scenarioOf({
  id: 'connection.silent-keystore',
  texts: {
    title: 'Keystore unterschreibt ohne Fingerabdruck',
    steps: {
      'no-touch': 'Keystore zählt nicht als Fingerabdruck-Konto',
      sign: 'Still unterschreiben und prüfen',
      roster: 'Geräteliste unterschrieben',
      'child-notice': 'Kind-Hinweis unterschrieben',
      cert: 'Konto-Schlüssel im Hintergrund beglaubigt',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    if (!identity || identity.keyType !== 'android-keystore') return;
    await ctx.step('no-touch', async () => {
      if (requiresTouchToSign(identity)) throw new Error('der Keystore zählt als Fingerabdruck-Konto — Hintergrund-Unterschriften fallen aus');
    });
    await ctx.step('sign', async () => {
      const data = `testlauf keystore ${Date.now()}`;
      const sig = await signData(getSigningKey(identity), data);
      if (!(await verifyAnyIdentitySignature(identity.publicKeyJwk, sig, data))) throw new Error('die Unterschrift passt nicht zum Schlüssel');
    });
    await ctx.step('roster', async () => {
      const msg = await buildMyDeviceRosterMessage();
      // A single device shares no list — nothing to sign.
      if (msg && !msg.signature && !('accountSignature' in msg && msg.accountSignature)) {
        throw new Error('die Geräteliste geht ohne Unterschrift hinaus');
      }
    });
    await ctx.step('child-notice', async () => {
      const payload = { t: 'child_cloud_service_added', child_id: identity.deviceId, relay_id: `testlauf-${Date.now()}` };
      const signed = await signChildNotice(identity, payload);
      if (await checkChildNotice(identity.deviceId, signed, identity.publicKeyJwk) !== 'signed') {
        throw new Error('ein Kind-Hinweis bliebe ohne gültige Unterschrift');
      }
    });
    await ctx.step('cert', async () => {
      if (!getAccountPublicKeyJwk()) return;
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('der Konto-Schlüssel wird im Hintergrund nicht beglaubigt');
      if (deviceCertHintCase() !== 'none') throw new Error(`der Hinweis „Gerät bestätigen" steht noch (${deviceCertHintCase()})`);
    });
  },
});
