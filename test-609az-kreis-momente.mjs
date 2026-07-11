/**
 * 609az — Momente Teil 1: Compose (Text + komprimiertes Foto), Raster in der
 * Karte, Vollansicht, Zurückziehen; P2P-Fanout landet offline in der
 * Pending-Outbox je Leitung. UI-Durchlauf am lokalen Dev-Server (5199).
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

// 1×1-PNG (rot, korrekt kodiert) für den Foto-Upload.
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

const me = await genIdentity('Ich');
const mama = await genIdentity('Mama');
const papa = await genIdentity('Papa');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
const now = new Date().toISOString();
await ctx.addInitScript(({ me, mama, papa, now }) => {
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([mama, papa].map((c) => ({
    deviceId: c.deviceId, displayName: c.displayName, publicKeyJwk: c.publicKeyJwk, addedAt: now,
  }))));
  localStorage.setItem('aregoland_contact_categories', JSON.stringify({
    [mama.deviceId]: ['family'], [papa.deviceId]: ['family'],
  }));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
  localStorage.setItem('aregoland_language', 'de');
}, { me, mama, papa, now });

const page = await ctx.newPage();
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await sleep(4000);

await page.getByRole('button', { name: /^Kreis$/ }).first().click();
await sleep(1200);
log('Leer-Zustand Momente', (await page.textContent('body')).includes('Noch keine Momente') ? 'PASS' : 'FAIL');

// Compose öffnen (Momente-„+"), Text + Foto, teilen
await page.getByRole('button', { name: 'Moment teilen' }).first().click();
await sleep(600);
log('Compose-Sheet offen', (await page.textContent('body')).includes('Moment an Familie teilen') ? 'PASS' : 'FAIL');
await page.getByLabel('Was möchtest du teilen?').fill('Unser Ausflug an den See!');
await page.getByLabel('Foto oder Kurzvideo hinzufügen').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from(PNG_BASE64, 'base64') });
await sleep(800);
log('Foto-Vorschau da', (await page.locator('img[alt="Gewähltes Foto"]').count()) > 0 ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609az-compose.png' });
await page.getByRole('button', { name: 'Teilen' }).click();
await sleep(1200);

// Raster + Storage + Pending
const body = await page.textContent('body');
log('Moment im Raster', body.includes('Unser Ausflug an den See!') ? 'PASS' : 'FAIL');
const moments = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments') ?? '[]'));
log('Moment lokal gespeichert', moments.length === 1 && moments[0].text === 'Unser Ausflug an den See!' ? 'PASS' : 'FAIL');
log('Foto als JPEG-DataURL dabei', typeof moments[0]?.photo === 'string' && moments[0].photo.startsWith('data:image/jpeg') ? 'PASS' : 'FAIL');
log('Empfängerliste reist mit (2 Personen)', (moments[0]?.recipients ?? []).length === 2 ? 'PASS' : 'FAIL');
const pendingKeys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('aregoland_moments_pending_')));
log('Offline: Pending-Outbox je Leitung (2)', pendingKeys.length === 2 ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609az-raster.png' });

// Vollansicht + Zurückziehen
await page.getByRole('button', { name: /Beitrag von Ich öffnen/ }).click();
await sleep(600);
log('Vollansicht mit Foto', (await page.locator('img[alt="Foto von Ich"]').count()) > 0 ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609az-vollansicht.png' });
await page.getByRole('button', { name: 'Diesen Moment zurückziehen' }).click();
await sleep(1000);
const momentsAfter = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments') ?? '[]'));
log('Zurückziehen räumt lokal', momentsAfter.length === 0 ? 'PASS' : 'FAIL');
const pendingAfter = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('aregoland_moments_pending_')).map((k) => localStorage.getItem(k)));
log('Zurückziehen räumt wartende Posts (Outbox leer)', pendingAfter.every((v) => !v || JSON.parse(v).length === 0) ? 'PASS' : 'FAIL');
log('Raster wieder leer', (await page.textContent('body')).includes('Noch keine Momente') ? 'PASS' : 'FAIL');

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
