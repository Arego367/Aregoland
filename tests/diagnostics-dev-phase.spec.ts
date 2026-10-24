import { test, expect, type Page } from '@playwright/test';

/**
 * 2166 — die Diagnose-Seite in der Entwicklungsphase (Karte 2.3.6, K108): ganz oben
 * „Automatisch senden", an, wo niemand gewählt hat; direkt darunter der ehrliche
 * Hinweis; alle Diagnosen an; die Karten sagen nicht mehr „nichts geht von allein".
 * Ausgeschaltet bleibt der Schalter aus — der Hinweis steht weiter da.
 */

async function openDiagnostics(page: Page): Promise<void> {
  await page.click('[data-app-menu="header"]');
  await page.getByText('Hilfe', { exact: true }).last().click();
  await page.getByText('Diagnose', { exact: true }).first().click();
  await expect(page.getByRole('switch', { name: /Automatisch senden/ })).toBeVisible();
}

test('Automatisch senden ist an, der Hinweis steht darunter, alle Diagnosen sind an', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 60_000 });
  // Wie support-window-diagnostics.spec.ts: eine Stufe, sonst fragt die App zuerst danach.
  await page.evaluate(() => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi', eudiHash: 'diag-dev-phase-test',
    }));
  });
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 30_000 });
  await openDiagnostics(page);

  const auto = page.getByRole('switch', { name: /Automatisch senden/ });
  await expect(auto).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/^An — einmal am Tag gehen deine Diagnosen an die Entwickler, mit deiner Aregoland-ID\./)).toBeVisible();
  await expect(page.getByText(/^Hinweis zur Entwicklungsphase: Solange Aregoland entwickelt und getestet wird/)).toBeVisible();
  await expect(page.getByText(/Bei einem Kinderkonto steht darin nichts über das Kind\./)).toBeVisible();
  await expect(page.getByText(/In der Entwicklungsphase ist jede Diagnose eingeschaltet/)).toBeVisible();
  await expect(page.getByText('Alle an. Tippe, um alle Diagnosen auszuschalten.')).toBeVisible();
  await expect(page.getByText(/Jede Diagnose ist standardmäßig aus/)).toHaveCount(0);

  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'false');
  // Seite verlassen und wieder öffnen: der Schalter liest seinen gespeicherten Stand neu.
  await page.getByRole('button', { name: 'Zurück' }).first().click();
  await page.getByText('Diagnose', { exact: true }).first().click();
  await expect(page.getByRole('switch', { name: /Automatisch senden/ })).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText('Aus — nichts geht von allein. Du teilst deine Diagnose selbst.')).toBeVisible();
  await expect(page.getByText(/^Hinweis zur Entwicklungsphase/)).toBeVisible();
});
