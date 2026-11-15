/**
 * 3534d — the app's own path to the WebAssembly core, in a browser:
 * `initializeKeyManager` loads the module (`loadOlm`, the asset Vite serves
 * from `new URL(…, import.meta.url)`), makes the identity's Olm account in the
 * real IndexedDB and signs the Olm part into the bundle. Then two identities
 * of one page talk over Olm sessions, and a reload reads on from what was
 * stored. The node smokes (olm-sessions, olm-bundle) feed the module its
 * bytes by hand; this is the run that proves the app finds it itself.
 *
 * Firefox, WebKit and the shells' WebViews: device queue (3534d close note).
 */
import { test, expect } from '@playwright/test';

test('3534d: the key manager loads the Olm core, signs its keys, and sessions run and survive a reload', async ({ page }) => {
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/olm-app-load-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/olm-app-load-blank');

  const first = await page.evaluate(async () => {
    const { createIdentity, getSigningKey } = await import('/src/app/auth/identity.ts');
    const me = await createIdentity('Olm');
    const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
    const { verifyAndStoreLearnedBundle } = await import('/src/app/lib/signal/peer-bundle-store.ts');
    const S = await import('/src/app/lib/olm/sessions.ts');
    const a = await initializeKeyManager(me.deviceId, getSigningKey(me), null);
    const b = await initializeKeyManager(me.deviceId, getSigningKey(me), 'olm-zweit');
    // The two identities as each other's peers (ids differ only for the test).
    const A = me.deviceId;
    const B = `${me.deviceId}-b`;
    const bBundle = { ...b.bundle!, deviceId: B };
    const verified = await verifyAndStoreLearnedBundle(A, me.publicKeyJwk, a.bundle!);
    const { storeLearnedBundle } = await import('/src/app/lib/signal/peer-bundle-store.ts');
    await storeLearnedBundle(B, bBundle);
    const m1 = await S.olmEncryptText(B, 'Hallo B', null);
    const r1 = await S.olmDecryptText(A, m1, 'olm-zweit');
    const m2 = await S.olmEncryptText(A, 'Hallo A', 'olm-zweit');
    const r2 = await S.olmDecryptText(B, m2, null);
    const dbs = (await indexedDB.databases()).map((d) => d.name);
    return {
      olm: a.bundle?.olm ?? null,
      v: a.bundle?.v ?? null,
      accountSig: a.bundle?.accountSig ?? null,
      verified: verified !== null,
      olmB: b.bundle?.olm?.identityKey ?? null,
      r1, r2, t1: m1.type, t2: m2.type,
      dbs,
    };
  });
  expect(first.olm?.identityKey, 'the bundle carries the Olm identity key').toBeTruthy();
  // 3534g (575cc42fd): the Olm keys have no signature of their own any more —
  // a v2 bundle carries them under the one account signature, which a peer checks.
  expect(first.v).toBe(2);
  expect(first.accountSig, 'signed by the account').toBeTruthy();
  expect(first.verified, 'the account signature holds for the Olm keys').toBe(true);
  expect(first.olmB).not.toBe(first.olm?.identityKey);
  expect([first.r1, first.r2, first.t1, first.t2]).toEqual(['Hallo B', 'Hallo A', 0, 1]);
  expect(first.dbs).toContain('aregoland-olm');
  expect(first.dbs).toContain('aregoland-olm.olm-zweit');

  await page.reload();
  const after = await page.evaluate(async () => {
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
    const { getSigningKey } = await import('/src/app/auth/identity.ts');
    const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
    const S = await import('/src/app/lib/olm/sessions.ts');
    const a = await initializeKeyManager(identity.deviceId, getSigningKey(identity), null);
    const B = `${identity.deviceId}-b`;
    const m = await S.olmEncryptText(B, 'nach dem Neuladen', null);
    const r = await S.olmDecryptText(identity.deviceId, m, 'olm-zweit');
    return { key: a.bundle?.olm?.identityKey ?? null, type: m.type, r };
  });
  expect(after.key, 'the same Olm identity after a reload').toBe(first.olm?.identityKey);
  expect(after.type, 'still on the stored session').toBe(1);
  expect(after.r).toBe('nach dem Neuladen');
});
