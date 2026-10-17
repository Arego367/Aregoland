import { test, expect, type Page } from '@playwright/test';

/**
 * „Jetzt senden" on the Diagnose page (DiagnosticsTab.tsx, 3329af; daily
 * auto-send wording 3329aj; 3372l test gap). diagnostics-dev-phase.spec.ts
 * drives the auto-send switch; this drives the button: a send says it went,
 * the hourly limit and a missing server line say why — and the auto-send line
 * says once a day, not hourly.
 */

const M = "/tests/misc-screens.mount.ts";
async function load(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(async (m) => {
    try { await import(m); } catch (e) {
      throw new Error(`Mount helper not loadable — does the dev server serve this work folder? ${String(e)}`);
    }
  }, M);
}
const HOST = "#misc-host";

async function mount(page: Page, session: boolean, answer: { status: number; json: unknown } | null) {
  const bodies: Array<{ headers: Record<string, string> }> = [];
  if (answer) {
    await page.route('**/support/diagnostics', async (r) => {
      bodies.push({ headers: r.request().headers() });
      await r.fulfill(answer);
    });
  }
  await load(page);
  await page.evaluate(async ([m, s]) => (await import(m)).mountDiagnostics(s as boolean), [M, session] as const);
  await expect(page.getByRole('button', { name: 'Diagnose jetzt senden' })).toBeVisible();
  return bodies;
}

test('a send says it went, marked as manual', async ({ page }) => {
  const bodies = await mount(page, true, { status: 200, json: { ok: true } });
  await page.getByRole('button', { name: 'Diagnose jetzt senden' }).click();
  await expect(page.getByText('Gesendet. Die Entwickler sehen deine Diagnose jetzt.')).toBeVisible();
  expect(bodies[0].headers['x-diagnostics-kind']).toBe('manual');
});

test('the hourly limit says so', async ({ page }) => {
  await mount(page, true, { status: 429, json: { error: 'manual_rate_limited' } });
  await page.getByRole('button', { name: 'Diagnose jetzt senden' }).click();
  await expect(page.getByText('Du hast in der letzten Stunde schon sechsmal gesendet.', { exact: false })).toBeVisible();
});

test('no server line says so and sends nothing', async ({ page }) => {
  const bodies = await mount(page, false, { status: 200, json: { ok: true } });
  await page.getByRole('button', { name: 'Diagnose jetzt senden' }).click();
  await expect(page.getByText('Die App ist gerade nicht mit dem Server verbunden.', { exact: false }).first()).toBeVisible();
  expect(bodies).toHaveLength(0);
});

test('auto-send says once a day', async ({ page }) => {
  await mount(page, true, null);
  await expect(page.locator(HOST)).toContainText('einmal am Tag');
  await expect(page.locator(HOST)).not.toContainText('stündlich');
});
