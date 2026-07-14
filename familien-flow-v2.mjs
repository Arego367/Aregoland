#!/usr/bin/env node
/**
 * Familien-Flow End-to-End Schritte 5-8 — nach EUDI-Mock-Pipeline-Update (Commit 27be769).
 * Setup: Eltern auf FSK 18, beide Kinder auf FSK 6 via /fsk/eudi-upgrade.
 * Vier Tests: Kontakte (5), Chat (6), Termin (7), Aufgabe (8).
 */
import { chromium } from 'playwright';
import fs from 'fs';

const BASE = 'https://dev.aregoland.eu/';
const SHOTS = '/tmp/tester-1288/shots-v2';
fs.mkdirSync(SHOTS, { recursive: true });

const findings = [];
const note = (label, value) => { console.log(`[NOTE] ${label}:`, value); findings.push({ label, value }); };
const fail = (where, err) => { console.error(`[FAIL] ${where}:`, err?.message ?? err); findings.push({ where, error: String(err?.message ?? err) }); };

const browser = await chromium.launch({
  headless: true,
  args: ['--ignore-certificate-errors', '--no-sandbox', '--use-fake-ui-for-media-stream'],
});

async function newCtx(name) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] });
  ctx.on('console', m => { const t = m.type(); if (t === 'error') console.log(`[${name}.err]`, m.text().slice(0, 200)); });
  return ctx;
}
const shot = async (p, n) => { try { await p.screenshot({ path: `${SHOTS}/${n}.png` }); } catch {} };
const getId = async (p) => p.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}'); } catch { return null; } });
const getFsk = async (p) => p.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_fsk') ?? 'null'); } catch { return null; } });

// === SETUP: Eltern + 2 Kinder mit FSK 6 ===
console.log('\n=== SETUP ===');

const elternCtx = await newCtx('Eltern');
const k1Ctx = await newCtx('K1');
const k2Ctx = await newCtx('K2');
const eltern = await elternCtx.newPage();
const k1 = await k1Ctx.newPage();
const k2 = await k2Ctx.newPage();

async function setupEltern(page) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Aregoland', { timeout: 15000 });
  await page.locator('button:has-text("Loslegen")').first().click();
  await page.waitForTimeout(2500);
  const v = page.locator('button:has-text("Verstanden")').first();
  if (await v.count() > 0) { await v.click(); await page.waitForTimeout(500); }
  // EUDI + FSK 18 via API
  await page.evaluate(async () => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, eudi_hash: 'tester-eltern-' + i.aregolandId.slice(-6) }) });
    await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, verified_age: 42 }) });
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const v2 = page.locator('button:has-text("Verstanden")').first();
  if (await v2.count() > 0) { await v2.click(); await page.waitForTimeout(500); }
}

async function setupKind(page, parentId, fskTarget) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Aregoland', { timeout: 15000 });

  // Kind-Identity direkt erzeugen + Server-Verknüpfung
  const r = await page.evaluate(async (pid) => {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const priv = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const spki = await crypto.subtle.exportKey('spki', kp.publicKey);
    const h = await crypto.subtle.digest('SHA-256', spki);
    const bytes = new Uint8Array(h);
    const ab = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = 0, val = 0, out = '';
    for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += ab[(val >>> (bits - 5)) & 31]; bits -= 5; } if (out.length >= 12) break; }
    const aid = `AC-${out.slice(0, 4)}-${out.slice(4, 12)}`;
    const idnt = { aregolandId: aid, displayName: aid, publicKeyJwk: pub, privateKeyJwk: priv, createdAt: new Date().toISOString(), keyMaterial: 'software', keyType: 'jwk', accountType: 'child', parentId: pid, fsk: 0, is_child: true, guardians: [pid] };
    localStorage.setItem('aregoland_identity', JSON.stringify(idnt));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 0, verified: false, verifiedAt: null, method: null }));
    // child-link an Server
    const r1 = await fetch('/child-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: aid, parent_id: pid }) });
    // Public key in user_directory eintragen (sonst kein family_contacts-Sync)
    // → via /profile mit publicKey
    return { aid, link: await r1.text() };
  }, parentId);
  return r.aid;
}

async function fskUpgradeKind(page, level) {
  // EUDI registrieren + /fsk/eudi-upgrade
  return await page.evaluate(async (lvl) => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    const reg = await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, eudi_hash: 'tester-kind-' + i.aregolandId.slice(-6) }) });
    const r = await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, verified_age: lvl }) });
    const body = await r.text();
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: lvl, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
    return { reg: reg.status, up: r.status, body };
  }, level);
}

