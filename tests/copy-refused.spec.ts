/**
 * „Kopiert" erst, wenn die Zwischenablage es bestätigt hat (2948b, 2948f).
 *
 * Der Fehler, den das hier festhält: der Kopier-Knopf meldete „Kopiert", auch
 * wenn die Zwischenablage ablehnte oder gar nicht da war — und ein Spender
 * fügte in der Bank-App eine ALTE Zwischenablage ein. Seitdem wartet der Knopf
 * auf `writeText` und sagt sonst, dass es nicht ging; der Wert steht daneben.
 *
 * Geprüft an beiden Stellen: Geld-Bereich (drei Felder, Card 9.4) und die
 * Scan-Karte des QR-Schirms (Überweisungs-Code und unbekannter Inhalt). Je
 * Stelle: fehlt, lehnt ab, nimmt an. Der Gegenfall „nimmt an" ist der Anker —
 * ohne ihn wäre „steht nicht Kopiert da" an einem Knopf, der nie etwas meldet,
 * trivial wahr. (Befund 2967, Tages-Review 2965.)
 */

import { test, expect, type Locator, type Page } from '@playwright/test';

import { DONATION_IBAN } from '../src/app/lib/donation';
import { buildEpcPayload } from '../src/app/lib/epc-code';
import { whenCards } from '../src/app/lib/core/app-core';

// 3642v: card 9 lives in the core's cards module (card 0.134.5); the transfer
// code below is built by it, so it is waited for once.
await whenCards();

const FAILED = 'Kopieren ging nicht. Du kannst den Text daneben abtippen.';

type Mode = 'missing' | 'reject' | 'ok';

async function openMoney(page: Page, mode: Mode) {
  await page.goto('/');
  await page.evaluate(async (m) => {
    const mod = await import('/tests/copy-refused.mount.ts');
    await mod.mountMoney(m);
  }, mode);
  const host = page.locator('#copy-refused-host');
  // 3527: die Spende steht in der Karte „Spenden", beim Betreten zu.
  await host.getByRole('button', { name: 'Spenden' }).click();
  await expect(host.getByRole('button', { name: 'Kontonummer kopieren' })).toBeVisible();
  return host;
}

async function openScan(page: Page, mode: Mode, scanned: string) {
  await page.goto('/');
  await page.evaluate(async ([m, s]) => {
    const mod = await import('/tests/copy-refused.mount.ts');
    await mod.mountScan(m as Mode, s);
  }, [mode, scanned] as const);
  return page.locator('#copy-refused-host');
}

/** Die sichtbare Hinweis-Zeile — nicht die Ansage für den Screenreader. */
function failedLine(host: Locator): Locator {
  return host.locator('p:not([role="status"])', { hasText: FAILED });
}

async function copied(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__copied);
}

test.describe('Geld-Bereich', () => {
  for (const mode of ['missing', 'reject'] as const) {
    test(`Zwischenablage ${mode === 'missing' ? 'fehlt' : 'lehnt ab'}: kein „Kopiert", sondern der Hinweis`, async ({ page }) => {
      const host = await openMoney(page, mode);
      await host.getByRole('button', { name: 'Kontonummer kopieren' }).click();
      // Nur das eine Feld meldet — die anderen bleiben still.
      await expect(failedLine(host)).toHaveCount(1);
      await expect(failedLine(host)).toBeVisible();
      await expect(host.getByRole('status')).toHaveText(FAILED);
      await expect(host.getByText('Kopiert', { exact: true })).toHaveCount(0);
    });
  }

  test('Zwischenablage nimmt an: „Kopiert" und genau die Kontonummer', async ({ page }) => {
    const host = await openMoney(page, 'ok');
    await host.getByRole('button', { name: 'Kontonummer kopieren' }).click();
    await expect(host.getByText('Kopiert', { exact: true })).toBeVisible();
    await expect(host.getByText(FAILED)).toHaveCount(0);
    expect(await copied(page)).toEqual([DONATION_IBAN]);
  });
});

// Eine fremde Kontonummer: so prüft der Lauf die Karte, wie sie jeder GiroCode
// öffnet, nicht nur der eigene Spenden-Code.
const FOREIGN_IBAN = 'DE89 3704 0044 0532 0130 00';
const TRANSFER = buildEpcPayload('Erika Mustermann', FOREIGN_IBAN, 'Miete');
const UNKNOWN = 'Einkaufsliste: Brot, Milch';

test.describe('Scan-Karte', () => {
  test.describe.configure({ timeout: 45_000 });

  const cards = [
    { name: 'Überweisungs-Code', scanned: TRANSFER, button: 'Kontonummer kopieren', value: FOREIGN_IBAN },
    { name: 'unbekannter Inhalt', scanned: UNKNOWN, button: 'Kopieren', value: UNKNOWN },
  ];

  for (const card of cards) {
    for (const mode of ['missing', 'reject'] as const) {
      test(`${card.name}, Zwischenablage ${mode === 'missing' ? 'fehlt' : 'lehnt ab'}: kein „Kopiert", sondern der Hinweis`, async ({ page }) => {
        const host = await openScan(page, mode, card.scanned);
        const knopf = host.getByRole('button', { name: card.button, exact: true });
        await expect(knopf, 'die Scan-Karte muss stehen').toBeVisible({ timeout: 20_000 });
        await knopf.click();
        await expect(failedLine(host)).toHaveCount(1);
        await expect(failedLine(host)).toBeVisible();
        await expect(host.getByRole('status').filter({ hasText: FAILED })).toHaveCount(1);
        await expect(host.getByText('Kopiert', { exact: true })).toHaveCount(0);
      });
    }

    test(`${card.name}, Zwischenablage nimmt an: „Kopiert" und genau der Wert`, async ({ page }) => {
      const host = await openScan(page, 'ok', card.scanned);
      const knopf = host.getByRole('button', { name: card.button, exact: true });
      await expect(knopf, 'die Scan-Karte muss stehen').toBeVisible({ timeout: 20_000 });
      await knopf.click();
      await expect(host.getByRole('button', { name: 'Kopiert' })).toBeVisible();
      await expect(host.getByText(FAILED)).toHaveCount(0);
      const got = await copied(page);
      expect(got.map((v) => v.replace(/\s/g, ''))).toEqual([card.value.replace(/\s/g, '')]);
    });
  }
});
