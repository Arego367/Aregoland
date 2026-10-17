import { test, expect, type Page } from '@playwright/test';

/**
 * „Neues Anliegen" on its own (SupportNewRequestTab, 3295m; 3372e test gap).
 * support-window-diagnostics.spec.ts drives the diagnostics switch and a send
 * through the real Help screen; this holds what that run never meets:
 *
 *   N1 a refusal keeps the text in the field and says why under „Senden"
 *   N2 the same message retried keeps its request id (the server then answers
 *      with the ticket that already stands, 2786d); a changed text gets a new one
 *   N3 a send hands the server's ticket to the caller and stores the request
 *   N4 too long: the field says the limit and „Senden" stays off; empty: off too
 *   N5 a file of another type is refused by name, an image is listed and can
 *      be taken out again
 *
 * The server is page.route. Runs against the dev server of THIS work folder.
 */

const HOST = '#support-new-host';
const T1 = 'a'.repeat(32);

type Sent = { id: string | null; body: Record<string, unknown> };

async function mount(page: Page, answers: Array<{ status: number; json: unknown }>): Promise<Sent[]> {
  const sent: Sent[] = [];
  await page.route('**/support/message', async (r) => {
    sent.push({ id: r.request().headers()['x-support-request'] ?? null, body: r.request().postDataJSON() as Record<string, unknown> });
    const a = answers[Math.min(sent.length - 1, answers.length - 1)];
    await r.fulfill({ status: a.status, json: a.json });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    let m: typeof import('./support-new-request.mount');
    try {
      m = await import('/tests/support-new-request.mount.ts');
    } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
    await m.mountNewRequest();
  });
  await expect(page.locator(HOST).getByLabel('Dein Anliegen')).toBeVisible();
  return sent;
}

const field = (page: Page) => page.locator(HOST).getByLabel('Dein Anliegen');
const send = (page: Page) => page.locator(HOST).getByRole('button', { name: 'Senden' });

test('a refusal keeps the text, a retry keeps the id, a change gets a new one, a send hands the ticket on', async ({ page }) => {
  const sent = await mount(page, [
    { status: 429, json: { error: 'rate_limited' } },
    { status: 503, json: { error: 'unavailable' } },
    { status: 503, json: { error: 'unavailable' } },
    { status: 200, json: { ok: true, ticket: T1, attachmentsMissing: 0 } },
  ]);
  await field(page).fill('Kalender zeigt nichts\nSeit heute früh.');
  await send(page).click();
  await expect(page.locator(HOST)).toContainText('Du hast gerade mehrere Nachrichten geschickt.');
  await expect(field(page)).toHaveValue('Kalender zeigt nichts\nSeit heute früh.');

  await send(page).click();
  await expect.poll(() => sent.length).toBe(2);
  await expect(page.locator(HOST)).toContainText('Der Support ist gerade nicht erreichbar');
  expect(sent[1].id).toBe(sent[0].id);

  await field(page).fill('Kalender zeigt nichts\nSeit heute früh. Auch nach Neustart.');
  await send(page).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2].id).not.toBe(sent[1].id);

  await send(page).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __sent: string[] }).__sent)).toEqual([T1]);
  expect(sent[3].id).toBe(sent[2].id);
  const stored = await page.evaluate(async () => (await import('/tests/support-new-request.mount.ts')).storedTickets());
  expect(stored).toEqual([{ ticket: T1, text: 'Kalender zeigt nichts\nSeit heute früh. Auch nach Neustart.' }]);
});

test('too long: the field names the limit and nothing can be sent; empty: nothing either', async ({ page }) => {
  const sent = await mount(page, [{ status: 200, json: { ok: true, ticket: T1 } }]);
  await expect(send(page)).toBeDisabled();
  await expect(page.locator(HOST)).toContainText('Schreib zuerst etwas.');
  await field(page).fill('x'.repeat(4001));
  await expect(page.locator(HOST)).toContainText('Die Nachricht ist zu lang — höchstens 4000 Zeichen.');
  await expect(send(page)).toBeDisabled();
  await field(page).fill('x'.repeat(4000));
  await expect(send(page)).toBeEnabled();
  expect(sent).toHaveLength(0);
});

test('another file type is refused, an image is listed and can be taken out', async ({ page }) => {
  await mount(page, [{ status: 200, json: { ok: true, ticket: T1 } }]);
  const input = page.locator(`${HOST} input[type="file"]`);
  await input.setInputFiles({ name: 'notiz.txt', mimeType: 'text/plain', buffer: Buffer.from('hallo') });
  await expect(page.locator(HOST)).toContainText('Nur Bilder (JPG, PNG, WebP) und PDF gehen mit.');
  await expect(page.locator(HOST).getByRole('button', { name: 'notiz.txt entfernen' })).toHaveCount(0);

  await input.setInputFiles({ name: 'bild.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) });
  await expect(page.locator(HOST).getByRole('button', { name: 'bild.png entfernen' })).toBeVisible();
  await expect(page.locator(HOST)).not.toContainText('Nur Bilder (JPG, PNG, WebP) und PDF gehen mit.');
  await page.locator(HOST).getByRole('button', { name: 'bild.png entfernen' }).click();
  await expect(page.locator(HOST).getByRole('button', { name: 'bild.png entfernen' })).toHaveCount(0);
});
