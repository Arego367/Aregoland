import { test, expect, type Page } from '@playwright/test';

/**
 * The page „Neue Liste" (3695, card 5 5.39): a page under the app header, the
 * kind open on top, the title, „Einladen" as a closed card whose second line
 * names the chosen, „Mehr zu Listen" at the end and the buttons fixed below.
 * The explanatory sentences are gone. Checklist P112, P113.
 *
 * Cases: `list-page.mount.ts` (the real editor; `neu`, `einkaufDa`).
 */

const MOUNT = '/tests/list-page.mount.ts';

async function mount(page: Page, fall: 'neu' | 'einkaufDa'): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ modul, id }) => {
      const m = (await import(modul)) as { mountCase: (id: string, dark: boolean) => Promise<void> };
      await m.mountCase(id, false);
    },
    { modul: MOUNT, id: fall },
  );
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeVisible({ timeout: 10_000 });
}

test('a page with the kind, the title, the closed card „Einladen" and the help link', async ({ page }) => {
  await mount(page, 'neu');
  await expect(page.getByRole('heading', { name: 'Neue Liste' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Normale Liste' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('textbox', { name: 'Titel' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mehr zu Listen' })).toBeVisible();
  const card = page.locator('button[aria-controls]').filter({ hasText: 'Einladen' });
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Listen-Mitglieder (optional)')).toHaveCount(0);
  await expect(page.getByText(/Eingeladene dürfen/)).toHaveCount(0);
  // Without a title „Speichern" stays grey.
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeDisabled();

  await card.click();
  await expect(card).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('0 von 2 Kontakten gewählt')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Ich mache selbst mit' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Karin Wilkat' }).click();
  await page.getByRole('checkbox', { name: 'Emma Wilkat' }).click();
  await expect(page.getByText('2 von 2 Kontakten gewählt')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Ich mache selbst mit' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/Aus: du stellst die Liste/)).toHaveCount(0);
  // Closed, the card names the chosen.
  await card.click();
  await expect(card).toContainText('Karin Wilkat, Emma Wilkat');
});

test('„Einkaufsliste" drops title and invitation; the sentence only when it exists', async ({ page }) => {
  await mount(page, 'neu');
  await page.getByRole('radio', { name: 'Einkaufsliste' }).click();
  await expect(page.getByRole('textbox', { name: 'Titel' })).toHaveCount(0);
  await expect(page.locator('button[aria-controls]').filter({ hasText: 'Einladen' })).toHaveCount(0);
  await expect(page.getByText(/sortiert nach Laden/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Einkaufsliste anlegen' })).toBeEnabled();

  await mount(page, 'einkaufDa');
  await page.getByRole('radio', { name: 'Einkaufsliste' }).click();
  await expect(page.getByText('Du hast schon eine Einkaufsliste — sie steht unter „Listen“.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Einkaufsliste anlegen' })).toBeDisabled();
});
