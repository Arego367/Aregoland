/**
 * 609be — Termine/Aufgaben/Listen je Kind im Safe-Space-Rahmen: „Gemeinsam mit
 * <Kind>" in der Kind-Karte (Verwalter) inkl. offener Terminvorschläge und
 * Anlege-Chips; „Gemeinsam mit deinen Verwaltern" in der Kind-Sicht, wo aus
 * „Termin" der Verwalter-Vorschlag wird (calendar_proposal).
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

// ── Verwalter-Sicht ───────────────────────────────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  const d1 = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await ctx.addInitScript(({ me, lena, now, d1 }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_linked_children', JSON.stringify([
      { childId: lena.deviceId, displayName: 'Lena', alId: 'AL-LENA1' },
    ]));
    localStorage.setItem('aregoland_calendar_events', JSON.stringify([
      { id: 'ev-k1', title: 'Kinderarzt', date: d1, startTime: '09:00', duration: '1h', color: 'blue',
        invitees: [{ deviceId: lena.deviceId, displayName: 'Lena', status: 'pending' }] },
    ]));
    localStorage.setItem('aregoland_tasks', JSON.stringify([
      { id: 'tk-k1', title: 'Schulranzen packen', status: 'open', createdAt: now, invitedBy: me.deviceId,
        invitedMembers: [
          { deviceId: me.deviceId, name: 'Ich', status: 'open', updatedAt: now },
          { deviceId: lena.deviceId, name: 'Lena', status: 'open', updatedAt: now },
        ] },
    ]));
    localStorage.setItem('aregoland_task_lists', JSON.stringify([
      { id: 'list-k1', title: 'Schulsachen', createdAt: now, invitedBy: me.deviceId,
        invitedMembers: [
          { deviceId: me.deviceId, name: 'Ich', role: 'editor' },
          { deviceId: lena.deviceId, name: 'Lena', role: 'editor' },
        ] },
    ]));
    localStorage.setItem('aregoland_calendar_proposals_inbox', JSON.stringify([
      { proposalId: 'prop-1', childDeviceId: lena.deviceId, childName: 'Lena', parentDeviceId: me.deviceId,
        title: 'Kino mit Ben', date: d1, startTime: '15:00', duration: '2h',
        createdAt: now, receivedAt: now, resolved: false },
    ]));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, lena, now, d1 });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  await page.getByRole('button', { name: /1 Kind · geschützt/ }).click();
  await sleep(600);
  const body = await page.textContent('body');
  log('„Gemeinsam mit Lena"-Bereich in der Kind-Karte', body.includes('Gemeinsam mit Lena') ? 'PASS' : 'FAIL');
  log('Gemeinsamer Termin sichtbar', body.includes('Kinderarzt') ? 'PASS' : 'FAIL');
  log('Gemeinsame Aufgabe sichtbar', body.includes('Schulranzen packen') ? 'PASS' : 'FAIL');
  log('Gemeinsame Liste sichtbar', body.includes('Schulsachen') ? 'PASS' : 'FAIL');
  log('Offener Terminvorschlag mit Zähler', body.includes('1 offener Terminvorschlag') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609be-verwalter.png' });

  // „+ Termin mit Lena anlegen" → Kalender mit Termin-Formular, Lena vorbelegt
  await page.getByRole('button', { name: 'Termin mit Lena anlegen' }).click();
  await sleep(1500);
  const cal = await page.textContent('body');
  log('Anlege-Chip öffnet das Termin-Formular', cal.includes('Neuer Termin') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609be-termin-preset.png' });
  await ctx.close();
}

// ── Kind-Sicht ────────────────────────────────────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  const d1 = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  await ctx.addInitScript(({ lena, mama, now, d1 }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...lena, keyType: 'jwk', is_child: true, guardians: [mama.deviceId] }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: mama.deviceId, displayName: 'Mama', publicKeyJwk: mama.publicKeyJwk, addedAt: now },
    ]));
    localStorage.setItem('aregoland_calendar_events', JSON.stringify([
      { id: 'ev-g1', title: 'Schwimmbad', date: d1, startTime: '14:00', duration: '2h', color: 'green',
        invitees: [{ deviceId: mama.deviceId, displayName: 'Mama', status: 'accepted' }] },
    ]));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + lena.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { lena, mama, now, d1 });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  await page.getByRole('button', { name: /Dein geschützter Bereich/ }).click();
  await sleep(600);
  const body = await page.textContent('body');
  log('Kind: „Gemeinsam mit deinen Verwaltern"', body.includes('Gemeinsam mit deinen Verwaltern') ? 'PASS' : 'FAIL');
  log('Kind: gemeinsamer Termin sichtbar', body.includes('Schwimmbad') ? 'PASS' : 'FAIL');
  log('Kind: Anlege-Chip heißt „Termin vorschlagen"', body.includes('Termin vorschlagen') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609be-kind.png' });

  // „Termin vorschlagen" → Kalender öffnet das VORSCHLAGS-Formular
  await page.getByRole('button', { name: 'Deinen Verwaltern einen Termin vorschlagen' }).click();
  await sleep(1500);
  const cal = await page.textContent('body');
  const proposalNote = await page.getByPlaceholder(/Eltern/).count();
  log('Kind: Vorschlags-Formular statt Termin-Formular', cal.includes('Termin vorschlagen') && proposalNote > 0 ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609be-vorschlag.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
