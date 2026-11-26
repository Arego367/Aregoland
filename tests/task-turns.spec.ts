import { test, expect, type Page } from '@playwright/test';

/**
 * 5267x „Abwechselnd erledigen" (card 11 11.6, card 0.1.119; Aras Q1098/Q1141):
 * on the real day view, a group series taken in turns stands in Alltag only for
 * the one up — with „{Name} ist dran" / „Danach: {Name}" and its buttons — and
 * not at all for a member whose turn it is not.
 * Mount: `multi-tap-counter.mount.ts` (the real DayView with one stored task).
 */

test.use({ viewport: { width: 390, height: 800 } });

async function open(page: Page): Promise<string> {
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  return page.evaluate(async () => {
    const { createIdentity, loadIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Emma Test');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    return loadIdentity()?.deviceId ?? '';
  });
}

const MIA = 'f2f2f2f2f2f2f2f2f2f2f2f2';
const CREATOR = 'c3c3c3c3c3c3c3c3c3c3c3c3';

async function mount(page: Page, me: string, order: string[]): Promise<void> {
  await page.evaluate(
    async ({ me, order, mia, creator }) => {
      const m = await import('/tests/multi-tap-counter.mount.ts');
      const now = new Date();
      const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      await m.mountCounter(day, 0, false, {
        title: 'Bad putzen', allowMultiTap: false, completedDates: undefined, invitedBy: creator, turns: { order },
        invitedMembers: [
          { deviceId: me, name: 'Emma', status: 'open', updatedAt: `${day}T06:00:00.000Z` },
          { deviceId: mia, name: 'Mia', status: 'open', updatedAt: `${day}T06:00:00.000Z` },
        ],
      });
    },
    { me, order, mia: MIA, creator: CREATOR },
  );
}

test('the one up has it in Alltag with „ist dran" and „Danach:" and the buttons', async ({ page }) => {
  const me = await open(page);
  expect(me).not.toBe('');
  await mount(page, me, [me, MIA]);
  await expect(page.getByText('Bad putzen', { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Danach: Mia')).toBeVisible();
  await expect(page.getByText(/ist dran$/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bad putzen: Erledigt' })).toBeVisible();
});

test('a member whose turn it is not does not have it in Alltag', async ({ page }) => {
  const me = await open(page);
  await mount(page, me, [MIA, me]);
  await page.waitForTimeout(1500);
  await expect(page.getByText('Bad putzen', { exact: true })).toHaveCount(0);
});
