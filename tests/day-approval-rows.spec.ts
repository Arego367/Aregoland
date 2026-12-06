import { test, expect, type Page } from '@playwright/test';

/**
 * Shared and approval tasks in the day view (3203a, `5 Day Module.md` 5.60/5.66).
 *
 * - P8-3: a member who reported an occurrence of an approval SERIES can take the
 *   report back with a tap, as for a one-off approval task. Before, the tap on a
 *   reported occurrence did nothing.
 * - P8-4: the owner who does not take part (5.66) sees the task done when all
 *   members are done, and open while one is not — the master record's own
 *   (mirrored) status is not read.
 * - P8-2: that owner has no own status to snooze — holding the row opens no
 *   (empty) snooze menu; a plain task of mine still has it.
 *
 * Measured mutants, each red on its own case only:
 *   the withdraw tap returns early (pre-3203)         -> withdraw case
 *   `ownerOnly` off in the day filter (pre-3203)      -> „open while one member is not"
 *   the owner-only row gets snooze actions            -> hold case
 *   AppContextMenu opens with no actions              -> hold case
 * Shipped: tests/mutants/tests/day-approval-rows.spec.ts.patch (`ownerOnly` off).
 *
 * Runs against the dev server of THIS work folder (playwright.config.ts).
 */

const MOUNT = '/tests/day-approval-rows.mount.ts';
type Mod = Record<string, (...a: unknown[]) => unknown>;

async function call<T = unknown>(page: Page, name: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(async ({ path, name, args }) => {
    let m: Mod;
    try {
      m = (await import(path)) as unknown as Mod;
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    return await m[name](...args);
  }, { path: MOUNT, name, args }) as Promise<T>;
}

const host = (page: Page) => page.locator('#day-approval-rows-host');
// 3300c: a task is a card; its title button is named after the task.
const row = (page: Page, title: string) => host(page).getByRole('button', { name: `„${title}“ öffnen` });

test('A reported occurrence of an approval series is taken back with a tap', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountDay', 'withdraw');
  await expect(host(page).getByText('Wartet auf Bestätigung')).toBeVisible();
  await host(page).getByRole('button', { name: 'Erledigungs-Meldung zurückziehen' }).click();
  await expect(host(page).getByText('Wartet auf Bestätigung')).toHaveCount(0);
  const day = await call<string>(page, 'todayIso');
  const entry = await call<{ status: string; pendingApprovals?: Record<string, unknown> } | null>(page, 'myEntry');
  expect(entry?.status).toBe('open');
  expect(entry?.pendingApprovals?.[day]).toBeUndefined();
});

test('The owner who does not take part sees the task done once all members are', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountDay', 'ownerOnly');
  // Master record still says „open"; both members are done today.
  await expect(host(page).getByRole('button', { name: /^Aufgaben / })).toHaveAccessibleName('Aufgaben 1 offen · 2 insgesamt');
});

test('… and open while one member is not done yet, whatever the master record says', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountDay', 'ownerOnlyOpen');
  // The master's stale „done" two days ago would hang the task on that day and
  // take it off today; the members' state keeps it here, open.
  await expect(row(page, 'Müll rausbringen')).toBeVisible();
  await expect(host(page).getByRole('button', { name: /^Aufgaben / })).toHaveAccessibleName('Aufgaben 2 offen · 2 insgesamt');
});

test('The owner-only card offers no „Verschieben"; a plain task of mine still has one', async ({ page }) => {
  await page.goto('/');
  await call(page, 'mountDay', 'hold');
  // 3300c: snoozing runs through the card's „Verschieben", not a hold.
  // 5812ar (0.1.124): it opens the page „Verschieben"; back closes it.
  await host(page).getByRole('button', { name: 'Blumen gießen: Verschieben' }).click();
  const snooze = page.locator('[data-snooze-page]');
  await expect(snooze.getByRole('button', { name: 'Auf morgen' })).toBeVisible();
  await snooze.getByRole('button', { name: 'Zurück', exact: true }).click();
  await expect(snooze).toHaveCount(0);
  await expect(row(page, 'Müll rausbringen')).toBeVisible();
  await expect(host(page).getByRole('button', { name: 'Müll rausbringen: Verschieben' })).toHaveCount(0);
});
