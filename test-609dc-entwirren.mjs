/**
 * 609dc (R1) — Safe-Space entwirren (Aras 609cu). Prüft:
 *  • Menschen-Leak weg: ein Alt-Safe-Space-Chat taucht NICHT unter Menschen auf
 *    und wird beim Start restlos abgebaut (Geister-Kontakt „Geschützter Raum").
 *  • Verwalter-Sicht: „Direkt-Chat" an der Kind-Karte öffnet den NORMALEN
 *    1:1-Chat mit dem Kind (kein separater Raum), kein „Geschützt"-Getöse.
 *  • Kind-Sicht: „Deine Familie" (kein „geschützt"), Tippen auf einen Verwalter
 *    öffnet den 1:1-Chat mit ihm.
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
const browser = await chromium.launch();

// ── Verwalter-Sicht: Leak-Cleanup + Direkt-Chat = 1:1 ───────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  const safeGid = 'group-deadbeef00devicedeadbeef'; // Alt-Bestand eines Safe-Space-Raums
  await ctx.addInitScript(({ me, lena, mama, now, safeGid }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_linked_children', JSON.stringify([
      { childId: lena.deviceId, displayName: 'Lena', alId: 'AL-LENA1' },
    ]));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: mama.deviceId, displayName: 'Mama', publicKeyJwk: mama.publicKeyJwk, addedAt: now },
    ]));
    // Alt-Bestand: ein Safe-Space-Chat + System-Meta (der Geister-Kontakt-Bug).
    localStorage.setItem('aregoland_chats', JSON.stringify([
      { id: safeGid, name: 'Geschützter Raum · Lena', avatarUrl: '', isGroup: true, lastMessage: '', roomId: safeGid, time: '12:00', sortKey: Date.now(), unreadCount: 0 },
    ]));
    localStorage.setItem('aregoland_group_meta', JSON.stringify({
      [safeGid]: { id: safeGid, name: 'Geschützter Raum · Lena', createdAt: now, system: { kind: 'safe-space', childId: lena.deviceId } },
    }));
    localStorage.setItem('aregoland_group_members', JSON.stringify({
      [safeGid]: [{ deviceId: lena.deviceId, displayName: 'Lena', role: 'owner' }, { deviceId: me.deviceId, displayName: 'Ich', role: 'member' }],
    }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, lena, mama, now, safeGid });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4500);

  // Menschen öffnen → der Geister-Kontakt darf NICHT auftauchen.
  await page.getByRole('button', { name: /^Menschen$/ }).first().click();
  await sleep(1200);
  const menschen = await page.textContent('body');
  log('Menschen: kein Geister-Kontakt „Geschützter Raum"', menschen.includes('Geschützter Raum') ? 'FAIL' : 'PASS');
  await page.screenshot({ path: 'test-results/609dc-menschen-clean.png' });

  // Alt-Safe-Space beim Start restlos abgebaut (Meta + Chat weg).
  const purged = await page.evaluate((gid) => {
    const chats = JSON.parse(localStorage.getItem('aregoland_chats') ?? '[]');
    const meta = JSON.parse(localStorage.getItem('aregoland_group_meta') ?? '{}');
    return !chats.some((c) => c.id === gid) && !meta[gid];
  }, safeGid);
  log('Alt-Safe-Space beim Start abgebaut (Meta + Chat weg)', purged ? 'PASS' : 'FAIL');
  await ctx.close();
}

// ── Verwalter-Sicht: „Direkt-Chat" öffnet den 1:1-Chat mit dem Kind ─────────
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
  await sleep(4500);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  const kreisBody = await page.textContent('body');
  log('Kinder-Bereich ohne „Geschützt"-Getöse', /geschützt/i.test(kreisBody) ? 'FAIL' : 'PASS');
  await page.getByRole('button', { name: /Kinder/ }).last().click();
  await sleep(600);
  await page.getByRole('button', { name: /Chat mit Lena/ }).click();
  await sleep(1000);
  const chatBody = await page.textContent('body');
  log('„Direkt-Chat" öffnet 1:1-Chat mit Lena', chatBody.includes('Lena') ? 'PASS' : 'FAIL');
  const isOneToOne = await page.evaluate((childId) => {
    // Der 1:1-Chat trägt die Kind-Geräte-Id als Chat-Id, isGroup=false.
    const chats = JSON.parse(localStorage.getItem('aregoland_chats') ?? '[]');
    const c = chats.find((x) => x.id === childId);
    return !!c && c.isGroup === false;
  }, lena.deviceId);
  log('Der geöffnete Chat ist ein 1:1-Chat (isGroup=false)', isOneToOne ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609dc-direktchat-1zu1.png' });
  await ctx.close();
}

// ── Kind-Sicht: „Deine Familie" + Verwalter tippen → 1:1 ────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ lena, mama, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...lena, keyType: 'jwk', is_child: true, guardians: [mama.deviceId] }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: mama.deviceId, displayName: 'Mama', publicKeyJwk: mama.publicKeyJwk, addedAt: now },
    ]));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + lena.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { lena, mama, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  const body = await page.textContent('body');
  log('Kind-Sicht: „Deine Familie" (kein „geschützt")', body.includes('Deine Familie') && !/geschützt/i.test(body) ? 'PASS' : 'FAIL');
  await page.getByRole('button', { name: /Deine Familie/ }).click();
  await sleep(600);
  // Tippen auf den Verwalter Mama öffnet den 1:1-Chat.
  await page.getByRole('button', { name: /Chat mit Mama/ }).click();
  await sleep(1000);
  const chatBody = await page.textContent('body');
  log('Kind: Tippen auf Verwalter öffnet 1:1-Chat mit Mama', chatBody.includes('Mama') ? 'PASS' : 'FAIL');
  const isOneToOne = await page.evaluate((gid) => {
    const chats = JSON.parse(localStorage.getItem('aregoland_chats') ?? '[]');
    const c = chats.find((x) => x.id === gid);
    return !!c && c.isGroup === false;
  }, mama.deviceId);
  log('Der Chat mit dem Verwalter ist ein 1:1-Chat', isOneToOne ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609dc-kind-1zu1.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
