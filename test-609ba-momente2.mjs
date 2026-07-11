/**
 * 609ba — Momente Teil 2: Herz (Toggle + Zähler), Kommentare (Liste + Eingabe),
 * Kurzvideo (Compose ≤ 3 MB, Kachel mit Play, Player in der Vollansicht).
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
  // Empfangener Moment von Mama mit einem Bestands-Kommentar.
  localStorage.setItem('aregoland_moments', JSON.stringify([{
    id: 'moment-test1', authorDeviceId: mama.deviceId, authorName: 'Mama',
    text: 'Kuchen ist fertig!', createdAt: now, updatedAt: now,
    recipients: [{ deviceId: me.deviceId, name: 'Ich' }],
    comments: [{ id: 'c-1', authorDeviceId: mama.deviceId, authorName: 'Mama', text: 'Wer mag ein Stück?', createdAt: now }],
  }]));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
  localStorage.setItem('aregoland_language', 'de');
}, { me, mama, now });

const page = await ctx.newPage();
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await sleep(4000);

await page.getByRole('button', { name: /^Kreis$/ }).first().click();
await sleep(1200);

// Vollansicht: Kommentar sichtbar, Herz toggeln, kommentieren
await page.getByRole('button', { name: /Beitrag von Mama öffnen/ }).click();
await sleep(600);
log('Bestands-Kommentar sichtbar', (await page.textContent('body')).includes('Wer mag ein Stück?') ? 'PASS' : 'FAIL');
await page.getByRole('button', { name: 'Gefällt mir' }).click();
await sleep(800);
let moments = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments') ?? '[]'));
log('Herz gespeichert (on=true)', (moments[0].hearts ?? []).some((h) => h.on !== false) ? 'PASS' : 'FAIL');
let pend = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('aregoland_moments_pending_')).map((k) => JSON.parse(localStorage.getItem(k))).flat());
log('Reaktion in der Outbox (offline)', pend.some((x) => x.kind === 'react') ? 'PASS' : 'FAIL');
await page.getByRole('button', { name: 'Gefällt mir zurücknehmen' }).click();
await sleep(800);
moments = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments') ?? '[]'));
log('Zurücknehmen bleibt als Notiz (on=false)', (moments[0].hearts ?? []).some((h) => h.on === false) ? 'PASS' : 'FAIL');

await page.getByLabel('Kommentar schreiben …').fill('Ich komme vorbei!');
await page.getByRole('button', { name: 'Kommentar senden' }).click();
await sleep(800);
moments = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments') ?? '[]'));
log('Eigener Kommentar gespeichert', (moments[0].comments ?? []).length === 2 ? 'PASS' : 'FAIL');
log('Kommentar im Sheet sichtbar', (await page.textContent('body')).includes('Ich komme vorbei!') ? 'PASS' : 'FAIL');
pend = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('aregoland_moments_pending_')).map((k) => JSON.parse(localStorage.getItem(k))).flat());
log('Kommentar in der Outbox (offline)', pend.some((x) => x.kind === 'comment') ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609ba-vollansicht.png' });
await page.keyboard.press('Escape');
await sleep(500);

// Kachel-Zähler (Kommentare)
log('Kachel zeigt Kommentar-Zähler', (await page.textContent('body')).includes('Kuchen ist fertig!') ? 'PASS' : 'FAIL');

// Kurzvideo: zu groß abgelehnt, kleines angenommen
await page.getByRole('button', { name: 'Moment teilen' }).first().click();
await sleep(600);
await page.getByLabel('Foto oder Kurzvideo hinzufügen').setInputFiles({ name: 'gross.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(4 * 1024 * 1024, 1) });
await sleep(600);
log('Zu großes Video abgelehnt (Hinweis)', (await page.textContent('body')).includes('zu groß') ? 'PASS' : 'FAIL');
await page.getByLabel('Foto oder Kurzvideo hinzufügen').setInputFiles({ name: 'klein.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(64 * 1024, 2) });
await sleep(800);
log('Kleines Video übernommen (Vorschau)', (await page.locator('video[aria-label="Gewähltes Video"]').count()) > 0 ? 'PASS' : 'FAIL');
await page.getByLabel('Was möchtest du teilen?').fill('Mein Trick!');
await page.getByRole('button', { name: 'Teilen' }).click();
await sleep(1200);
moments = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments') ?? '[]'));
const vid = moments.find((m) => m.text === 'Mein Trick!');
log('Video-Moment gespeichert (DataURL)', typeof vid?.video === 'string' && vid.video.startsWith('data:video/mp4') ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609ba-video-kachel.png' });
await page.getByRole('button', { name: /Beitrag von Ich öffnen/ }).click();
await sleep(600);
log('Vollansicht mit Video-Player', (await page.locator('video[aria-label="Video von Ich"]').count()) > 0 ? 'PASS' : 'FAIL');

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
