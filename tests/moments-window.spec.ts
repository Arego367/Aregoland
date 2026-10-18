/**
 * The window „Alle Momente" in the real screen (1490bc, card 0.1.105 / 11.8).
 *
 * Holds: the call buttons stand left of „Chat öffnen" (not in the header);
 * „Alle Momente" opens the window; the years come from the warm feed AND the
 * cold archive (2019 lies only there — before 1490bc nobody could reach it);
 * year → months → the dense grid, back by the path; an archived moment opens
 * in the full view; „Ordnen nach Wochen" names ISO weeks; Klein makes the grid
 * four wide.
 *
 * Runs as:  npx playwright test tests/moments-window.spec.ts
 */
import { test, expect } from '@playwright/test';

test('Alle Momente: years from feed and archive, down to an archived moment', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const m = await import('/tests/moments-window.mount.ts');
    await (m as never as { mount: () => Promise<void> }).mount();
  });
  const host = page.locator('#tmp-1490bc');
  await host.getByRole('button', { name: /Kegelclub/ }).first().click();

  // Call buttons beside the chat button, none in the header.
  const video = host.getByRole('button', { name: 'Videoanruf starten' });
  const chat = host.getByRole('button', { name: 'Chat öffnen' });
  await expect(video).toHaveCount(1);
  const vb = await video.boundingBox(), cb = await chat.boundingBox();
  expect(vb && cb && vb.x < cb.x && Math.abs(vb.y - cb.y) < 8).toBe(true);
  await expect(host.locator('header').getByRole('button', { name: 'Videoanruf starten' })).toHaveCount(0);

  await host.getByRole('button', { name: 'Alle Momente' }).click();
  await expect(host.getByRole('heading', { name: 'Momente' })).toBeVisible();
  await expect(host.getByRole('button', { name: /2026.*18 Momente/ })).toBeVisible();
  await expect(host.getByRole('button', { name: /2025.*12 Momente/ })).toBeVisible();
  const y2019 = host.getByRole('button', { name: /2019.*12 Momente/ });
  await expect(y2019).toBeVisible();

  await y2019.click();
  await host.getByRole('button', { name: /März.*12 Momente/ }).click();
  const tiles = host.getByRole('button', { name: 'Beitrag von Ben öffnen' });
  await expect(tiles).toHaveCount(12);
  await host.getByRole('radio', { name: 'Klein' }).click();
  const w1 = (await tiles.nth(0).boundingBox())!.width;
  await host.getByRole('radio', { name: 'Groß' }).click();
  const w2 = (await tiles.nth(0).boundingBox())!.width;
  expect(w2).toBeGreaterThan(w1 * 1.6);

  await tiles.first().click();
  await expect(page.getByText('Alt 11').last()).toBeVisible();
  await page.keyboard.press('Escape');

  await host.getByRole('link', { name: '2019' }).or(host.getByRole('button', { name: '2019', exact: true })).first().click();
  await host.getByRole('link', { name: 'Alle Jahre' }).or(host.getByRole('button', { name: 'Alle Jahre' })).first().click();
  await host.getByRole('radio', { name: 'Wochen' }).click();
  await expect(host.getByRole('button', { name: /\d+\. KW 2026/ }).first()).toBeVisible();
  // The week list loads in pieces (P10): 2019 lies past the first piece and comes when scrolled to.
  const weekTiles = host.getByRole('button', { name: /\d+\. KW \d{4}/ });
  const first = await weekTiles.count();
  for (let i = 0; i < 6 && (await host.getByRole('button', { name: /\d+\. KW 2019/ }).count()) === 0; i++) {
    await weekTiles.last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
  }
  expect(await weekTiles.count()).toBeGreaterThan(first);
  await expect(host.getByRole('button', { name: /\d+\. KW 2019/ }).first()).toBeVisible();
});
