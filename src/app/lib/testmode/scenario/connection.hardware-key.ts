import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getShellInfo, hasNativeHardwareKeyApi, nativeDeleteHardwareKey, nativeGenerateHardwareKey, nativeSignWithHardwareKey } from '@/app/lib/native/bridge';
import { verifyAnyIdentitySignature } from '@/app/auth/crypto';

/**
 * 2952mh (0.130): the test world's own Keystore namespace works — on a shell
 * that scopes the Keystore per world (Kotlin shell), the page takes it, and a
 * probe key is made, signs, verifies and is deleted again. A shell without
 * the namespace (browser, desktop, Tauri-Android) has nothing to check here.
 */
export default scenarioOf({
  id: 'connection.hardware-key',
  texts: {
    title: 'Hardware-Schlüssel der Testwelt',
    steps: {
      offered: 'Hülle bietet eigenen Schlüsselbereich',
      make: 'Probeschlüssel anlegen',
      sign: 'Unterschreiben und prüfen',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    if (getShellInfo()?.keystoreWorldScoped !== true) return;
    await ctx.step('offered', async () => {
      if (!hasNativeHardwareKeyApi()) throw new Error('die Hülle hat einen eigenen Keystore-Bereich, die Seite nimmt ihn aber nicht');
    });
    const alias = `aregoland-testlauf-probe-${Date.now()}`;
    const made = await ctx.step('make', () => nativeGenerateHardwareKey(alias, crypto.getRandomValues(new Uint8Array(16))));
    try {
      await ctx.step('sign', async () => {
        const data = `testlauf ${alias}`;
        const sig = await nativeSignWithHardwareKey(alias, new TextEncoder().encode(data));
        if (!(await verifyAnyIdentitySignature(made.publicKeyJwk, sig, data))) throw new Error('die Unterschrift passt nicht zum Schlüssel');
      });
    } finally {
      nativeDeleteHardwareKey(alias);
    }
  },
});
