/**
 * 609bv — Natives Gruppen-Klingeln: der Anruf-Start feuert je gerufenem Gerät
 * einen System-Klingel-Push (POST /push/call, wie beim 1:1-Anruf); legt der
 * Rufende auf, räumt je Nie-Beigetretenem ein POST /push/cancel die native
 * Klingel-Benachrichtigung weg. Verifiziert über Netzwerk-Abfang am lokalen
 * Dev-Server (Port 5199 — die Posts scheitern dort, der VERSUCH zählt).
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
const anna = await genIdentity('Anna');
const ben = await genIdentity('Ben');
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, permissions: ['microphone'] });
const now = new Date().toISOString();
await ctx.addInitScript(({ me, anna, ben, now }) => {
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([anna, ben].map((f) => ({
    deviceId: f.deviceId, displayName: f.displayName, publicKeyJwk: f.publicKeyJwk, addedAt: now,
  }))));
  localStorage.setItem('aregoland_contact_categories', JSON.stringify({
    [anna.deviceId]: ['family'], [ben.deviceId]: ['family'],
  }));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
  localStorage.setItem('aregoland_language', 'de');
}, { me, anna, ben, now });

const page = await ctx.newPage();
const callPushes = [];
const cancelPushes = [];
page.on('request', (req) => {
  if (req.method() !== 'POST') return;
  const url = req.url();
  if (url.includes('/push/call')) {
    try { callPushes.push(JSON.parse(req.postData() ?? '{}')); } catch { callPushes.push({}); }
  } else if (url.includes('/push/cancel')) {
    try { cancelPushes.push(JSON.parse(req.postData() ?? '{}')); } catch { cancelPushes.push({}); }
  }
});

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await sleep(4000);
await page.getByRole('button', { name: /^Kreis$/ }).first().click();
await sleep(1200);
await page.getByRole('button', { name: 'Gruppe anrufen' }).first().click();
await sleep(2500);

log('Je gerufenem Gerät ein System-Klingel-Push', callPushes.length === 2 ? 'PASS' : 'FAIL');
const targets = new Set(callPushes.map((p) => p.target_device_id));
log('Push-Ziele sind genau Anna + Ben', targets.has(anna.deviceId) && targets.has(ben.deviceId) ? 'PASS' : 'FAIL');
log('Push trägt den Pair-Room (84b-Puffer-Match)', callPushes.every((p) => typeof p.room === 'string' && p.room.includes(me.deviceId)) ? 'PASS' : 'FAIL');
log('Push trägt die Anruf-Art', callPushes.every((p) => p.callType === 'audio') ? 'PASS' : 'FAIL');

// Auflegen → native Klingel-Benachrichtigungen der Nie-Beigetretenen wegräumen
await page.getByRole('button', { name: /Abbrechen|Verlassen|Auflegen/ }).first().click();
await sleep(1500);
log('Auflegen räumt native Benachrichtigungen (2× cancel)', cancelPushes.length === 2 ? 'PASS' : 'FAIL');
const cancelTargets = new Set(cancelPushes.map((p) => p.target_device_id));
log('Cancel-Ziele sind genau die Nie-Beigetretenen', cancelTargets.has(anna.deviceId) && cancelTargets.has(ben.deviceId) ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609bv-nach-auflegen.png' });

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
