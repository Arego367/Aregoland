/**
 * 609bh — EAA-Durchgang über die ganze Kreis-Kachel (Abschluss): jedes
 * interaktive Element hat einen Screenreader-Namen (aria-label oder Text),
 * Touch-Ziele sind ≥ 44 px (mit 2 px Render-Toleranz), keine Mock-Reste im
 * sichtbaren Text. Voll geseedete Verwalter-Sicht (Kind + Momente +
 * Taschengeld + Anfragen + Gruppe) und Kind-Sicht.
 * UI-Durchlauf am lokalen Dev-Server (Port 5199).
 */
import { chromium } from '@playwright/test';
import { webcrypto } from 'crypto';

const URL = 'http://localhost:5199';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function log(label, status, extra = '') {
  console.log(`  ${status === 'PASS' ? '✓' : '✗'} ${label}${extra ? ` — ${extra}` : ''}`);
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

// A11y-Sweep der sichtbaren Interaktiv-Elemente im Kreis-Screen.
async function sweep(page) {
  return page.evaluate(() => {
    const out = { unnamed: [], tooSmall: [] };
    const nodes = document.querySelectorAll('button, a[href], input, textarea, [role="button"], [role="radio"], [role="switch"]');
    for (const el of nodes) {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const visible = rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      if (!visible) continue;
      const name = (el.getAttribute('aria-label') || el.getAttribute('title') || (el.placeholder ?? '') || (el.innerText ?? '').trim()).trim();
      if (!name) out.unnamed.push(el.tagName + ':' + (el.className || '').slice(0, 60));
      // Avatare/Deko sind keine Interaktiv-Elemente; hier zählen nur echte Ziele.
      if (rect.height < 42 || rect.width < 42) {
        out.tooSmall.push(`${el.tagName} ${Math.round(rect.width)}x${Math.round(rect.height)} "${name.slice(0, 30)}"`);
      }
    }
    return out;
  });
}

const me = await genIdentity('Ich');
const lena = await genIdentity('Lena');
const mama = await genIdentity('Mama');
const browser = await chromium.launch();

// ── Verwalter-Sicht (voll geseedet) ──────────────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  const d1 = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await ctx.addInitScript(({ me, lena, mama, now, d1 }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_linked_children', JSON.stringify([{ childId: lena.deviceId, displayName: 'Lena', alId: 'AL-L' }]));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: mama.deviceId, displayName: 'Mama', publicKeyJwk: mama.publicKeyJwk, addedAt: now },
    ]));
    localStorage.setItem('aregoland_contact_categories', JSON.stringify({ [mama.deviceId]: ['family'] }));
    localStorage.setItem('aregoland_calendar_events', JSON.stringify([
      { id: 'e1', title: 'Kinderarzt', date: d1, startTime: '09:00', duration: '1h', color: 'blue',
        invitees: [{ deviceId: lena.deviceId, displayName: 'Lena', status: 'pending' }] },
    ]));
    localStorage.setItem('aregoland_pocket_money_config', JSON.stringify({
      [lena.deviceId]: { childId: lena.deviceId, amountCents: 250, rhythm: 'weekly', weekday: 6, startDate: '2026-01-05', active: false, configuredBy: me.deviceId, updatedAt: now },
    }));
    localStorage.setItem('aregoland_pocket_money_ledger', JSON.stringify([
      { id: 'pm-1', childId: lena.deviceId, kind: 'credit', amountCents: 1000, date: '2026-07-01', createdBy: me.deviceId, createdAt: now },
    ]));
    localStorage.setItem('aregoland_pocket_money_requests', JSON.stringify([
      { id: 'r1', childId: lena.deviceId, kind: 'cash', amountCents: 250, status: 'open', createdBy: lena.deviceId, createdAt: now, updatedAt: now },
      { id: 'r2', childId: lena.deviceId, kind: 'wish', text: 'Springseil', status: 'open', createdBy: lena.deviceId, createdAt: now, updatedAt: now },
    ]));
    localStorage.setItem('aregoland_moments', JSON.stringify([
      { id: 'm1', authorDeviceId: lena.deviceId, authorName: 'Lena', text: 'Mein Bild', createdAt: now, updatedAt: now,
        recipients: [{ deviceId: me.deviceId, name: 'Ich' }] },
      { id: 'm2', authorDeviceId: me.deviceId, authorName: 'Ich', text: 'Grillabend!', createdAt: now, updatedAt: now,
        recipients: [{ deviceId: mama.deviceId, name: 'Mama' }] },
    ]));
    // Eine selbst-erstellte Gruppe (R5) — der EAA-Sweep muss auch die GroupCard erfassen.
    localStorage.setItem('aregoland_chats', JSON.stringify([
      { id: 'group-eaa1', name: 'Grillrunde', avatarUrl: '', isGroup: true, lastMessage: 'Bis Samstag', roomId: 'group-eaa1', time: '10:00', sortKey: Date.now(), unreadCount: 1 },
    ]));
    localStorage.setItem('aregoland_group_meta', JSON.stringify({ 'group-eaa1': { id: 'group-eaa1', name: 'Grillrunde', createdAt: now } }));
    localStorage.setItem('aregoland_group_members', JSON.stringify({ 'group-eaa1': [
      { deviceId: me.deviceId, displayName: 'Ich', role: 'owner' },
      { deviceId: mama.deviceId, displayName: 'Mama', role: 'member' },
    ] }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, lena, mama, now, d1 });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4500);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  // Gruppen-Karte (R5) UND Kinder-Karte aufklappen — beide in den A11y-Sweep.
  await page.getByText('Grillrunde').first().click();
  await sleep(700);
  await page.getByRole('button', { name: /1 Kind/ }).click();
  await sleep(800);

  const body = await page.textContent('body');
  log('Keine Mock-/Vorschau-Reste im Text', /Nur zum Anschauen|Beispiel|Vorschau/.test(body) ? 'FAIL' : 'PASS');
  const a11y = await sweep(page);
  log('Alle Interaktiv-Elemente haben einen Namen', a11y.unnamed.length === 0 ? 'PASS' : 'FAIL', a11y.unnamed.slice(0, 3).join(' | '));
  log('Alle Touch-Ziele ≥ 44 px', a11y.tooSmall.length === 0 ? 'PASS' : 'FAIL', a11y.tooSmall.slice(0, 4).join(' | '));
  log('Kein Video mit Autoplay', (await page.locator('video[autoplay]').count()) === 0 ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bh-verwalter-voll.png', fullPage: true });
  await ctx.close();
}

