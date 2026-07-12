/**
 * 609bd — Safe-Space-Chat: System-Gruppe Kind + Verwalter mit deterministischer
 * Gruppen-Id. Verwalter-Seite (Spiegel, Kind-Karte → echter Chat, Profil-Gates)
 * und Kind-Seite (eigener Raum, announce in der Outbox, Chat-Knopf).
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

// Erwartete deterministische Gruppen-Id (muss der App-Ableitung entsprechen).
async function expectedGroupId(childId) {
  const bytes = new TextEncoder().encode('aregoland-safe-space|' + childId);
  const hash = new Uint8Array(await webcrypto.subtle.digest('SHA-256', bytes));
  return 'group-' + Array.from(hash.slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
}

const me = await genIdentity('Ich');
const lena = await genIdentity('Lena');
const mama = await genIdentity('Mama');
const gidLena = await expectedGroupId(lena.deviceId);
const browser = await chromium.launch();

// ── Verwalter-Sicht ───────────────────────────────────────────────────────────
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

  // Spiegel: deterministische Id, system-Flag, Kind=Owner, ich=Member
  const meta = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_group_meta') ?? '{}'));
  const m = meta[gidLena];
  log('Safe-Space-Meta mit deterministischer Id + system-Flag', m?.system?.kind === 'safe-space' && m.system.childId === lena.deviceId ? 'PASS' : 'FAIL');
  const members = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_group_members') ?? '{}'))[gidLena] ?? [];
  const lenaOwner = members.some((x) => x.deviceId === lena.deviceId && x.role === 'owner');
  const meMember = members.some((x) => x.deviceId === me.deviceId && x.role === 'member');
  log('Mitglieder: Kind=Owner, Verwalter=Member', lenaOwner && meMember ? 'PASS' : 'FAIL');
  const chats = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_chats') ?? '[]'));
  log('PersistedChat „Geschützter Raum · Lena"', chats.some((c) => c.id === gidLena && c.name === 'Geschützter Raum · Lena') ? 'PASS' : 'FAIL');

  // Kreis: Raum hängt NICHT in den Kreis-Gruppen, Kind-Karte öffnet ihn echt
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  log('Safe-Space NICHT in den Kreis-Gruppen', (await page.textContent('body')).includes('Geschützter Raum ·') ? 'FAIL' : 'PASS');
  await page.getByRole('button', { name: /1 Kind · geschützt/ }).click();
  await sleep(600);
  await page.getByRole('button', { name: 'Direkt-Chat mit Lena öffnen' }).click();
  await sleep(1000);
  log('Direkt-Chat öffnet den geschützten Raum', (await page.textContent('body')).includes('Geschützter Raum · Lena') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bd-verwalter-chat.png' });

  // Gruppen-Profil: Hinweis sichtbar, keine Mitglieder-/Verlassen-Aktionen
  await page.getByRole('button', { name: 'Gruppen-Profil öffnen' }).click();
  await sleep(800);
  const prof = await page.textContent('body');
  log('Profil: Schutz-Hinweis sichtbar', prof.includes('Die Mitglieder folgen der Verknüpfung') ? 'PASS' : 'FAIL');
  log('Profil: KEIN „Mitglied hinzufügen"', prof.includes('Mitglied hinzufügen') ? 'FAIL' : 'PASS');
  log('Profil: KEIN „Gruppe verlassen"', prof.includes('Gruppe verlassen') ? 'FAIL' : 'PASS');
  log('Profil: beide Mitglieder gelistet', prof.includes('Lena') && prof.includes('Ich') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bd-profil-gates.png' });
  await ctx.close();
}

// ── Kind-Sicht ────────────────────────────────────────────────────────────────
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
  await sleep(4500);

  // Eigener Raum: Id deterministisch, ich=Owner, Mama=Member
  const members = JSON.parse(await page.evaluate(() => localStorage.getItem('aregoland_group_members') ?? '{}'))[gidLena] ?? [];
  const meOwner = members.some((x) => x.deviceId === lena.deviceId && x.role === 'owner');
  const mamaMember = members.some((x) => x.deviceId === mama.deviceId && x.role === 'member');
  log('Kind: eigener Raum mit Kind=Owner, Verwalter=Member', meOwner && mamaMember ? 'PASS' : 'FAIL');

  // Announce liegt offline in der Gruppen-Event-Outbox für Mama
  const pending = await page.evaluate(() => Object.keys(localStorage)
    .filter((k) => k.startsWith('aregoland_group_event_pending_'))
    .map((k) => JSON.parse(localStorage.getItem(k))).flat());
  log('Kind: announce in der Offline-Outbox', pending.some((e) => (e.evt ?? e).action === 'group_announce' && (e.evt ?? e).groupId === gidLena) ? 'PASS' : 'FAIL');

  // Kreis → Kind-Sicht → Chat-Knopf
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  await page.getByRole('button', { name: /Dein geschützter Bereich/ }).click();
  await sleep(600);
  await page.getByRole('button', { name: 'Geschützten Chat öffnen' }).click();
  await sleep(1000);
  log('Kind: „Geschützten Chat öffnen" führt in den Raum', (await page.textContent('body')).includes('Geschützter Raum · Lena') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bd-kind-chat.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
