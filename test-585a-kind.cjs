/**
 * Kind-Pfad Diagnose + Social-Links-Button Suche
 */
const { chromium } = require('@playwright/test');

async function run() {
  const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] });
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    httpCredentials: { username: 'dev', password: 'aregoland2026' },
    viewport: { width: 390, height: 844 },
  });
  const page = await ctx.newPage();

  // Kind-Account aufsetzen
  await page.goto('https://dev.aregoland.eu', { waitUntil: 'domcontentloaded', timeout: 25000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'guardian' }));
    const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    id.displayName = 'Kind Test';
    id.is_child = true;
    id.guardians = ['test-guardian-device'];
    localStorage.setItem('aregoland_identity', JSON.stringify(id));
    localStorage.setItem('aregoland_profile', JSON.stringify({ firstName: 'Kind', lastName: 'Test', nickname: '', status: '', socialLinks: [], addresses: [], contactEntries: [], avatarBase64: null }));
  });
  await page.reload({ waitUntil: 'networkidle', timeout: 25000 });
  await page.waitForTimeout(4000);

  // Screenshot BEVOR Navigation
  await page.screenshot({ path: '/root/kz/test-results/585a-kind-01-start.png' });
  
  // Was ist das Overlay?
  const overlay = await page.locator('.fixed.inset-0').all();
  console.log(`Overlays: ${overlay.length}`);
  for (const ov of overlay) {
    const cls = await ov.getAttribute('class');
    const visible = await ov.isVisible();
    const txt = (await ov.innerText().catch(() => '')).slice(0, 200);
    console.log(`  class="${cls?.slice(0,80)}" visible=${visible} text="${txt.replace(/\n/g, ' ')}"`);
  }

  // Overlay schließen versuchen
  const closeX = page.locator('button[aria-label*="hließen"], button[aria-label*="lose"]').first();
  if (await closeX.count() > 0) {
    console.log('Schließen-Button gefunden');
    await closeX.dispatchEvent('click');
    await page.waitForTimeout(1000);
  }

  // Direkt über JS: currentScreen auf dashboard, dann profile navigieren
  // Via React-internal state ist schwierig; stattdessen: force click
  const btn = page.locator('[aria-label="Mein Konto"]').first();
  console.log(`Mein-Konto-Button: ${await btn.count()}`);
  
  // Force click (ignoriert Overlays)
  await btn.click({ force: true });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: '/root/kz/test-results/585a-kind-02-nach-click.png' });

  const menuItems = await page.locator('[role="menuitem"]').all();
  console.log(`menuItems nach force-click: ${menuItems.length}`);
  for (const mi of menuItems) { console.log(`  "${await mi.innerText().catch(() => '?')}"`); }

  if (menuItems.length > 0) {
    const profItem = page.locator('[role="menuitem"]').filter({ hasText: 'Profil' }).first();
    if (await profItem.count() > 0) {
      await profItem.click({ force: true });
      await page.waitForTimeout(3000);
      await page.screenshot({ path: '/root/kz/test-results/585a-kind-03-profil.png', fullPage: true });
      const h1 = await page.locator('h1').innerText().catch(() => '');
      console.log(`h1="${h1}"`);

      // Inputs überprüfen
      await page.evaluate(() => window.scrollTo(0, 400));
      await page.waitForTimeout(500);
      const inputs = await page.locator('input:visible').all();
      for (const inp of inputs) {
        const al = await inp.getAttribute('aria-label') || '';
        const ro = await inp.getAttribute('readonly');
        const val = await inp.inputValue().catch(() => '');
        console.log(`  input: al="${al}" ro=${ro!==null} val="${val}"`);
      }

      // Lock-Banner
      const bodyTxt = await page.locator('body').innerText();
      const hasLock = /gesperrt|Verwalter|Kind.kann|darf nicht/i.test(bodyTxt);
      console.log(`Lock-Text: ${hasLock}`);
      const lockMention = bodyTxt.match(/\b(gesperrt|Verwalter|Eltern|darf nicht|kann nicht)[^\n]{0,80}/i)?.[0] || '';
      console.log(`Lock-Auszug: "${lockMention}"`);
    }
  }

  // Social-Links-Button suchen (auf Erwachsenen-Context)
  // Gehe zurück zu Dashboard und öffne Profil für Erwachsenen
  await page.evaluate(() => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
    const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    id.is_child = false;
    delete id.guardians;
    id.displayName = 'Social Test';
    localStorage.setItem('aregoland_identity', JSON.stringify(id));
  });
  await page.reload({ waitUntil: 'networkidle', timeout: 25000 });
  await page.waitForTimeout(3000);
  
  const btn2 = page.locator('[aria-label="Mein Konto"]').first();
  await btn2.click();
  await page.waitForTimeout(1500);
  const prof2 = page.locator('[role="menuitem"]').filter({ hasText: 'Profil' }).first();
  if (await prof2.count() > 0) {
    await prof2.click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: '/root/kz/test-results/585a-social-01.png', fullPage: true });
    
    // Alle sichtbaren Buttons listen
    const allBtns = await page.locator('button:visible').all();
    console.log('\nAlle sichtbaren Buttons:');
    for (const b of allBtns) {
      const txt = (await b.innerText().catch(() => '')).trim();
      const al = await b.getAttribute('aria-label') || '';
      console.log(`  button: text="${txt.slice(0,50)}" al="${al}"`);
    }
    
    // Nach unten scrollen
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.waitForTimeout(500);
    await page.screenshot({ path: '/root/kz/test-results/585a-social-02-scroll.png' });
    
    const allBtns2 = await page.locator('button:visible').all();
    console.log('\nButtons nach Scroll:');
    for (const b of allBtns2) {
      const txt = (await b.innerText().catch(() => '')).trim();
      const al = await b.getAttribute('aria-label') || '';
      console.log(`  button: text="${txt.slice(0,50)}" al="${al}"`);
    }

    // Suche nach + oder Hinzufügen-Buttons
    const hinzBtn = page.locator('button').filter({ hasText: 'Hinzufügen' }).all();
    console.log(`\n"Hinzufügen" Buttons: ${(await hinzBtn).length}`);
    for (const b of await hinzBtn) {
      const txt = await b.innerText().catch(() => '');
      console.log(`  "${txt}"`);
    }

    // Section-Überschriften
    const sections = await page.locator('h2, h3, [class*="heading"]').allInnerTexts().catch(() => []);
    console.log(`\nSection-Überschriften: ${JSON.stringify(sections)}`);
  }

  await browser.close();
}

run().catch(e => { console.error(e); process.exit(1); });
