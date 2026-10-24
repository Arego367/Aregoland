import { test, expect } from '@playwright/test';

/**
 * 3712: the test-device scenario `connection.silent-keystore` (4.36, 4.49,
 * 2.5, 10.27, 6.100) runs green in a real page for an Android Keystore
 * identity — the Keystore is played through Tauri's IPC and signs with a
 * software key, as the phone's hardware key would (raw P1363). It is no touch
 * account, signs silently, and a child's notice carries a valid signature.
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (cmd: string, args: { dataB64?: string }) => {
        if (cmd === 'plugin:aregolandnative|shell_info') return { platform: 'android' };
        if (cmd === 'plugin:aregolandnative|sign_with_hardware_key') {
          const key = w.__testKeystoreKey as CryptoKey | undefined;
          if (!key) throw 'alias_not_found';
          const b64 = String(args.dataB64).replace(/-/g, '+').replace(/_/g, '/');
          const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, data);
          return { signatureBase64: btoa(String.fromCharCode(...new Uint8Array(sig))) };
        }
        return null;
      },
    };
  });
});

test('silent keystore: green for a Keystore identity', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const result = await page.evaluate(async () => {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    (window as unknown as Record<string, unknown>).__testKeystoreKey = kp.privateKey;
    const publicKeyJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    // The shell info as the app reads it at start (a no-op if it ran already).
    await (await import('/src/app/lib/native/bridge.ts')).initNativeBridge();
    const { deriveDeviceIdFromJwk } = await import('/src/app/auth/crypto.ts');
    const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
    const { setTestBridge } = await import('/src/app/lib/testmode/app-bridge.ts');
    setTestBridge({ identity: { deviceId, displayName: 'Test', publicKeyJwk, keyType: 'android-keystore', keystoreAlias: 'testlauf' } } as never);
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.silent-keystore');
    if (!s) return 'missing';
    const ctl = new AbortController();
    const ran: string[] = [];
    let at = '';
    try {
      await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; ran.push(name); return fn(); } });
      return `green:${ran.join(',')}`;
    } catch (err) {
      return `${at}: ${(err as Error).message}`;
    }
  });
  expect(result).toBe('green:no-touch,sign,roster,child-notice,cert');
});