// Profil im user_directory speichern (publicKey hinterlegen → für family_contacts-Sync)
async function syncProfile(page, firstName, lastName) {
  return await page.evaluate(async ({ first, last }) => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    const r = await fetch('/profile', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aregoland_id: i.aregolandId,
        first_name: first, last_name: last, display_name: first + ' ' + last,
        nickname: '', public_key_jwk: i.publicKeyJwk,
      }),
    });
    return { status: r.status, body: await r.text().catch(() => '') };
  }, { first: firstName, last: lastName });
}

try {
  await setupEltern(eltern);
  const elternId = (await getId(eltern)).aregolandId;
  note('eltern.id', elternId);
  note('eltern.fsk-lokal', (await getFsk(eltern))?.level);

  const k1Id = await setupKind(k1, elternId, 6);
  note('k1.id', k1Id);
  const k2Id = await setupKind(k2, elternId, 6);
  note('k2.id', k2Id);

  // Profile in user_directory
  await syncProfile(k1, 'Tim', 'Mustermann');
  await syncProfile(k2, 'Lara', 'Mustermann');
  await syncProfile(eltern, 'Mama', 'Mustermann');

  // FSK-Hochstufung pro Kind
  const up1 = await fskUpgradeKind(k1, 6);
  note('k1.fsk-upgrade', JSON.stringify(up1));
  const up2 = await fskUpgradeKind(k2, 6);
  note('k2.fsk-upgrade', JSON.stringify(up2));

  // Reload + Verstanden klicken
  await k1.reload({ waitUntil: 'domcontentloaded' }); await k1.waitForTimeout(2500);
  const v1 = k1.locator('button:has-text("Verstanden")').first(); if (await v1.count() > 0) { await v1.click(); await k1.waitForTimeout(500); }
  await k2.reload({ waitUntil: 'domcontentloaded' }); await k2.waitForTimeout(2500);
  const v2k = k2.locator('button:has-text("Verstanden")').first(); if (await v2k.count() > 0) { await v2k.click(); await k2.waitForTimeout(500); }

  // Server-FSK prüfen
  const k1Server = await eltern.evaluate(async (id) => { const r = await fetch('/whoami/' + encodeURIComponent(id)); return JSON.parse(await r.text()); }, k1Id);
  const k2Server = await eltern.evaluate(async (id) => { const r = await fetch('/whoami/' + encodeURIComponent(id)); return JSON.parse(await r.text()); }, k2Id);
  note('k1.whoami.fsk_stufe', k1Server.fsk_stufe);
  note('k2.whoami.fsk_stufe', k2Server.fsk_stufe);
  note('k1.fsk-lokal-final', (await getFsk(k1))?.level);
  note('k2.fsk-lokal-final', (await getFsk(k2))?.level);

  await shot(eltern, 'setup-eltern');
  await shot(k1, 'setup-k1');
  await shot(k2, 'setup-k2');
} catch (e) { fail('setup', e); }

