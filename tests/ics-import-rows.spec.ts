import { test, expect, type Page } from '@playwright/test';

/**
 * Die Zeilen im ICS-Import (3196d, Audit P7-12): jede Zeile ist ein
 * Umschalt-Knopf, der seinen Zustand selbst sagt (`aria-pressed`, WCAG 4.1.2),
 * mindestens 44 px hoch ist (EAA) und per Tastatur umschaltet. Ein Eintrag, der
 * schon im Kalender steht, kommt NICHT vorgewählt an (2944b #3) — und genau das
 * muss der Screenreader auch hören, nicht nur das Auge an der Farbe sehen.
 *
 * Läuft gegen den Dev-Server DIESES Arbeitsordners (playwright.config.ts).
 */

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:neu-1',
  'DTSTART:20261020T090000Z',
  'DTEND:20261020T100000Z',
  'SUMMARY:Zahnarzt',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:alt-1',
  'DTSTART:20261021T090000Z',
  'DTEND:20261021T100000Z',
  'SUMMARY:Elternabend',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');

async function mountWithFile(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    let m: typeof import('./ics-import-rows.mount');
    try {
      m = await import('/tests/ics-import-rows.mount.ts');
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountIcsImport(['ics:alt-1']);
  });
  await page.locator('#ics-host input[type="file"], input[type="file"]').first().setInputFiles({
    name: 'termine.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from(ICS, 'utf8'),
  });
}

function row(page: Page, title: string) {
  return page.getByRole('button', { name: new RegExp(title) });
}

test('Neue Einträge melden sich als gedrückt, ein schon vorhandener als nicht gedrückt', async ({ page }) => {
  await mountWithFile(page);
  await expect(row(page, 'Zahnarzt')).toHaveAttribute('aria-pressed', 'true');
  await expect(row(page, 'Elternabend')).toHaveAttribute('aria-pressed', 'false');
});

test('Antippen schaltet den Zustand um — und der Import nimmt genau die gedrückten', async ({ page }) => {
  await mountWithFile(page);
  await row(page, 'Zahnarzt').click();
  await expect(row(page, 'Zahnarzt')).toHaveAttribute('aria-pressed', 'false');
  await row(page, 'Elternabend').click();
  await expect(row(page, 'Elternabend')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /importieren/i }).click();
  const imported = await page.evaluate(() => (window as unknown as { __icsImported: string[][] }).__icsImported);
  expect(imported).toEqual([['ics:alt-1']]);
});

test('Die Tastatur schaltet eine Zeile um (Leertaste)', async ({ page }) => {
  await mountWithFile(page);
  const r = row(page, 'Elternabend');
  await r.focus();
  await page.keyboard.press('Space');
  await expect(r).toHaveAttribute('aria-pressed', 'true');
});

test('Jede Zeile ist mindestens 44 px hoch', async ({ page }) => {
  await mountWithFile(page);
  for (const title of ['Zahnarzt', 'Elternabend']) {
    const box = await row(page, title).boundingBox();
    expect(box, title).not.toBeNull();
    expect(box!.height, title).toBeGreaterThanOrEqual(44);
  }
});
