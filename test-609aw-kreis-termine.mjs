/**
 * 609aw — Termine je Kreis: Anzeige (eigene Termine + empfangene Einladungen,
 * Zuordnung Alle/Person) und „+ Termin" mit vorbelegten Kreis-Eingeladenen.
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
const dayPlus = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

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
await ctx.addInitScript(({ me, mama, papa, fremd, now, d1, d2, d3 }) => {
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([mama, papa, fremd].map((c) => ({
    deviceId: c.deviceId, displayName: c.displayName, publicKeyJwk: c.publicKeyJwk, addedAt: now,
  }))));
  localStorage.setItem('aregoland_contact_categories', JSON.stringify({
    [mama.deviceId]: ['family'], [papa.deviceId]: ['family'],
    // Fremd bleibt friends-Default → seine Termine gehören nicht zur Familie.
  }));
  // Eigene Termine: an Mama (Person-Tag), an Mama+Papa (Alle), ohne Kreis-Bezug (Solo).
  localStorage.setItem('aregoland_calendar_events', JSON.stringify([
    { id: 'ev-1', title: 'Zahnarzt-Begleitung', date: d1, startTime: '09:00', duration: '1h', color: 'blue',
      invitees: [{ deviceId: mama.deviceId, displayName: 'Mama', status: 'pending' }] },
    { id: 'ev-2', title: 'Grillabend', date: d2, startTime: '18:00', duration: '2h', color: 'green',
      invitees: [
        { deviceId: mama.deviceId, displayName: 'Mama', status: 'accepted' },
        { deviceId: papa.deviceId, displayName: 'Papa', status: 'pending' },
      ] },
    { id: 'ev-3', title: 'Solo-Yoga', date: d1, startTime: '07:00', duration: '1h', color: 'blue' },
  ]));
  // Empfangene Einladung von Papa (Kreis-Mitglied).
  localStorage.setItem('aregoland_calendar_invitations', JSON.stringify([
    { eventId: 'inv-1', title: 'Kino mit Papa', date: d3, startTime: '20:00', duration: '2h',
      organizerDeviceId: papa.deviceId, organizerName: 'Papa', myStatus: 'pending', receivedAt: now },
  ]));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
  localStorage.setItem('aregoland_language', 'de');
}, { me, mama, papa, fremd, now, d1: dayPlus(1), d2: dayPlus(2), d3: dayPlus(3) });

const page = await ctx.newPage();
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await sleep(4000);

await page.getByRole('button', { name: /^Kreis$/ }).first().click();
await sleep(1200);
const body = await page.textContent('body');
log('Eigener Termin an Mama sichtbar', body.includes('Zahnarzt-Begleitung') ? 'PASS' : 'FAIL');
log('Termin an alle sichtbar (Grillabend)', body.includes('Grillabend') ? 'PASS' : 'FAIL');
log('Empfangene Einladung von Papa sichtbar', body.includes('Kino mit Papa') ? 'PASS' : 'FAIL');
log('Termin ohne Kreis-Bezug NICHT im Kreis', body.includes('Solo-Yoga') ? 'FAIL' : 'PASS');
log('Zuordnung „Alle" vorhanden', body.includes('Alle') ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609aw-termine-echt.png' });

// Reihenfolge: Zahnarzt (d1) vor Grillabend (d2) vor Kino (d3)
const idx = { z: body.indexOf('Zahnarzt-Begleitung'), g: body.indexOf('Grillabend'), k: body.indexOf('Kino mit Papa') };
log('Sortierung nach Datum', idx.z < idx.g && idx.g < idx.k ? 'PASS' : 'FAIL');

// „+ Termin" → Kalender mit vorbelegten Kreis-Eingeladenen (Mama + Papa)
await page.getByRole('button', { name: 'Termin hinzufügen' }).first().click();
await sleep(1500);
const body2 = await page.textContent('body');
log('Kalender-Termin-Maske geöffnet', body2.includes('Neuer Termin') ? 'PASS' : 'FAIL');
log('Vorbelegt: Mama als Eingeladene', body2.includes('Mama') ? 'PASS' : 'FAIL');
log('Vorbelegt: Papa als Eingeladener', body2.includes('Papa') ? 'PASS' : 'FAIL');
log('Fremd NICHT vorbelegt', body2.includes('Fremd') ? 'FAIL' : 'PASS');
await page.screenshot({ path: 'test-results/609aw-termin-vorbelegt.png' });

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
