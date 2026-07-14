#!/usr/bin/env node
/** V4 — gezielter Test nach Approve+Reload + Alltag-Plus-Dropdown korrekt. */
import { chromium } from 'playwright';
import fs from 'fs';

const BASE = 'https://dev.aregoland.eu/';
const SHOTS = '/tmp/tester-1288/shots-v4';
fs.mkdirSync(SHOTS, { recursive: true });

const findings = [];
const note = (l, v) => { console.log(`[NOTE] ${l}:`, v); findings.push({ l, v }); };

const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors', '--no-sandbox', '--use-fake-ui-for-media-stream'] });
async function newCtx(name) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] });
  ctx.on('console', m => { if (m.type() === 'error') console.log(`[${name}.err]`, m.text().slice(0, 150)); });
  return ctx;
}
const shot = async (p, n) => { try { await p.screenshot({ path: `${SHOTS}/${n}.png` }); } catch {} };
const dismiss = async (p) => { const v = p.locator('button:has-text("Verstanden")').first(); if (await v.count() > 0) { await v.click(); await p.waitForTimeout(400); } };

const elternCtx = await newCtx('E');
const k1Ctx = await newCtx('K1');
const k2Ctx = await newCtx('K2');
const eltern = await elternCtx.newPage();
const k1 = await k1Ctx.newPage();
const k2 = await k2Ctx.newPage();

// Setup Eltern
await eltern.goto(BASE, { waitUntil: 'domcontentloaded' });
await eltern.waitForSelector('text=Aregoland', { timeout: 15000 });
await eltern.locator('button:has-text("Loslegen")').first().click();
await eltern.waitForTimeout(2500); await dismiss(eltern);
await eltern.evaluate(async () => {
  const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
  await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, eudi_hash: 'eltern-' + i.aregolandId.slice(-6) }) });
  await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, verified_age: 42 }) });
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
});
await eltern.reload({ waitUntil: 'domcontentloaded' }); await eltern.waitForTimeout(3000); await dismiss(eltern);
const elternId = (await eltern.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity')))).aregolandId;
note('eltern.id', elternId);

// Kind-Setup-Helper
async function setupChild(page, pid, displayName, firstName, lastName) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Aregoland', { timeout: 15000 });
  const r = await page.evaluate(async ({ pid, dn }) => {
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
    const idnt = { aregolandId: aid, displayName: dn, publicKeyJwk: pub, privateKeyJwk: priv, createdAt: new Date().toISOString(), keyMaterial: 'software', keyType: 'jwk', accountType: 'child', parentId: pid, fsk: 0, is_child: true, guardians: [pid] };
    localStorage.setItem('aregoland_identity', JSON.stringify(idnt));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 0, verified: false, verifiedAt: null, method: null }));
    await fetch('/child-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: aid, parent_id: pid }) });
    return { aid, pub };
  }, { pid, dn: displayName });
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(3000); await dismiss(page);
  await page.evaluate(async () => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, eudi_hash: 'kid-' + i.aregolandId.slice(-6) }) });
    await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, verified_age: 6 }) });
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(3000); await dismiss(page);
  return r;
}

const k1Data = await setupChild(k1, elternId, 'Tim Mustermann', 'Tim', 'Mustermann');
const k2Data = await setupChild(k2, elternId, 'Lara Mustermann', 'Lara', 'Mustermann');
note('k1.id', k1Data.aid);
note('k2.id', k2Data.aid);

// child-profile
await eltern.evaluate(async ({ k1, k2, k1Name, k2Name }) => {
  const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
  await fetch('/child-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: k1, parent_id: i.aregolandId, firstName: 'Tim', lastName: 'Mustermann', nickname: '' }) });
  await fetch('/child-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: k2, parent_id: i.aregolandId, firstName: 'Lara', lastName: 'Mustermann', nickname: '' }) });
}, { k1: k1Data.aid, k2: k2Data.aid, k1Name: 'Tim Mustermann', k2Name: 'Lara Mustermann' });

// Approve: K2 für K1, K1 für K2
async function approve(parentPage, childId, contactId, contactName, contactPub) {
  return await parentPage.evaluate(async ({ cid, conId, conName, conPub }) => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    const ts = new Date().toISOString();
    const data = cid + 'approve_contact' + conId + ts;
    const key = await crypto.subtle.importKey('jwk', i.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
    const sigB = btoa(String.fromCharCode(...new Uint8Array(sig)));
    const r = await fetch('/child-settings/approve-contact', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent_id: i.aregolandId, child_id: cid, contact_aregoland_id: conId, contact_display_name: conName, contact_public_key_jwk: conPub, signature: sigB, timestamp: ts }),
    });
    return { s: r.status, b: await r.text() };
  }, { cid: childId, conId: contactId, conName: contactName, conPub: contactPub });
}
note('approve.k2-for-k1', JSON.stringify(await approve(eltern, k1Data.aid, k2Data.aid, 'Lara Mustermann', k2Data.pub)));
note('approve.k1-for-k2', JSON.stringify(await approve(eltern, k2Data.aid, k1Data.aid, 'Tim Mustermann', k1Data.pub)));

