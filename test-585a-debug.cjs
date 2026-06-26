const { chromium } = require('@playwright/test');
const BASE = 'https://dev:aregoland2026@dev.aregoland.eu';

async function run() {
  const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] });
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    httpCredentials: { username: 'dev', password: 'aregoland2026' },
    viewport: { width: 390, height: 844 },
  });
  const page = await ctx.newPage();

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.waitForTimeout(2000);

  for (let step = 0; step < 15; step++) {
    const html = await page.content();
    // Vereinfachte Inhalt-Erkennung
    const has = (text) => html.includes(text);
    const state =
      has('aregoland_identity') ? 'LOGGED_IN_CHECK' :
      has('Datenschutz') ? 'DATENSCHUTZ' :
      has('Wie soll man dich nennen') || has('Dein Name') ? 'NAME' :
      has('FSK') || has('Wie alt bist du') ? 'FSK' :
      has('Alltag') || has('Dashboard') ? 'DASHBOARD' :
      'UNKNOWN';

    console.log(`[Step ${step}] State: ${state}`);
    await page.screenshot({ path: `/root/kz/test-results/585a-dbg-${step}.png` });

    if (state === 'DASHBOARD') { console.log('Dashboard erreicht!'); break; }

    if (state === 'DATENSCHUTZ') {
      // Checkbox via label klicken
      const cbLabel = page.locator('label').filter({ has: page.locator('input[type="checkbox"]') }).first();
      const cb = page.locator('input[type="checkbox"]').first();
      if (await cb.count() > 0) {
        const checked = await cb.isChecked();
        console.log(`  Checkbox: checked=${checked}`);
        if (!checked) {
          // Klick auf den Container
          await cbLabel.click({ force: true }).catch(async () => await cb.click({ force: true }));
          await page.waitForTimeout(600);
          const nowChecked = await cb.isChecked();
          console.log(`  Nach Klick: checked=${nowChecked}`);
        }
        const weiter = page.locator('button').filter({ hasText: /^Weiter$/i }).first();
        const disabled = await weiter.isDisabled();
        console.log(`  Weiter disabled: ${disabled}`);
        if (!disabled) {
          await weiter.click();
          await page.waitForTimeout(2000);
        } else {
          // Versuche direkt JS
          await page.evaluate(() => {
            const cb = document.querySelector('input[type="checkbox"]');
            if (cb) {
              cb.click();
              cb.dispatchEvent(new Event('change', { bubbles: true }));
            }
          });
          await page.waitForTimeout(600);
          const weiter2 = page.locator('button').filter({ hasText: /^Weiter$/i }).first();
          if (!await weiter2.isDisabled()) {
            await weiter2.click();
            await page.waitForTimeout(2000);
          }
        }
        continue;
      }
    }

    if (state === 'NAME') {
      const inp = page.locator('input[type="text"]').first();
      await inp.fill('Audit User');
      await page.waitForTimeout(300);
      const btn = page.locator('button:not([disabled])').filter({ hasText: /Weiter|Los|Start/i }).first();
      if (await btn.count() > 0) { await btn.click(); await page.waitForTimeout(2000); }
      continue;
    }

    if (state === 'FSK') {
      const fsk18 = page.locator('button, label').filter({ hasText: /18\+?|ab 18|Erwachsen/i }).first();
      if (await fsk18.count() > 0) { await fsk18.click(); await page.waitForTimeout(500); }
      const btn = page.locator('button:not([disabled])').filter({ hasText: /Weiter|Fertig|Bestätig/i }).first();
      if (await btn.count() > 0) { await btn.click(); await page.waitForTimeout(2000); }
      continue;
    }

    // Fallback
    const anyBtn = page.locator('button:not([disabled])').filter({ hasText: /Weiter|OK|Fertig|Los|Start/i }).first();
    if (await anyBtn.count() > 0 && await anyBtn.isVisible()) {
      const txt = await anyBtn.textContent();
      console.log(`  Fallback-Klick: "${txt}"`);
      await anyBtn.click(); await page.waitForTimeout(2000);
    } else {
      console.log('  Kein Button, warte...');
      await page.waitForTimeout(1500);
    }
  }

  const finalHtml = await page.content();
  console.log('\nEndzustand:');
  console.log('- Alltag:', finalHtml.includes('Alltag'));
  console.log('- Dashboard:', finalHtml.includes('Dashboard'));
  console.log('- Mein Konto:', finalHtml.includes('Mein Konto'));

  await page.close(); await ctx.close(); await browser.close();
}

run().catch(e => { console.error('[FEHLER]', e.message); process.exit(1); });
