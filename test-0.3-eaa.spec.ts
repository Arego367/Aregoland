import { test, expect } from '@playwright/test';

test('Modul 0.3 EAA-Basics', async ({ page }) => {
  await page.goto('https://dev.aregoland.eu', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForTimeout(2000);

  // 1. Viewport-Meta
  const viewport = await page.evaluate(() => document.querySelector('meta[name="viewport"]')?.getAttribute('content'));
  console.log('VIEWPORT:', viewport);

  // 2. lang + dir
  const langDir = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    dir: document.documentElement.dir
  }));
  console.log('LANG/DIR:', JSON.stringify(langDir));

  // 3. html.reduce-motion class
  const hasReduceMotion = await page.evaluate(() => document.documentElement.classList.contains('reduce-motion'));
  console.log('reduce-motion class on load:', hasReduceMotion);

  // 4. Landing screen
  await page.screenshot({ path: '/tmp/0.3-landing.png' });

  // 5. Tab through first 5 elements, log aria-label + focusVisible
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(100);
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const cs = el ? window.getComputedStyle(el) : null;
      return {
        tag: el?.tagName,
        aria: el?.getAttribute('aria-label'),
        role: el?.getAttribute('role'),
        boxShadow: cs?.boxShadow?.substring(0, 100),
        outlineStyle: cs?.outlineStyle
      };
    });
    console.log(`Tab ${i+1}:`, JSON.stringify(info));
  }

  console.log('DONE');
});
