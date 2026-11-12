/**
 * The identity store (`src/app/lib/signal`) in the browser.
 *
 * 3534g: the Signal port (libsignal: sessions, X3DH, its double ratchet) is
 * gone — the 1:1 sessions are Olm, held by tests/olm-*.  What stays here is
 * the identity this device keeps: a registration id (the MLS records' key),
 * made once, shared by every concurrent caller, and the one-time sweep of the
 * Signal port's stores.
 * Läuft im Browser-Kontext via Playwright gegen den Vite Dev-Server.
 */
import { test, expect } from '@playwright/test';

test.describe('Identity store', () => {
  test('a new identity has a registration id and no Signal key pair', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
      const mod = await import('/src/app/lib/signal/index.ts');
      const identity = await mod.initializeSignal();
      return {
        regIdValid: Number.isInteger(identity.registrationId) && identity.registrationId >= 1 && identity.registrationId <= 16380,
        storeExists: identity.store != null,
        noKeyPair: !('identityKeyPair' in identity),
      };
    });
    expect(result.regIdValid).toBe(true);
    expect(result.storeExists).toBe(true);
    expect(result.noKeyPair).toBe(true);
  });

  test('Nebenläufige initializeSignal()-Aufrufe teilen EINE Identität (kein Race)', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
      // Frisches Gerät simulieren: die Identitäts-DB vorher löschen, damit
      // beide Aufrufe den „Neue Identität anlegen"-Pfad treffen würden.
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase('aregoland-signal');
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
      const mod = await import('/src/app/lib/signal/index.ts');
      const [a, b] = await Promise.all([mod.initializeSignal(), mod.initializeSignal()]);
      return {
        sameRegId: a.registrationId === b.registrationId,
        sameStore: a.store === b.store,
        regIdValid: typeof a.registrationId === 'number' && a.registrationId > 0,
      };
    });
    expect(result.regIdValid).toBe(true);
    expect(result.sameRegId).toBe(true);
    expect(result.sameStore).toBe(true);
  });

  test('3534g: a version-1 store loses the Signal port stores and key pair, keeps its registration id', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
      const name = 'aregoland-signal.sweep-3534g';
      await new Promise<void>((resolve) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
      // A store as the Signal port left it (version 1, five stores).
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open(name, 1);
        req.onupgradeneeded = () => { for (const s of ['identity', 'prekeys', 'signedprekeys', 'sessions', 'identitykeys']) req.result.createObjectStore(s); };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['identity', 'sessions'], 'readwrite');
          tx.objectStore('identity').put(4242, 'registrationId');
          tx.objectStore('identity').put({ pubKey: new ArrayBuffer(33), privKey: new ArrayBuffer(32) }, 'identityKeyPair');
          tx.objectStore('sessions').put('record', 'AC-PEER.1');
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
      const mod = await import('/src/app/lib/signal/index.ts');
      const identity = await mod.initializeSignal('sweep-3534g');
      const after = await new Promise<{ version: number; stores: string[]; keyPair: unknown }>((resolve, reject) => {
        const req = indexedDB.open(name);
        req.onsuccess = () => {
          const db = req.result;
          const stores = [...db.objectStoreNames];
          const get = db.transaction('identity').objectStore('identity').get('identityKeyPair');
          get.onsuccess = () => { resolve({ version: db.version, stores, keyPair: get.result }); db.close(); };
          get.onerror = () => reject(get.error);
        };
        req.onerror = () => reject(req.error);
      });
      return { regId: identity.registrationId, isNew: identity.isNewIdentity === true, ...after };
    });
    expect(result.regId).toBe(4242);
    expect(result.isNew).toBe(false);
    expect(result.version).toBe(2);
    expect(result.stores).toEqual(['identity']);
    expect(result.keyPair).toBeUndefined();
  });
});
