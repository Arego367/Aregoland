/**
 * 609au — Gruppen-Erstellung im Kreis: NewGroupModal extrahiert, Kreis-Vorbelegung,
 * Kreis-Zuordnung der Gruppe, echte Gruppen-Chats in der Karte, Menschen-Einstieg
 * unverändert. UI-Durchlauf am lokalen Dev-Server (Port 5199).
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
const contacts = [];
for (const n of ['Mama', 'Papa', 'Ben']) contacts.push(await genIdentity(n));
const [mama, papa] = contacts;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
const now = new Date().toISOString();
await ctx.addInitScript(({ me, contacts, now, familyIds }) => {
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
  localStorage.setItem('aregoland_contacts', JSON.stringify(contacts.map((c) => ({
    deviceId: c.deviceId, displayName: c.displayName, publicKeyJwk: c.publicKeyJwk, addedAt: now,
  }))));
  const cats = {};
  for (const id of familyIds) cats[id] = ['family'];
  localStorage.setItem('aregoland_contact_categories', JSON.stringify(cats));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
  localStorage.setItem('aregoland_language', 'de');
}, { me, contacts, now, familyIds: [mama.deviceId, papa.deviceId] });

const page = await ctx.newPage();
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await sleep(4000);

// In den Kreis, Familie ist offen
await page.getByRole('button', { name: /^Kreis$/ }).first().click();
await sleep(1200);
log('Leer-Zustand „Noch keine Gruppe"', (await page.textContent('body')).includes('Noch keine Gruppe in diesem Kreis') ? 'PASS' : 'FAIL');

// „Gruppe erstellen" in der Familie-Karte → Modal mit Vorbelegung
await page.getByRole('button', { name: 'Gruppe erstellen' }).first().click();
await sleep(800);
const pressedNames = await page.locator('button[aria-pressed="true"]').allTextContents();
log('Modal: Mama vorausgewählt', pressedNames.some((s) => s.includes('Mama')) ? 'PASS' : 'FAIL');
log('Modal: Papa vorausgewählt', pressedNames.some((s) => s.includes('Papa')) ? 'PASS' : 'FAIL');
log('Modal: Ben (Freunde) NICHT vorausgewählt', pressedNames.some((s) => s.includes('Ben')) ? 'FAIL' : 'PASS');
await page.screenshot({ path: 'test-results/609au-modal-vorbelegt.png' });

// Name + Erstellen → App öffnet den Gruppen-Chat
await page.getByLabel(/z\.B\. Familie/).fill('Familien-Chat');
await page.getByRole('button', { name: 'Gruppe anlegen' }).click();
await sleep(1500);
const chatOpen = (await page.textContent('body')).includes('Familien-Chat');
log('Nach Erstellen: Gruppen-Chat geöffnet', chatOpen ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609au-chat-offen.png' });

// Kreis-Zuordnung im Storage
const circles = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_group_circles') ?? '{}'));
const groupIds = Object.keys(circles);
log('Gruppe dem Familie-Kreis zugeordnet (Storage)', groupIds.length === 1 && circles[groupIds[0]] === 'family' ? 'PASS' : 'FAIL');
log('Zuordnungs-Stempel geschrieben', await page.evaluate(() => !!localStorage.getItem('aregoland_group_circles_at')) ? 'PASS' : 'FAIL');

// Frisch laden → Kreis zeigt die Gruppe in der Familie-Karte
await page.reload({ waitUntil: 'domcontentloaded' });
await sleep(3500);
await page.getByRole('button', { name: /^Kreis$/ }).first().click();
await sleep(1200);
const body2 = await page.textContent('body');
log('Familie-Zähler „1 Gruppe"', body2.includes('1 Gruppe') ? 'PASS' : 'FAIL');
log('Gruppen-Chat-Zeile sichtbar', (await page.getByRole('button', { name: /Chat Familien-Chat öffnen/ }).count()) > 0 ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609au-kreis-mit-gruppe.png' });

// Tap auf die Gruppen-Zeile → echter Chat
await page.getByRole('button', { name: /Chat Familien-Chat öffnen/ }).click();
await sleep(1200);
log('Tap öffnet echten Gruppen-Chat', (await page.textContent('body')).includes('Mitglieder') ? 'PASS' : 'FAIL');

// Regressions-Check: Menschen-Einstieg „Neue Gruppe" funktioniert weiter
await page.reload({ waitUntil: 'domcontentloaded' });
await sleep(3500);
await page.getByRole('button', { name: /^Menschen$/ }).first().click();
await sleep(1200);
await page.getByRole('button', { name: /Menü|Optionen|More/i }).first().click().catch(() => {});
await sleep(400);
let menuItem = page.getByRole('menuitem', { name: /Neue Gruppe/ });
if ((await menuItem.count()) === 0) {
  // Fallback: Drei-Punkte-Knopf über aria-label des AppHeaders suchen
  const btns = await page.locator('header button, button').all();
  for (const b of btns) {
    const label = await b.getAttribute('aria-label');
    if (label && /Aktionen|Menü/i.test(label)) { await b.click(); break; }
  }
  await sleep(400);
  menuItem = page.getByRole('menuitem', { name: /Neue Gruppe/ });
}
if ((await menuItem.count()) > 0) {
  await menuItem.first().click();
  await sleep(800);
  log('Menschen: „Neue Gruppe" öffnet Modal weiter', (await page.getByLabel(/z\.B\. Familie/).count()) > 0 ? 'PASS' : 'FAIL');
} else {
  log('Menschen: „Neue Gruppe" Menüeintrag gefunden', 'FAIL');
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
