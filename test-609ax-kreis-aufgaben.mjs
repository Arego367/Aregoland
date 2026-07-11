/**
 * 609ax — Aufgaben je Kreis: Anzeige geteilter Aufgaben (Pro-Person-Mechanik,
 * Beteiligten-Tag Alle/Person, offen vor erledigt) und „+ Aufgabe" mit
 * vorbelegten Kreis-Mitgliedern. UI-Durchlauf am lokalen Dev-Server (5199).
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
const papa = await genIdentity('Papa');
const fremd = await genIdentity('Fremd');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
const now = new Date().toISOString();
await ctx.addInitScript(({ me, mama, papa, fremd, now }) => {
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([mama, papa, fremd].map((c) => ({
    deviceId: c.deviceId, displayName: c.displayName, publicKeyJwk: c.publicKeyJwk, addedAt: now,
  }))));
  localStorage.setItem('aregoland_contact_categories', JSON.stringify({
    [mama.deviceId]: ['family'], [papa.deviceId]: ['family'],
  }));
  // Geteilte Aufgaben: an Mama (offen), an Mama+Papa (erledigt), private ohne Mitglieder.
  localStorage.setItem('aregoland_tasks', JSON.stringify([
    { id: 'tk-1', title: 'Zimmer aufräumen', status: 'open', createdAt: now,
      invitedBy: me.deviceId,
      invitedMembers: [
        { deviceId: me.deviceId, name: 'Ich', status: 'open', updatedAt: now },
        { deviceId: mama.deviceId, name: 'Mama', status: 'open', updatedAt: now },
      ] },
    { id: 'tk-2', title: 'Getränke besorgen', status: 'done', createdAt: now, completedAt: now,
      invitedBy: me.deviceId,
      invitedMembers: [
        { deviceId: me.deviceId, name: 'Ich', status: 'done', updatedAt: now },
        { deviceId: mama.deviceId, name: 'Mama', status: 'done', updatedAt: now },
        { deviceId: papa.deviceId, name: 'Papa', status: 'open', updatedAt: now },
      ] },
    { id: 'tk-3', title: 'Privat-Steuer', status: 'open', createdAt: now },
  ]));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
  localStorage.setItem('aregoland_language', 'de');
}, { me, mama, papa, fremd, now });

const page = await ctx.newPage();
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await sleep(4000);

await page.getByRole('button', { name: /^Kreis$/ }).first().click();
await sleep(1200);
const body = await page.textContent('body');
log('Geteilte Aufgabe an Mama sichtbar', body.includes('Zimmer aufräumen') ? 'PASS' : 'FAIL');
log('Erledigte Aufgabe an alle sichtbar', body.includes('Getränke besorgen') ? 'PASS' : 'FAIL');
log('Private Aufgabe NICHT im Kreis', body.includes('Privat-Steuer') ? 'FAIL' : 'PASS');
log('Offene vor erledigter', body.indexOf('Zimmer aufräumen') < body.indexOf('Getränke besorgen') ? 'PASS' : 'FAIL');
log('Beteiligten-Tag „Alle" vorhanden', body.includes('Alle') ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609ax-aufgaben-echt.png' });

// „+ Aufgabe" → Kalender + Aufgaben-Editor mit vorbelegten Kreis-Mitgliedern
await page.getByRole('button', { name: 'Aufgabe hinzufügen' }).first().click();
await sleep(1500);
const body2 = await page.textContent('body');
log('Aufgaben-Editor geöffnet', body2.includes('Neue Aufgabe') ? 'PASS' : 'FAIL');
log('Vorbelegt: Mama als Mitglied', body2.includes('Mama') ? 'PASS' : 'FAIL');
log('Vorbelegt: Papa als Mitglied', body2.includes('Papa') ? 'PASS' : 'FAIL');
log('Fremd NICHT vorbelegt', body2.includes('Fremd') ? 'FAIL' : 'PASS');
await page.screenshot({ path: 'test-results/609ax-aufgabe-vorbelegt.png' });

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
