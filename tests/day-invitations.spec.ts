import { test, expect } from '@playwright/test';

/**
 * Eine angenommene Einladung steht auch in der Alltag-Ansicht des Tages (3192f).
 *
 * Warum es diesen Test gibt: „Monat" und „Tage" zeigten „📩 Prüf-Antwort",
 * die Karte „Termine" im Alltag desselben Tages aber „Keine Termine an diesem
 * Tag." — sie las nur die eigenen Termine, nie die empfangenen Einladungen.
 */
test('Alltag-Tag zeigt eine angenommene Einladung', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/day-invitations.mount.ts');
    await m.mountDayWithInvitation();
  });
  const host = page.locator('#day-invitations-host');
  await expect(host.getByText('📩 Prüf-Antwort')).toBeVisible();
  await expect(host.getByText('Keine Termine an diesem Tag.')).toHaveCount(0);
});
