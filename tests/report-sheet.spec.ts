import { test, expect } from '@playwright/test';

/**
 * 3375bi — „Melden" (card 0.1.104) at the rendered window:
 *   * a reported message: the 5 messages before it are ticked, 3 older ones
 *     come with „Ältere Nachrichten zeigen (3)" and stay unticked;
 *   * nothing is required: „Meldung senden" with no choice sends — the
 *     reported message and the 5 ticked ones, no reasons, no note;
 *   * reasons are several at once; „Drohung oder Gefahr" shows 110/112;
 *   * the footer with „Meldung senden" stays in view while the list scrolls;
 *   * a refused send says so under the button and blocks nobody;
 *   * the confirmation replaces the form; „auch blockieren" blocks only after
 *     the report stands;
 *   * the chat's ⋮ menu carries „Melden" and opens the window.
 */
type Sent = { target: { kind: string; name: string; deviceId?: string }; reasons: string[]; note: string; messages: Array<{ text: string; reported: boolean; mine: boolean }> };

async function mountSheet(page: import('@playwright/test').Page, canBlock = true) {
  await page.evaluate(async (b) => {
    const m = await import('/tests/report-sheet.mount.ts');
    await m.mountSheet({ canBlock: b });
  }, canBlock);
}

test('nothing required: one tap sends the message and the 5 before it', async ({ page }) => {
  const sent: Sent[] = [];
  await page.route('**/support/report', async (route) => {
    sent.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket: 'a'.repeat(32), attachmentsMissing: 0, issue: 7 }) });
  });
  await page.goto('/');
  await mountSheet(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Nachricht melden', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Du bist dumm')).toBeVisible();
  const checks = dialog.getByRole('checkbox');
  // 5 earlier messages + 6 reasons.
  await expect(checks).toHaveCount(11);
  for (let i = 0; i < 5; i++) await expect(checks.nth(i)).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByText('Diese Nachricht und 5 weitere gehen lesbar an uns.', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Ältere Nachrichten zeigen (3)' }).click();
  await expect(checks).toHaveCount(14);
  await expect(checks.nth(0)).toHaveAttribute('aria-checked', 'false');
  // The footer is in view without scrolling.
  await expect(dialog.getByRole('button', { name: 'Meldung senden' })).toBeInViewport();
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Danke. Deine Meldung ist bei uns.')).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0].target).toEqual({ kind: 'message', name: 'Jonas Bauer', deviceId: 'AC-1111-2222-3333-4444-5555-6666' });
  expect(sent[0].reasons).toEqual([]);
  expect(sent[0].note).toBe('');
  expect(sent[0].messages.map((m) => m.text)).toEqual(['Nachricht 4', 'Nachricht 5', 'Nachricht 6', 'Nachricht 7', 'Nachricht 8', 'Du bist dumm']);
  expect(sent[0].messages.filter((m) => m.reported).map((m) => m.text)).toEqual(['Du bist dumm']);
});

test('reasons: several at once, 110/112 with „Drohung", note and block go along', async ({ page }) => {
  const sent: Sent[] = [];
  await page.route('**/support/report', async (route) => {
    sent.push(JSON.parse(route.request().postData() ?? '{}'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket: 'b'.repeat(32) }) });
  });
  await page.goto('/');
  await mountSheet(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Mobbing' }).click();
  await expect(dialog.getByText('Ruf sofort 110')).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'Drohung oder Gefahr' }).click();
  await expect(dialog.getByText('Ruf sofort 110', { exact: false })).toBeVisible();
  await dialog.getByLabel('Möchtest du noch etwas sagen? (freiwillig)').fill('Jeden Tag.');
  await dialog.getByRole('switch', { name: /Jonas auch blockieren/ }).click();
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Jonas Bauer ist blockiert.')).toBeVisible();
  expect(sent[0].reasons).toEqual(['threat', 'mobbing']);
  expect(sent[0].note).toBe('Jeden Tag.');
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  expect(await page.evaluate(() => (window as unknown as { __reportBlocked: number }).__reportBlocked)).toBe(1);
});

test('a refused send says so under the button and blocks nobody', async ({ page }) => {
  await page.route('**/support/report', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"support_unreachable"}' }));
  await page.goto('/');
  await mountSheet(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('switch', { name: /Jonas auch blockieren/ }).click();
  await dialog.getByRole('button', { name: 'Meldung senden' }).click();
  await expect(dialog.getByText('Server nicht erreichbar. Bitte versuche es später.')).toBeVisible();
  await expect(dialog.getByText('Danke. Deine Meldung ist bei uns.')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __reportBlocked: number }).__reportBlocked)).toBe(0);
});

test('the chat ⋮ menu carries „Melden" and opens the window', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/report-sheet.mount.ts');
    await m.mountChat();
  });
  await page.locator('#report-host').getByRole('button', { name: 'Menü', exact: true }).last().click();
  const item = page.getByRole('menuitem', { name: 'Melden' });
  await expect(item).toBeVisible();
  await item.click();
  await expect(page.getByRole('dialog').getByText('Testkontakt melden')).toBeVisible();
});
