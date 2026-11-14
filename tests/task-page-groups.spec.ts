import { test, expect, type Page } from '@playwright/test';

/**
 * The page „Neue Aufgabe“ built like „Neuer Termin“ (4390, card 5.39 and
 * 0.1.113 „second round“): the groups „Wann“ and „Was“ (4894; „Für wen“ only
 * with somebody to invite) stand open,
 * everything rarely touched sits in ONE closed card „Weitere Angaben“ whose
 * line says the values; repetition is the appointment's switch; one main
 * action „Aufgabe erstellen“, never disabled — untitled the task is saved as
 * „Aufgabe“; no gear in the header.
 *
 * Measured is what a person sees: the group heads and the card in the role
 * tree, the card's line, the switch and its fields, and what the page hands
 * to `onSave`.
 *
 * Cases: `task-color-none.mount.ts` (the real editor; `neu` = a new task,
 * `merkt` = a new task that keeps what it hands to `onSave` in `window.taskSaved`).
 */

const MOUNT = '/tests/task-color-none.mount.ts';

async function mount(page: Page, due = '', fall: 'neu' | 'merkt' = 'neu'): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ modul, id }) => {
      const m = (await import(modul)) as { mountCase: (id: string, dark: boolean) => Promise<void> };
      await m.mountCase(id, false);
    },
    { modul: MOUNT, id: fall },
  );
  await expect(page.getByRole('button', { name: 'Aufgabe erstellen' })).toBeVisible({ timeout: 10_000 });
  if (due) await page.getByLabel('Fälligkeitsdatum', { exact: true }).fill(due);
}

test('two open groups, one closed card with the values, no gear', async ({ page }) => {
  await mount(page);
  await expect(page.getByRole('heading', { name: 'Wann' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Was', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Titel' })).toBeVisible();
  await expect(page.getByLabel('Beschreibung (optional)')).toBeVisible();
  const more = page.getByRole('button', { name: /^Weitere Angaben/ });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  // 4894: a new task starts with one reminder „Am Fälligkeitstag", 09:00.
  await expect(more).toContainText('5 · normal · Am Fälligkeitstag, 09:00 · Keine Farbe');
  await expect(page.getByRole('button', { name: 'Neue Aufgabe einstellen' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Abbrechen' })).toHaveCount(0);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  // The heads inside, in the order of the sheet (no time block without one).
  const heads = await page.evaluate(() => {
    const card = document.querySelector('[aria-controls][aria-expanded="true"]')!;
    const body = document.getElementById(card.getAttribute('aria-controls')!)!;
    return [...body.querySelectorAll('p.text-xs.font-bold')].map((p) => p.textContent!.trim());
  });
  expect(heads).toEqual(['Erinnerung', 'Priorität', 'Liste', 'Farbe', 'Wartet auf …']);
});

test('without a due date the switch is grey and says why', async ({ page }) => {
  await mount(page);
  const sw = page.getByRole('switch', { name: 'Wiederholen' });
  await expect(sw).toBeDisabled();
  await expect(page.getByText('Wiederholung braucht ein Fälligkeitsdatum als Anker.')).toBeVisible();
});

test('with a due date the switch opens „Alle“, the weekdays with its day, „Endet“', async ({ page }) => {
  await mount(page, '04.11.2026');
  await page.getByRole('switch', { name: 'Wiederholen' }).click();
  await expect(page.getByText('Alle', { exact: true })).toBeVisible();
  // 2026-11-04 is a Wednesday: its pill is chosen from the start.
  await expect(page.getByRole('button', { name: 'Mittwoch' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('radiogroup', { name: 'Endet' })).toBeVisible();
  await expect(page.getByRole('switch', { name: /Mit Prio/ })).toBeVisible();
});

test('untitled, the one action saves it as „Aufgabe“ with the repetition', async ({ page }) => {
  await mount(page, '04.11.2026', 'merkt');
  const create = page.getByRole('button', { name: 'Aufgabe erstellen' });
  await expect(create).toBeEnabled();
  await page.getByRole('switch', { name: 'Wiederholen' }).click();
  await create.click();
  const saved = await page.evaluate(() => (window as unknown as { taskSaved: { title: string; recurrence?: string }[] }).taskSaved);
  expect(saved).toHaveLength(1);
  expect(saved[0].title).toBe('Aufgabe');
  expect(saved[0].recurrence).toMatch(/FREQ=WEEKLY/);
  expect(saved[0].recurrence).toMatch(/BYDAY=WE/);
});
