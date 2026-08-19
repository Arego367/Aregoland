/**
 * DSGVO-Export bei einem Konto mit Hardware-Schlüssel (Aufgabe 1178).
 *
 * Der Fehler, den dieser Test festnagelt: `collectGdprExportFull` holte seine
 * beiden Server-Teile per `Promise.all`. Beide signieren vorher, und bei einem
 * Passkey-Konto (`keyType: 'webauthn'`) ist jede Signatur ein
 * `navigator.credentials.get()`. Davon lässt der Browser nur EINE gleichzeitig
 * zu — die zweite scheitert sofort mit „A request is already pending.". Weil
 * beide Holer jeden Fehler schluckten und `null` lieferten, fiel die zweite
 * Kategorie einfach aus dem Export. Ohne Fehler, ohne Hinweis: Der Betroffene
 * bekam eine vollständig aussehende Datei, in der ein Teil seiner Auskunft
 * fehlte. Genau die Klasse Fehler, die kein Klick-Test je bemerkt.
 *
 * Darum wird hier mit einem ECHTEN (virtuellen) Authenticator gemessen, nicht
 * mit einer Attrappe für `navigator.credentials`: Die Ein-Anfrage-Sperre sitzt
 * im Browser, eine Attrappe hätte sie nicht und wäre immer grün.
 *
 * Der Ursprung ist bewusst `localhost` statt der baseURL (`127.0.0.1`): Für
 * WebAuthn ist eine IP kein gültiger Ursprung, jede Anfrage endet dort mit
 * `SecurityError: This is an invalid domain`. Es ist derselbe Dev-Server —
 * nur unter seinem Namen statt unter seiner Nummer.
 */
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { devServerPort } from '../dev-server';

const ORIGIN = `http://localhost:${devServerPort(path.resolve(import.meta.dirname, '..'))}`;

/** Beide Server-Endpunkte des Exports beantworten — Status je Endpunkt wählbar. */
async function stubExportEndpoints(
  page: Page,
  account: { status: number; body?: unknown },
  guardian: { status: number; body?: unknown },
): Promise<void> {
  await page.route('**/account/export/**', (route) =>
    route.fulfill({
      status: account.status,
      contentType: 'application/json',
      body: JSON.stringify(account.body ?? {}),
    }),
  );
  await page.route('**/child-settings/export/**', (route) =>
    route.fulfill({
      status: guardian.status,
      contentType: 'application/json',
      body: JSON.stringify(guardian.body ?? {}),
    }),
  );
}

/** Virtueller Platform-Authenticator im Browser — der echte WebAuthn-Weg. */
async function addVirtualAuthenticator(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      // Der „Finger" wird automatisch aufgelegt — sonst wartet jede Anfrage
      // 60 s auf eine Geste, die es im Testlauf nicht gibt.
      automaticPresenceSimulation: true,
    },
  });
}

