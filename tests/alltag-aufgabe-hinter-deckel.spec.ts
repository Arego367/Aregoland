import { test, expect, type Page } from '@playwright/test';

/**
 * A task behind the cap of the „Aufgaben" card (5 Day Module.md 5.59, 3576; fixed height since 4698).
 *
 * **Why this run exists.** The card shows at most three open tasks; the rest
 * stood in a plain line „+N weitere Aufgaben" that nothing could open. A fourth
 * task made through „Neue Aufgabe" was saved and synced — and appeared nowhere:
 * the only trace was the number in that line going up. Aras reported it as
 * „Ich kann keine Aufgabe erstellen" (Support #115).
 *
 * Measured is what a person sees: the title on the screen, not the store. Two
 * cases, because they break apart: the line has to OPEN (old tasks behind the
 * cap), and a task just made has to show WITHOUT the person opening anything.
 */

async function openAlltag(page: Page, seed: string[]): Promise<void> {
  // Only Vite behind the test address — the same stand-ins as `alltag-heute.spec.ts`.
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  await page.evaluate(async (titles) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Deckel Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' });
    // 3897b: the task store runs in the core's cards module.
    await (await import('/src/app/lib/core/app-core.ts')).whenCards();
    const { addTask } = await import('/src/app/lib/tasks.ts');
    for (const title of titles) addTask({ title });
  }, seed);
  await page.goto('/');
  await page.getByTestId('dashboard-tile-calendar').click();
  await expect(page.getByRole('button', { name: 'Neue Aufgabe' })).toBeVisible();
}

// 4698 (card 0.1.119): the cap is a fixed height now — the card is as high as
// „Aufgaben auf einmal" (default 3) cards without photos and the rest scrolls
// inside it. Nothing hides behind a row any more; what was measured stays the
// same: every task is reachable, and one just made is there at once.

test('the list is as high as three cards; the fourth is reached by scrolling inside it', async ({ page }) => {
  await openAlltag(page, ['Prüf-A', 'Prüf-B', 'Prüf-C', 'Prüf-D']);
  await expect(page.getByRole('button', { name: /weitere Aufgabe/ })).toHaveCount(0);
  const list = page.getByRole('region', { name: 'Aufgaben' });
  await expect.poll(() => list.evaluate((el) => el.scrollHeight > el.clientHeight + 1)).toBe(true);
  const d = list.getByText('Prüf-D', { exact: true });
  await d.scrollIntoViewIfNeeded();
  await expect(d).toBeInViewport();
});

test('a task just made shows without opening anything', async ({ page }) => {
  await openAlltag(page, ['Alt-A', 'Alt-B', 'Alt-C']);
  await page.getByRole('button', { name: 'Neue Aufgabe' }).click();
  // 4873 (0.1.120): on a wide window the task page stands beside the day view,
  // which stays usable — so the title field is the task page's, not the first on the page.
  await page.locator('[data-task-page]').getByRole('textbox').first().fill('Ganz-Neu');
  await page.getByRole('button', { name: 'Aufgabe erstellen' }).last().click();
  await expect(page.getByText('Ganz-Neu', { exact: true })).toBeVisible();
});
