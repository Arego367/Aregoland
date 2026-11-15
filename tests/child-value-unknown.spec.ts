import { test, expect, type Page } from '@playwright/test';

/**
 * A value this device does not know (`0 App Module.md` 0.1.65), on the real
 * Family tab.
 *
 * The finding this holds: with an empty mirror the guardian read „Links
 * erlauben — Aus" while the child could open links, and the switch could only
 * send the opposite of what it showed — „Aus" was not sendable at all. So the
 * run measures the RESULT of a tap (the value this device now holds and that
 * went to `/child-settings/update`), not just the label.
 *
 * Three things, each needed for the others to mean anything:
 *  1. empty mirror → the row says „Auf diesem Gerät nicht bekannt" and NO pill
 *     is checked;
 *  2. from that state BOTH directions go out — „Aus" and „An", each from a
 *     fresh empty mirror;
 *  3. counter-check: a known value lights exactly the right pill and shows its
 *     sentence. Without it (1) would also pass on a pill row that never lights.
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts). No
 * signaling, no WebRTC.
 */

const HOST = '#child-value-unknown-host';
const UNKNOWN = 'Auf diesem Gerät nicht bekannt';

async function mount(page: Page, mirror?: Record<string, unknown>): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (m) => {
    let mod: typeof import('./child-value-unknown.mount');
    try {
      mod = await import('/tests/child-value-unknown.mount.ts');
    } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
    await mod.mountChildValueUnknown({ mirror: m });
  }, mirror);
  await page.waitForSelector(`${HOST} [role="tab"]`, { state: 'visible' });
  await page.locator(`${HOST} [role="tab"]`, { hasText: 'Einstellungen' }).first().click();
  // DOM click: the section header sits outside the test viewport in this mount.
  await page.locator(HOST).getByRole('button', { name: 'Verwalter-Einstellungen', exact: true })
    .evaluate((b) => (b as HTMLElement).click());
  await page.waitForSelector(`${HOST} [role="radiogroup"][aria-label="Links erlauben"]`, { state: 'attached' });
}

function group(page: Page, title: string) {
  return page.locator(`${HOST} [role="radiogroup"][aria-label="${title}"]`);
}

/** The pill states of one row, e.g. { An: 'false', Aus: 'true' }. */
async function pills(page: Page, title: string): Promise<Record<string, string | null>> {
  return group(page, title).locator('[role="radio"]').evaluateAll((els) =>
    Object.fromEntries(els.map((e) => [e.textContent?.trim() ?? '', e.getAttribute('aria-checked')])));
}

/** The state line directly under a row's pills. */
async function stateLine(page: Page, title: string): Promise<string> {
  return group(page, title).evaluate((g) => (g.nextElementSibling as HTMLElement | null)?.innerText.trim() ?? '');
}

async function tapPill(page: Page, title: string, label: 'An' | 'Aus'): Promise<void> {
  await group(page, title).locator('[role="radio"]', { hasText: label })
    .evaluate((b) => (b as HTMLElement).click());
}

async function mirror(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(async () => (await import('/tests/child-value-unknown.mount.ts')).mirrorEntry());
}

async function sent(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await import('/tests/child-value-unknown.mount.ts')).sentUrls());
}

// 4703f: the „Anrufe" switch was removed; „Nachrichten von Unbekannten" is a
// choice row of the same kind.
const ROWS = ['Nachrichten von Unbekannten', 'Gefällt-mir im Haus', 'Links erlauben', 'Häuser finden'] as const;

test('empty mirror: every choice row says it does not know, and no pill is lit', async ({ page }) => {
  await mount(page);
  for (const row of ROWS) {
    expect(await pills(page, row), row).toEqual({ An: 'false', Aus: 'false' });
    expect(await stateLine(page, row), row).toBe(UNKNOWN);
  }
  // The card says once why a row can be unknown.
  await expect(page.locator(`${HOST} p`, { hasText: 'Einstellungen für das Kinderkonto ändern.' }).first())
    .toContainText('Was ein anderer Verwalter eingestellt hat, steht hier erst, wenn es dieses Gerät erreicht hat.');
  // The contact list does not read as „nothing released".
  await page.locator(HOST).getByRole('button', { name: 'Kontakte freigeben', exact: true })
    .evaluate((b) => (b as HTMLElement).click());
  await expect(page.locator(HOST)).toContainText('Welche Kontakte schon freigegeben sind, weiß dieses Gerät nicht.');
});

test('from unknown, „Aus" goes out — the dead end the finding was about', async ({ page }) => {
  await mount(page);
  await tapPill(page, 'Links erlauben', 'Aus');
  await expect.poll(async () => (await mirror(page))?.allow_links).toBe(false);
  await expect.poll(async () => (await sent(page)).some((u) => u.includes('/child-settings/update'))).toBe(true);
  expect(await pills(page, 'Links erlauben')).toEqual({ An: 'false', Aus: 'true' });
  expect(await stateLine(page, 'Links erlauben')).toBe('Aus — Links werden deinem Kind nur als Text gezeigt');
});

test('from unknown, „An" goes out too', async ({ page }) => {
  await mount(page);
  await tapPill(page, 'Gefällt-mir im Haus', 'An');
  await expect.poll(async () => (await mirror(page))?.room_likes).toBe(true);
  await expect.poll(async () => (await sent(page)).some((u) => u.includes('/child-settings/update'))).toBe(true);
  expect(await pills(page, 'Gefällt-mir im Haus')).toEqual({ An: 'true', Aus: 'false' });
});

test('counter-check: a known value lights exactly the right pill', async ({ page }) => {
  const at = '2026-09-17T08:00:00.000Z';
  await mount(page, {
    allow_links: true, room_likes: false, space_search: false,
    _at: { allow_links: at, room_likes: at, space_search: at },
  });
  expect(await pills(page, 'Links erlauben')).toEqual({ An: 'true', Aus: 'false' });
  expect(await stateLine(page, 'Links erlauben')).toBe('Dein Kind kann Links antippen und öffnen');
  expect(await pills(page, 'Gefällt-mir im Haus')).toEqual({ An: 'false', Aus: 'true' });
  expect(await stateLine(page, 'Gefällt-mir im Haus')).toBe('Aus — keine Gefällt-mir-Zähler im Haus');
  expect(await pills(page, 'Häuser finden')).toEqual({ An: 'false', Aus: 'true' });
  // A row still unknown next to known ones keeps saying so.
  expect(await pills(page, 'Nachrichten von Unbekannten')).toEqual({ An: 'false', Aus: 'false' });
  expect(await stateLine(page, 'Nachrichten von Unbekannten')).toBe(UNKNOWN);
  // Tapping the pill that is already lit sends nothing.
  await tapPill(page, 'Links erlauben', 'An');
  await page.waitForTimeout(300);
  expect((await sent(page)).some((u) => u.includes('/child-settings/update'))).toBe(false);
});