// Beide Kinder reload damit Pending-Queue gepullt wird
await k1.reload({ waitUntil: 'domcontentloaded' }); await k1.waitForTimeout(5000); await dismiss(k1);
await k2.reload({ waitUntil: 'domcontentloaded' }); await k2.waitForTimeout(5000); await dismiss(k2);

const c1 = await k1.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
const c2 = await k2.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
note('nach-reload.k1.contacts', JSON.stringify(c1.map(x => ({ id: x.aregolandId, name: x.displayName }))));
note('nach-reload.k2.contacts', JSON.stringify(c2.map(x => ({ id: x.aregolandId, name: x.displayName }))));
const a1 = await k1.evaluate(() => JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '[]'));
const a2 = await k2.evaluate(() => JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '[]'));
note('k1.approved', JSON.stringify(a1));
note('k2.approved', JSON.stringify(a2));

// === Chat-Test K1 → K2 via UI ===
await shot(k1, '01-k1-dashboard');
const menTile = k1.locator('button:has-text("Menschen")').first();
if (await menTile.count() > 0) { try { await menTile.click({ timeout: 3000 }); await k1.waitForTimeout(2000); } catch {} }
await shot(k1, '02-k1-menschen');
const laraRow = k1.locator('text=Lara').first();
if (await laraRow.count() > 0) {
  await laraRow.click({ force: true });
  await k1.waitForTimeout(2500);
  await shot(k1, '03-k1-chat-open');
  // Suche Eingabefeld (oft contenteditable oder placeholder „Nachricht…")
  const inputSel = ['textarea', 'input[placeholder*="achricht" i]', '[contenteditable="true"]'];
  let used = null;
  for (const sel of inputSel) {
    const loc = k1.locator(sel).last();
    if (await loc.count() > 0) {
      const visible = await loc.isVisible().catch(() => false);
      if (visible) { used = sel; await loc.fill('Hallo Lara!').catch(async () => { await loc.click(); await k1.keyboard.type('Hallo Lara!'); }); break; }
    }
  }
  note('chat.input-selector', used);
  await k1.waitForTimeout(500);
  await shot(k1, '04-k1-typed');
  // Send-Knopf
  const sendBtn = k1.locator('button:has(svg.lucide-send)').first();
  if (await sendBtn.count() > 0) {
    await sendBtn.click({ force: true });
    note('chat.send', 'erfolgt');
    await k1.waitForTimeout(3000);
    await shot(k1, '05-k1-nach-send');
    // K2 prüfen
    await k2.waitForTimeout(3000);
    await shot(k2, '06-k2-nach');
    const k2hist = await k2.evaluate(() => {
      const keys = Object.keys(localStorage).filter(k => k.startsWith('aregoland_chat_') || k.startsWith('aregoland_messages_'));
      return keys.map(k => ({ k, n: JSON.parse(localStorage.getItem(k) ?? '[]').length, last: JSON.parse(localStorage.getItem(k) ?? '[]').slice(-1)[0] }));
    });
    note('chat.k2.history-keys', JSON.stringify(k2hist));
    // Auch in Menschen sichtbar
    const menTile2 = k2.locator('button:has-text("Menschen")').first();
    if (await menTile2.count() > 0) { try { await menTile2.click({ timeout: 3000 }); await k2.waitForTimeout(2000); } catch {} }
    await shot(k2, '07-k2-menschen-nach');
    const k2Text = await k2.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    note('chat.k2.menschen-text(snip)', k2Text.replace(/\s+/g, ' ').slice(0, 400));
  } else { note('chat.send-btn', 'fehlt'); }
} else { note('chat.lara-row', 'fehlt — K1 sieht Lara nicht in Menschen'); }

