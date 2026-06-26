/**
 * Navigation-Test: Profil-Dropdown öffnen
 */
const { chromium } = require('@playwright/test');

async function run() {
  const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] });
  const ctx = browser.newContext({
    ignoreHTTPSErrors: true,
    httpCredentials: { username: 'dev', password: 'aregoland2026' },
    viewport: { width: 390, height: 844 },
  });
  const page = await (await ctx).newPage();

  // Seite laden, Auto-Identität wird erzeugt
  await page.goto('https://dev.aregoland.eu', { waitUntil: 'domcontentloaded', timeout: 25000 });
  await page.waitForTimeout(2000);

  // FSK auf verified setzen
  await page.evaluate(() => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
    const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    id.displayName = 'NavTest';
    localStorage.setItem('aregoland_identity', JSON.stringify(id));
    const p = { firstName: 'Nav', lastName: 'Test', nickname: '', status: '', socialLinks: [], addresses: [], contactEntries: [], avatarBase64: null };
    localStorage.setItem('aregoland_profile', JSON.stringify(p));
  });

  await page.reload({ waitUntil: 'networkidle', timeout: 25000 });
  await page.waitForTimeout(3000);

  // Dashboard prüfen
  await page.screenshot({ path: '/root/kz/test-results/585a-nav-01.png' });
  
  // Avatar-Button finden
  const avatarBtn = await page.locator('[aria-label="Mein Konto"]').first();
  const count = await avatarBtn.count();
  console.log(`[Nav] "Mein Konto" Button: ${count} gefunden`);
  
  if (count === 0) {
    // Alle Buttons mit aria-label auflisten
    const allBtns = await page.locator('button[aria-label]').all();
    for (const b of allBtns) {
      const al = await b.getAttribute('aria-label');
      console.log(`  Button aria-label="${al}"`);
    }
    // Alle role="button" 
    const allRoleBtns = await page.locator('[role="button"][aria-label]').all();
    for (const b of allRoleBtns) {
      const al = await b.getAttribute('aria-label');
      console.log(`  role=button aria-label="${al}"`);
    }
    await browser.close();
    return;
  }

  // Click (kein dispatchEvent)
  await avatarBtn.click();
  await page.waitForTimeout(2000);
  
  // Menu-Inhalt prüfen
  await page.screenshot({ path: '/root/kz/test-results/585a-nav-02-menu.png' });
  
  const menuItems = await page.locator('[role="menuitem"]').all();
  console.log(`[Nav] menuItems: ${menuItems.length}`);
  for (const mi of menuItems) {
    const txt = await mi.innerText().catch(() => '?');
    console.log(`  item: "${txt}"`);
  }

  // "Profil" Item suchen
  const profilItem = page.locator('[role="menuitem"]').filter({ hasText: 'Profil' }).first();
  if (await profilItem.count() > 0) {
    console.log('[Nav] Klicke Profil...');
    await profilItem.click();
    await page.waitForTimeout(3000);
    await page.screenshot({ path: '/root/kz/test-results/585a-nav-03-profil.png', fullPage: true });
    const html = await page.content();
    const onProf = html.includes('Vorname') || html.includes('Profilbild') || html.includes('AL-ID');
    console.log(`[Nav] Auf Profil-Screen: ${onProf}`);
    
    // Mehr Infos
    const h1 = await page.locator('h1').allInnerTexts().catch(() => []);
    const h2 = await page.locator('h2').allInnerTexts().catch(() => []);
    console.log(`[Nav] h1: ${JSON.stringify(h1)}`);
    console.log(`[Nav] h2: ${JSON.stringify(h2.slice(0,5))}`);
  } else {
    console.log('[Nav] Kein Profil-MenuItem gefunden');
    // DOM-Dump
    const dom = await page.evaluate(() => document.querySelector('[role="menu"]')?.innerHTML || 'kein menu');
    console.log('[Nav] Menu DOM:', dom.slice(0, 500));
  }

  await browser.close();
}

run().catch(e => { console.error(e); process.exit(1); });
