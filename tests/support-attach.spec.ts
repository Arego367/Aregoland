import { test, expect } from './fixtures/account-fixture';

// Regression for task 34: Screenshot attach in the support chat must not be
// silently dropped when File.type is empty (the Android WebView content://-URI
// case). Browser counter-check: simulate an empty-MIME file and assert it
// reaches the preview and the /support payload.
test('support chat accepts an image with empty File.type and sends it', async ({ useAccount }) => {
  const page = await useAccount('support-attach-34');
  // Land directly on the Spaces ("Haus") list, and grant an FSK level so the
  // Aregoland Official space (fsk 6) is not filtered out of the list.
  await page.evaluate(() => {
    localStorage.setItem('aregoland_start_screen', 'spaces');
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'self',
    }));
  });
  await page.reload();

  // Capture the /support request and short-circuit it with a fake success.
  let sentBody: any = null;
  await page.route('**/support', async (route) => {
    sentBody = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ issue_number: 4242, html_url: 'https://forgejo.aregoland.de/x/4242' }),
    });
  });

  // Open the Aregoland Official space, then the Support tile.
  await page.locator('button:has(img[alt="Aregoland"])').first().click();
  await page.locator('button:has-text("Nachricht an die Entwickler")').first().click();

  const fileInput = page.locator('input[type="file"][accept="image/*"]');
  await expect(fileInput).toHaveCount(1);

  // 1x1 PNG, but with EMPTY mimeType — exactly what the WebView delivers for
  // content:// URIs. Pre-fix this was dropped by f.type.startsWith('image/').
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  );
  await fileInput.setInputFiles({ name: 'screenshot.png', mimeType: '', buffer: png });

  // Preview thumbnail must appear (alt = filename) — proves it was not filtered.
  await expect(page.locator('img[alt="screenshot.png"]')).toBeVisible({ timeout: 5000 });

  // Send and assert the payload carries the screenshot with a defaulted MIME.
  await page.locator('button:has-text("Senden")').click();
  await expect(page.locator('text=Issue #4242')).toBeVisible({ timeout: 5000 });

  expect(sentBody).toBeTruthy();
  expect(Array.isArray(sentBody.screenshots)).toBe(true);
  expect(sentBody.screenshots.length).toBe(1);
  expect(sentBody.screenshots[0].filename).toBe('screenshot.png');
  expect(sentBody.screenshots[0].contentType).toBe('image/png'); // defaulted from ''
  expect(typeof sentBody.screenshots[0].dataBase64).toBe('string');
  expect(sentBody.screenshots[0].dataBase64.length).toBeGreaterThan(10);
});