test.describe('DSGVO-Export mit Hardware-Schlüssel', () => {
  test('Passkey-Konto: beide Server-Kategorien landen im Export', async ({ page }) => {
    await addVirtualAuthenticator(page);
    await stubExportEndpoints(
      page,
      { status: 200, body: { export: { quelle: 'account' } } },
      { status: 200, body: { export: { quelle: 'guardian' } } },
    );
    await page.goto(`${ORIGIN}/`);

    const result = await page.evaluate(async () => {
      const enc = (s: string) => new TextEncoder().encode(s);
      const b64url = (b: ArrayBuffer): string => {
        const u = new Uint8Array(b);
        let s = '';
        for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
        return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      };
      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge: enc('reg'),
          rp: { name: 'Aregoland', id: location.hostname },
          user: { id: enc('u1'), name: 'test', displayName: 'Test' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
          authenticatorSelection: { userVerification: 'preferred' },
          attestation: 'none',
        },
      })) as PublicKeyCredential | null;
      if (!cred) throw new Error('virtueller Authenticator lieferte kein Credential');

      const identity = {
        deviceId: 'AL-TEST-1178',
        displayName: 'Test',
        publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
        credentialId: b64url(cred.rawId),
        keyType: 'webauthn',
        createdAt: new Date().toISOString(),
      };
      localStorage.setItem('aregoland_identity', JSON.stringify(identity));

      const mod = await import('/src/app/lib/gdpr-export.ts');
      const res = await mod.collectGdprExportFull(identity);
      return {
        categories: res.categories.map((c: { category: string }) => c.category),
        gaps: res.gaps ?? [],
      };
    });

    // Der Kern: BEIDE Kategorien sind da. Mit `Promise.all` fehlte hier
    // `verwalter_verlauf` — der Server hatte sie geliefert, die Signatur dafür
    // war an der Ein-Anfrage-Sperre des Browsers gescheitert.
    expect(result.categories).toContain('server_konto');
    expect(result.categories).toContain('verwalter_verlauf');
    // Und nichts wurde als Lücke gemeldet, weil auch nichts fehlte.
    expect(result.gaps).toEqual([]);
  });

  test('Fehlgeschlagene Kategorie wird benannt statt weggelassen', async ({ page }) => {
    // Software-Schlüssel: hier geht es nicht um WebAuthn, sondern darum, dass
    // ein Fehlschlag sichtbar wird — mit jedem Schlüssel-Typ gleich.
    await stubExportEndpoints(
      page,
      { status: 200, body: { export: { quelle: 'account' } } },
      { status: 500 },
    );
    await page.goto(`${ORIGIN}/`);

    const result = await page.evaluate(async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
        'sign',
        'verify',
      ]);
      const identity = {
        deviceId: 'AL-TEST-1178',
        displayName: 'Test',
        publicKeyJwk: await crypto.subtle.exportKey('jwk', pair.publicKey),
        privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
        keyType: 'jwk',
        createdAt: new Date().toISOString(),
      };
      localStorage.setItem('aregoland_identity', JSON.stringify(identity));

      const mod = await import('/src/app/lib/gdpr-export.ts');
      const res = await mod.collectGdprExportFull(identity);

      // Und der Hinweis muss es bis ins Archiv schaffen, nicht nur ins Objekt.
      const leer = {
        photo: { count: 0, bytes: 0 },
        voice: { count: 0, bytes: 0 },
        file: { count: 0, bytes: 0 },
        missing: 0,
        mediaUnavailable: false,
        present: [],
        missingRefs: [],
      };
      const blob = await mod.buildGdprArchive(res, leer, { photos: true, voice: true });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let roh = '';
      for (let i = 0; i < bytes.length; i++) roh += String.fromCharCode(bytes[i]);

      return {
        categories: res.categories.map((c: { category: string }) => c.category),
        gaps: res.gaps ?? [],
        archivNenntLuecke: roh.includes('fehlende-daten.txt'),
      };
    });

    expect(result.categories).toContain('server_konto');
    expect(result.categories).not.toContain('verwalter_verlauf');
    expect(result.gaps).toEqual([
      { category: 'verwalter_verlauf', reason: 'server_error', status: 500 },
    ]);
    expect(result.archivNenntLuecke).toBe(true);
  });

  test('Bewusst verweigerte Kategorie ist keine Lücke', async ({ page }) => {
    // 403 heißt „diesen Verlauf gibt es für dich nicht" (kein Kind-Konto, oder
    // unter FSK 12 liegt er beim Verwalter). Wer daraus eine Lücke machte,
    // erschreckte jedes normale Konto mit einem Fehlt-Hinweis über nichts.
    await stubExportEndpoints(
      page,
      { status: 200, body: { export: { quelle: 'account' } } },
      { status: 403, body: { error: 'access_denied' } },
    );
    await page.goto(`${ORIGIN}/`);

    const result = await page.evaluate(async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
        'sign',
        'verify',
      ]);
      const identity = {
        deviceId: 'AL-TEST-1178',
        displayName: 'Test',
        publicKeyJwk: await crypto.subtle.exportKey('jwk', pair.publicKey),
        privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
        keyType: 'jwk',
        createdAt: new Date().toISOString(),
      };
      localStorage.setItem('aregoland_identity', JSON.stringify(identity));

      const mod = await import('/src/app/lib/gdpr-export.ts');
      const res = await mod.collectGdprExportFull(identity);
      return { gaps: res.gaps ?? [] };
    });

    expect(result.gaps).toEqual([]);
  });
});
