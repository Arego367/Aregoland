/**
 * 609bf — Kind-Momente „für alle" = die STRENGE Familien-Runde (Verwalter +
 * Geschwister, Aras 609cc). Verwalter: Runde geht beim Start je Kind in die
 * P2P-Outbox; Kind-Momente hängen an der Kind-Karte und sind aus den
 * Kreis-Karten gefiltert. Kind: Familien-Momente-Bereich mit fester Runde,
 * Teilen erzeugt Moment + Outbox an genau die Runde.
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
const emma = await genIdentity('Emma');
const mia = await genIdentity('Mia');
const oma = await genIdentity('Oma');
const browser = await chromium.launch();

// ── Verwalter-Sicht ───────────────────────────────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, emma, mia, oma, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_linked_children', JSON.stringify([
      { childId: emma.deviceId, displayName: 'Emma', alId: 'AL-EMMA' },
      { childId: mia.deviceId, displayName: 'Mia', alId: 'AL-MIA' },
    ]));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: oma.deviceId, displayName: 'Oma', publicKeyJwk: oma.publicKeyJwk, addedAt: now },
    ]));
    localStorage.setItem('aregoland_contact_categories', JSON.stringify({ [oma.deviceId]: ['family'] }));
    localStorage.setItem('aregoland_moments', JSON.stringify([
      // Familien-Moment von Emma (Runde: ich + Mia) — Heimat: Kind-Karte.
      { id: 'fm-1', authorDeviceId: emma.deviceId, authorName: 'Emma',
        text: 'Mein Bild vom Ausflug', createdAt: now, updatedAt: now,
        recipients: [{ deviceId: me.deviceId, name: 'Ich' }, { deviceId: mia.deviceId, name: 'Mia' }] },
      // Normaler Kreis-Moment von Oma — bleibt in der Familie-Karte.
      { id: 'km-1', authorDeviceId: oma.deviceId, authorName: 'Oma',
        text: 'Kuchen ist fertig', createdAt: now, updatedAt: now,
        recipients: [{ deviceId: me.deviceId, name: 'Ich' }] },
    ]));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, emma, mia, oma, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4500);

  // Runde geht beim Start je Kind in die P2P-Outbox (offline)
  const pending = await page.evaluate(() => Object.keys(localStorage)
    .filter((k) => k.startsWith('aregoland_family_round_pending_'))
    .map((k) => JSON.parse(localStorage.getItem(k))).flat());
  log('Familien-Runde je Kind in der P2P-Outbox', pending.some((r) => r.childId === emma.deviceId && r.siblingIds.includes(mia.deviceId)) && pending.some((r) => r.childId === mia.deviceId) ? 'PASS' : 'FAIL');

  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  const body1 = await page.textContent('body');
  log('Familien-Moment NICHT in der Kreis-Karte', body1.includes('Mein Bild vom Ausflug') ? 'FAIL' : 'PASS');
  log('Kreis-Moment von Oma bleibt in der Familie-Karte', body1.includes('Kuchen ist fertig') ? 'PASS' : 'FAIL');

  await page.getByRole('button', { name: /2 Kinder · geschützt/ }).click();
  await sleep(600);
  const body2 = await page.textContent('body');
  log('Kind-Karte: „Momente von Emma" mit dem Moment', body2.includes('Momente von Emma') && body2.includes('Mein Bild vom Ausflug') ? 'PASS' : 'FAIL');
  log('Kind-Karte Mia: Leer-Zustand', body2.includes('Mia hat noch nichts geteilt.') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bf-verwalter.png' });
  await ctx.close();
}

// ── Kind-Sicht (Mia) ──────────────────────────────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, emma, mia, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...mia, keyType: 'jwk', is_child: true, guardians: [me.deviceId] }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: me.deviceId, displayName: 'Papa', publicKeyJwk: me.publicKeyJwk, addedAt: now },
    ]));
    localStorage.setItem('aregoland_contact_categories', JSON.stringify({ [me.deviceId]: ['family'] }));
    // Vom Verwalter empfangene Runde: Papa + Geschwister Emma.
    localStorage.setItem('aregoland_family_round', JSON.stringify({
      [mia.deviceId]: { childId: mia.deviceId, guardianIds: [me.deviceId], siblingIds: [emma.deviceId], sentBy: me.deviceId, updatedAt: now },
    }));
    localStorage.setItem('aregoland_moments', JSON.stringify([
      // Familien-Moment der Schwester (Runde: Papa + Mia).
      { id: 'fm-2', authorDeviceId: emma.deviceId, authorName: 'Emma',
        text: 'Schau mein Turnier', createdAt: now, updatedAt: now,
        recipients: [{ deviceId: me.deviceId, name: 'Papa' }, { deviceId: mia.deviceId, name: 'Mia' }] },
    ]));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + mia.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, emma, mia, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4500);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  const body0 = await page.textContent('body');
  log('Kind: Geschwister-Moment NICHT in der Kreis-Karte', body0.includes('Schau mein Turnier') ? 'FAIL' : 'PASS');
  await page.getByRole('button', { name: /Dein geschützter Bereich/ }).click();
  await sleep(600);
  const body = await page.textContent('body');
  log('Kind: Familien-Momente-Bereich mit Runden-Hinweis', body.includes('Familien-Momente') && body.includes('deine Verwalter und Geschwister') ? 'PASS' : 'FAIL');
  log('Kind: Geschwister-Moment sichtbar', body.includes('Schau mein Turnier') ? 'PASS' : 'FAIL');

  // Teilen: feste Runde (2 Personen), Moment + Outbox an genau die Runde
  await page.getByRole('button', { name: 'Moment teilen' }).click();
  await sleep(600);
  log('Compose zeigt die feste Runde (2 Personen)', (await page.textContent('body')).includes('2 Mitglieder') ? 'PASS' : 'FAIL');
  await page.getByLabel('Was möchtest du teilen?').fill('Ich habe gebacken!');
  await page.getByRole('button', { name: 'Teilen' }).click();
  await sleep(1200);
  const moments = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_moments') ?? '[]'));
  const mine = moments.find((m) => m.text === 'Ich habe gebacken!');
  const recips = new Set((mine?.recipients ?? []).map((r) => r.deviceId));
  log('Moment gespeichert mit Empfänger = genau die Runde', !!mine && recips.size === 2 && recips.has(me.deviceId) && recips.has(emma.deviceId) ? 'PASS' : 'FAIL');
  const pend = await page.evaluate(() => Object.keys(localStorage)
    .filter((k) => k.startsWith('aregoland_moments_pending_'))
    .map((k) => JSON.parse(localStorage.getItem(k))).flat());
  log('Moment in der P2P-Outbox (offline)', pend.some((x) => x.kind === 'post') ? 'PASS' : 'FAIL');
  log('Kind: eigener Moment im Familien-Bereich', (await page.textContent('body')).includes('Ich habe gebacken!') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bf-kind.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
