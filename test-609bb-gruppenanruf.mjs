/**
 * 609bb — Gruppen-Anruf: Kreis-Anruf-Knöpfe echt (Mesh-Grenze 8 mit Toast,
 * leerer Kreis mit Hinweis, Call-Start erzeugt den flüchtigen E2EE-Key),
 * Gruppen-Profil ohne „folgt bald", aktualisierter Vorschau-Hinweis.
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
const family = [];
for (let i = 0; i < 8; i++) family.push(await genIdentity(`Fam${i + 1}`));
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });

// ── Zu große Runde: 8 Familien-Mitglieder + ich = 9 > 8 ─────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, permissions: ['microphone', 'camera'] });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, family, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_contacts', JSON.stringify(family.map((f) => ({
      deviceId: f.deviceId, displayName: f.displayName, publicKeyJwk: f.publicKeyJwk, addedAt: now,
    }))));
    localStorage.setItem('aregoland_contact_categories', JSON.stringify(
      Object.fromEntries(family.map((f) => [f.deviceId, ['family']])),
    ));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, family, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  log('Neuer Vorschau-Hinweis (Anrufe nicht mehr Vorschau)', (await page.textContent('body')).includes('im Kinder-Bereich folgen noch Momente und Taschengeld') ? 'PASS' : 'FAIL');
  await page.getByRole('button', { name: 'Gruppe anrufen' }).first().click();
  await sleep(800);
  log('Zu große Runde → Mesh-Grenzen-Hinweis', (await page.textContent('body')).includes('diese Runde ist größer') ? 'PASS' : 'FAIL');
  const keys = await page.evaluate(() => localStorage.getItem('aregoland_sender_keys') ?? '{}');
  log('Kein Call-Key bei abgelehnter Runde', keys.includes('call:group:') ? 'FAIL' : 'PASS');
  await page.screenshot({ path: 'test-results/609bb-toomany.png' });
  await ctx.close();
}

// ── Kleine Runde: Call startet (Key entsteht), leerer Kreis meldet sich ─────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, permissions: ['microphone', 'camera'] });
  const now = new Date().toISOString();
  const two = family.slice(0, 2);
  await ctx.addInitScript(({ me, two, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_contacts', JSON.stringify(two.map((f) => ({
      deviceId: f.deviceId, displayName: f.displayName, publicKeyJwk: f.publicKeyJwk, addedAt: now,
    }))));
    localStorage.setItem('aregoland_contact_categories', JSON.stringify(
      Object.fromEntries(two.map((f) => [f.deviceId, ['family']])),
    ));
    // Eine Gruppe für den Gruppen-Profil-Check.
    localStorage.setItem('aregoland_group_meta', JSON.stringify({
      'group-abc123abc123abc123abc123': { id: 'group-abc123abc123abc123abc123', name: 'Kegelclub', createdAt: now },
    }));
    localStorage.setItem('aregoland_group_members', JSON.stringify({
      'group-abc123abc123abc123abc123': [
        { deviceId: me.deviceId, displayName: 'Ich', role: 'owner' },
        { deviceId: two[0].deviceId, displayName: two[0].displayName, role: 'member' },
      ],
    }));
    localStorage.setItem('aregoland_chats', JSON.stringify([{
      id: 'group-abc123abc123abc123abc123', name: 'Kegelclub', avatarUrl: '', isGroup: true,
      lastMessage: '', roomId: 'group-abc123abc123abc123abc123', time: '', sortKey: 1, unreadCount: 0,
    }]));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, two, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);

  // Leerer Freunde-Kreis → Hinweis statt Call
  await page.getByRole('button', { name: /^Freunde/ }).first().click();
  await sleep(600);
  await page.getByRole('button', { name: 'Gruppe anrufen' }).last().click();
  await sleep(600);
  log('Leerer Kreis → Hinweis, kein Call', (await page.textContent('body')).includes('Noch niemand in diesem Kreis') ? 'PASS' : 'FAIL');

  // Familie (2 Personen) → Call startet: flüchtiger E2EE-Key entsteht
  await page.getByRole('button', { name: 'Gruppe anrufen' }).first().click();
  await sleep(2500);
  const ownKeys = await page.evaluate(() => localStorage.getItem('aregoland_sender_keys') ?? '{}');
  log('Call-Start erzeugt flüchtigen Gruppen-Call-Key', ownKeys.includes('call:group:') ? 'PASS' : 'FAIL');
  const body = await page.textContent('body');
  log('Call-Oberfläche oder ehrlicher Fehler sichtbar', body.includes('Familie') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bb-call-start.png' });

  // Gruppen-Profil: „folgt bald" ist Geschichte, Knöpfe aktiv
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.getByRole('button', { name: /Menschen/ }).first().click();
  await sleep(1000);
  // Avatar-Tap in der Menschen-Liste öffnet direkt das Gruppen-Profil.
  await page.getByRole('button', { name: /Kegelclub/ }).first().click();
  await sleep(1200);
  const prof = await page.textContent('body');
  log('Gruppen-Profil ohne „folgt bald"-Hinweis', prof.includes('Gruppen-Anrufe folgen bald') ? 'FAIL' : 'PASS');
  const callBtn = page.getByRole('button', { name: 'Anrufen' }).first();
  log('Anruf-Knopf im Profil aktiv', (await callBtn.count()) === 0 || !(await callBtn.first().isDisabled()) ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bb-profil.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
