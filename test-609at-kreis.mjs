/**
 * 609at — Kreis-Grundgerüst echt: Mitglieder aus Kontakt-Kategorien,
 * Zuordnungs-Sheets, Sync-Chokepoint. UI-Durchlauf am lokalen Dev-Server.
 */
import { chromium } from '@playwright/test';
import { webcrypto } from 'crypto';

const URL = 'http://localhost:5199';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function log(label, status, detail = '') {
  const sym = status === 'PASS' ? '✓' : '✗';
  console.log(`  ${sym} ${label}${detail ? ': ' + detail : ''}`);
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
for (const n of ['Mama', 'Papa', 'Oma Ute', 'Ben', 'Clara']) contacts.push(await genIdentity(n));
const [mama, papa, oma, ben, clara] = contacts;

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
}, { me, contacts, now, familyIds: [mama.deviceId, papa.deviceId, oma.deviceId] });

const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('  [pageerror]', String(e).slice(0, 200)));
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await sleep(4000);

// Dashboard: Kreis-Kachel vorhanden + öffnen
const kreisTile = page.getByRole('button', { name: /^Kreis$/ }).first();
try {
  await kreisTile.waitFor({ timeout: 15000 });
  log('Dashboard zeigt Kreis-Kachel', 'PASS');
} catch {
  await page.screenshot({ path: 'test-results/609at-fail-dashboard.png' });
  log('Dashboard zeigt Kreis-Kachel', 'FAIL');
  process.exit(1);
}
await kreisTile.click();
await sleep(1200);

// Familie-Karte offen: echte Mitglieder Mama/Papa/Oma sichtbar
const bodyText = await page.textContent('body');
log('Familie-Zähler „3 Mitglieder"', bodyText.includes('3 Mitglieder') ? 'PASS' : 'FAIL');
for (const n of ['Mama', 'Papa', 'Oma Ute']) {
  log(`Familie zeigt ${n}`, (await page.getByRole('button', { name: `Kreis von ${n} ändern` }).count()) > 0 ? 'PASS' : 'FAIL');
}
await page.screenshot({ path: 'test-results/609at-familie-echt.png' });

// Freunde-Karte aufklappen: Ben + Clara über Default „friends"
await page.getByRole('button', { name: /Freunde/ }).first().click();
await sleep(600);
log('Freunde-Zähler „2 Mitglieder"', (await page.textContent('body')).includes('2 Mitglieder') ? 'PASS' : 'FAIL');
log('Freunde zeigt Ben (Default)', (await page.getByRole('button', { name: 'Kreis von Ben ändern' }).count()) > 0 ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609at-freunde-echt.png' });

// Mitglied-Sheet: Ben → Familie verschieben
await page.getByRole('button', { name: 'Kreis von Ben ändern' }).click();
await sleep(600);
await page.screenshot({ path: 'test-results/609at-mitglied-sheet.png' });
await page.getByRole('radio', { name: /Familie/ }).click();
await sleep(800);
const catsAfterMove = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_contact_categories') ?? '{}'));
log('Ben nach Familie verschoben (Storage)', (catsAfterMove[ben.deviceId] ?? []).join() === 'family' ? 'PASS' : 'FAIL');
log('Stempel geschrieben', await page.evaluate(() => !!localStorage.getItem('aregoland_contact_categories_at')) ? 'PASS' : 'FAIL');
log('Familie-Zähler jetzt 4', (await page.textContent('body')).includes('4 Mitglieder') ? 'PASS' : 'FAIL');

// „+ Mitglied zuordnen" am Familie-Kreis: Clara als Kandidatin, zuordnen
await page.getByRole('button', { name: 'Mitglied zuordnen' }).first().click();
await sleep(600);
await page.screenshot({ path: 'test-results/609at-zuordnen-sheet.png' });
const claraRow = page.getByRole('button', { name: /Clara zu Familie zuordnen/ });
log('Zuordnen-Sheet zeigt Clara', (await claraRow.count()) > 0 ? 'PASS' : 'FAIL');
await claraRow.click();
await sleep(800);
const catsAfterAssign = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_contact_categories') ?? '{}'));
log('Clara zu Familie zugeordnet (Storage)', (catsAfterAssign[clara.deviceId] ?? []).join() === 'family' ? 'PASS' : 'FAIL');
await page.keyboard.press('Escape');
await sleep(500);

// Aus den Kreisen nehmen: Oma raus → explizit []
await page.getByRole('button', { name: 'Kreis von Oma Ute ändern' }).click();
await sleep(600);
await page.getByRole('button', { name: 'Oma Ute aus den Kreisen nehmen' }).click();
await sleep(800);
const catsAfterRemove = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_contact_categories') ?? '{}'));
log('Oma explizit ohne Kreis ([])', Array.isArray(catsAfterRemove[oma.deviceId]) && catsAfterRemove[oma.deviceId].length === 0 ? 'PASS' : 'FAIL');
log('Familie-Zähler wieder 4', (await page.textContent('body')).includes('4 Mitglieder') ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609at-nach-zuordnung.png' });

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
