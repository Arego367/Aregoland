import { test, expect, type Page } from '@playwright/test';
import { deflateSync } from 'node:zlib';

/**
 * „Fotos (optional)" of a task (card 0.1.119, 4698): photos added in „Neue
 * Aufgabe" stand as a strip on top of the task's card, and „Aufgabe
 * bearbeiten" shows them again with „Entfernen". Measured on the screen.
 */

/** A small solid PNG, made here (no file in the repository). */
function png(w = 40, h = 30): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x80)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

async function openAlltag(page: Page): Promise<void> {
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Foto Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' });
  });
  await page.goto('/');
  await page.getByTestId('dashboard-tile-calendar').click();
  await expect(page.getByRole('button', { name: 'Neue Aufgabe' })).toBeVisible();
}

test('a photo added in „Neue Aufgabe" stands on the card and again in „Aufgabe bearbeiten"', async ({ page }) => {
  await openAlltag(page);
  await page.getByRole('button', { name: 'Neue Aufgabe' }).click();
  // 4873 (0.1.120): on a wide window the task page stands beside the day view,
  // which stays usable — so the title field is the task page's, not the first on the page.
  await page.locator('[data-task-page]').getByRole('textbox').first().fill('Mit Foto');
  await expect(page.getByText('Fotos (optional)')).toBeVisible();
  await page.locator('input[type=file][accept="image/*"]').first().setInputFiles({ name: 'zimmer.png', mimeType: 'image/png', buffer: png() });
  await expect(page.getByRole('button', { name: 'Entfernen' })).toHaveCount(1);
  await expect(page.getByText('Noch ein Foto')).toBeVisible();
  await page.getByRole('button', { name: 'Aufgabe erstellen' }).last().click();

  const card = page.locator('[data-task-card]').filter({ hasText: 'Mit Foto' });
  await expect(card).toHaveAttribute('data-photos', '');
  await expect(card.locator('img')).toHaveCount(1);

  await card.getByRole('button', { name: '„Mit Foto“ öffnen' }).click();
  await expect(page.getByRole('heading', { name: 'Aufgabe bearbeiten' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Entfernen' })).toHaveCount(1);
});