// === SCHRITT 5: Kontakt-Verknüpfung K1 ↔ K2 ===
console.log('\n=== SCHRITT 5: K1 ↔ K2 Kontakte ===');
try {
  // Erwartung 1: Familie-Sync via auth_ok schickt family_contacts → K1 sollte K2 schon kennen,
  // umgekehrt auch. Wir prüfen das per localStorage.
  const k1ContactsAuto = await k1.evaluate(() => {
    const c = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]');
    const a = JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '[]');
    return { contacts: c.map(x => ({ id: x.aregolandId, name: x.displayName })), approvedIds: a };
  });
  const k2ContactsAuto = await k2.evaluate(() => {
    const c = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]');
    const a = JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '[]');
    return { contacts: c.map(x => ({ id: x.aregolandId, name: x.displayName })), approvedIds: a };
  });
  note('5.k1.contacts-auto', JSON.stringify(k1ContactsAuto));
  note('5.k2.contacts-auto', JSON.stringify(k2ContactsAuto));

  // Erwartung 2: Was passiert wenn K1 versucht einen UI-Kontakt-Knopf zu nutzen?
  // Menschen-Bereich öffnen
  const menTile = k1.locator('button:has-text("Menschen")').first();
  if (await menTile.count() > 0) { try { await menTile.click({ timeout: 3000 }); await k1.waitForTimeout(1500); } catch {} }
  await shot(k1, '05-k1-menschen');
  const plus = k1.locator('button:has(svg.lucide-plus)').first();
  const plusDis = await plus.count() > 0 ? await plus.isDisabled().catch(() => null) : 'no-button';
  note('5.k1.plus-knopf', plusDis);

  // Eltern-Inbox-Status
  const inbox = await eltern.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_parent_inbox') ?? '[]'); } catch { return []; } });
  note('5.eltern.parent-inbox-vor', JSON.stringify(inbox));

  // Eltern-FamilyTab im UI: zeigt Tim + Lara mit FSK 6?
  await eltern.goto(BASE, { waitUntil: 'domcontentloaded' });
  await eltern.waitForTimeout(2000);
  const ev = eltern.locator('button:has-text("Verstanden")').first(); if (await ev.count() > 0) { await ev.click(); await eltern.waitForTimeout(500); }
  await eltern.locator('header [class*="rounded-full"]').last().click({ force: true });
  await eltern.waitForTimeout(500);
  await eltern.locator('text=Einstellungen').first().click({ force: true });
  await eltern.waitForTimeout(1500);
  const famCard = eltern.getByText('Familie & Kinder').first();
  if (await famCard.count() > 0) { await famCard.click({ force: true }); await eltern.waitForTimeout(1500); }
  await shot(eltern, '05-eltern-familie');
  const famTxt = await eltern.locator('body').innerText({ timeout: 3000 }).catch(() => '');
  note('5.eltern.family-text(snip)', famTxt.replace(/\s+/g, ' ').slice(0, 500));
  note('5.eltern.fsk-anzeige', famTxt.match(/FSK\s+\d+/g)?.join(', ') ?? '(keine)');
} catch (e) { fail('5', e); }

// === SCHRITT 6: Chat K1 → K2 ===
console.log('\n=== SCHRITT 6: Chat K1 → K2 ===');
try {
  // Sicherstellen dass beide WS-verbunden sind
  await k1.waitForFunction(() => window.__aregolandWs && window.__aregolandWs.readyState === 1, { timeout: 8000 }).catch(() => null);
  await k2.waitForFunction(() => window.__aregolandWs && window.__aregolandWs.readyState === 1, { timeout: 8000 }).catch(() => null);

  // Nach auth_ok sollten beide K1 und K2 sich gegenseitig als Familie kennen
  await k1.waitForTimeout(2000);
  await k2.waitForTimeout(2000);

  const k1ContactsNow = await k1.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
  const k2ContactsNow = await k2.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
  note('6.k1.contacts-nach-auth', JSON.stringify(k1ContactsNow.map(c => ({ id: c.aregolandId, name: c.displayName }))));
  note('6.k2.contacts-nach-auth', JSON.stringify(k2ContactsNow.map(c => ({ id: c.aregolandId, name: c.displayName }))));

  // K1 → Menschen → Lara antippen → Chat öffnet
  const menTile = k1.locator('button:has-text("Menschen")').first();
  if (await menTile.count() > 0) { try { await menTile.click({ timeout: 3000 }); await k1.waitForTimeout(1500); } catch {} }
  await shot(k1, '06-k1-menschen-vor-chat');

  // Lara-Eintrag in der Liste
  const laraRow = k1.locator('text=Lara').first();
  const laraCount = await laraRow.count();
  note('6.k1.Lara-in-Liste', laraCount > 0 ? 'ja' : 'nein');
  if (laraCount > 0) {
    await laraRow.click({ force: true });
    await k1.waitForTimeout(2000);
    await shot(k1, '06-k1-chat-offen');
    // Nachricht eintippen
    const inputArea = k1.locator('textarea, input[type="text"]').last();
    if (await inputArea.count() > 0) {
      await inputArea.fill('Hallo Lara!');
      await k1.waitForTimeout(300);
      // Sende-Knopf — meist Send-Icon
      const sendBtn = k1.locator('button:has(svg.lucide-send)').first();
      if (await sendBtn.count() > 0) {
        await sendBtn.click();
        note('6.k1.send-click', 'erfolgt');
      } else {
        // Fallback: Enter drücken
        await inputArea.press('Enter');
        note('6.k1.send-via-enter', 'erfolgt');
      }
      await k1.waitForTimeout(1500);
      await shot(k1, '06-k1-nach-send');
    } else {
      note('6.k1.input-fehlt', 'kein Textarea/Input gefunden');
    }
  }

  // K2 prüfen: ist Nachricht angekommen?
  await k2.waitForTimeout(3000);
  await shot(k2, '06-k2-empfang');
  const k2Msgs = await k2.evaluate(() => {
    const keys = Object.keys(localStorage).filter(k => k.startsWith('aregoland_chat_'));
    return keys.map(k => ({ key: k, count: JSON.parse(localStorage.getItem(k) ?? '[]').length, last: JSON.parse(localStorage.getItem(k) ?? '[]').slice(-1)[0] }));
  });
  note('6.k2.chat-history-keys', JSON.stringify(k2Msgs));

  // K2 öffnet Menschen und sucht Tim/neue Nachricht
  const menTile2 = k2.locator('button:has-text("Menschen")').first();
  if (await menTile2.count() > 0) { try { await menTile2.click({ timeout: 3000 }); await k2.waitForTimeout(1500); } catch {} }
  await shot(k2, '06-k2-menschen');
  const k2Text = await k2.locator('body').innerText({ timeout: 3000 }).catch(() => '');
  note('6.k2.menschen-text(snip)', k2Text.replace(/\s+/g, ' ').slice(0, 400));
} catch (e) { fail('6', e); }

