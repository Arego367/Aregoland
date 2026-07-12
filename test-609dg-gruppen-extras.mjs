/**
 * 609dg (R5) — Extras pro selbst-erstellter Gruppe (Aras 609cx: Kreis =
 * Social-Ecke für Gruppen). Prüft an einer Gruppe „Grillrunde" (Mitglieder
 * Ich + Mama):
 *  • Die Gruppe ist eine aufklappbare Karte (nicht nur eine Chat-Zeile).
 *  • Aufgeklappt: „Chat öffnen" + Anruf/Video + „Gemeinsam" (Termine/Aufgaben/
 *    Listen der Gruppen-Mitglieder) + „Momente".
 *  • Ein Termin/eine Aufgabe der Mitglieder erscheint in der Karte.
 *  • Ein an die Gruppe geteilter Moment erscheint im Momente-Bereich.
 *  • „Chat öffnen" öffnet den echten Gruppen-Chat.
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
const ben = await genIdentity('Ben');
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
const now = new Date().toISOString();
const soon = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

await ctx.addInitScript(({ me, mama, ben, now, soon }) => {
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([
    { deviceId: mama.deviceId, displayName: 'Mama', publicKeyJwk: mama.publicKeyJwk, addedAt: now },
    { deviceId: ben.deviceId, displayName: 'Ben', publicKeyJwk: ben.publicKeyJwk, addedAt: now },
  ]));
  // ZWEI selbst-erstellte Gruppen — Grillrunde (Ich+Mama) und Fußball-WG (Ich+Ben).
  localStorage.setItem('aregoland_chats', JSON.stringify([
    { id: 'group-aaa111', name: 'Grillrunde', avatarUrl: '', isGroup: true, lastMessage: 'Bis Samstag!', roomId: 'group-aaa111', time: '10:00', sortKey: Date.now(), unreadCount: 2 },
    { id: 'group-bbb222', name: 'Fußball-WG', avatarUrl: '', isGroup: true, lastMessage: '', roomId: 'group-bbb222', time: '09:00', sortKey: Date.now() - 1000, unreadCount: 0 },
  ]));
  localStorage.setItem('aregoland_group_meta', JSON.stringify({
    'group-aaa111': { id: 'group-aaa111', name: 'Grillrunde', createdAt: now },
    'group-bbb222': { id: 'group-bbb222', name: 'Fußball-WG', createdAt: now },
  }));
  localStorage.setItem('aregoland_group_members', JSON.stringify({
    'group-aaa111': [
      { deviceId: me.deviceId, displayName: 'Ich', role: 'owner' },
      { deviceId: mama.deviceId, displayName: 'Mama', role: 'member' },
    ],
    'group-bbb222': [
      { deviceId: me.deviceId, displayName: 'Ich', role: 'owner' },
      { deviceId: ben.deviceId, displayName: 'Ben', role: 'member' },
    ],
  }));
  // Termin + Aufgabe der Grillrunde (Mitglieder Mama).
  localStorage.setItem('aregoland_calendar_events', JSON.stringify([
    { id: 'ev-g1', title: 'Grillen im Park', date: soon, startTime: '15:00', duration: '2h', color: 'green',
      invitees: [{ deviceId: mama.deviceId, displayName: 'Mama', status: 'accepted' }] },
  ]));
  // Zwei Aufgaben — je eine pro Gruppe. Beide enthalten mich als Sender (so legt
  // die App sie an); die Pro-Gruppe-Trennung darf sie NICHT vermischen.
  localStorage.setItem('aregoland_tasks', JSON.stringify([
    { id: 'tk-g1', title: 'Kohle kaufen', status: 'open', createdAt: now, invitedBy: me.deviceId,
      invitedMembers: [
        { deviceId: me.deviceId, name: 'Ich', status: 'open', updatedAt: now },
        { deviceId: mama.deviceId, name: 'Mama', status: 'open', updatedAt: now },
      ] },
    { id: 'tk-g2', title: 'Trikots waschen', status: 'open', createdAt: now, invitedBy: me.deviceId,
      invitedMembers: [
        { deviceId: me.deviceId, name: 'Ich', status: 'open', updatedAt: now },
        { deviceId: ben.deviceId, name: 'Ben', status: 'open', updatedAt: now },
      ] },
  ]));
  // Ein an die Grillrunde geteilter Moment (Autor Ich, Empfänger Mama ⊆ Gruppe).
  localStorage.setItem('aregoland_moments', JSON.stringify([
    { id: 'moment-g1', authorDeviceId: me.deviceId, authorName: 'Ich', text: 'Schönes Grillwetter!',
      recipients: [{ deviceId: mama.deviceId, name: 'Mama' }], createdAt: now, updatedAt: now },
  ]));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
  localStorage.setItem('aregoland_language', 'de');
}, { me, mama, ben, now, soon });

const page = await ctx.newPage();
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await sleep(4000);
await page.getByRole('button', { name: /^Kreis$/ }).first().click();
await sleep(1200);

// Zugeklappt: nur die Karte mit Namen, noch keine Extras sichtbar.
let body = await page.textContent('body');
log('Gruppen-Karte „Grillrunde" da', body.includes('Grillrunde') ? 'PASS' : 'FAIL');
log('Zugeklappt: Extras noch NICHT sichtbar', !body.includes('Grillen im Park') ? 'PASS' : 'FAIL');

// Aufklappen (auf den Karten-Titel tippen).
await page.getByText('Grillrunde').first().click();
await sleep(900);
body = await page.textContent('body');
log('Aufgeklappt: „Chat öffnen" da', body.includes('Chat öffnen') ? 'PASS' : 'FAIL');
log('Aufgeklappt: „Gemeinsam"-Bereich da', body.includes('Gemeinsam') ? 'PASS' : 'FAIL');
log('Aufgeklappt: Termin „Grillen im Park" erscheint', body.includes('Grillen im Park') ? 'PASS' : 'FAIL');
log('Aufgeklappt: Aufgabe „Kohle kaufen" erscheint', body.includes('Kohle kaufen') ? 'PASS' : 'FAIL');
log('Grillrunde zeigt NICHT die Aufgabe der Fußball-WG', body.includes('Trikots waschen') ? 'FAIL' : 'PASS');
log('Aufgeklappt: „Momente"-Bereich da', body.includes('Momente') ? 'PASS' : 'FAIL');
log('Aufgeklappt: Gruppen-Moment „Schönes Grillwetter!" erscheint', body.includes('Schönes Grillwetter') ? 'PASS' : 'FAIL');
log('Aufgeklappt: Anruf-Knopf da (aria „Gruppe anrufen")', (await page.getByRole('button', { name: 'Gruppe anrufen' }).count()) > 0 ? 'PASS' : 'FAIL');
log('Aufgeklappt: „Moment teilen" da', body.includes('Moment teilen') ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609dg-gruppe-offen.png' });

// Grillrunde zu, Fußball-WG auf — die Extras der Gruppen dürfen sich NICHT
// vermischen (self-ausschließender Fix; sonst zeigte jede Gruppe alles meine).
await page.getByText('Grillrunde').first().click();
await sleep(400);
await page.getByText('Fußball-WG').first().click();
await sleep(900);
body = await page.textContent('body');
log('Fußball-WG zeigt ihre eigene Aufgabe „Trikots waschen"', body.includes('Trikots waschen') ? 'PASS' : 'FAIL');
log('Fußball-WG zeigt NICHT „Kohle kaufen" (Grillrunde)', body.includes('Kohle kaufen') ? 'FAIL' : 'PASS');

// „Chat öffnen" führt in den echten Gruppen-Chat.
await page.getByRole('button', { name: 'Chat öffnen' }).first().click();
await sleep(900);
log('„Chat öffnen" öffnet den Gruppen-Chat', (await page.textContent('body')).includes('Fußball-WG') ? 'PASS' : 'FAIL');
await page.screenshot({ path: 'test-results/609dg-chat.png' });

await ctx.close();
await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
