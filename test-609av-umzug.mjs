/**
 * 609av — Umzug der Gruppen-Erstellung abgeschlossen: Menschen-Menü ohne
 * „Neue Gruppe", Bestands-Gruppen unter „Ohne Kreis" mit Ein-Tipp-Zuordnung,
 * Umziehen/Entfernen über das Gruppen-Kreis-Sheet, Menschen-Liste unverändert.
 * UI-Durchlauf am lokalen Dev-Server (Port 5199).
 */
import { chromium } from '@playwright/test';
import { webcrypto } from 'crypto';

const URL = 'http://localhost:5199';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function log(label, status) {
  console.log(`  ${status === 'PASS' ? '✓' : '✗'} ${label}`);
  results.push({ label, status });
}

async function genIdentity(name) {
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await webcrypto.subtle.exportKey('jwk', kp.publicKey);
  const priv = await webcrypto.subtle.exportKey('jwk', kp.privateKey);
  const raw = await webcrypto.subtle.exportKey('raw', kp.publicKey);
  const hash = new Uint8Array(await webcrypto.subtle.digest('SHA-256', raw));
  const deviceId = Array.from(hash.slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return { deviceId, displayName: name, publicKeyJwk: pub, privateKeyJwk: priv, createdAt: new Date().toISOString() };
}

const me = await genIdentity('Ich');
const mama = await genIdentity('Mama');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
const now = new Date().toISOString();
await ctx.addInitScript(({ me, mama, now }) => {
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([
    { deviceId: mama.deviceId, displayName: mama.displayName, publicKeyJwk: mama.publicKeyJwk, addedAt: now },
  ]));
  localStorage.setItem('aregoland_contact_categories', JSON.stringify({ [mama.deviceId]: ['family'] }));
  // Bestands-Gruppe OHNE Kreis-Zuordnung (wie vor dem Umbau angelegt).
  localStorage.setItem('aregoland_chats', JSON.stringify([{
    id: 'group-00aabbccdd00aabbccdd0000', name: 'Alte Truppe', avatarUrl: '',
    isGroup: true, lastMessage: 'Bis morgen!', time: '12:00', sortKey: Date.now(), unreadCount: 2,
    roomId: 'group-00aabbccdd00aabbccdd0000',
  }]));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
  localStorage.setItem('aregoland_language', 'de');
}, { me, mama, now });

const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('  [pageerror]', String(e).slice(0, 200)));
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await sleep(4000);
await page.screenshot({ path: 'test-results/609av-debug-start.png' });

// (a) Menschen: Drei-Punkte-Menü OHNE „Neue Gruppe", Gruppe weiter in der Liste
await page.getByRole('button', { name: /Menschen/ }).first().click();
await sleep(1200);
log('Menschen-Liste zeigt Bestands-Gruppe weiter', (await page.textContent('body')).includes('Alte Truppe') ? 'PASS' : 'FAIL');
const headerButtons = await page.locator('button').all();
for (const b of headerButtons) {
  const label = await b.getAttribute('aria-label');
  if (label && /Aktionen|Menü|menu/i.test(label)) { await b.click(); break; }
}
await sleep(500);
const menuText = (await page.locator('[role="menu"]').textContent().catch(() => '')) ?? '';
log('Menschen-Menü OHNE „Neue Gruppe"', menuText.length > 0 && !menuText.includes('Neue Gruppe') ? 'PASS' : 'FAIL');
await page.keyboard.press('Escape');
await sleep(400);

// (b) Kreis: Bestands-Gruppe unter „Ohne Kreis"
await page.getByRole('button', { name: /Zurück/ }).first().click().catch(() => {});
await sleep(800);
await page.getByRole('button', { name: /^Kreis$/ }).first().click();
await sleep(1200);
log('Karte „Ohne Kreis" sichtbar', (await page.textContent('body')).includes('Ohne Kreis') ? 'PASS' : 'FAIL');
await page.getByRole('button', { name: /Ohne Kreis/ }).first().click();
await sleep(600);
log('Bestands-Gruppe unter „Ohne Kreis"', (await page.getByRole('button', { name: /Chat Alte Truppe öffnen/ }).count()) > 0 ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609av-ohne-kreis.png' });

// (c) Kreis-Knopf → Sheet → Familie → Gruppe wandert in die Familie-Karte
await page.getByRole('button', { name: 'Kreis von Alte Truppe ändern' }).click();
await sleep(600);
await page.screenshot({ path: 'test-results/609av-gruppen-sheet.png' });
await page.getByRole('radio', { name: /Familie/ }).click();
await sleep(800);
const circles1 = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_group_circles') ?? '{}'));
log('Zuordnung im Storage (family)', circles1['group-00aabbccdd00aabbccdd0000'] === 'family' ? 'PASS' : 'FAIL');
log('Karte „Ohne Kreis" verschwunden', (await page.textContent('body')).includes('Ohne Kreis') ? 'FAIL' : 'PASS');
log('Familie zählt „1 Gruppe"', (await page.textContent('body')).includes('1 Gruppe') ? 'PASS' : 'FAIL');

// (d) In der Familie-Karte: Kreis-Knopf → „Entfernen" → zurück unter „Ohne Kreis"
await page.getByRole('button', { name: 'Kreis von Alte Truppe ändern' }).click();
await sleep(600);
await page.getByRole('button', { name: 'Alte Truppe aus den Kreisen nehmen' }).click();
await sleep(800);
const circles2 = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_group_circles') ?? '{}'));
log('Entfernen räumt Storage', !('group-00aabbccdd00aabbccdd0000' in circles2) ? 'PASS' : 'FAIL');
log('Gruppe wieder unter „Ohne Kreis"', (await page.textContent('body')).includes('Ohne Kreis') ? 'PASS' : 'FAIL');

// (e) Kreis-Anlegen nutzt die umgezogenen kreis.newGroup-Texte
await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
await sleep(400);
await page.getByRole('menuitem', { name: /Familie/ }).first().click();
await sleep(800);
log('Anlege-Sheet öffnet mit „Neue Gruppe"', (await page.getByText('Gruppenname').count()) > 0 ? 'PASS' : 'FAIL');

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
