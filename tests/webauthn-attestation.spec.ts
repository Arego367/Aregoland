import { test, expect } from '@playwright/test';

/**
 * Wir fordern KEINE Attestierung an (Aufgabe 1011m, 2 Mein Konto Modul.md 2.7.5).
 *
 * Warum das einen eigenen Test verdient: Der Unterschied zwischen
 * `attestation: "none"` und `"direct"` ist ein einziges Wort im Code, er ist
 * beim Lesen unauffällig, und er ist von außen nicht zu sehen — die App
 * verhält sich in beiden Fällen identisch. Der Preis von `"direct"` fällt
 * woanders an: Für ein TPM-Zeugnis holt sich Windows eine Bescheinigung beim
 * Hersteller, und das Zeugnis hängt an einer geräte-eindeutigen Kennung. Genau
 * das soll nicht passieren (Aras' Entscheidung: fürs Zeugnis verlässt nirgends
 * etwas zusätzlich das Gerät).
 *
 * Ein Rückfall auf `"direct"` — beim Refactoring, beim Kopieren aus einem
 * Tutorial — würde also still eine Datenschutz-Zusage brechen, ohne dass ein
 * Klick-Test das je bemerkt. Darum wird hier nicht das Ergebnis geprüft,
 * sondern die ANFRAGE selbst: was übergibt die App an
 * `navigator.credentials.create()`?
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

interface CapturedRequest {
  attestation?: string;
  userVerification?: string;
  rpId?: string;
}

test('Schlüssel-Anlage fordert keine Attestierung an', async ({ page }) => {
  await page.goto('/');

  const captured = await page.evaluate<CapturedRequest>(async () => {
    // Die echte Anfrage abfangen, statt sie auszuführen: hier gibt es keinen
    // Authenticator, und geprüft werden sollen ohnehin die Optionen.
    let seen: PublicKeyCredentialCreationOptions | null = null;
    Object.defineProperty(window, 'PublicKeyCredential', {
      configurable: true,
      value: { isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(true) },
    });
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: {
        create: (opts: { publicKey: PublicKeyCredentialCreationOptions }) => {
          seen = opts.publicKey;
          // `null` → createWebAuthnCredential wirft `webauthn_cancelled`. Das ist
          // hier der gewünschte Ausgang: die Anfrage ist gestellt und mitgeschrieben.
          return Promise.resolve(null);
        },
      },
    });

    const mod = await import('/src/app/auth/crypto.ts');
    try {
      await mod.createWebAuthnCredential({ userName: 'test', displayName: 'Test' });
    } catch {
      // erwartet — siehe oben
    }
    if (!seen) throw new Error('navigator.credentials.create() wurde gar nicht gerufen');
    const o = seen as PublicKeyCredentialCreationOptions;
    return {
      attestation: o.attestation,
      userVerification: o.authenticatorSelection?.userVerification,
      rpId: o.rp?.id,
    };
  });

  // Der Kern: kein Prüf-Zeugnis. `undefined` wäre laut Norm zwar ebenfalls
  // „none", aber nur, weil es der Standardwert ist — hier soll die Entscheidung
  // ausdrücklich im Code stehen, damit sie beim Lesen nicht übersehen wird.
  expect(
    captured.attestation,
    'Es wird wieder eine Attestierung angefordert — das schickt eine geräte-eindeutige Kennung zum Hersteller',
  ).toBe('none');

  // Gegenprobe, dass der Test wirklich die echte Anfrage gesehen hat und nicht
  // ein leeres Objekt: der Rest der Optionen steht wie erwartet.
  expect(captured.userVerification).toBe('preferred');
  expect(captured.rpId).toBeTruthy();
});
