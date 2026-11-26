import { test, expect, type Page } from '@playwright/test';

/**
 * The page „Neue Aufgabe“ built like „Neuer Termin“ (4390, card 5.39 and
 * 0.1.113 „second round“): the groups „Wann“ and „Was“ (4894; „Für wen“ only
 * with somebody to invite) stand open,
 * everything rarely touched sits in ONE closed card „Weitere Angaben“ of
 * switches whose line names the ones on (5267); repetition is the appointment's switch; one main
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

test('two open groups, one closed card of switches, no gear', async ({ page }) => {
  await mount(page);
  await expect(page.getByRole('heading', { name: 'Wann' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Was', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Titel' })).toBeVisible();
  await expect(page.getByLabel('Beschreibung (optional)')).toBeVisible();
  // 5267: „Erinnerung" under „Wann" and „Farbe" under „Was", always visible.
  await expect(page.getByRole('textbox', { name: 'Uhrzeit' })).toHaveCount(1);
  await expect(page.getByRole('radiogroup', { name: 'Farbe' })).toBeVisible();
  const more = page.getByRole('button', { name: /^Weitere Angaben/ });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  // No switch on: no line under the name.
  await expect(more).toHaveText(/^Weitere Angaben$/);
  await expect(page.getByRole('button', { name: 'Neue Aufgabe einstellen' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Abbrechen' })).toHaveCount(0);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  // Only switches inside, in the order of the sheet; no heads.
  const body = async () => page.evaluate(() => {
    const card = document.querySelector('[aria-controls][aria-expanded="true"]')!;
    const el = document.getElementById(card.getAttribute('aria-controls')!)!;
    return {
      heads: [...el.querySelectorAll('p.text-xs.font-bold')].map((p) => p.textContent!.trim()),
      switches: [...el.querySelectorAll('[role=switch]')].map((b) => b.getAttribute('aria-label') ?? b.textContent!.trim()),
    };
  });
  let b = await body();
  expect(b.heads).toEqual([]);
  expect(b.switches).toEqual(['Wiederholen', 'Priorität', 'Mehrmals am Tag erledigen', 'Hängt von etwas ab', 'Gehört in eine Liste']);
  await expect(page.getByRole('switch', { name: /Mit Prio/ })).toHaveCount(0);
  // A switch shows its field only while on; the closed line names what is on.
  await page.getByRole('switch', { name: 'Hängt von etwas ab' }).click();
  b = await body();
  expect(b.switches).toEqual(['Wiederholen', 'Priorität', 'Mehrmals am Tag erledigen', 'Hängt von etwas ab', 'Wartet auf eine Aufgabe oder einen Termin', 'Gehört in eine Liste']);
  // „Vorher eine andere Aufgabe anlegen" only where the page can make one (this mount cannot).
  await page.getByRole('switch', { name: 'Priorität' }).click();
  await expect(page.getByRole('button', { name: 'Priorität', exact: true })).toBeVisible();
  await expect(more).toContainText('Priorität · Hängt ab');
});

test('a due date brings „Muss bis zu einer Uhrzeit erledigt sein" with „Bis" and its hint; saved as dueTime', async ({ page }) => {
  await mount(page, '04.11.2026', 'merkt');
  await page.getByRole('button', { name: /^Weitere Angaben/ }).click();
  await page.getByRole('switch', { name: 'Muss bis zu einer Uhrzeit erledigt sein' }).click();
  await expect(page.getByRole('textbox', { name: 'Bis' })).toHaveValue('18:00');
  await expect(page.getByText('bekommt die Person, die sie angelegt hat, eine Mitteilung', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Weitere Angaben/ })).toContainText('bis 18:00');
  await page.getByRole('button', { name: 'Aufgabe erstellen' }).click();
  const saved = await page.evaluate(() => (window as unknown as { taskSaved: { dueTime?: string; priority?: number }[] }).taskSaved);
  expect(saved[0].dueTime).toBe('18:00');
  expect(saved[0].priority).toBe(5);
});

test('„Mehrmals am Tag erledigen" without repeat: „Wie oft am Tag" is saved with the switch (5267v)', async ({ page }) => {
  await mount(page, '', 'merkt');
  await page.getByRole('button', { name: /^Weitere Angaben/ }).click();
  await page.getByRole('switch', { name: 'Mehrmals am Tag erledigen' }).click();
  const field = page.getByRole('textbox', { name: 'Wie oft am Tag' });
  await expect(field).toHaveValue('2');
  await field.fill('3');
  await expect(page.getByRole('button', { name: /^Weitere Angaben/ })).toContainText('3× am Tag');
  await page.getByRole('button', { name: 'Aufgabe erstellen' }).click();
  const saved = await page.evaluate(() => (window as unknown as { taskSaved: { allowMultiTap?: boolean; timesPerDay?: number; recurrence?: string }[] }).taskSaved);
  expect(saved[0].allowMultiTap).toBe(true);
  expect(saved[0].timesPerDay).toBe(3);
  expect(saved[0].recurrence).toBeUndefined();
});

test('without a due date the switch is grey and says why', async ({ page }) => {
  await mount(page);
  await page.getByRole('button', { name: /^Weitere Angaben/ }).click();
  const sw = page.getByRole('switch', { name: 'Wiederholen' });
  await expect(sw).toBeDisabled();
  await expect(page.getByText('Wiederholung braucht ein Fälligkeitsdatum als Anker.')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Muss bis zu einer Uhrzeit erledigt sein' })).toHaveCount(0);
});

test('with a due date the switch opens „Alle“, the weekdays with its day, „Endet“', async ({ page }) => {
  await mount(page, '04.11.2026');
  await page.getByRole('button', { name: /^Weitere Angaben/ }).click();
  await page.getByRole('switch', { name: 'Wiederholen' }).click();
  await expect(page.getByText('Alle', { exact: true })).toBeVisible();
  // 2026-11-04 is a Wednesday: its pill is chosen from the start.
  await expect(page.getByRole('button', { name: 'Mittwoch' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('radiogroup', { name: 'Endet' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Mehrmals am Tag erledigen' })).toBeVisible();
  await page.getByRole('switch', { name: 'Priorität' }).click();
  await expect(page.getByRole('switch', { name: 'Wird wichtiger, wenn sie liegen bleibt' })).toBeVisible();
});

test('untitled, the one action saves it as „Aufgabe“ with the repetition', async ({ page }) => {
  await mount(page, '04.11.2026', 'merkt');
  const create = page.getByRole('button', { name: 'Aufgabe erstellen' });
  await expect(create).toBeEnabled();
  await page.getByRole('button', { name: /^Weitere Angaben/ }).click();
  await page.getByRole('switch', { name: 'Wiederholen' }).click();
  await create.click();
  const saved = await page.evaluate(() => (window as unknown as { taskSaved: { title: string; recurrence?: string }[] }).taskSaved);
  expect(saved).toHaveLength(1);
  expect(saved[0].title).toBe('Aufgabe');
  expect(saved[0].recurrence).toMatch(/FREQ=WEEKLY/);
  expect(saved[0].recurrence).toMatch(/BYDAY=WE/);
});
