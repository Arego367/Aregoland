/**
 * 609df (R4) — Kinder-Teil bedingt (Aras 609cu: erscheint erst beim Verknüpfen
 * eines Kindes über das Drei-Punkte-Menü). Prüft:
 *  • Verwalter OHNE verknüpftes Kind: KEINE „Kinder"-Karte (kein Leer-Text mehr).
 *  • Der Einstieg „Kind hinzufügen" bleibt im Kopf-Menü erreichbar (609cm).
 *  • Verwalter MIT verknüpftem Kind: die „Kinder"-Karte erscheint (Kind + Zähler).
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
const lena = await genIdentity('Lena');
const browser = await chromium.launch();

// ── Verwalter OHNE Kind: keine Kinder-Karte, aber Einstieg im Kopf-Menü ──────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    // KEIN aregoland_linked_children — Verwalter hat (noch) kein Kind verknüpft.
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  const body = await page.textContent('body');
  log('OHNE Kind: keine „Kinder"-Karte (kein Zähler)', /\d+ Kind(er)?\b/.test(body) ? 'FAIL' : 'PASS');
  log('OHNE Kind: kein Leer-Text „Noch kein Kind verknüpft"', body.includes('Noch kein Kind verknüpft') ? 'FAIL' : 'PASS');
  // Einstieg bleibt: Kopf-Menü hat „Kind hinzufügen".
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await sleep(400);
  log('Einstieg „Kind hinzufügen" bleibt im Kopf-Menü', (await page.textContent('body')).includes('Kind hinzufügen') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609df-ohne-kind.png' });
  await ctx.close();
}

// ── Verwalter MIT Kind: die Kinder-Karte erscheint ──────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, lena, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_linked_children', JSON.stringify([
      { childId: lena.deviceId, displayName: 'Lena', alId: 'AL-LENA1' },
    ]));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, lena, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  const body = await page.textContent('body');
  log('MIT Kind: „Kinder"-Karte erscheint (Zähler „1 Kind")', body.includes('1 Kind') ? 'PASS' : 'FAIL');
  // Karte aufklappen → das verknüpfte Kind wird in der Karte sichtbar.
  await page.getByText('1 Kind').first().click();
  await sleep(600);
  log('MIT Kind: das Kind Lena steht in der aufgeklappten Karte', (await page.textContent('body')).includes('Lena') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609df-mit-kind.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
