import { test, expect } from '@playwright/test';

/**
 * 4134 — the voice message row, at the real `AudioMessage` with a real
 * Chrome recording (WebM without a duration header).
 *
 *   - 4134b: playing, the bar fills and the time moves (Aras saw it stay
 *     empty). Desktop Chromium moves it with the old length probe as well —
 *     this guards the row, it does not reproduce his device.
 *   - 4134k (Aras 4134j): length and clock time stand apart UNDER the slider —
 *     „0:08 · 16:50" read as a 16:50 min message. Left the length, playing the
 *     remaining time „−0:0x" counting down; right clock time + sending sign;
 *     no „·". The bubble keeps its height (60 px with the bubble's padding).
 *   - the media list (no clock time) shows only the length.
 */

const SECONDS = 4;

test('Sprachnachricht: Länge unter dem Regler, Restzeit beim Abspielen, Balken läuft', async ({ page }) => {
  test.setTimeout(30_000);
  await page.goto('/');
  await page.evaluate(async (s) => {
    const m = await import('/tests/voice-row.mount.ts');
    await m.mountVoiceRows(s);
  }, SECONDS);

  const bubble = page.locator('[data-row="bubble"]');
  const list = page.locator('[data-row="list"]');
  const slider = bubble.getByRole('slider');
  const lengthText = `0:0${SECONDS - 1}`; // the recording ends a few ms short of the timer

  // Length resolved (WebM has none in its header) and shown left under the bar.
  await expect(bubble).toContainText(/0:0[34]/);
  const row = await bubble.innerText();
  expect(row).not.toContain('·');
  expect(row).toContain('16:50');
  await expect(list).toContainText(/0:0[34]/);
  expect(await list.innerText()).not.toContain('16:50');

  // Layout: the time line sits below the slider; clock right of the length.
  const sBox = (await slider.boundingBox())!;
  const lenBox = (await bubble.getByText(/^0:0[34]$/).boundingBox())!;
  const clockBox = (await bubble.getByText('16:50').boundingBox())!;
  expect(lenBox.y).toBeGreaterThanOrEqual(sBox.y + sBox.height - 1);
  expect(Math.abs(lenBox.y - clockBox.y)).toBeLessThan(2);
  expect(clockBox.x).toBeGreaterThan(lenBox.x + lenBox.width);
  // Height unchanged: 44 px button + the bubble's 2 × 8 px padding.
  expect(Math.round((await bubble.boundingBox())!.height)).toBe(60);

  // Play: remaining time counts down, the bar fills.
  await bubble.getByRole('button', { name: 'Abspielen' }).click();
  await page.waitForTimeout(1600);
  const playing = await bubble.innerText();
  expect(playing).toMatch(/−0:0[0-3]/);
  expect(playing).not.toContain(lengthText + ' ');
  const now = Number(await slider.getAttribute('aria-valuenow'));
  const fill = await slider.locator('div > div').evaluate((el) => parseFloat((el as HTMLElement).style.width));
  expect(fill).toBeGreaterThan(10);
  expect(now).toBeGreaterThanOrEqual(1);

  // After the end the length stands there again.
  await expect(bubble).toContainText(/^0:0[34]/m, { timeout: SECONDS * 1000 + 2000 });
  await expect(bubble.getByRole('button', { name: 'Abspielen' })).toBeVisible();
});
