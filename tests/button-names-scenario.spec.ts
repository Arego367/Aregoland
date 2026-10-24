import { test, expect } from '@playwright/test';

/**
 * 3636: the test-device scenario `connection.button-names` (0.3, 0.1.33) runs
 * green in a real page — the shared menu triggers and the emoji switch carry
 * their name as content, not as aria-label — and goes red when a toggle on
 * the open screen is named by aria-label.
 */
async function runScenario(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const { SCENARIO_CATALOG } = await import('/src/app/lib/testmode/catalog.ts');
    const s = SCENARIO_CATALOG.find((x) => x.id === 'connection.button-names');
    if (!s) return 'missing';
    const ctl = new AbortController();
    let at = '';
    try {
      await s.run({ role: 'test', signal: ctl.signal, step: async (name, fn) => { at = name; return fn(); } });
      return 'green';
    } catch (err) {
      return `${at}: ${(err as Error).message}`;
    }
  });
}

test('button names: green on the app, red on a toggle named by aria-label', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  expect(await runScenario(page)).toBe('green');
  await page.evaluate(() => {
    const b = document.createElement('button');
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', 'Probe');
    b.id = 'probe-toggle';
    document.body.appendChild(b);
  });
  expect(await runScenario(page)).toMatch(/^screen: button: „Probe" als aria-label/);
});

// 3756: on a device with a profile name the avatar shows its initials
// (aria-hidden) beside the name; the scenario read them as part of the name.
test('button names: the avatar initials are no part of its name', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => localStorage.setItem('aregoland_profile', JSON.stringify({ firstName: 'Testlauf', lastName: '1' })));
  expect(await runScenario(page)).toBe('green');
});