// ── Kind-Sicht ────────────────────────────────────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, lena, mama, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...lena, keyType: 'jwk', is_child: true, guardians: [mama.deviceId] }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: mama.deviceId, displayName: 'Mama', publicKeyJwk: mama.publicKeyJwk, addedAt: now },
    ]));
    localStorage.setItem('aregoland_family_round', JSON.stringify({
      [lena.deviceId]: { childId: lena.deviceId, guardianIds: [mama.deviceId], siblingIds: [], sentBy: mama.deviceId, updatedAt: now },
    }));
    localStorage.setItem('aregoland_pocket_money_config', JSON.stringify({
      [lena.deviceId]: { childId: lena.deviceId, amountCents: 250, rhythm: 'weekly', weekday: 6, startDate: '2026-01-05', active: false, configuredBy: mama.deviceId, updatedAt: now },
    }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + lena.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, lena, mama, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4500);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  await page.getByRole('button', { name: /Deine Familie/ }).click();
  await sleep(800);

  const body = await page.textContent('body');
  log('Kind: keine Mock-/Vorschau-Reste im Text', /Nur zum Anschauen|Beispiel|Vorschau/.test(body) ? 'FAIL' : 'PASS');
  const a11y = await sweep(page);
  log('Kind: alle Interaktiv-Elemente haben einen Namen', a11y.unnamed.length === 0 ? 'PASS' : 'FAIL', a11y.unnamed.slice(0, 3).join(' | '));
  log('Kind: alle Touch-Ziele ≥ 44 px', a11y.tooSmall.length === 0 ? 'PASS' : 'FAIL', a11y.tooSmall.slice(0, 4).join(' | '));
  await page.screenshot({ path: 'test-results/609bh-kind-voll.png', fullPage: true });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
