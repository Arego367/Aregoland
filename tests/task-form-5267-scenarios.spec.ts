import { test, expect, type Page } from '@playwright/test';

/**
 * 5267 (card 5 5.34/5.36/5.49, 0.1.119): the test-device scenarios of the
 * simple task form run green in a real page — `calendar.times-per-day`
 * („Wie oft am Tag", 5267v) and `calendar.task-deadline` („Muss bis zu einer
 * Uhrzeit erledigt sein", 5267w) — and leave no task behind.
 */

async function open(page: Page): Promise<void> {
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) => r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Aufgaben Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
  });
}

const run = (page: Page, id: string) => page.evaluate(async (id) => {
  const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
  const s = SCENARIO_CATALOG.find((x) => x.id === id);
  if (!s) return 'missing';
  const ctl = new AbortController();
  let at = '';
  try {
    await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; return fn(); } });
    return 'green';
  } catch (err) {
    return `${at}: ${(err as Error).message}`;
  }
}, id);

const tasksLeft = (page: Page) => page.evaluate(async () => {
  const { loadTasks } = await import('/src/app/lib/tasks.ts');
  return loadTasks().filter((t) => t.title.startsWith('Testlauf')).length;
});

for (const id of ['calendar.times-per-day', 'calendar.task-deadline', 'calendar.task-turns']) {
  test(`${id}: green, nothing left behind`, async ({ page }) => {
    test.setTimeout(90_000);
    await open(page);
    expect(await run(page, id)).toBe('green');
    expect(await tasksLeft(page)).toBe(0);
  });
}
