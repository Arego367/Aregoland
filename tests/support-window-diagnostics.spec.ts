import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

/**
 * „Diagnose mitsenden" beim neuen Anliegen (3295, Karte 2.3.9; seit 3295m
 * eine eigene Seite „Neues Anliegen").
 *
 * Aras konnte mit einem Support-Anliegen keine Diagnose-Daten senden: das
 * Fenster nahm nur Bilder und PDF. Geprüft im echten Aufbau, weil es an drei
 * Stellen hängt, die nur zusammen etwas bedeuten — der Schalter liest den
 * Mitschnitt des Geräts, der Text geht im Feld `diagnostics` mit genau dieser
 * Nachricht, und danach steht der Schalter wieder auf aus. Der Server ist durch
 * `page.route` ersetzt; was er daraus macht, prüft
 * signaling-server/support-message.smoke.mjs.
 */

test.use({ viewport: { width: 390, height: 760 } });

const SWITCH = /Diagnose mitsenden/;
/**
 * DIAG_PROBES (src/app/lib/diagnostics.ts) — read from the source, not copied:
 * a hand copy missed „speed" (4433n), that probe kept recording, and the
 * switch stood enabled although every listed probe was cleared.
 */
const PROBES = [...(readFileSync(new URL('../src/app/lib/diagnostics.ts', import.meta.url), 'utf8')
  .match(/export const DIAG_PROBES[^=]*=\s*\[([^\]]*)\]/)?.[1] ?? '')
  .matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
if (!PROBES.includes('connection')) throw new Error('DIAG_PROBES not found in src/app/lib/diagnostics.ts');

async function openSupport(page: Page, seed: Record<string, string>): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 60_000 });
  // 2166: in der Entwicklungsphase schreibt jede Sonde von Anfang an mit — hier
  // beginnt jeder Fall bei „alles aus, nichts aufgezeichnet": erst aus, dann die
  // Mitschnitte weg. 5972: through the app's own switch and clear, which cancel
  // the pending batched write (250 ms timer) — a fixed wait here was a bet that
  // the timer had already fired (tests/fixed-wait-guard.mjs).
  await page.evaluate(async (ids) => {
    const diag = await import('/src/app/lib/diagnostics.ts');
    const call = await import('/src/app/lib/call-diagnostics.ts');
    diag.setAllDiagnosticsEnabled(false);
    for (const id of ids) {
      localStorage.setItem(`aregoland_diag_${id}_enabled`, 'false');
      diag.clearProbe(id as Parameters<typeof diag.clearProbe>[0]);
      localStorage.removeItem(`aregoland_diag_${id}`);
    }
    localStorage.setItem('aregoland_call_diag_enabled', 'false');
    call.clearCallDiagnostics();
    localStorage.removeItem('aregoland_call_diag');
  }, PROBES);
  await page.evaluate((entries) => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi', eudiHash: 'support-diag-test',
    }));
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
  }, seed);
  // Neu laden: die Mitschnitte werden einmal gelesen und dann im Speicher gehalten.
  await page.reload();
  await page.waitForSelector('[data-testid="dashboard-tile-diary"]', { timeout: 30_000 });
  // 3359: a session token counts only once this run has it (the app's own
  // `auth_ok` would bring it; here there is no server line).
  await page.evaluate(async (t) => (await import('/src/app/auth/session-token.ts')).setSessionToken(t), 'support-diag-test');
  await page.click('[data-app-menu="header"]');
  await page.getByText('Hilfe', { exact: true }).last().click();
  await page.getByRole('button', { name: 'Neues Anliegen' }).first().click();
  await expect(page.getByRole('switch', { name: SWITCH })).toBeVisible();
}

test('ohne Mitschnitt bleibt der Schalter aus und sagt, wo man ihn einschaltet', async ({ page }) => {
  test.setTimeout(120_000);
  await openSupport(page, {});
  const sw = page.getByRole('switch', { name: SWITCH });
  await expect(sw).toBeDisabled();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText(/Schalte unter Hilfe → Diagnose die Aufzeichnung ein/)).toBeVisible();
});

test('eingeschaltet geht der Mitschnitt mit genau dieser Nachricht, danach ist der Schalter wieder aus', async ({ page }) => {
  test.setTimeout(120_000);
  const now = Date.now();
  await openSupport(page, {
    aregoland_diag_connection_enabled: 'true',
    aregoland_diag_connection: JSON.stringify([{ t: now, ev: 'ws open' }, { t: now + 5, ev: 'ws close' }]),
  });
  const bodies: Array<{ text?: string; diagnostics?: string }> = [];
  await page.route('**/support/message', async (route) => {
    bodies.push(JSON.parse(route.request().postData() ?? '{}'));
    const ticket = String(bodies.length).repeat(32);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ticket, attachmentsMissing: 0 }) });
  });

  const sw = page.getByRole('switch', { name: SWITCH });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();
  await expect(page.getByText('2 aufgezeichnete Einträge gehen als Datei mit — nur bei dieser Nachricht.')).toBeVisible();

  await page.getByLabel('Dein Anliegen').fill('Mit Diagnose');
  await page.getByRole('button', { name: 'Senden' }).click();
  // Der Faden des neuen Anliegens: die Nachricht mit dem Chip „Diagnose".
  await expect(page.getByText('Angekommen. Die Antwort kommt hierher.')).toBeVisible();
  await expect(page.getByText('Diagnose', { exact: true })).toBeVisible();
  expect(bodies[0].diagnostics).toContain('Aregoland — Verbindung');
  expect(bodies[0].diagnostics).toContain('ws open');

  // Das nächste Anliegen beginnt leer und ohne Diagnose — der Schalter gilt nur für eines.
  await page.getByRole('button', { name: 'Zurück' }).first().click();
  await page.getByRole('button', { name: 'Neues Anliegen' }).first().click();
  await expect(page.getByLabel('Dein Anliegen')).toHaveValue('');
  await expect(page.getByRole('switch', { name: SWITCH })).toHaveAttribute('aria-checked', 'false');
  await page.getByLabel('Dein Anliegen').fill('Ohne Diagnose');
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(page.getByText('Angekommen. Die Antwort kommt hierher.')).toBeVisible();
  expect(bodies[1].diagnostics).toBeUndefined();
});
