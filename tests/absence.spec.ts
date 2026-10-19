import { test, expect, type Page } from '@playwright/test';

/**
 * The absence and „Um Rückruf bitten" (cover sheet 1827, drafts
 * `Abwesenheit-1827.html` and `Abwesenheit-Anruf-1827.html`), on the really
 * rendered screens.
 *
 * What the smoke (`contact-absence.smoke.mjs`) cannot see:
 *   - the profile form says where it went wrong and saves the audience
 *     through „Wer es sieht" (0.1.110) with the profile's „Speichern";
 *   - the contact's chat shows the line on top and hides it for the day;
 *   - a call to an absent contact stops at the dialog, and its „Um Rückruf
 *     bitten" goes out as the marked message — once, „Zurücknehmen" takes it back;
 *   - the asked one sees „Zurückrufen", and a call back closes the pill;
 *   - „Keine Antwort" on the latest call offers the request.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

function iso(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function de(isoDay: string): string {
  const [y, m, d] = isoDay.split('-');
  return `${d}.${m}.${y}`;
}

async function load(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    try { await import('/tests/absence.mount.ts'); } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
  });
}

test('Mein Profil: an absence with „Nur Familie" is saved with the profile', async ({ page }) => {
  await load(page);
  await page.evaluate(async () => {
    const m = await import('/tests/absence.mount.ts');
    await m.mountProfile({ firstName: 'Aras', lastName: 'Test', socialLinks: [], addresses: [], contactEntries: [], avatarBase64: null });
  });
  await page.getByRole('button', { name: 'Abwesenheit hinzufügen' }).click();
  const from = iso(10);
  const until = iso(20);
  await page.getByLabel('Ab', { exact: true }).fill(de(from));
  await page.getByLabel('Bis', { exact: true }).fill(de(iso(5)));
  await expect(page.getByText('Das Ende liegt vor dem Anfang.')).toBeVisible();
  const submit = page.locator('#absence-host').getByRole('button', { name: 'Abwesenheit hinzufügen' });
  await expect(submit).toBeDisabled();
  await page.getByLabel('Bis', { exact: true }).fill(de(until));
  await expect(page.getByText('Das Ende liegt vor dem Anfang.')).toHaveCount(0);
  await expect(page.getByText(/verschwindet sie von selbst/)).toBeVisible();
  await page.getByLabel('Text (freiwillig)').fill('Im Urlaub');

  await page.getByRole('button', { name: /Wer es sieht/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Wer es sieht' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Nur …' }).click();
  await dialog.getByRole('checkbox', { name: /Familie/ }).click();
  // Karin is in „Familie": ticked through the list, with the line that says so.
  await expect(dialog.getByRole('checkbox', { name: /Karin Wilkat/ })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByText('über Familie')).toBeVisible();
  await expect(dialog.getByText(/Wer es nicht sieht, merkt nichts/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  await expect(page.getByText('Nur Familie')).toBeVisible();

  await submit.click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  const stored = await page.evaluate(async () => (await import('/tests/absence.mount.ts')).storedAbsences()) as Array<Record<string, unknown>>;
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({ from, until, text: 'Im Urlaub', audience: { mode: 'only', lists: ['family'], contacts: [] } });
});

test('Karin\'s chat: the line on top, the call dialog and the request to call back', async ({ page }) => {
  await load(page);
  await page.evaluate(async ([a, b]) => {
    const m = await import('/tests/absence.mount.ts');
    await m.mountChat([{ id: 'k', from: a, until: b, text: 'Am Meer' }], []);
  }, [iso(-2), iso(5)]);

  const line = page.getByText(/Karin Wilkat ist vom .* nicht erreichbar\./);
  await expect(line).toBeVisible();
  await expect(page.getByText('„Am Meer“').first()).toBeVisible();
  await page.getByRole('button', { name: 'Hinweis ausblenden' }).click();
  await expect(line).toHaveCount(0);

  await page.getByRole('button', { name: 'Sprachanruf starten' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText('Karin Wilkat ist nicht erreichbar')).toBeVisible();
  for (const name of ['Nachricht schreiben', 'Um Rückruf bitten', 'Trotzdem anrufen', 'Abbrechen']) {
    await expect(dialog.getByRole('button', { name })).toBeVisible();
  }
  await dialog.getByRole('button', { name: 'Um Rückruf bitten' }).click();
  await expect(dialog).toHaveCount(0);
  const out = await page.evaluate(async () => (await import('/tests/absence.mount.ts')).sent()) as Array<Record<string, unknown>>;
  expect(out).toEqual([expect.objectContaining({ text: 'Bitte um Rückruf', callback: true })]);
  await expect(page.getByText('Bitte um Rückruf', { exact: true })).toBeVisible();

  // While it waits, the dialog does not offer it a second time.
  await page.getByRole('button', { name: 'Sprachanruf starten' }).click();
  await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Um Rückruf bitten' })).toHaveCount(0);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click();

  await page.getByRole('button', { name: 'Zurücknehmen' }).click();
  await expect(page.getByText('Bitte um Rückruf', { exact: true })).toHaveCount(0);
  const after = await page.evaluate(async () => (await import('/tests/absence.mount.ts')).sent()) as Array<Record<string, unknown>>;
  expect(after.some((x) => typeof x.deleted === 'string')).toBe(true);
});

test('the asked one: „Zurückrufen" while open, gone after the call back', async ({ page }) => {
  await load(page);
  const request = { id: 'r1', text: 'Bitte um Rückruf', sender: 'them', timestamp: '21:55', status: 'delivered', type: 'text', callbackRequest: true };
  await page.evaluate(async (h) => {
    const m = await import('/tests/absence.mount.ts');
    await m.mountChat([], h);
  }, [request]);
  await expect(page.getByText('Karin Wilkat bittet um Rückruf')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zurückrufen' })).toBeVisible();

  const called = { id: 'c1', text: '', sender: 'me', timestamp: '22:01', status: 'sent', type: 'call', callMediaType: 'audio', callDirection: 'outgoing', callDurationSeconds: 42 };
  await page.evaluate(async (h) => {
    const m = await import('/tests/absence.mount.ts');
    await m.mountChat([], h);
  }, [request, called]);
  await expect(page.getByText('Karin Wilkat bittet um Rückruf')).toHaveCount(0);
});

test('„Keine Antwort" on the latest call offers „Um Rückruf bitten"', async ({ page }) => {
  await load(page);
  const noAnswer = { id: 'c1', text: '', sender: 'me', timestamp: '21:50', status: 'sent', type: 'call', callMediaType: 'audio', callDirection: 'outgoing', callDurationSeconds: null };
  await page.evaluate(async (h) => {
    const m = await import('/tests/absence.mount.ts');
    await m.mountChat([], h);
  }, [noAnswer]);
  await expect(page.getByText('Keine Antwort')).toBeVisible();
  await page.getByRole('button', { name: 'Um Rückruf bitten' }).click();
  const out = await page.evaluate(async () => (await import('/tests/absence.mount.ts')).sent()) as Array<Record<string, unknown>>;
  expect(out).toEqual([expect.objectContaining({ callback: true })]);
  await expect(page.getByRole('button', { name: 'Um Rückruf bitten' })).toHaveCount(0);
});
