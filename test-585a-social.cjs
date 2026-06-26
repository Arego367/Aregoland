const { chromium } = require('@playwright/test');
async function run() {
  const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, httpCredentials: { username: 'dev', password: 'aregoland2026' }, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto('https://dev.aregoland.eu', { waitUntil: 'domcontentloaded', timeout: 25000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
    const id = JSON.parse(localStorage.getItem('aregoland_identity') || '{}');
    id.displayName = 'Social Test';
    localStorage.setItem('aregoland_identity', JSON.stringify(id));
    localStorage.setItem('aregoland_profile', JSON.stringify({ firstName: 'Social', lastName: 'Test', nickname: '', status: '', socialLinks: [], addresses: [], contactEntries: [], avatarBase64: null }));
  });
  await page.reload({ waitUntil: 'networkidle', timeout: 25000 });
  await page.waitForTimeout(3000);
  // Profil öffnen
  const btn = page.locator('[aria-label="Mein Konto"]').first();
  await btn.click(); await page.waitForTimeout(1500);
  await page.locator('[role="menuitem"]').filter({ hasText: 'Profil' }).first().click();
  await page.waitForTimeout(3000);
  // Social-Media "Hinzufügen" finden — der ohne "Adresse" und ohne "Kontakt"
  const hinzBtns = await page.locator('button').filter({ hasText: /^Hinzufügen$/ }).all();
  console.log(`"Hinzufügen" Buttons (exakt): ${hinzBtns.length}`);
  let sozBtn = null;
  for (const b of hinzBtns) {
    const txt = (await b.innerText().catch(() => '')).trim();
    if (txt === 'Hinzufügen') { sozBtn = b; break; }
  }
  if (sozBtn) {
    await sozBtn.scrollIntoViewIfNeeded();
    await sozBtn.click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: '/root/kz/test-results/585a-soz-01.png' });
    // Plattformen aufzählen
    const allOpts = await page.locator('button, [role="option"], [role="menuitem"]').all();
    const platforms = [];
    for (const o of allOpts) {
      const txt = (await o.innerText().catch(() => '')).trim();
      if (/^(Instagram|TikTok|YouTube|Discord|Twitch|Mastodon|LinkedIn|Twitter|Snapchat|Pinterest|Telegram|Sonstiges)$/.test(txt)) {
        platforms.push(txt);
      }
    }
    console.log(`Plattformen (${platforms.length}): ${platforms.join(', ')}`);
    // Auch mit anderen Selektoren suchen
    const listItems = await page.locator('[class*="list"] button, [class*="picker"] button, [class*="modal"] button').allInnerTexts().catch(() => []);
    console.log(`Modal-Buttons: ${JSON.stringify(listItems.slice(0,20))}`);
    // Alle sichtbaren Buttons nach dem Klick
    const btnTexts = await page.locator('button:visible').allInnerTexts().catch(() => []);
    console.log(`Alle Buttons nach Picker-Öffnung: ${JSON.stringify(btnTexts.slice(0,30))}`);
    await page.screenshot({ path: '/root/kz/test-results/585a-soz-02.png', fullPage: true });
  } else {
    console.log('Kein exakter "Hinzufügen"-Button');
    // Liste aller sichtbaren Button-Texte
    const allTxts = await page.locator('button:visible').allInnerTexts().catch(() => []);
    console.log('Sichtbare Buttons:', JSON.stringify(allTxts));
  }
  await browser.close();
}
run().catch(e => { console.error(e); process.exit(1); });
