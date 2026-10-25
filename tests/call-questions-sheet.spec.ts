import { test, expect, type Page } from '@playwright/test';

/**
 * 556 — Questions in the house call: the „Fragen" button in the call bar and
 * its sheet (`Live-Fragen-556.html`). Mounted with the real overlay and a
 * fixed set of questions; the protocol under it has its own smoke
 * (`signaling-server/call-questions.smoke.mjs`).
 */

async function mount(page: Page, opts: { moderator: boolean; votesBlocked?: boolean; approval?: boolean }) {
  await page.goto('/');
  await page.evaluate(async (o) => {
    const m = await import('/tests/call-questions-sheet.mount.ts');
    await m.mountQuestions(o);
  }, opts);
}
const fired = (page: Page) => page.evaluate(async () => (await import('/tests/call-questions-sheet.mount.ts')).fired.slice());

test('member: button counts open questions, sheet sorts by votes, anonymous stays anonymous', async ({ page }) => {
  await mount(page, { moderator: false });
  // q1, q2, q3 open — the answered one does not count.
  await page.getByRole('button', { name: 'Fragen, 3 offen' }).click();
  const sheet = page.getByRole('dialog', { name: 'Fragen' });
  await expect(sheet).toBeVisible();
  // The sheet stands above the call overlay (z-[100]): its title takes the tap point.
  // Measure only once it stands still — mid slide-in the title moves up after the
  // box was read, and the point then hits a question row (3880).
  await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  const title = sheet.getByRole('heading', { name: 'Fragen' });
  const box = await title.boundingBox();
  // The open dialog sets `pointer-events: none` on <body>, which the call overlay
  // inherits, and elementFromPoint skips such elements — the probe would never see
  // the overlay. Lift it for the probe only, so the probe measures the stacking.
  const topmost = await page.evaluate(([x, y]) => {
    const was = document.body.style.pointerEvents;
    document.body.style.pointerEvents = 'auto';
    const text = document.elementFromPoint(x, y)?.textContent ?? '';
    document.body.style.pointerEvents = was;
    return text;
  }, [box!.x + 5, box!.y + box!.height / 2]);
  expect(topmost).toContain('Fragen');
  const texts = await sheet.locator('p.text-sm.text-fg').allTextContents();
  expect(texts.slice(0, 3)).toEqual(['Gibt es Parkplätze?', 'Wann ist das Sommerfest?', 'Meine eigene Frage']);
  await expect(sheet.getByText('Anonym', { exact: true })).toBeVisible();
  await expect(sheet.getByText('Du · anonym')).toBeVisible();
  await expect(sheet.getByText('Karin')).toBeVisible();
  // No moderator controls, no gear, no held or hidden fold.
  await expect(sheet.getByRole('button', { name: 'Jetzt dran' })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Einstellungen' })).toHaveCount(0);
  await expect(sheet.getByText(/Ausgeblendet/)).toHaveCount(0);
  // Answered folds.
  await expect(sheet.getByText('Schon beantwortet')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Beantwortet · 1' }).click();
  await expect(sheet.getByText('Schon beantwortet')).toBeVisible();
  // Vote = the like button.
  const likes = sheet.getByRole('button', { name: 'Gefällt mir' });
  await expect(likes).toHaveCount(3);
  await likes.first().click();
  // Ask anonymously: the line says who sees the name.
  await sheet.getByRole('switch', { name: 'Anonym fragen' }).click();
  await expect(sheet.getByText('Niemand sieht deinen Namen, auch der Moderator nicht.')).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Deine Frage' }).fill('Wer bringt Kuchen?');
  await sheet.getByRole('button', { name: 'Frage senden' }).click();
  await expect(sheet.getByRole('textbox', { name: 'Deine Frage' })).toHaveValue('');
  expect(await fired(page)).toEqual(['vote:q2:true', 'ask:anon:Wer bringt Kuchen?']);
});

test('moderator: held ones on top, now → answered, hide, gear switch', async ({ page }) => {
  await mount(page, { moderator: true });
  // Open 3 + 1 waiting.
  await page.getByRole('button', { name: 'Fragen, 4 offen' }).click();
  const sheet = page.getByRole('dialog', { name: 'Fragen' });
  await expect(sheet.getByText('Wartet auf Freigabe · 1')).toBeVisible();
  await expect(sheet.getByText('Sichtbar für alle')).toBeVisible();
  await expect(sheet.getByText('Thomas')).toBeVisible();
  await sheet.getByRole('button', { name: 'Freigeben' }).click();
  await sheet.getByRole('button', { name: 'Jetzt dran' }).first().click();
  await sheet.getByRole('button', { name: 'Ausblenden' }).first().click();
  await sheet.getByRole('button', { name: 'Ausgeblendet · 1' }).click();
  await sheet.getByRole('button', { name: 'Wieder zeigen' }).click();
  await sheet.getByRole('button', { name: 'Einstellungen' }).click();
  await page.getByRole('menuitem', { name: /Fragen erst freigeben/ }).click();
  expect(await fired(page)).toEqual(['mod:q5:approve', 'mod:q2:now', 'mod:q2:hide', 'mod:q6:unhide', 'approval:true']);
});

test('moderator with approval on: the line says who sees new ones', async ({ page }) => {
  await mount(page, { moderator: true, approval: true });
  await page.getByRole('button', { name: /^Fragen/ }).click();
  await expect(page.getByText('Neue Fragen siehst nur du, bis du sie freigibst.')).toBeVisible();
});

test('child with votes off: no vote button and no counts, asking stays', async ({ page }) => {
  await mount(page, { moderator: false, votesBlocked: true });
  await page.getByRole('button', { name: 'Fragen, 3 offen' }).click();
  const sheet = page.getByRole('dialog', { name: 'Fragen' });
  await expect(sheet.getByRole('button', { name: 'Gefällt mir' })).toHaveCount(0);
  await expect(sheet.getByText('5', { exact: true })).toHaveCount(0);
  await expect(sheet.getByRole('textbox', { name: 'Deine Frage' })).toBeVisible();
});
