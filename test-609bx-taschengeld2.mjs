/**
 * 609bx (Teil 14b) — Taschengeld: Wünsche + Bargeld-Quittung + Ausgaben.
 * Verwalter: offene Anfragen sichtbar, „Ausgezahlt" erzeugt schwebende
 * Quittung (Stand unverändert), Ausgabe senkt sofort. Kind: „Erhalten"
 * quittiert (Stand sinkt erst dann), Wunsch-Chip legt eine Anfrage in die
 * P2P-Outbox. UI-Durchlauf am lokalen Dev-Server (Port 5199).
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
const browser = await chromium.launch();

// Gemeinsame Seeds: 10 € Guthaben, inaktive Einstellung (keine Auto-Gutschrift).
function seedBase(childId, configuredBy, now) {
  return {
    config: { [childId]: { childId, amountCents: 250, rhythm: 'weekly', weekday: 1, startDate: '2026-01-05', active: false, configuredBy, updatedAt: now } },
    ledger: [{ id: 'pm-seed-1', childId, kind: 'credit', amountCents: 1000, date: '2026-07-01', createdBy: configuredBy, createdAt: now }],
  };
}

// ── Verwalter: Anfragen auflösen + Ausgabe ───────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, lena, now, seed }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_linked_children', JSON.stringify([
      { childId: lena.deviceId, displayName: 'Lena', alId: 'AL-LENA1' },
    ]));
    localStorage.setItem('aregoland_pocket_money_config', JSON.stringify(seed.config));
    localStorage.setItem('aregoland_pocket_money_ledger', JSON.stringify(seed.ledger));
    localStorage.setItem('aregoland_pocket_money_requests', JSON.stringify([
      { id: 'pmr-cash1', childId: lena.deviceId, kind: 'cash', amountCents: 250, status: 'open', createdBy: lena.deviceId, createdAt: now, updatedAt: now },
      { id: 'pmr-wish1', childId: lena.deviceId, kind: 'wish', text: 'Springseil', status: 'open', createdBy: lena.deviceId, createdAt: now, updatedAt: now },
    ]));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, lena, now, seed: seedBase(lena.deviceId, me.deviceId, now) });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  await page.getByRole('button', { name: /1 Kind · geschützt/ }).click();
  await sleep(600);
  const body = await page.textContent('body');
  log('Bargeld-Anfrage des Kindes sichtbar', body.includes('Möchte') && body.includes('2,50') ? 'PASS' : 'FAIL');
  log('Wunsch des Kindes sichtbar', body.includes('Springseil') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bx-verwalter-anfragen.png' });

  // „Ausgezahlt" → schwebende Quittung, Stand bleibt 10 €
  await page.getByRole('button', { name: 'Bargeld als ausgezahlt bestätigen' }).click();
  await sleep(800);
  const body2 = await page.textContent('body');
  log('Quittung schwebt (wartet auf Lena)', body2.includes('wartet auf Lena') ? 'PASS' : 'FAIL');
  log('Stand bleibt bis zur Kind-Quittung 10 €', body2.includes('10,00') ? 'PASS' : 'FAIL');
  const pending = await page.evaluate(() => Object.keys(localStorage)
    .filter((k) => k.startsWith('aregoland_pocket_money_pending_'))
    .map((k) => JSON.parse(localStorage.getItem(k))).flat());
  log('payout + erledigte Anfrage in der P2P-Outbox', pending.some((x) => x.kind === 'entry') && pending.some((x) => x.kind === 'request') ? 'PASS' : 'FAIL');

  // Wunsch erledigen
  await page.getByRole('button', { name: 'Wunsch als erledigt markieren' }).click();
  await sleep(600);
  log('Erledigter Wunsch verschwindet', (await page.textContent('body')).includes('Springseil') ? 'FAIL' : 'PASS');

  // Ausgabe: senkt sofort
  await page.getByRole('button', { name: /Ausgabe/ }).click();
  await sleep(600);
  await page.getByLabel('Betrag in Euro').fill('3');
  await page.getByLabel('Wofür? (optional)').fill('Comic');
  await page.getByRole('button', { name: 'Eintragen' }).click();
  await sleep(800);
  log('Ausgabe senkt den Stand sofort (7,00 €)', (await page.textContent('body')).includes('7,00') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bx-verwalter-nachher.png' });
  await ctx.close();
}

// ── Kind: Quittung + Wunsch-Chip ─────────────────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ lena, mama, now, seed }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...lena, keyType: 'jwk', is_child: true, guardians: [mama.deviceId] }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: mama.deviceId, displayName: 'Mama', publicKeyJwk: mama.publicKeyJwk, addedAt: now },
    ]));
    localStorage.setItem('aregoland_pocket_money_config', JSON.stringify(seed.config));
    localStorage.setItem('aregoland_pocket_money_ledger', JSON.stringify([
      ...seed.ledger,
      { id: 'pmp-x1', childId: lena.deviceId, kind: 'payout', amountCents: 250, date: '2026-07-10', createdBy: mama.deviceId, createdAt: now, payoutStatus: 'pending_child', updatedAt: now },
    ]));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + lena.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { lena, mama, now, seed: seedBase(lena.deviceId, mama.deviceId, now) });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  await page.getByRole('button', { name: /Dein geschützter Bereich/ }).click();
  await sleep(600);
  const body = await page.textContent('body');
  log('Kind: Quittungs-Frage mit Erhalten-Knopf', body.includes('bekommen?') ? 'PASS' : 'FAIL');
  log('Kind: Stand vor Quittung 10 €', body.includes('10,00') ? 'PASS' : 'FAIL');
  await page.getByRole('button', { name: 'Erhalten' }).click();
  await sleep(800);
  const body2 = await page.textContent('body');
  log('Kind: Stand sinkt nach Quittung (7,50 €)', body2.includes('7,50') ? 'PASS' : 'FAIL');
  log('Kind: Quittung in der P2P-Outbox', (await page.evaluate(() => Object.keys(localStorage)
    .filter((k) => k.startsWith('aregoland_pocket_money_pending_'))
    .map((k) => JSON.parse(localStorage.getItem(k))).flat()))
    .some((x) => x.kind === 'entry' && x.entry.payoutStatus === 'confirmed') ? 'PASS' : 'FAIL');

  // Wunsch äußern
  await page.getByRole('button', { name: /Wunsch/ }).click();
  await sleep(600);
  await page.getByLabel('Dein Wunsch').fill('Neues Springseil');
  await page.getByRole('button', { name: 'Wünschen' }).click();
  await sleep(800);
  log('Kind: Wunsch erscheint als offene Anfrage', (await page.textContent('body')).includes('Neues Springseil') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bx-kind.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
