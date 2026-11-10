/**
 * Grey placeholder rows while a list is read (4433ae, card 0 App Module 0.1.116).
 *
 * Holds: a read that ends within 150 ms shows nothing in between; a slower one
 * shows the grey rows (aria-busy, the shapes aria-hidden, pulsing) and swaps
 * to the list the instant it ends; tiles are plain squares; after 10 s the
 * rows give way to the notice „Die Liste ist noch nicht gelesen." with
 * „Neu laden", and a read that ends after all replaces the notice by the list.
 *
 * Runs as:  npx playwright test tests/reading-placeholder.spec.ts
 */
import { test, expect, type Page } from '@playwright/test';

type M = { mount: (s?: 'rows' | 'tiles') => Promise<void>; startRead: () => void; endRead: (n: number) => void };
const m = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(async ({ fn, args }) => {
    const mod = (await import('/tests/reading-placeholder.mount.ts')) as never as Record<string, (...a: unknown[]) => unknown>;
    return mod[fn](...args);
  }, { fn, args });

test('placeholder: nothing for a fast read, grey rows for a slow one, notice after 10 s', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await m(page, 'mount', 'rows');
  const host = page.locator('#reading-host-list');
  const grey = host.locator('[data-reading-placeholder]');

  // A fast read: never grey.
  await page.evaluate(async () => {
    const mod = (await import('/tests/reading-placeholder.mount.ts')) as never as M;
    const seen: boolean[] = [];
    const obs = new MutationObserver(() => seen.push(!!document.querySelector('#reading-host-list [data-reading-placeholder]')));
    obs.observe(document.getElementById('reading-host')!, { childList: true, subtree: true });
    mod.startRead();
    await new Promise((r) => setTimeout(r, 80));
    mod.endRead(3);
    await new Promise((r) => setTimeout(r, 300));
    obs.disconnect();
    (window as never as { __fastSeen: boolean[] }).__fastSeen = seen;
  });
  expect(await page.evaluate(() => (window as never as { __fastSeen: boolean[] }).__fastSeen.some(Boolean))).toBe(false);
  await expect(host.locator('[data-entry]')).toHaveCount(3);

  // A slow read: grey after 150 ms, the list the instant it ends.
  await m(page, 'startRead');
  await expect(grey).toHaveCount(1, { timeout: 1000 });
  await expect(grey).toHaveAttribute('aria-busy', 'true');
  await expect(grey.locator('[aria-hidden="true"]').first()).toHaveClass(/animate-pulse/);
  await expect(grey.locator('.rounded-full')).toHaveCount(3);
  await expect(host.getByText('Noch keine Aktivität')).toHaveCount(0);
  await m(page, 'endRead', 2);
  await expect(grey).toHaveCount(0);
  await expect(host.locator('[data-entry]')).toHaveCount(2);

  // Past 10 s: the notice; the list replaces it when the read ends after all.
  await m(page, 'startRead');
  await expect(host.getByText('Die Liste ist noch nicht gelesen.')).toBeVisible({ timeout: 12_000 });
  await expect(host.getByText('Das dauert ungewöhnlich lange. Meist hilft ein Neustart der App.')).toBeVisible();
  await expect(host.getByRole('button', { name: 'Neu laden' })).toBeVisible();
  await expect(host.getByRole('status')).toHaveCount(1);
  await m(page, 'endRead', 4);
  await expect(host.getByText('Die Liste ist noch nicht gelesen.')).toHaveCount(0);
  await expect(host.locator('[data-entry]')).toHaveCount(4);
});

test('placeholder: tiles are plain squares in the grid', async ({ page }) => {
  await page.goto('/');
  await m(page, 'mount', 'tiles');
  await m(page, 'startRead');
  const grey = page.locator('#reading-host-list [data-reading-placeholder="tiles"]');
  await expect(grey).toHaveCount(1, { timeout: 1000 });
  await expect(grey.locator('.aspect-square')).toHaveCount(3);
  await expect(grey.locator('.rounded-full')).toHaveCount(0);
});