// === Alltag-Plus-Dropdown: Aufgaben + Termine ===
await k1.goto(BASE, { waitUntil: 'domcontentloaded' });
await k1.waitForTimeout(2000); await dismiss(k1);
const alltagTile = k1.locator('button:has-text("Alltag")').first();
if (await alltagTile.count() > 0) { try { await alltagTile.click({ timeout: 3000 }); await k1.waitForTimeout(1500); } catch {} }
await shot(k1, '10-alltag');
// Header-Plus → DropdownMenu.Trigger ist der blaue Plus-Knopf
const hdrPlus = k1.locator('header button:has(svg.lucide-plus), button:has-text("Hinzufügen")').first();
const hpc = await hdrPlus.count();
note('alltag.header-plus-count', hpc);
if (hpc > 0) {
  await hdrPlus.click({ force: true });
  await k1.waitForTimeout(800);
  await shot(k1, '11-alltag-plus-dropdown');
  const ddTxt = await k1.locator('body').innerText({ timeout: 2000 }).catch(() => '');
  note('alltag.dropdown-text(snip)', ddTxt.replace(/\s+/g, ' ').slice(0, 500));
  // Termine
  const termineItem = k1.locator('text=Termine').first();
  if (await termineItem.count() > 0) {
    await termineItem.click({ force: true });
    await k1.waitForTimeout(2000);
    await shot(k1, '12-alltag-termine-manager');
    const tmTxt = await k1.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    note('alltag.termin-manager-text(snip)', tmTxt.replace(/\s+/g, ' ').slice(0, 500));
    // Plus zum neuen Termin
    const newEvent = k1.locator('button:has-text("Neuer Termin"), button:has-text("Termin hinzufügen"), button:has(svg.lucide-plus)').first();
    if (await newEvent.count() > 0) {
      await newEvent.click({ force: true });
      await k1.waitForTimeout(1500);
      await shot(k1, '13-neuer-termin-form');
      // Titel füllen
      const titleInput = k1.locator('input[type="text"]').first();
      if (await titleInput.count() > 0) await titleInput.fill('Spielplatz mit Lara');
      // Personen einladen
      const personenBtn = k1.locator('button:has-text("Personen"), button:has-text("Teilnehmer"), button:has-text("Einladen")').first();
      if (await personenBtn.count() > 0) {
        await personenBtn.click({ force: true });
        await k1.waitForTimeout(1500);
        await shot(k1, '14-personen-picker');
        const ppTxt = await k1.locator('body').innerText({ timeout: 2000 }).catch(() => '');
        note('termin.personen-picker-text(snip)', ppTxt.replace(/\s+/g, ' ').slice(0, 500));
      } else { note('termin.personen-knopf', 'nicht gefunden'); }
    }
  } else { note('alltag.dropdown.termine-item', 'nicht gefunden'); }
}

// Aufgaben
await k1.goto(BASE, { waitUntil: 'domcontentloaded' });
await k1.waitForTimeout(2000); await dismiss(k1);
if (await k1.locator('button:has-text("Alltag")').first().count() > 0) {
  await k1.locator('button:has-text("Alltag")').first().click({ force: true });
  await k1.waitForTimeout(1500);
}
const hdrPlus2 = k1.locator('header button:has(svg.lucide-plus), button:has-text("Hinzufügen")').first();
if (await hdrPlus2.count() > 0) {
  await hdrPlus2.click({ force: true });
  await k1.waitForTimeout(600);
  const aufgItem = k1.locator('text=Aufgaben').first();
  if (await aufgItem.count() > 0) {
    await aufgItem.click({ force: true });
    await k1.waitForTimeout(2000);
    await shot(k1, '20-alltag-aufgaben-manager');
    const amTxt = await k1.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    note('alltag.aufgaben-manager-text(snip)', amTxt.replace(/\s+/g, ' ').slice(0, 500));
  } else { note('alltag.dropdown.aufgaben-item', 'nicht gefunden'); }
}

fs.writeFileSync('/tmp/tester-1288/v4-befunde.json', JSON.stringify(findings, null, 2));
await elternCtx.close(); await k1Ctx.close(); await k2Ctx.close();
await browser.close();
console.log('FERTIG');
