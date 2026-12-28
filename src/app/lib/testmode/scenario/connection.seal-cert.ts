import { decryptFromSender, encryptForRecipient } from '@/app/lib/cross-owner-crypto';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { ensureSealCert, getOpeningKey, getOwnSealingKey, verifySealCert } from '@/app/lib/device-seal-key';

/**
 * 3202br (4.17): what a short code of this device carries so the redeemer can
 * reach it (3202ab). A keystore device cannot open a blob sealed to its
 * identity key; its code carries the seal-key certificate, and a blob sealed
 * to that key opens here. A software device seals to its identity key.
 */
export default scenarioOf({
  id: 'connection.seal-cert',
  texts: {
    title: 'Kurzcode: Siegel-Schlüssel',
    steps: {
      cert: 'Siegel-Beglaubigung dieses Geräts',
      seal: 'An den Schlüssel Gesiegeltes öffnet hier',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const identity = loadIdentity();
    if (!identity) throw new Error('kein Konto');
    const keystore = identity.keyType === 'android-keystore';
    const target = await ctx.step('cert', async () => {
      const cert = await ensureSealCert();
      if (keystore) {
        if (!cert) throw new Error('Keystore-Gerät ohne Siegel-Beglaubigung — ein Kurzcode könnte keinen tragen');
        const verified = await verifySealCert(identity.deviceId, identity.publicKeyJwk, cert);
        if (!verified) throw new Error('eigene Siegel-Beglaubigung hält der Prüfung nicht stand');
        return verified.jwk;
      }
      if (cert && !(await verifySealCert(identity.deviceId, identity.publicKeyJwk, cert))) {
        throw new Error('eigene Siegel-Beglaubigung hält der Prüfung nicht stand');
      }
      const key = await getOwnSealingKey(identity);
      if (!key) throw new Error('kein Schlüssel, an den gesiegelt werden kann');
      return key;
    });
    await ctx.step('seal', async () => {
      const probe = new TextEncoder().encode(`3202br ${Date.now()}`);
      const blob = await encryptForRecipient(identity.deviceId, target, probe.buffer as ArrayBuffer);
      const opening = getOpeningKey(identity);
      if (!opening) throw new Error('kein Schlüssel zum Öffnen');
      const back = new Uint8Array(await decryptFromSender(opening, identity.deviceId, blob));
      if (back.length !== probe.length || back.some((b, i) => b !== probe[i])) throw new Error('geöffneter Inhalt weicht ab');
    });
  },
});
