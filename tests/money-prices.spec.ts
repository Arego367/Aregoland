/**
 * 3527 (Card 9.9): Geld zeigt zwei Aufklapp-Karten, „Preise" und „Spenden".
 * Beim Betreten sind beide zu, eine geöffnet schließt die andere. In „Preise"
 * stehen drei Kacheln (12 Monate vorgewählt), der Knopf nennt die Wahl und
 * öffnet das Entwicklungs-Fenster — gekauft wird nichts.
 * Dessen Verweis „Aregoland unterstützen" öffnet hier die Spenden-Karte.
 *
 * Mountet den echten Schirm über `copy-refused.mount.ts`.
 */
import { test, expect, type Page } from '@playwright/test';

async function openMoney(page: Page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const mod = await import('/tests/copy-refused.mount.ts');
    await mod.mountMoney('ok');
  });
  const host = page.locator('#copy-refused-host');
  await expect(host.getByRole('button', { name: 'Preise' })).toBeVisible();
  return host;
}

test('beide Karten zu, eine offen schließt die andere', async ({ page }) => {
  const host = await openMoney(page);
  const prices = host.getByRole('button', { name: 'Preise' });
  const donate = host.getByRole('button', { name: 'Spenden' });
  await expect(prices).toHaveAttribute('aria-expanded', 'false');
  await expect(donate).toHaveAttribute('aria-expanded', 'false');
  await expect(host.getByRole('button', { name: 'Kontonummer kopieren' })).toHaveCount(0);

  await prices.click();
  await expect(prices).toHaveAttribute('aria-expanded', 'true');
  await donate.click();
  await expect(donate).toHaveAttribute('aria-expanded', 'true');
  await expect(prices).toHaveAttribute('aria-expanded', 'false');
  await expect(host.getByRole('radiogroup', { name: 'Zeitraum wählen' })).toHaveCount(0);
});

test('Kacheln, Wahl im Knopf, „Kaufen" öffnet das Fenster', async ({ page }) => {
  const host = await openMoney(page);
  await host.getByRole('button', { name: 'Preise' }).click();
  const group = host.getByRole('radiogroup', { name: 'Zeitraum wählen' });
  await expect(group.getByRole('radio')).toHaveCount(3);
  await expect(group.getByRole('radio', { name: /12 Monate/ })).toHaveAttribute('aria-checked', 'true');
  await expect(group.getByRole('radio', { name: /12 Monate/ })).toContainText('Bestpreis');
  await expect(group.getByRole('radio', { name: /12 Monate/ })).toContainText('−33 %');
  await expect(group.getByRole('radio', { name: /6 Monate/ })).toContainText('0,75 € / Monat');

  await group.getByRole('radio', { name: /6 Monate/ }).click();
  await expect(group.getByRole('radio', { name: /6 Monate/ })).toHaveAttribute('aria-checked', 'true');
  const buy = host.getByRole('button', { name: /^Kaufen · 4,50\s€ für 6 Monate$/ });
  await expect(buy).toBeVisible();

  await buy.click();
  const dialog = page.getByRole('dialog', { name: 'Zurzeit kostet es nichts' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  // Nichts passiert danach: die Wahl steht, der Knopf auch — kein Kauf-Zustand.
  await expect(group.getByRole('radio', { name: /6 Monate/ })).toHaveAttribute('aria-checked', 'true');
  await expect(buy).toBeVisible();
});

test('„Aregoland unterstützen" im Fenster öffnet die Spenden-Karte', async ({ page }) => {
  const host = await openMoney(page);
  await host.getByRole('button', { name: 'Preise' }).click();
  await host.getByRole('button', { name: /^Kaufen ·/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Zurzeit kostet es nichts' });
  await dialog.getByRole('button', { name: 'Aregoland unterstützen' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(host.getByRole('button', { name: 'Spenden' })).toHaveAttribute('aria-expanded', 'true');
  await expect(host.getByRole('button', { name: 'Preise' })).toHaveAttribute('aria-expanded', 'false');
  await expect(host.getByRole('button', { name: 'Kontonummer kopieren' })).toBeVisible();
});
