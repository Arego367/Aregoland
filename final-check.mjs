import { chromium } from 'playwright';
import fs from 'fs';
const BASE = 'https://dev.aregoland.eu/';
const SHOTS = '/tmp/tester-1288/shots-final';
fs.mkdirSync(SHOTS, { recursive: true });
const findings = [];
const note = (l, v) => { console.log(`[NOTE] ${l}:`, v); findings.push({ l, v }); };

const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors', '--no-sandbox', '--use-fake-ui-for-media-stream'] });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] });
const eltern = await ctx.newPage();
eltern.on('console', m => { const t = m.type(); if (t === 'error') console.log(`[eltern.error]`, m.text().slice(0, 200)); });

await eltern.goto(BASE, { waitUntil: 'domcontentloaded' });
await eltern.waitForSelector('text=Aregoland', { timeout: 15000 });
await eltern.locator('button:has-text("Loslegen")').first().click();
await eltern.waitForTimeout(2500);
const id = await eltern.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}'));
const elternId = id.aregolandId;
note('eltern.id', elternId);

// EUDI registrieren + FSK 18 (Server + lokal)
await eltern.evaluate(async () => {
  const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
  await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, eudi_hash: 'tester-' + i.aregolandId.slice(-8) }) });
  await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, verified_age: 42 }) });
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
});
await eltern.reload({ waitUntil: 'domcontentloaded' });
await eltern.waitForTimeout(2500);
await eltern.screenshot({ path: SHOTS + '/01-dashboard-fsk18.png' });

// Test: Dropdown öffnen via Avatar
const avatar = eltern.locator('header [class*="rounded-full"]').last();
const avatarCount = await avatar.count();
note('header.avatar-count', avatarCount);
if (avatarCount > 0) {
  await avatar.click({ force: true });
  await eltern.waitForTimeout(800);
  await eltern.screenshot({ path: SHOTS + '/02-dropdown.png' });
  // Suche im DOM nach Menüeinträgen
  const menuText = await eltern.locator('body').innerText({ timeout: 2000 }).catch(() => '');
  note('dropdown-sichtbar', menuText.includes('Profil') || menuText.includes('Einstellungen') ? 'ja' : 'unsicher');
  // Einstellungen klicken
  const set = eltern.locator('text=Einstellungen').first();
  if (await set.count() > 0) {
    await set.click({ force: true });
    await eltern.waitForTimeout(1500);
    await eltern.screenshot({ path: SHOTS + '/03-settings.png' });
    // Familie
    const fam = eltern.locator('text=Familie').first();
    if (await fam.count() > 0) {
      await fam.click({ force: true });
      await eltern.waitForTimeout(1500);
      await eltern.screenshot({ path: SHOTS + '/04-family.png' });
      const familyText = await eltern.locator('body').innerText({ timeout: 2000 }).catch(() => '');
      note('familytab-text(snip)', familyText.replace(/\s+/g, ' ').slice(0, 500));
    }
  }
}

// Kind anlegen
const childR = await eltern.evaluate(async (pid) => {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const spki = await crypto.subtle.exportKey('spki', kp.publicKey);
  const h = await crypto.subtle.digest('SHA-256', spki);
  const bytes = new Uint8Array(h);
  const ab = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, val = 0, out = '';
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += ab[(val >>> (bits - 5)) & 31]; bits -= 5; } if (out.length >= 12) break; }
  const aid = `AC-${out.slice(0, 4)}-${out.slice(4, 12)}`;
  // Wir simulieren das Kind in einer separaten Page über Eltern-Browser (Server-Bookkeeping reicht)
  await fetch('/child-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: aid, parent_id: pid }) });
  return aid;
}, elternId);
note('kind.id', childR);

// Server-FSK des Kindes prüfen via whoami
const before = await eltern.evaluate(async (cid) => {
  const r = await fetch('/whoami/' + encodeURIComponent(cid));
  return { s: r.status, b: await r.text() };
}, childR);
note('whoami.kind.vor-upgrade', before.b.slice(0, 300));

// FSK-Upgrade-Versuch (Eltern signiert, fsk_upgrade_6)
const elternFull = await eltern.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}'));
const upgradeR = await eltern.evaluate(async ({ cid }) => {
  const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
  const priv = i.privateKeyJwk;
  const ts = new Date().toISOString();
  const data = cid + 'fsk' + ts;
  const key = await crypto.subtle.importKey('jwk', priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
  const sigB = btoa(String.fromCharCode(...new Uint8Array(sig)));
  const r = await fetch('/child-settings/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guardian_id: i.aregolandId, child_id: cid, kategorie: 'fsk', aktion: 'fsk_upgrade_6', payload_encrypted: '', signature: sigB, timestamp: ts }) });
  return { s: r.status, b: await r.text() };
}, { cid: childR });
note('upgrade.response', JSON.stringify(upgradeR));

const after = await eltern.evaluate(async (cid) => {
  const r = await fetch('/whoami/' + encodeURIComponent(cid));
  return { s: r.status, b: await r.text() };
}, childR);
note('whoami.kind.nach-upgrade', after.b.slice(0, 300));

// FamilyTab aktualisieren
await eltern.reload({ waitUntil: 'domcontentloaded' });
await eltern.waitForTimeout(2000);
const avatar2 = eltern.locator('header [class*="rounded-full"]').last();
if (await avatar2.count() > 0) {
  await avatar2.click({ force: true }); await eltern.waitForTimeout(500);
  const set = eltern.locator('text=Einstellungen').first();
  if (await set.count() > 0) { await set.click({ force: true }); await eltern.waitForTimeout(1500); }
  const fam = eltern.locator('text=Familie').first();
  if (await fam.count() > 0) { await fam.click({ force: true }); await eltern.waitForTimeout(1500); }
  await eltern.screenshot({ path: SHOTS + '/05-family-nach-upgrade.png' });
  const ft = await eltern.locator('body').innerText({ timeout: 2000 }).catch(() => '');
  note('familytab-nach-upgrade(snip)', ft.replace(/\s+/g, ' ').slice(0, 500));
}

fs.writeFileSync('/tmp/tester-1288/final-check.json', JSON.stringify(findings, null, 2));
await ctx.close(); await browser.close();
console.log('FERTIG');
