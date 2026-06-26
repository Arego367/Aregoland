import { test } from '@playwright/test';

test('Modul 0.3 EAA-Basics', async ({ page }) => {
  await page.goto('https://dev.aregoland.eu', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForTimeout(2500);

  // 1. Viewport-Meta
  const viewport = await page.evaluate(() => document.querySelector('meta[name="viewport"]')?.getAttribute('content'));
  console.log('VIEWPORT:', viewport);

  // 2. lang + dir
  const langDir = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    dir: document.documentElement.dir
  }));
  console.log('LANG/DIR:', JSON.stringify(langDir));

  // 3. html.reduce-motion class (User-Schalter)
  const hasReduceMotion = await page.evaluate(() => document.documentElement.classList.contains('reduce-motion'));
  console.log('reduce-motion class on load:', hasReduceMotion);

  // 4. prefers-reduced-motion
  const prefersReduced = await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  console.log('prefers-reduced-motion:', prefersReduced);

  // 5. role=switch count on landing
  const switchCount = await page.evaluate(() => document.querySelectorAll('[role="switch"]').length);
  console.log('role=switch on landing:', switchCount);

  // 6. Screenshot landing
  await page.screenshot({ path: '/tmp/0.3-landing.png' });

  // 7. Tab durch erste 8 Elemente
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(150);
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const cs = el ? window.getComputedStyle(el) : null;
      return {
        tag: el?.tagName,
        aria: el?.getAttribute('aria-label'),
        role: el?.getAttribute('role'),
        boxShadow: cs?.boxShadow?.substring(0, 120),
        outlineStyle: cs?.outlineStyle
      };
    });
    console.log(`Tab ${i+1}:`, JSON.stringify(info));
  }

  await page.screenshot({ path: '/tmp/0.3-after-tabs.png' });
  console.log('DONE');
});
