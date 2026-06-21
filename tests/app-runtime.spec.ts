import { test, expect } from '@playwright/test';

// Kontakt-Teilen-Payload-Roundtrip (Unicode-fest).
//
// 531c-Aufräumung: app-runtime.spec war Dauer-Rot. Raus sind der Recovery-
// Payload-Test (rief das längst entfernte `encodeRecoveryPayload` aus
// identity.ts → kaputter Import), der Chat-Screen-Test ohne jede Zusicherung
// (reiner Log) und der Boot-Smoke (scheiterte am reinen Dev-Server-Artefakt
// „sw.js hat MIME text/html" — die App registriert den Service Worker nur im
// gebauten Stand, nicht unter `vite dev`). Was bleibt, prüft echtes aktuelles
// Verhalten: der Kontakt-Teilen-Payload (createSharePayload → encodePayload →
// decodePayload) übersteht Unicode-Namen verlustfrei.

test('Kontakt-Teilen-Payload: encodePayload/decodePayload Roundtrip mit Unicode', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const { encodePayload, decodePayload, createSharePayload } = await import('/src/app/auth/share.ts');

    const keyPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
    );
    const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);

    const identity = {
      deviceId: 'AC-TEST-UNICODE',
      displayName: 'Müller Östreich 😎',
      publicKeyJwk: pubJwk,
    };

    try {
      const payload = createSharePayload(identity as any, 60000);
      const encoded = encodePayload(payload);
      const decoded = decodePayload(encoded);
      return {
        success: true,
        nameMatch: decoded?.displayName === identity.displayName,
        decodedName: decoded?.displayName,
      };
    } catch (e: any) {
      return { success: false, error: e.message, stack: e.stack };
    }
  });

  expect(result.success).toBe(true);
  expect(result.nameMatch).toBe(true);
});
