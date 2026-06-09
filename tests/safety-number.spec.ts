import { test, expect } from '@playwright/test';

/**
 * 382: Runtime-Smoke der Sicherheitsnummern-Verifikation. Seedet eine Identität +
 * einen P2P-Kontakt, öffnet das Kontakt-Detail, prüft, dass die 60-stellige
 * Sicherheitsnummer + QR rendert und die manuelle Bestätigung den Status auf
 * „Geprüft" setzt (der Kamera-/QR-Scan-Pfad braucht echte Hardware → Tester).
 */
test('safety number dialog renders and manual-verify flips status', async ({ page }) => {
  await page.goto('/');

  // Identität + Kontakt direkt in localStorage seeden (zwei frische P-256-Keys).
  await page.evaluate(async () => {
    const algo = { name: 'ECDSA', namedCurve: 'P-256' } as const;
    async function gen() {
      const kp = await crypto.subtle.generateKey(algo, true, ['sign', 'verify']);
      const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
      const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
      const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
      const id = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join('');
      return { pub, priv, id };
    }
    const me = await gen();
    const peer = await gen();
    localStorage.setItem('aregoland_identity', JSON.stringify({
      deviceId: me.id, displayName: 'Ich', publicKeyJwk: me.pub, privateKeyJwk: me.priv,
      createdAt: new Date().toISOString(), keyType: 'jwk',
    }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: peer.id, displayName: 'Mira', publicKeyJwk: peer.pub,
      addedAt: new Date().toISOString(), alId: 'AL-TEST-MIRA',
    }]));
    localStorage.setItem('aregoland_start_screen', 'menschen');
  });
  await page.reload();

  // Kontakt-Profil öffnen (Avatar-Tap).
  const avatar = page.getByRole('button', { name: /Mira/ }).first();
  await avatar.waitFor({ state: 'visible', timeout: 15000 });
  await avatar.click();

  // Sicherheits-Check-Karte + Knopf.
  const openBtn = page.getByRole('button', { name: 'Sicherheit prüfen' });
  await openBtn.waitFor({ state: 'visible', timeout: 10000 });
  await openBtn.click();

  // 60-stellige Nummer (12 Fünfergruppen) muss erscheinen.
  const numberBox = page.getByLabel('Eure gemeinsame Sicherheitsnummer');
  await expect(numberBox).toBeVisible({ timeout: 10000 });
  const text = (await numberBox.textContent()) ?? '';
  expect(text.replace(/\s/g, '')).toMatch(/^[0-9]{60}$/);

  // Manuelle Bestätigung → Status „Geprüft".
  await page.getByRole('button', { name: 'Zahlen stimmen überein' }).click();
  await expect(page.getByText('Super! Jetzt als sicher markiert.')).toBeVisible();

  // Zurücknehmen wieder möglich.
  await expect(page.getByRole('button', { name: 'Prüfung zurücknehmen' })).toBeVisible();
});

test('verification visibly resets when the peer key changes', async ({ page }) => {
  await page.goto('/');

  // Identität + Kontakt seeden und den Kontakt direkt als „geprüft" markieren,
  // indem wir die aktuelle Sicherheitsnummer vorab im Store ablegen.
  await page.evaluate(async () => {
    const algo = { name: 'ECDSA', namedCurve: 'P-256' } as const;
    async function gen() {
      const kp = await crypto.subtle.generateKey(algo, true, ['sign', 'verify']);
      const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
      const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
      const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
      const id = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join('');
      return { pub, priv, id };
    }
    const me = await gen();
    const peer = await gen();
    localStorage.setItem('aregoland_identity', JSON.stringify({
      deviceId: me.id, displayName: 'Ich', publicKeyJwk: me.pub, privateKeyJwk: me.priv,
      createdAt: new Date().toISOString(), keyType: 'jwk',
    }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: peer.id, displayName: 'Mira', publicKeyJwk: peer.pub,
      addedAt: new Date().toISOString(), alId: 'AL-TEST-MIRA',
    }]));
    // Verifikation auf eine ABWEICHENDE (alte) Nummer setzen → simuliert, dass der
    // Schlüssel der Gegenseite sich seit der letzten Bestätigung geändert hat.
    localStorage.setItem('aregoland_contact_verifications', JSON.stringify({
      [peer.id]: { sn: '0'.repeat(60), at: new Date().toISOString() },
    }));
    localStorage.setItem('aregoland_start_screen', 'menschen');
  });
  await page.reload();

  await page.getByRole('button', { name: /Mira/ }).first().click();

  // Badge in der Karte muss „Neu prüfen" zeigen (Verifikation zurückgesetzt).
  await expect(page.getByText('Neu prüfen')).toBeVisible({ timeout: 10000 });

  // Im Dialog erscheint die Warnung zur Schlüssel-Änderung.
  await page.getByRole('button', { name: 'Sicherheit prüfen' }).click();
  await expect(page.getByText(/Die Zahlen haben sich geändert/)).toBeVisible({ timeout: 10000 });
});
