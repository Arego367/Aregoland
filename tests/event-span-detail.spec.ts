import { test, expect, type Page } from '@playwright/test';

/**
 * Ausgefallene Tage einer Termin-Spanne (5.4.4) — am echten Detail-Dialog.
 *
 * Der Fall: Schulung 3.–7. August, der Dienstag fällt aus. Der Termin bleibt
 * EINE Spanne vom 3. bis 7.; nur dieser Tag verschwindet. Zwei Dinge müssen
 * dafür stimmen und sind beim Klicken nicht zu sehen: der Knopf darf nur an
 * einem Tag erscheinen, der wirklich zur Spanne gehört (sonst fiele ein
 * fremder Tag aus), und das Zurücknehmen muss erreichbar bleiben — der
 * ausgefallene Tag steht ja nirgends mehr im Kalender.
 */

const SCHULUNG = {
  id: 'ev-span-1',
  title: 'Schulung',
  date: '2026-08-03',
  endDate: '2026-08-07',
  startTime: '09:00',
  duration: 'custom',
  customDurationMinutes: 480,
  reminder: 'none',
  color: 'blue',
};

async function mount(page: Page, event: Record<string, unknown>, day: string): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ ev, d }) => {
      const m = await import('/tests/event-span-detail.mount.ts');
      await m.mountDetail(ev as never, d);
    },
    { ev: event, d: day },
  );
  await page.getByText('Schulung', { exact: true }).first().waitFor();
}

async function calls(page: Page) {
  return page.evaluate(async () => {
    const m = await import('/tests/event-span-detail.mount.ts');
    return m.readCalls();
  });
}

const skipButton = (page: Page) => page.getByRole('button', { name: 'Diesen Tag ausfallen lassen' });

test('die Spanne steht im Dialog', async ({ page }) => {
  await mount(page, SCHULUNG, '2026-08-04');
  await expect(page.getByText(/Mehrtägig: 3\./), 'Spannen-Zeile fehlt').toBeVisible();
  await expect(page.getByText(/Geht über 5 Tage/), 'erklärender Satz fehlt').toBeVisible();
});

test('einen Tag ausfallen lassen meldet genau diesen Tag', async ({ page }) => {
  await mount(page, SCHULUNG, '2026-08-04');
  await skipButton(page).click();
  expect(await calls(page)).toEqual([{ kind: 'skip', date: '2026-08-04' }]);
});

test('ein Ein-Tages-Termin hat nichts auszufallen', async ({ page }) => {
  // Ohne Spanne gäbe es nichts zu überspringen — der Knopf wäre nur ein
  // zweiter Löschen-Knopf mit anderem Namen.
  await mount(page, { ...SCHULUNG, endDate: undefined }, '2026-08-03');
  await expect(skipButton(page)).toHaveCount(0);
});

test('ein bereits ausgefallener Tag lässt sich zurücknehmen', async ({ page }) => {
  // Der ausgefallene Tag steht nirgends mehr im Kalender — das Zurücknehmen
  // muss darum von einem ANDEREN Tag der Spanne aus gehen.
  await mount(page, { ...SCHULUNG, exdates: ['2026-08-04'] }, '2026-08-03');
  const zurueck = page.getByRole('button', { name: /wieder aufnehmen/ });
  await expect(zurueck, 'ausgefallener Tag wird nicht angeboten').toBeVisible();
  await zurueck.click();
  expect(await calls(page)).toEqual([{ kind: 'restore', date: '2026-08-04' }]);
});

test('am ausgefallenen Tag selbst gibt es keinen zweiten Ausfall-Knopf', async ({ page }) => {
  await mount(page, { ...SCHULUNG, exdates: ['2026-08-04'] }, '2026-08-04');
  await expect(skipButton(page)).toHaveCount(0);
});

test('ein Ausfall aus einem anderen Vorkommen steht hier nicht', async ({ page }) => {
  // Bei einer Serie hat jedes Vorkommen seine eigenen Tage. Ein Ausfall im
  // nächsten Vorkommen gehört nicht in den Dialog dieses hier.
  await mount(page, { ...SCHULUNG, rrule: 'FREQ=WEEKLY', exdates: ['2026-08-11'] }, '2026-08-04');
  await expect(page.getByRole('button', { name: /wieder aufnehmen/ })).toHaveCount(0);
});
