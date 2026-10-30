import { test, expect, type Page } from '@playwright/test';
import { wischen } from './alltag-leiste.helpers';

/**
 * Support #99: „Erinnerung kam, aber in Alltag steht der Termin nicht."
 *
 * The Alltag view stays mounted while the app sleeps in the background. Two
 * ways it showed a stale picture:
 *
 *   1. The day. The view read `new Date()` once at mount: opened in the
 *      evening, it still showed that evening's day the next morning — and the
 *      morning's appointment, whose reminder had just rung, was not on it.
 *   2. The appointments. DayView reloaded them only on the calendar screen's own
 *      signal, not on the one the store and the sync from the other devices
 *      send (`aregoland-calendar-events-changed`): an appointment that arrived
 *      while Alltag stood open showed only after leaving and reopening.
 *
 * Measured at what the person reads — the row with the appointment's title.
 */

test.use({ timezoneId: 'Europe/Berlin' });

async function openApp(page: Page): Promise<void> {
  // Only Vite behind the test address, no signaling server — the same three
  // stand-ins as in `alltag-heute.spec.ts`.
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
    await createIdentity('Termin Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self' });
  });
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { state: 'visible' });
}

/** Store one appointment the way the app stores it, and send the store's signal. */
async function storeAppointment(page: Page, id: string, title: string, date: string, startTime: string): Promise<void> {
  await page.evaluate(async ({ id, title, date, startTime }) => {
    const store = await import('/src/app/lib/calendar-events-store.ts');
    const events = store.loadCalendarEvents();
    events.push({ id, title, date, startTime, duration: '1h', reminder: 'none', reminders: [], color: 'blue' });
    store.saveCalendarEvents(events);
    window.dispatchEvent(new Event('aregoland-calendar-events-changed'));
  }, { id, title, date, startTime });
}

async function openAlltag(page: Page): Promise<void> {
  await page.getByTestId('dashboard-tile-calendar').click();
  await expect(page.getByRole('tab', { name: 'Tag', exact: true })).toHaveAttribute('aria-selected', 'true');
}

test('an appointment that arrives while Alltag stands open shows at once', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-21T08:00:00+02:00') });
  await openApp(page);
  await openAlltag(page);
  await expect(page.getByText('Arzttermin', { exact: true })).toHaveCount(0);

  await storeAppointment(page, 'ev-arzt-live', 'Arzttermin', '2026-10-21', '08:30');
  await expect(
    page.getByText('Arzttermin', { exact: true }),
    'Alltag did not reload on the store/sync signal — the appointment shows only after reopening',
  ).toBeVisible();
});

test('Alltag opened in the evening shows the new day when the app comes back next morning', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-20T22:30:00+02:00') });
  await openApp(page);
  await storeAppointment(page, 'ev-arzt-morgen', 'Arzttermin', '2026-10-21', '08:30');
  await openAlltag(page);
  await expect(page.getByText('Arzttermin', { exact: true })).toHaveCount(0);

  // The night in the background: the clock jumps, then the app comes to the front.
  await page.clock.setSystemTime(new Date('2026-10-21T08:20:00+02:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(
    page.getByText('Arzttermin', { exact: true }),
    'Alltag still shows yesterday — the morning appointment is missing',
  ).toBeVisible();
});

test('a day the person paged to stays when the day changes', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-20T22:30:00+02:00') });
  await openApp(page);
  await storeAppointment(page, 'ev-uebermorgen', 'Zahnarzt', '2026-10-22', '10:00');
  await openAlltag(page);
  // 4111: no arrows in the bar any more — paging is the swipe (5.68).
  await wischen(page, 1);
  await wischen(page, 1);
  await expect(page.getByText('Zahnarzt', { exact: true })).toBeVisible();

  await page.clock.setSystemTime(new Date('2026-10-21T08:20:00+02:00'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(300);
  await expect(page.getByText('Zahnarzt', { exact: true }), 'the paged-to day was moved').toBeVisible();
});
