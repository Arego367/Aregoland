/**
 * „Neu" in the Kreis (3454, card 11.51) — in the running app.
 *
 * Aras: „Da ist was neues im Kreis" → he tapped, the Kreis opened, and nothing
 * said what was new or in which group. Checked here on the real screen:
 *   1) a group with news carries „Neu" on its row and names what is new;
 *   2) opening it marks the area that changed and takes the „Neu" off the row;
 *   3) a notification target naming the group opens that group's window,
 *      from anywhere in the app.
 *
 * Runs as:  npx playwright test tests/kreis-news.spec.ts
 */

import { test, expect, type Page } from '@playwright/test';

const GROUP_ID = 'group-3454-neu';
const GROUP_NAME = 'Sonnenhof';

async function bootApp(page: Page): Promise<void> {
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }),
  );
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }),
  );
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }),
  );
  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Aras Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
  });
}

/** A group with polls switched on and news in its polls — through the real write paths. */
async function seedGroupWithNews(page: Page): Promise<void> {
  await page.evaluate(async ({ gid, gname }) => {
    // 3642x: the record is card 11's, in the core's cards module — wait for it.
    await (await import('/src/app/lib/core/app-core.ts')).whenCards();
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    const { setGroupAreasEnabled } = await import('/src/app/lib/group-areas.ts');
    const { noteKreisNews } = await import('/src/app/lib/kreis-news.ts');
    saveGroupMeta({ id: gid, name: gname, createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [{ deviceId: 'AL-NEU-B', displayName: 'Bea', role: 'member' }]);
    savePersistedChat({
      id: gid, name: gname, avatarUrl: '', isGroup: true, lastMessage: 'Hallo',
      roomId: gid, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
    setGroupAreasEnabled(gid, ['polls'], 'self');
    noteKreisNews(gid, 'polls');
  }, { gid: GROUP_ID, gname: GROUP_NAME });
}

async function openKreis(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');
}

const row = (page: Page) => page.getByRole('button', { name: new RegExp(GROUP_NAME) }).first();

test('a group with news says „Neu" and what; opening marks the area and clears the row', async ({ page }) => {
  await bootApp(page);
  await seedGroupWithNews(page);
  await openKreis(page);

  await expect(row(page)).toContainText('Neu');
  await expect(row(page)).toContainText('Neu: Abstimmungen');

  await expect(async () => {
    await row(page).click();
    await expect(page.getByRole('button', { name: 'Gruppe verwalten' }).or(page.getByText('Gruppe verwalten')).first())
      .toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  // The polls card carries the mark in its title line (designer 3454h),
  // inside the card, while the window stays open.
  const titleLine = page.locator('h4', { hasText: 'Abstimmungen' }).locator('xpath=..');
  await expect(titleLine.getByText('Neu', { exact: true })).toBeVisible();

  // Back to the list: seen, the row shows its last message again.
  // 4873 (0.1.120): beside the list the group's back is the rightmost one.
  await page.getByRole('button', { name: /zurück/i }).last().click();
  await expect(row(page)).toBeVisible();
  await expect(row(page)).not.toContainText('Neu');
  await expect(row(page)).toContainText('Hallo');
  expect(await page.evaluate(() => localStorage.getItem('aregoland_kreis_news'))).toBe('{}');
});

test('a notification target naming the group opens its window', async ({ page }) => {
  await bootApp(page);
  await seedGroupWithNews(page);
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.evaluate(async (gid) => {
    const { deliverNotificationTarget } = await import('/src/app/lib/notification-tap.ts');
    deliverNotificationTarget({ screen: 'kreis', groupId: gid });
  }, GROUP_ID);
  // The window's title is the group's name and the area carries „Neu".
  await expect(page.getByRole('heading', { name: GROUP_NAME })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Neu', { exact: true })).toBeVisible();
});
