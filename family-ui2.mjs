import { chromium } from 'playwright';
import fs from 'fs';
const SHOTS = '/tmp/tester-1288/shots-ui2';
fs.mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors', '--no-sandbox', '--use-fake-ui-for-media-stream'] });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] });
const p = await ctx.newPage();

await p.goto('https://dev.aregoland.eu/', { waitUntil: 'domcontentloaded' });
await p.waitForSelector('text=Aregoland', { timeout: 15000 });
await p.locator('button:has-text("Loslegen")').first().click();
await p.waitForTimeout(2500);
const v = p.locator('button:has-text("Verstanden")').first();
if (await v.count() > 0) { await v.click(); await p.waitForTimeout(800); }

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

// Kind anlegen + Name + FSK-Upgrade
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
  // FSK-Upgrade Versuch
  const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
  const ts = new Date().toISOString();
  const data = aid + 'fsk' + ts;
  const key = await crypto.subtle.importKey('jwk', i.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
  const sigB = btoa(String.fromCharCode(...new Uint8Array(sig)));
  await fetch('/child-settings/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guardian_id: i.aregolandId, child_id: aid, kategorie: 'fsk', aktion: 'fsk_upgrade_6', payload_encrypted: '', signature: sigB, timestamp: ts }) });
  return aid;
}, elternId);
console.log('childId', childId);

// In den Einstellungen via Avatar-Dropdown
await p.locator('header [class*="rounded-full"]').last().click({ force: true });
await p.waitForTimeout(500);
await p.locator('text=Einstellungen').first().click({ force: true });
await p.waitForTimeout(1500);
await p.screenshot({ path: SHOTS + '/01-settings.png', fullPage: true });

// "Familie & Kinder" Eintrag suchen — ist eine eigene Karte im SettingsScreen
const fam = p.getByText('Familie \p.locator('button:has-text("Familie & Kinder"), text=Familie & Kinder') Kinder').first();
if (await fam.count() > 0) {
  await fam.click({ force: true });
  await p.waitForTimeout(1500);
} else {
  console.log('FALLBACK: Familie & Kinder nicht direkt klickbar');
}
await p.screenshot({ path: SHOTS + '/02-familie-tab.png', fullPage: true });
const txt = await p.locator('body').innerText({ timeout: 2000 }).catch(() => '');
console.log('familytab-text(snip):', txt.replace(/\s+/g, ' ').slice(0, 700));
console.log('Tim sichtbar?', txt.includes('Tim') ? 'JA' : 'NEIN');
console.log('FSK-Anzeigen:', txt.match(/FSK\s+\d+/g)?.join(', ') ?? '(nichts)');

// Falls Kind sichtbar: klick rein für Detail
if (txt.includes('Tim')) {
  const cr = p.locator('button:has-text("Tim Mustermann"), text=Tim Mustermann').first();
  if (await cr.count() > 0) {
    await cr.click({ force: true });
    await p.waitForTimeout(1500);
    await p.screenshot({ path: SHOTS + '/03-child-detail.png', fullPage: true });
    const dt = await p.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    console.log('childdetail(snip):', dt.replace(/\s+/g, ' ').slice(0, 600));
  }
}
await ctx.close(); await browser.close();
console.log('FERTIG');
