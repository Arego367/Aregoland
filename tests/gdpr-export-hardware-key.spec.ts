/**
 * DSGVO-Export bei einem Konto mit Hardware-Schlüssel (Aufgabe 1178, 1375j).
 *
 * Der Fehler, den dieser Test ursprünglich festnagelte: `collectGdprExportFull`
 * holte ZWEI Server-Teile per `Promise.all`. Beide signieren vorher, und bei
 * einem Passkey-Konto (`keyType: 'webauthn'`) ist jede Signatur ein
 * `navigator.credentials.get()`. Davon lässt der Browser nur EINE gleichzeitig
 * zu — die zweite scheitert sofort mit „A request is already pending.". Weil
 * beide Holer jeden Fehler schluckten und `null` lieferten, fiel die zweite
 * Kategorie einfach aus dem Export. Ohne Fehler, ohne Hinweis.
 *
 * 1375j: Es gibt nur noch EINEN Server-Teil — der Verwalter-Verlauf liegt auf
 * dem Gerät und geht aus dem lokalen Speicher mit hinaus. Damit fällt die
 * Kollision weg und mit ihr der zweite Fingerabdruck-Dialog, den das
 * Nacheinander-Holen gekostet hat. Gemessen wird darum jetzt beides: dass die
 * Kategorie weiterhin im Export steht (sie kommt nur von woanders — eine
 * Auskunft darf beim Umbau nichts still verlieren) und dass der Mensch dafür
 * GENAU EINMAL nach dem Finger gefragt wird.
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
import { testDevServerPort } from '../dev-server';

const ORIGIN = `http://localhost:${testDevServerPort(path.resolve(import.meta.dirname, '..'))}`;

/**
 * Den EINEN Server-Endpunkt des Exports beantworten — und den früheren zweiten
 * scharf stellen: Wird `/child-settings/export/` doch noch gerufen, zählt es der
 * Lauf und die Prüfung fällt. Ihn einfach nicht mehr zu beantworten würde den
 * Rückfall nur langsam machen, nicht sichtbar (1375j).
 */
async function stubExportEndpoints(
  page: Page,
  account: { status: number; body?: unknown },
): Promise<void> {
  await page.route('**/account/export/**', (route) =>
    route.fulfill({
      status: account.status,
      contentType: 'application/json',
      body: JSON.stringify(account.body ?? {}),
    }),
  );
  await page.route('**/child-settings/export/**', (route) =>
    route.fulfill({ status: 410, contentType: 'application/json', body: '{"error":"gone"}' }),
  );
}

/**
 * Zählt die WebAuthn-Abfragen. Jede ist beim echten Menschen ein
 * Fingerabdruck-Dialog; wie viele es sind, sagt keine Zusicherung im Code — nur
 * das Messen.
 */
async function zaehleFingerabdruecke(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __wa: number }).__wa = 0;
    const echt = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = ((opts?: CredentialRequestOptions) => {
      if (opts && 'publicKey' in opts) (window as unknown as { __wa: number }).__wa++;
      return echt(opts);
    }) as typeof navigator.credentials.get;
  });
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
  test('Passkey-Konto: beide Kategorien im Export, EIN Fingerabdruck', async ({ page }) => {
    await zaehleFingerabdruecke(page);
    await addVirtualAuthenticator(page);
    await stubExportEndpoints(page, { status: 200, body: { export: { quelle: 'account' } } });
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
      // 1375j: Der Verwalter-Verlauf liegt auf dem Gerät. Genau so legt ihn
      // `child-guardian-audit.ts` ab.
      localStorage.setItem('aregoland_child_guardian_audit', JSON.stringify([
        { id: 'a|konto|account_anchor_read|2026-08-20T10:00:00.000Z', guardianId: 'a',
          kategorie: 'konto', aktion: 'account_anchor_read', zeitstempel: '2026-08-20T10:00:00.000Z' },
      ]));

      const mod = await import('/src/app/lib/gdpr-export.ts');
      const res = await mod.collectGdprExportFull(identity);
      const verlauf = res.categories.find((c: { category: string }) => c.category === 'verwalter_verlauf');
      return {
        categories: res.categories.map((c: { category: string }) => c.category),
        gaps: res.gaps ?? [],
        verlaufHatInhalt: JSON.stringify(verlauf?.data ?? {}).includes('account_anchor_read'),
        fingerabdruecke: (window as unknown as { __wa: number }).__wa,
      };
    });

    // Der Kern: BEIDE Kategorien sind da. Mit `Promise.all` fehlte hier
    // `verwalter_verlauf` — der Server hatte sie geliefert, die Signatur dafür
    // war an der Ein-Anfrage-Sperre des Browsers gescheitert.
    expect(result.categories).toContain('server_konto');
    expect(result.categories).toContain('verwalter_verlauf');
    // 1375j: Und sie ist nicht bloß dem Namen nach da — der Eintrag steht drin.
    // Eine leere Kategorie sähe im Export genauso vollständig aus.
    expect(result.verlaufHatInhalt).toBe(true);
    // Und nichts wurde als Lücke gemeldet, weil auch nichts fehlte.
    expect(result.gaps).toEqual([]);
    // 1375j: EIN Server-Teil, EINE Signatur, EIN Fingerabdruck. Vorher waren es
    // zwei — der ehrliche Preis des Nacheinander-Holens aus 1178.
    expect(result.fingerabdruecke).toBe(1);
  });

  test('Fehlgeschlagene Kategorie wird benannt statt weggelassen', async ({ page }) => {
    // Software-Schlüssel: hier geht es nicht um WebAuthn, sondern darum, dass
    // ein Fehlschlag sichtbar wird — mit jedem Schlüssel-Typ gleich.
    await stubExportEndpoints(page, { status: 500 });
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

    // 1375j: Der Server-Teil, der fehlschlagen KANN, ist jetzt `server_konto` —
    // der Verwalter-Verlauf kommt aus dem lokalen Speicher und steht darum auch
    // bei einem kaputten Server da. Genau das ist der Gewinn: ein Server-Fehler
    // nimmt dem Menschen nicht mehr die Hälfte seiner Auskunft.
    expect(result.categories).not.toContain('server_konto');
    expect(result.categories).toContain('verwalter_verlauf');
    expect(result.gaps).toEqual([
      { category: 'server_konto', reason: 'server_error', status: 500 },
    ]);
    expect(result.archivNenntLuecke).toBe(true);
  });

  // 1375j: „Bewusst verweigerte Kategorie ist keine Lücke" ist HIER ERSATZLOS
  // entfallen — nicht aus Nachlässigkeit. Der Fall gab es nur beim
  // Verwalter-Verlauf vom Server: dessen `403` hieß „diesen Verlauf gibt es für
  // dich nicht" (kein Kind-Konto, oder unter Stufe 12 liegt er beim Verwalter),
  // und daraus eine Lücke zu machen hätte jedes normale Konto mit einem
  // Fehlt-Hinweis über nichts erschreckt. Diesen Holer gibt es nicht mehr, und
  // der verbliebene (`/account/export/`) kennt keine berechtigte Verweigerung:
  // dort ist jedes Nicht-200 eine echte Lücke. Ein Lauf, der einen Fall
  // nachstellt, den der Code nicht mehr kennt, prüft nichts und behauptet
  // trotzdem Deckung.
});
