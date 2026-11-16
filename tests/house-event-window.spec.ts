/**
 * 4699y (card 0.1.121 „House"): „Termin hinzufügen" in a house opens the one
 * appointment window — the house's members (no anteroom guest) all ticked,
 * „Für alle im Haus sichtbar" on; what it saves holds the time window, the
 * people and the switch; a tap opens „Termin bearbeiten" with Löschen ·
 * Duplizieren; the house's own form („Wer sieht den Termin?") is gone.
 *
 * Runs as:  npx playwright test tests/house-event-window.spec.ts
 */
import { test, expect, type Page } from '@playwright/test';

const MOUNT = '/tests/house-event-window.mount.ts';

async function call<T = unknown>(page: Page, name: string): Promise<T> {
  return page.evaluate(async ({ path, name }) => {
    const m = (await import(path)) as Record<string, () => unknown>;
    return await m[name]();
  }, { path: MOUNT, name }) as Promise<T>;
}

test('house: the one window, members ticked, switch, edit, copy, delete', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mount');
  await page.getByRole('button', { name: 'Termin hinzufügen' }).click();
  await expect(page.getByRole('heading', { name: 'Neuer Termin' })).toBeVisible();
  await expect(page.getByText('Wer sieht den Termin?')).toHaveCount(0);
  await expect(page.getByText('Nur Mitglieder von Prüfhaus · voreingestellt: alle')).toBeVisible();
  await expect(page.getByText('Alle aus Prüfhaus')).toBeVisible();
  await expect(page.getByText('Für alle im Haus sichtbar')).toBeVisible();
  await page.getByRole('textbox', { name: 'Titel' }).first().fill('Sommerfest');
  await page.getByRole('switch', { name: /Für alle im Haus sichtbar/ }).click();
  await page.getByRole('button', { name: 'Termin erstellen' }).click();
  await expect.poll(async () => (await call<{ title: string }[]>(page, 'saved')).length).toBe(1);
  const [p] = await call<{ title: string; people: string[]; visibleToAll: boolean; duration: string }[]>(page, 'saved');
  expect(p.title).toBe('Sommerfest');
  expect(p.visibleToAll).toBe(false);
  expect([...p.people].sort()).toEqual(['aaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbb', 'cccccccccccccccccccccccc']);
  expect(p.duration).toBeTruthy();

  await page.getByRole('button', { name: 'Termin Sommerfest öffnen' }).click();
  await expect(page.getByRole('heading', { name: 'Termin bearbeiten' })).toBeVisible();
  await page.getByRole('button', { name: 'Duplizieren' }).click();
  await expect(page.getByRole('heading', { name: 'Neuer Termin' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Titel' }).first()).toHaveValue('Sommerfest (Kopie)');
  await page.getByRole('button', { name: 'Termin erstellen' }).click();
  await expect.poll(async () => (await call<unknown[]>(page, 'saved')).length).toBe(2);

  await page.getByRole('button', { name: 'Termin Sommerfest (Kopie) öffnen' }).click();
  await page.getByRole('button', { name: 'Löschen', exact: true }).last().click();
  for (let i = 0; i < 3; i++) {
    const yes = page.getByRole('alertdialog').last().getByRole('button', { name: /^(Löschen|Ja, )/ }).last();
    if (await yes.isVisible().catch(() => false)) await yes.click();
    await page.waitForTimeout(300);
  }
  await expect.poll(async () => (await call<{ title: string }[]>(page, 'saved')).map((x) => x.title)).toEqual(['Sommerfest']);
});
