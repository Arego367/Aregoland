/**
 * 609de (R3) — feste Karten raus, Gruppen-Liste rein (Aras 609cu: Kreis =
 * Social-Ecke für eigene Gruppen). Prüft:
 *  • KEINE festen „Familie"/„Freunde"-Karten mehr, keine Auto-Zuordnung.
 *  • Die selbst-erstellten Gruppen erscheinen als schlichte Liste (Haupt-Ansicht).
 *  • Leer-Zustand, wenn es keine Gruppe gibt.
 *  • „Gruppe erstellen" (Kopf-Menü) öffnet direkt das Anlege-Sheet OHNE
 *    Familie/Freunde-Wahl.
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

// ── Mit Gruppen: Liste zeigt sie, keine festen Kreis-Karten ─────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, mama, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: mama.deviceId, displayName: 'Mama', publicKeyJwk: mama.publicKeyJwk, addedAt: now },
    ]));
    // Zwei selbst-erstellte Gruppen (normale Gruppen, kein system-Flag).
    localStorage.setItem('aregoland_chats', JSON.stringify([
      { id: 'group-aaa111', name: 'Grillrunde', avatarUrl: '', isGroup: true, lastMessage: 'Bis Samstag!', roomId: 'group-aaa111', time: '10:00', sortKey: Date.now(), unreadCount: 2 },
      { id: 'group-bbb222', name: 'Fußball-WG', avatarUrl: '', isGroup: true, lastMessage: '', roomId: 'group-bbb222', time: '09:00', sortKey: Date.now() - 1000, unreadCount: 0 },
    ]));
    localStorage.setItem('aregoland_group_meta', JSON.stringify({
      'group-aaa111': { id: 'group-aaa111', name: 'Grillrunde', createdAt: now },
      'group-bbb222': { id: 'group-bbb222', name: 'Fußball-WG', createdAt: now },
    }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, mama, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  const body = await page.textContent('body');
  log('KEINE feste „Familie"-Karte mehr', /Familie/.test(body) ? 'FAIL' : 'PASS');
  log('KEINE feste „Freunde"-Karte mehr', /Freunde/.test(body) ? 'FAIL' : 'PASS');
  log('Gruppen-Liste zeigt „Grillrunde"', body.includes('Grillrunde') ? 'PASS' : 'FAIL');
  log('Gruppen-Liste zeigt „Fußball-WG"', body.includes('Fußball-WG') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609de-gruppen-liste.png' });

  // Tap auf eine Gruppe klappt ihre reiche Karte auf (R5: den Chat öffnet der
  // „Chat öffnen"-Knopf darin — separat in 609dg geprüft).
  await page.getByText('Grillrunde').first().click();
  await sleep(800);
  log('Tap auf Gruppe klappt die Karte auf', (await page.textContent('body')).includes('Chat öffnen') ? 'PASS' : 'FAIL');

  // „Gruppe erstellen" — flache Kopf-Menü-Aktion, öffnet direkt das Anlege-Sheet.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1000);
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await sleep(400);
  await page.getByRole('menuitem', { name: 'Gruppe erstellen' }).click();
  await sleep(800);
  log('„Gruppe erstellen" öffnet direkt das Anlege-Sheet (Mama auswählbar)', (await page.textContent('body')).includes('Mama') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609de-erstellen.png' });
  await ctx.close();
}

// ── Ohne Gruppen: Leer-Zustand ──────────────────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  const body = await page.textContent('body');
  log('Leer-Zustand ohne Gruppe', body.includes('Noch keine Gruppe') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609de-leer.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