// === SCHRITT 7: Termin gemeinsam ===
console.log('\n=== SCHRITT 7: Termin ===');
try {
  // K1: Alltag öffnen
  await k1.goto(BASE, { waitUntil: 'domcontentloaded' });
  await k1.waitForTimeout(2000);
  const v7 = k1.locator('button:has-text("Verstanden")').first(); if (await v7.count() > 0) { await v7.click(); await k1.waitForTimeout(500); }
  const alltagTile = k1.locator('button:has-text("Alltag")').first();
  if (await alltagTile.count() > 0) { try { await alltagTile.click({ timeout: 3000 }); await k1.waitForTimeout(1500); } catch {} }
  await shot(k1, '07-k1-alltag');
  // Erstellen-Knopf
  const txtAlltag = await k1.locator('body').innerText({ timeout: 3000 }).catch(() => '');
  note('7.k1.alltag-text(snip)', txtAlltag.replace(/\s+/g, ' ').slice(0, 400));

  // Suche Plus-Knopf für „neuer Termin"
  const plusAlltag = k1.locator('button:has(svg.lucide-plus)').first();
  if (await plusAlltag.count() > 0) {
    await plusAlltag.click({ force: true });
    await k1.waitForTimeout(1000);
    await shot(k1, '07-k1-plus-menu');
    // Termin-Eintrag wählen
    const terminBtn = k1.locator('text=Termin').first();
    if (await terminBtn.count() > 0) { await terminBtn.click({ force: true }); await k1.waitForTimeout(1500); }
    await shot(k1, '07-k1-termin-form');
  } else {
    note('7.k1.plus-fehlt', 'kein Plus-Knopf im Alltag');
  }
  // Mehr Detail-Test im Bericht — nur Beobachtung
} catch (e) { fail('7', e); }

// === SCHRITT 8: Aufgabe gemeinsam ===
console.log('\n=== SCHRITT 8: Aufgabe ===');
try {
  await k1.goto(BASE, { waitUntil: 'domcontentloaded' });
  await k1.waitForTimeout(2000);
  const v8 = k1.locator('button:has-text("Verstanden")').first(); if (await v8.count() > 0) { await v8.click(); await k1.waitForTimeout(500); }
  const alltagT2 = k1.locator('button:has-text("Alltag")').first();
  if (await alltagT2.count() > 0) { try { await alltagT2.click({ timeout: 3000 }); await k1.waitForTimeout(1500); } catch {} }
  const plus2 = k1.locator('button:has(svg.lucide-plus)').first();
  if (await plus2.count() > 0) {
    await plus2.click({ force: true });
    await k1.waitForTimeout(800);
    await shot(k1, '08-k1-plus');
    const aufgBtn = k1.locator('text=Aufgabe').first();
    if (await aufgBtn.count() > 0) { await aufgBtn.click({ force: true }); await k1.waitForTimeout(1500); }
    await shot(k1, '08-k1-aufgabe-form');
  } else { note('8.plus-fehlt', 'kein Plus-Knopf'); }
} catch (e) { fail('8', e); }

// === ENDE ===
fs.writeFileSync('/tmp/tester-1288/v2-befunde.json', JSON.stringify(findings, null, 2));
console.log('Befunde -> /tmp/tester-1288/v2-befunde.json');
await elternCtx.close(); await k1Ctx.close(); await k2Ctx.close();
await browser.close();
console.log('FERTIG.');
