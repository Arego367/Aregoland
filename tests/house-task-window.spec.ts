import { test, expect, type Page } from '@playwright/test';

/**
 * A house task in the one window and on the one card (card 0.1.119, 4698).
 *
 * „Aufgabe hinzufügen" opens „Neue Aufgabe": only the house's members, all
 * chosen, the line „Nur Mitglieder von … · voreingestellt: alle", and none of
 * the house form's own parts (proof, tags, guests). The card then carries
 * „Person · Fälligkeit" with the state as a tag and, for its assignee,
 * „Annehmen · Verschieben · Ablehnen" → „Erledigt …" → „Wieder öffnen".
 *
 * Runs as:  npx playwright test tests/house-task-window.spec.ts
 */

const HOUSE = 'Schwimmverein Prüf';

async function mount(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/house-task-window.mount.ts');
    await m.mountHouseTasks();
  });
  await expect(page.getByRole('button', { name: 'Aufgabe hinzufügen' })).toBeVisible();
}

test('„Aufgabe hinzufügen" opens the one window with only the house\'s members', async ({ page }) => {
  await mount(page);
  await page.getByRole('button', { name: 'Aufgabe hinzufügen' }).click();
  await expect(page.getByRole('heading', { name: 'Neue Aufgabe' })).toBeVisible();
  await expect(page.getByText(`Nur Mitglieder von ${HOUSE} · voreingestellt: alle`)).toBeVisible();
  // 4894g: the members stand folded behind „Alle aus <Haus> · Ändern" — open them first.
  await expect(page.getByText(`Alle aus ${HOUSE}`)).toBeVisible();
  await page.getByRole('button', { name: 'Ändern' }).click();
  // 4894g: the group is „Für wen" and holds the house's members including me — and nobody else.
  const picker = page.getByRole('group', { name: 'Für wen' });
  await expect(picker.getByRole('checkbox')).toHaveCount(2);
  await expect(picker.getByRole('checkbox', { name: 'Aras Prüf (du)' })).toHaveAttribute('aria-checked', 'true');
  await expect(picker.getByRole('checkbox', { name: 'Petra Lang' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('Nachweis erforderlich')).toHaveCount(0);
  await expect(page.getByText('Auch für Gäste sichtbar')).toHaveCount(0);
});

test('the card: person · due with the state, then Annehmen → Erledigt → Wieder öffnen', async ({ page }) => {
  await mount(page);
  await page.getByRole('button', { name: 'Aufgabe hinzufügen' }).click();
  await page.getByRole('textbox').first().fill('Trikots waschen');
  await page.getByRole('button', { name: 'Aufgabe erstellen' }).last().click();
  const card = page.locator('[data-task-card]').filter({ hasText: 'Trikots waschen' });
  await expect(card).toContainText('Petra Lang +1');
  await expect(card).toContainText('Offen');
  await expect(card.getByRole('button', { name: 'Ablehnen' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Trikots waschen: Verschieben' })).toBeVisible();
  await card.getByRole('button', { name: 'Annehmen' }).click();
  await expect(card).toContainText('In Arbeit');
  await card.getByRole('button', { name: 'Erledigt' }).click();
  await expect(card.getByRole('button', { name: 'Wieder öffnen' })).toBeVisible();
  // Its creator taps it open to edit.
  await card.getByRole('button', { name: '„Trikots waschen“ öffnen' }).click();
  await expect(page.getByRole('heading', { name: 'Aufgabe bearbeiten' })).toBeVisible();
});
