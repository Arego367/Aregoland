import { test, expect, type Page } from '@playwright/test';

/**
 * A file on its way into a chat (0 App Module.md 0.1.111, 3522) — on the real
 * rendered bubbles: the name in the chat's file row, the bar with the Momente
 * text, „Angehalten bei …" after 20 s without a piece, the sender line only in
 * a Kreis, and the bar named for a screen reader as the card says.
 */

test.use({ viewport: { width: 390, height: 800 } });

async function mount(page: Page, isGroup: boolean, dark = false): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    async ({ g, d }) => {
      const m = await import('/tests/incoming-transfer.mount.ts');
      await m.mountTransfers(g, d);
    },
    { g: isGroup, d: dark },
  );
  await page.getByRole('progressbar').first().waitFor();
}

test('one bubble per file, named and measured as the card says', async ({ page }) => {
  await mount(page, false);
  const bars = page.getByRole('progressbar');
  await expect(bars).toHaveCount(3);
  await expect(page.locator('[data-transit-id="m1"]')).toContainText('Bild');
  await expect(page.locator('[data-transit-id="m2"]')).toContainText('Anmeldung-Sommerfest.pdf');
  await expect(bars.nth(0)).toHaveAttribute('aria-label', 'Bild von Karin Wilkat');
  await expect(bars.nth(1)).toHaveAttribute('aria-label', 'Anmeldung-Sommerfest.pdf von Karin Wilkat');
  await expect(bars.nth(0)).toHaveAttribute('aria-valuetext', /^Wird übertragen: .+ von .+$/);
  await expect(bars.nth(2)).toHaveAttribute('aria-valuetext', /^Angehalten bei .+ von .+$/);
  await expect(page.locator('[data-transit-id="m3"]')).toContainText('Angehalten bei');
  // 1:1: no sender line, no time.
  await expect(page.locator('[data-transit-id="m1"] p.text-accent')).toHaveCount(0);
  await expect(page.locator('[data-transit-id="m1"] .text-\\[10px\\]')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('chat-light.png') });
});

test('in a Kreis the sender line stands on top', async ({ page }) => {
  await mount(page, true, true);
  await expect(page.locator('[data-transit-id="m1"] p.text-accent')).toHaveText('Karin Wilkat');
  await page.screenshot({ path: test.info().outputPath('kreis-dark.png') });
});
