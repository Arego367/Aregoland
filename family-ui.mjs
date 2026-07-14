import { chromium } from 'playwright';
import fs from 'fs';
const SHOTS = '/tmp/tester-1288/shots-ui';
fs.mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors', '--no-sandbox', '--use-fake-ui-for-media-stream'] });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] });
const p = await ctx.newPage();
p.on('console', m => { const t = m.type(); if (t === 'error') console.log('[err]', m.text().slice(0, 150)); });

await p.goto('https://dev.aregoland.eu/', { waitUntil: 'domcontentloaded' });
await p.waitForSelector('text=Aregoland', { timeout: 15000 });
await p.locator('button:has-text("Loslegen")').first().click();
await p.waitForTimeout(2500);
// Verstanden klicken
const verstanden = p.locator('button:has-text("Verstanden")').first();
if (await verstanden.count() > 0) { await verstanden.click(); await p.waitForTimeout(800); }
await p.screenshot({ path: SHOTS + '/01-dashboard.png', fullPage: true });

// EUDI + FSK 18
await p.evaluate(async () => {
  const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
  await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, eudi_hash: 'tester-' + i.aregolandId.slice(-8) }) });
  await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, verified_age: 42 }) });
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
});
await p.reload({ waitUntil: 'domcontentloaded' });
await p.waitForTimeout(2000);
const v2 = p.locator('button:has-text("Verstanden")').first();
if (await v2.count() > 0) { await v2.click(); await p.waitForTimeout(800); }

const elternId = (await p.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}'))).aregolandId;
console.log('elternId', elternId);

// Kind anlegen
const childId = await p.evaluate(async (pid) => {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const spki = await crypto.subtle.exportKey('spki', kp.publicKey);
  const h = await crypto.subtle.digest('SHA-256', spki);
  const bytes = new Uint8Array(h);
  const ab = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, val = 0, out = '';
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += ab[(val >>> (bits - 5)) & 31]; bits -= 5; } if (out.length >= 12) break; }
  const aid = `AC-${out.slice(0, 4)}-${out.slice(4, 12)}`;
  await fetch('/child-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: aid, parent_id: pid }) });
  await fetch('/child-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: aid, parent_id: pid, firstName: 'Tim', lastName: 'Mustermann', nickname: '' }) });
  return aid;
}, elternId);
console.log('childId', childId);

// Avatar-Dropdown
const avatar = p.locator('header [class*="rounded-full"]').last();
await avatar.click({ force: true });
await p.waitForTimeout(800);
await p.screenshot({ path: SHOTS + '/02-dropdown.png' });
// Einstellungen klicken
const set = p.locator('text=Einstellungen').first();
await set.click({ force: true });
await p.waitForTimeout(2000);
await p.screenshot({ path: SHOTS + '/03-settings.png', fullPage: true });
// Familie suchen
const fam = p.locator('text=Familie').first();
await fam.click({ force: true });
await p.waitForTimeout(2000);
await p.screenshot({ path: SHOTS + '/04-family.png', fullPage: true });
const txt = await p.locator('body').innerText({ timeout: 2000 }).catch(() => '');
console.log('familytext(snip)', txt.replace(/\s+/g, ' ').slice(0, 600));
console.log('child-sichtbar', txt.includes('Tim') ? 'JA' : 'NEIN', '— pure-id', txt.includes(childId.slice(-6)) ? 'YA' : 'NA');
console.log('FSK-Anzeige', txt.match(/FSK\s+\d+/g)?.join(', ') ?? '(nichts)');

// Klick auf Kind-Eintrag um Detail zu sehen
const childRow = p.locator('text=Tim').first();
if (await childRow.count() > 0) {
  await childRow.click({ force: true });
  await p.waitForTimeout(1500);
  await p.screenshot({ path: SHOTS + '/05-child-detail.png', fullPage: true });
  const dt = await p.locator('body').innerText({ timeout: 2000 }).catch(() => '');
  console.log('childdetail(snip)', dt.replace(/\s+/g, ' ').slice(0, 700));
  // Suche nach FSK-Knopf
  const fskBtns = await p.locator('button').allTextContents();
  console.log('button-texts', JSON.stringify(fskBtns.filter(b => b && b.length < 50).slice(0, 30)));
}

await ctx.close(); await browser.close();
console.log('FERTIG');
