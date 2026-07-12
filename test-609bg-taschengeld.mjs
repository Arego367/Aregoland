/**
 * 609bg (Teil 14a) — Taschengeld: Einrichten im Verwalter-Sheet (Betrag +
 * Rhythmus, Zäsur), deterministische Gutschrift materialisiert sofort, Stand +
 * Kassenbuch sichtbar, Einstellung liegt in der P2P-Outbox fürs Kind; die
 * Kind-Sicht errechnet aus derselben Einstellung denselben Stand (read-only).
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
const mama = await genIdentity('Mama');
const todayWeekday = new Date().getUTCDay(); // heutiger Tag → sofort eine Gutschrift
const weekdayShort = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][todayWeekday];
const browser = await chromium.launch();

// ── Verwalter: einrichten, Gutschrift entsteht, Outbox fürs Kind ─────────────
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
  await page.getByRole('button', { name: /1 Kind · geschützt/ }).click();
  await sleep(600);
  log('Taschengeld-Bereich mit Einrichten-Knopf', (await page.textContent('body')).includes('Taschengeld für Lena einrichten') ? 'PASS' : 'FAIL');

  await page.getByRole('button', { name: /Taschengeld für Lena einrichten/ }).click();
  await sleep(600);
  log('Sheet: Kassenbuch-Hinweis (kein echtes Geld)', (await page.textContent('body')).includes('kein echtes Geld') ? 'PASS' : 'FAIL');
  await page.getByLabel('Betrag in Euro').fill('2,50');
  await page.getByRole('radio', { name: weekdayShort }).click();
  await page.screenshot({ path: 'test-results/609bg-sheet.png' });
  await page.getByRole('button', { name: 'Speichern' }).click();
  await sleep(1000);

  const body = await page.textContent('body');
  log('Stand zeigt die heutige Gutschrift (2,50 €)', body.includes('2,50') ? 'PASS' : 'FAIL');
  log('Rhythmus-Zeile sichtbar', body.includes('jeden') ? 'PASS' : 'FAIL');
  const ledger = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_pocket_money_ledger') ?? '[]'));
  log('Gutschrift mit deterministischer Id materialisiert', ledger.some((e) => e.id === `pm-${lena.deviceId}-${new Date().toISOString().slice(0, 10)}`) ? 'PASS' : 'FAIL');
  const pending = await page.evaluate(() => Object.keys(localStorage)
    .filter((k) => k.startsWith('aregoland_pocket_money_pending_'))
    .map((k) => JSON.parse(localStorage.getItem(k))).flat());
  log('Einstellung liegt in der P2P-Outbox (offline)', pending.some((p) => p.kind === 'config' && p.config.childId === lena.deviceId) ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bg-verwalter.png' });

  // Ändern: Sheet vorbefüllt + Pausier-Schalter da
  await page.getByRole('button', { name: 'Taschengeld für Lena ändern' }).click();
  await sleep(600);
  log('Ändern: Betrag vorbefüllt', (await page.getByLabel('Betrag in Euro').inputValue()).includes('2,50') ? 'PASS' : 'FAIL');
  log('Ändern: Pausier-Schalter sichtbar', (await page.textContent('body')).includes('Taschengeld läuft') ? 'PASS' : 'FAIL');
  await ctx.close();
}

// ── Kind: gleiche Einstellung → gleicher Stand, read-only ────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  await ctx.addInitScript(({ lena, mama, now, weekAgo, todayWeekday }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...lena, keyType: 'jwk', is_child: true, guardians: [mama.deviceId] }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: mama.deviceId, displayName: 'Mama', publicKeyJwk: mama.publicKeyJwk, addedAt: now },
    ]));
    // Vom Verwalter empfangene Einstellung (Start vor einer Woche): das Kind
    // errechnet daraus selbst zwei Gutschriften (letzte Woche + heute).
    localStorage.setItem('aregoland_pocket_money_config', JSON.stringify({
      [lena.deviceId]: {
        childId: lena.deviceId, amountCents: 250, rhythm: 'weekly', weekday: todayWeekday,
        startDate: weekAgo, active: true, configuredBy: mama.deviceId, updatedAt: now,
      },
    }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + lena.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { lena, mama, now, weekAgo, todayWeekday });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  await page.getByRole('button', { name: /Dein geschützter Bereich/ }).click();
  await sleep(800);
  const body = await page.textContent('body');
  log('Kind: Stand aus eigener Rechnung (5,00 €)', body.includes('5,00') ? 'PASS' : 'FAIL');
  log('Kind: kein „Ändern" (read-only)', body.includes('Taschengeld für') ? 'FAIL' : 'PASS');
  await page.getByRole('button', { name: /Ganzes Kassenbuch ansehen/ }).click();
  await sleep(600);
  log('Kind: Kassenbuch mit beiden Gutschriften', (await page.textContent('body')).match(/\+.*2,50/g)?.length >= 2 ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bg-kind.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
