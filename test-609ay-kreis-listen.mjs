/**
 * 609ay — Listen je Kreis: Anzeige geteilter Listen (Mitglieder-Filter,
 * echter Eintrags-Zähler) und „+ Liste" mit vorbelegten Kreis-Mitgliedern.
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
  // Geteilte Liste „Einkauf" (mit Mama) + private Liste ohne Mitglieder.
  localStorage.setItem('aregoland_task_lists', JSON.stringify([
    { id: 'list-1', title: 'Einkauf', createdAt: now, invitedBy: me.deviceId,
      invitedMembers: [
        { deviceId: me.deviceId, name: 'Ich', role: 'editor' },
        { deviceId: mama.deviceId, name: 'Mama', role: 'editor' },
      ] },
    { id: 'list-2', title: 'Geheim-Planung', createdAt: now },
  ]));
  // Zwei Einträge in der Einkaufs-Liste (Zähler-Check).
  localStorage.setItem('aregoland_tasks', JSON.stringify([
    { id: 'li-1', title: 'Milch', status: 'open', createdAt: now, listId: 'list-1' },
    { id: 'li-2', title: 'Brot', status: 'open', createdAt: now, listId: 'list-1' },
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
log('Geteilte Liste sichtbar', body.includes('Einkauf') ? 'PASS' : 'FAIL');
log('Eintrags-Zähler echt (2 Einträge)', body.includes('2 Einträge') ? 'PASS' : 'FAIL');
log('Private Liste NICHT im Kreis', body.includes('Geheim-Planung') ? 'FAIL' : 'PASS');
await page.screenshot({ path: 'test-results/609ay-listen-echt.png' });

// „+ Liste" → Kalender + Listen-Editor mit vorbelegten Kreis-Mitgliedern
await page.getByRole('button', { name: 'Liste hinzufügen' }).first().click();
await sleep(1500);
const body2 = await page.textContent('body');
log('Listen-Editor geöffnet', body2.includes('Neue Liste') ? 'PASS' : 'FAIL');
log('Vorbelegt: Mama als Mitglied', body2.includes('Mama') ? 'PASS' : 'FAIL');
log('Vorbelegt: Papa als Mitglied', body2.includes('Papa') ? 'PASS' : 'FAIL');
log('Fremd NICHT vorbelegt', body2.includes('Fremd') ? 'FAIL' : 'PASS');
await page.screenshot({ path: 'test-results/609ay-liste-vorbelegt.png' });

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
