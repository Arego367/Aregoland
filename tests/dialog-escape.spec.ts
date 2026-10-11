import { test, expect, type Page } from '@playwright/test';

/**
 * Esc in einem Dialog trifft das Innerste zuerst (P5-3, Aufgabe 3205).
 *
 * Warum es diesen Test gibt: die Ebenen-Kette in `ui/overlay.tsx` hörte Esc am
 * Dokument in der Einfang-Phase — vor der Vorschlagsliste eines Feldes und vor
 * einem laufenden Ziehen. Esc „Liste zu" schloss so das ganze Sheet, und die
 * Eingabe war weg (Wochenplanung).
 *
 * Geprüft wird an einem echten `AdaptiveSheet`:
 *   - Esc bei offener Vorschlagsliste schließt nur die Liste, Text und Sheet bleiben;
 *     das zweite Esc schließt dann das Sheet
 *   - Esc mitten im Zeiger-Ziehen bricht nur das Ziehen ab
 *   - Esc mitten im Tastatur-Ziehen bricht nur das Ziehen ab
 *
 * Läuft über die baseURL gegen den Dev-Server DIESES Arbeitsordners.
 */

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/dialog-escape.mount.ts');
    await m.mountDialogEscape();
  });
  await page.getByLabel('Mahlzeit').waitFor();
}

const sheetState = (page: Page) => page.getByTestId('sheet-state');

test.describe('Esc im Dialog', () => {
  test('Vorschlagsliste: Esc schließt nur die Liste, nicht das Sheet', async ({ page }) => {
    await mount(page);
    const field = page.getByLabel('Mahlzeit');
    await field.pressSequentially('Nud');
    await expect(page.getByRole('listbox', { name: 'Vorschläge' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox', { name: 'Vorschläge' })).toHaveCount(0);
    await page.waitForTimeout(100);
    await expect(sheetState(page)).toHaveText('offen');
    await expect(field).toHaveValue('Nud');
    // Ohne Liste gehört Esc wieder dem Sheet.
    await page.keyboard.press('Escape');
    await expect(sheetState(page)).toHaveText('zu');
  });

  test('Zeiger-Ziehen: Esc bricht nur das Ziehen ab', async ({ page }) => {
    await mount(page);
    const box = await page.getByTestId('grip-a').boundingBox();
    if (!box) throw new Error('kein Griff');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) await page.mouse.move(x, y + (70 * i) / 8);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.waitForTimeout(100);
    await expect(sheetState(page)).toHaveText('offen');
    await expect(page.getByTestId('order')).toHaveText('a,b,c');
  });

  test('Tastatur-Ziehen: Esc bricht nur das Ziehen ab', async ({ page }) => {
    await mount(page);
    await page.getByTestId('grip-c').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await expect(sheetState(page)).toHaveText('offen');
    await expect(page.getByTestId('order')).toHaveText('a,b,c');
  });
});
