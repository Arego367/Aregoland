import { test, expect, type Page } from '@playwright/test';

/**
 * Ein Finger auf einem Auswahlfeld öffnet es erst beim Loslassen (3576au).
 *
 * Bis dahin klappte das Feld schon beim Aufsetzen auf (`pointerdown`). Im
 * Aufgaben-Blatt am Galaxy setzte jedes Wischen zum Rollen auf einem der
 * Felder auf („Kein Zeitblock"): das Feld ging auf, sein Fang-Tuch schluckte
 * das Rollen, und „Speichern" unten blieb unerreichbar. Gemessen am echten
 * Editor: ein aufgesetzter Finger allein öffnet nichts, ein Tippen (Finger
 * auf und ab, `click`) öffnet, die Maus öffnet weiter schon beim Drücken.
 *
 * Fälle: `task-color-none.mount.ts` (der echte Editor, neue Aufgabe). Seit
 * 4390 steht das Feld in der Karte „Weitere Angaben" — sie wird zuerst geöffnet.
 */

const MOUNT = '/tests/task-color-none.mount.ts';

test.use({ viewport: { width: 384, height: 832 }, hasTouch: true });

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (modul) => {
    const m = (await import(modul)) as { mountCase: (id: string, dark: boolean) => Promise<void> };
    await m.mountCase('neu', false);
  }, MOUNT);
  await expect(page.getByRole('button', { name: 'Aufgabe erstellen' })).toBeAttached({ timeout: 10_000 });
  await page.getByRole('button', { name: /^Weitere Angaben/, expanded: false }).click();
  // 5267: the level shows once the switch „Priorität" is on.
  await page.getByRole('switch', { name: 'Priorität' }).click();
  await page.waitForTimeout(800);
}

const feld = (page: Page) => page.getByRole('button', { name: 'Priorität', exact: true });

async function finger(page: Page, type: 'pointerdown' | 'pointerup' | 'pointercancel') {
  const box = (await feld(page).boundingBox())!;
  await feld(page).dispatchEvent(type, {
    pointerType: 'touch', isPrimary: true, pointerId: 7, button: 0, buttons: type === 'pointerdown' ? 1 : 0,
    clientX: Math.round(box.x + box.width / 2), clientY: Math.round(box.y + box.height / 2),
  });
}

test('a finger set down to scroll does not open the field', async ({ page }) => {
  await mount(page);
  await finger(page, 'pointerdown');
  await page.waitForTimeout(300);
  await finger(page, 'pointercancel');
  await expect(feld(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('a tap opens the field', async ({ page }) => {
  await mount(page);
  await feld(page).tap();
  // Open, the field behind the menu is hidden from the role tree: the menu counts.
  await expect(page.getByRole('menu')).toHaveCount(1);
});

test('the mouse still opens it on press', async ({ page }) => {
  await mount(page);
  // A mouse presses only what is on screen; the task page grew (photos,
  // 4894g picker) and the field may stand below the fold.
  await feld(page).scrollIntoViewIfNeeded();
  const box = (await feld(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.getByRole('menu')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.getByRole('menu')).toHaveCount(1);
});
