#!/usr/bin/env node
/**
 * Familien-Flow V3 — Schritte 5-8 nach EUDI-Mock-Pipeline (Commit 27be769).
 * Vorgehen:
 *  Setup: Eltern FSK 18 + 2 Kinder FSK 6 (via /fsk/eudi-upgrade).
 *  Schritt 5a: family_contacts-Sync prüfen (sehen Geschwister sich?)
 *  Schritt 5b: Eltern approved K2 für K1 + umgekehrt via /child-settings/approve-contact
 *  Schritt 5c: 4. Browser = Fremder Erwachsener schreibt K1 — echter Approval-Flow
 *  Schritt 6: K1 → K2 Chat via UI (oder direkt via Manager.send)
 *  Schritt 7+8: kurze UI-Sichtung Alltag/Termin/Aufgabe
 */
import { chromium } from 'playwright';
import fs from 'fs';

const BASE = 'https://dev.aregoland.eu/';
const SHOTS = '/tmp/tester-1288/shots-v3';
fs.mkdirSync(SHOTS, { recursive: true });

const findings = [];
const note = (l, v) => { console.log(`[NOTE] ${l}:`, v); findings.push({ l, v }); };
const fail = (w, e) => { console.error(`[FAIL] ${w}:`, e?.message ?? e); findings.push({ w, error: String(e?.message ?? e) }); };

const browser = await chromium.launch({
  headless: true,
  args: ['--ignore-certificate-errors', '--no-sandbox', '--use-fake-ui-for-media-stream'],
});
async function newCtx(name) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] });
  ctx.on('console', m => { if (m.type() === 'error') console.log(`[${name}.err]`, m.text().slice(0, 150)); });
  return ctx;
}
const shot = async (p, n) => { try { await p.screenshot({ path: `${SHOTS}/${n}.png` }); } catch {} };
const dismissModal = async (p) => {
  const v = p.locator('button:has-text("Verstanden")').first();
  if (await v.count() > 0) { await v.click(); await p.waitForTimeout(400); }
};

// ============ SETUP ============
const elternCtx = await newCtx('Eltern');
const k1Ctx = await newCtx('K1');
const k2Ctx = await newCtx('K2');
const fremdCtx = await newCtx('Fremd');
const eltern = await elternCtx.newPage();
const k1 = await k1Ctx.newPage();
const k2 = await k2Ctx.newPage();
const fremd = await fremdCtx.newPage();

async function loslegen(page) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('text=Aregoland', { timeout: 15000 });
  await page.locator('button:has-text("Loslegen")').first().click();
  await page.waitForTimeout(2500);
  await dismissModal(page);
}
async function eudiFsk(page, fsk) {
  await page.evaluate(async (level) => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, eudi_hash: 'tester-' + i.aregolandId.slice(-6) }) });
    await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, verified_age: level }) });
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
  }, fsk);
}
async function makeChildIdentity(page, parentId, displayName) {
  return await page.evaluate(async ({ pid, dn }) => {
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
  }, { pid: parentId, dn: displayName });
}

console.log('\n=== SETUP ===');
try {
  await loslegen(eltern);
  await eudiFsk(eltern, 42);
  await eltern.reload({ waitUntil: 'domcontentloaded' }); await eltern.waitForTimeout(2500); await dismissModal(eltern);
  const elternId = (await eltern.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity')))).aregolandId;
  note('eltern.id', elternId);

  // K1 + K2
  await k1.goto(BASE, { waitUntil: 'domcontentloaded' });
  await k1.waitForSelector('text=Aregoland', { timeout: 15000 });
  const k1Data = await makeChildIdentity(k1, elternId, 'Tim Mustermann');
  await k1.reload({ waitUntil: 'domcontentloaded' }); await k1.waitForTimeout(3000); await dismissModal(k1);
  await eudiFsk(k1, 6);
  await k1.reload({ waitUntil: 'domcontentloaded' }); await k1.waitForTimeout(3000); await dismissModal(k1);

  await k2.goto(BASE, { waitUntil: 'domcontentloaded' });
  await k2.waitForSelector('text=Aregoland', { timeout: 15000 });
  const k2Data = await makeChildIdentity(k2, elternId, 'Lara Mustermann');
  await k2.reload({ waitUntil: 'domcontentloaded' }); await k2.waitForTimeout(3000); await dismissModal(k2);
  await eudiFsk(k2, 6);
  await k2.reload({ waitUntil: 'domcontentloaded' }); await k2.waitForTimeout(3000); await dismissModal(k2);

  note('k1.id', k1Data.aid);
  note('k2.id', k2Data.aid);

  // child-profile setzen (Namen serverseitig)
  await eltern.evaluate(async (kids) => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    for (const k of kids) {
      await fetch('/child-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: k.id, parent_id: i.aregolandId, firstName: k.firstName, lastName: k.lastName, nickname: '' }) });
    }
  }, [{ id: k1Data.aid, firstName: 'Tim', lastName: 'Mustermann' }, { id: k2Data.aid, firstName: 'Lara', lastName: 'Mustermann' }]);

  // Server-FSK prüfen
  const k1s = await eltern.evaluate(async (id) => JSON.parse(await (await fetch('/whoami/' + encodeURIComponent(id))).text()), k1Data.aid);
  const k2s = await eltern.evaluate(async (id) => JSON.parse(await (await fetch('/whoami/' + encodeURIComponent(id))).text()), k2Data.aid);
  note('k1.whoami.fsk', k1s.fsk_stufe);
  note('k2.whoami.fsk', k2s.fsk_stufe);

  global.elternId = elternId;
  global.k1Id = k1Data.aid;
  global.k2Id = k2Data.aid;
  global.k1Pub = k1Data.pub;
  global.k2Pub = k2Data.pub;
} catch (e) { fail('setup', e); }

// ============ SCHRITT 5a: family_contacts-Sync ============
console.log('\n=== 5a: family_contacts-Sync ===');
try {
  // 5s warten damit beide Kinder WS-auth komplett ist
  await k1.waitForTimeout(2000); await k2.waitForTimeout(2000);
  const c1 = await k1.evaluate(() => ({ c: JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'), a: JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '[]') }));
  const c2 = await k2.evaluate(() => ({ c: JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'), a: JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '[]') }));
  note('5a.k1.contacts', JSON.stringify(c1.c.map(x => ({ id: x.aregolandId, name: x.displayName }))));
  note('5a.k1.approved', JSON.stringify(c1.a));
  note('5a.k2.contacts', JSON.stringify(c2.c.map(x => ({ id: x.aregolandId, name: x.displayName }))));
  note('5a.k2.approved', JSON.stringify(c2.a));

  // Frage: enthält K1's Contacts K2?
  const k1HasK2 = c1.c.some(x => x.aregolandId === global.k2Id);
  const k2HasK1 = c2.c.some(x => x.aregolandId === global.k1Id);
  note('5a.geschwister-auto-verknuepft', `k1→k2: ${k1HasK2}, k2→k1: ${k2HasK1}`);
} catch (e) { fail('5a', e); }

// ============ SCHRITT 5b: Eltern approved K2 für K1 + umgekehrt ============
console.log('\n=== 5b: Eltern approved Geschwister ===');
async function approveContactForChild(parentPage, childId, contactId, contactDisplayName, contactPub) {
  return await parentPage.evaluate(async ({ cid, conId, conName, conPub }) => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    const ts = new Date().toISOString();
    const data = cid + 'approve_contact' + conId + ts;
    const key = await crypto.subtle.importKey('jwk', i.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
    const sigB = btoa(String.fromCharCode(...new Uint8Array(sig)));
    const r = await fetch('/child-settings/approve-contact', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        parent_id: i.aregolandId, child_id: cid,
        contact_aregoland_id: conId,
        contact_display_name: conName,
        contact_public_key_jwk: conPub,
        signature: sigB, timestamp: ts,
      }),
    });
    return { s: r.status, b: await r.text() };
  }, { cid: childId, conId: contactId, conName: contactDisplayName, conPub: contactPub });
}
try {
  const a1 = await approveContactForChild(eltern, global.k1Id, global.k2Id, 'Lara Mustermann', global.k2Pub);
  note('5b.approve-k2-für-k1', JSON.stringify(a1));
  const a2 = await approveContactForChild(eltern, global.k2Id, global.k1Id, 'Tim Mustermann', global.k1Pub);
  note('5b.approve-k1-für-k2', JSON.stringify(a2));
  await k1.waitForTimeout(2000); await k2.waitForTimeout(2000);

  // Toast bei K1 sichtbar?
  await shot(k1, '5b-k1-toast');
  await shot(k2, '5b-k2-toast');
  const k1Txt = await k1.locator('body').innerText({ timeout: 2000 }).catch(() => '');
  const k2Txt = await k2.locator('body').innerText({ timeout: 2000 }).catch(() => '');
  note('5b.k1.toast-text', k1Txt.includes('Lara') ? 'Lara erwähnt' : 'nein');
  note('5b.k2.toast-text', k2Txt.includes('Tim') ? 'Tim erwähnt' : 'nein');

  // Contacts danach
  const c1after = await k1.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
  const c2after = await k2.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
  note('5b.k1.contacts-nach', JSON.stringify(c1after.map(x => ({ id: x.aregolandId, name: x.displayName }))));
  note('5b.k2.contacts-nach', JSON.stringify(c2after.map(x => ({ id: x.aregolandId, name: x.displayName }))));
} catch (e) { fail('5b', e); }

// ============ SCHRITT 5c: Fremder Erwachsener schreibt K1 ============
console.log('\n=== 5c: Fremder schreibt K1 — Approval-Inbox bei Eltern? ===');
try {
  await loslegen(fremd);
  await eudiFsk(fremd, 30);
  await fremd.reload({ waitUntil: 'domcontentloaded' }); await fremd.waitForTimeout(2500); await dismissModal(fremd);
  const fremdId = (await fremd.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity')))).aregolandId;
  note('fremd.id', fremdId);

  // Fremder fügt K1 als Kontakt hinzu (kennt Aregoland-ID)
  await fremd.evaluate(async ({ targetId, targetName }) => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    const c = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]');
    c.push({ aregolandId: targetId, displayName: targetName, addedAt: new Date().toISOString() });
    localStorage.setItem('aregoland_contacts', JSON.stringify(c));
  }, { targetId: global.k1Id, targetName: 'Tim' });

  // Fremder öffnet Menschen → Tim antippen → Chat → schickt Nachricht
  const menTile = fremd.locator('button:has-text("Menschen")').first();
  if (await menTile.count() > 0) { try { await menTile.click({ timeout: 3000 }); await fremd.waitForTimeout(1500); } catch {} }
  await shot(fremd, '5c-fremd-menschen');
  // Auf Tim klicken
  const timRow = fremd.locator('text=Tim').first();
  if (await timRow.count() > 0) {
    await timRow.click({ force: true });
    await fremd.waitForTimeout(2000);
    await shot(fremd, '5c-fremd-chat-open');
    const input = fremd.locator('textarea, input[type="text"]').last();
    if (await input.count() > 0) {
      await input.fill('Hallo Tim, kennen wir uns?');
      await fremd.waitForTimeout(300);
      const sendBtn = fremd.locator('button:has(svg.lucide-send)').first();
      if (await sendBtn.count() > 0) { await sendBtn.click(); }
      else { await input.press('Enter'); }
      note('5c.fremd-send', 'erfolgt');
      await fremd.waitForTimeout(2500);
      await shot(fremd, '5c-fremd-nach-send');
    } else {
      note('5c.fremd.input-fehlt', 'nein');
    }
  } else {
    note('5c.fremd.tim-in-liste', 'nein — kann Chat nicht öffnen');
  }

  // K1: prüfe localStorage parent-inbox + Toasts
  await k1.waitForTimeout(2000);
  const k1Pi = await k1.evaluate(() => JSON.parse(localStorage.getItem('aregoland_parent_inbox') ?? '[]'));
  note('5c.k1.local-parent-inbox', JSON.stringify(k1Pi));

  // Eltern: parent-inbox sollte die Anfrage enthalten
  await eltern.waitForTimeout(2000);
  const elternPi = await eltern.evaluate(() => JSON.parse(localStorage.getItem('aregoland_parent_inbox') ?? '[]'));
  note('5c.eltern.parent-inbox.count', Array.isArray(elternPi) ? elternPi.length : 'n/a');
  note('5c.eltern.parent-inbox', JSON.stringify(elternPi).slice(0, 500));

  // Eltern-UI: zeige FamilyTab — gibt es eine Anfrage-Karte?
  await eltern.goto(BASE, { waitUntil: 'domcontentloaded' });
  await eltern.waitForTimeout(2000); await dismissModal(eltern);
  await eltern.locator('header [class*="rounded-full"]').last().click({ force: true });
  await eltern.waitForTimeout(400);
  await eltern.locator('text=Einstellungen').first().click({ force: true });
  await eltern.waitForTimeout(1500);
  const famCard = eltern.getByText('Familie & Kinder').first();
  if (await famCard.count() > 0) { await famCard.click({ force: true }); await eltern.waitForTimeout(1500); }
  await shot(eltern, '5c-eltern-familytab');
  const famT = await eltern.locator('body').innerText({ timeout: 3000 }).catch(() => '');
  note('5c.eltern.familytab-text(snip)', famT.replace(/\s+/g, ' ').slice(0, 700));
} catch (e) { fail('5c', e); }

// ============ SCHRITT 6: Chat K1 → K2 ============
console.log('\n=== 6: Chat K1 → K2 ===');
try {
  // K1: Menschen öffnen — Lara antippen
  await k1.goto(BASE, { waitUntil: 'domcontentloaded' });
  await k1.waitForTimeout(2000); await dismissModal(k1);
  await k1.waitForFunction(() => window.__aregolandWs && window.__aregolandWs.readyState === 1, { timeout: 8000 }).catch(() => null);
  await k1.waitForTimeout(1500);
  const k1Cs = await k1.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
  note('6.k1.contacts-pre-chat', JSON.stringify(k1Cs.map(x => x.displayName)));

  const menT = k1.locator('button:has-text("Menschen")').first();
  if (await menT.count() > 0) { try { await menT.click({ timeout: 3000 }); await k1.waitForTimeout(1500); } catch {} }
  await shot(k1, '6-k1-menschen');
  // Lara-Eintrag finden
  const laraRow = k1.locator('text=Lara').first();
  if (await laraRow.count() > 0) {
    await laraRow.click({ force: true });
    await k1.waitForTimeout(2000);
    await shot(k1, '6-k1-chat');
    const input = k1.locator('textarea, input[type="text"]').last();
    if (await input.count() > 0) {
      await input.fill('Hallo Lara, lass uns chatten!');
      const sendBtn = k1.locator('button:has(svg.lucide-send)').first();
      if (await sendBtn.count() > 0) {
        const t0 = Date.now();
        await sendBtn.click();
        note('6.k1.click-send', 'erfolgt');
        await k1.waitForTimeout(2500);
        await shot(k1, '6-k1-nach-send');

        // K2 prüfen
        await k2.waitForTimeout(3000);
        await shot(k2, '6-k2-empfang');
        // Chat-History-Keys
        const k2chats = await k2.evaluate(() => {
          const ks = Object.keys(localStorage).filter(k => k.startsWith('aregoland_chat_') || k.startsWith('aregoland_messages_'));
          return ks.map(k => ({ k, last: JSON.parse(localStorage.getItem(k) ?? '[]').slice(-1)[0] }));
        });
        note('6.k2.chat-keys-nach-empfang', JSON.stringify(k2chats));
        note('6.latenz-ms', Date.now() - t0);
      } else {
        note('6.send-btn-fehlt', 'nein');
      }
    } else { note('6.input-fehlt', 'nein'); }
  } else {
    note('6.k1.Lara-in-Liste', 'nein — Geschwister nicht in Menschen-Liste');
  }
} catch (e) { fail('6', e); }

// ============ SCHRITT 7: Termin ============
console.log('\n=== 7: Termin ===');
try {
  await k1.goto(BASE, { waitUntil: 'domcontentloaded' });
  await k1.waitForTimeout(2000); await dismissModal(k1);
  const alltagTile = k1.locator('button:has-text("Alltag")').first();
  if (await alltagTile.count() > 0) { try { await alltagTile.click({ timeout: 3000 }); await k1.waitForTimeout(1500); } catch {} }
  await shot(k1, '7-alltag');
  const tx = await k1.locator('body').innerText({ timeout: 2000 }).catch(() => '');
  note('7.alltag-text(snip)', tx.replace(/\s+/g, ' ').slice(0, 400));
  // Plus-Knopf — meist im Header oder als FAB
  const plus = k1.locator('button:has(svg.lucide-plus)').first();
  if (await plus.count() > 0) {
    await plus.click({ force: true });
    await k1.waitForTimeout(1000);
    await shot(k1, '7-plus-menu');
    const menuTxt = await k1.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    note('7.plus-menu-text(snip)', menuTxt.replace(/\s+/g, ' ').slice(0, 400));
    // Termin-Option
    const terminBtn = k1.locator('text=Termin').first();
    if (await terminBtn.count() > 0) {
      await terminBtn.click({ force: true });
      await k1.waitForTimeout(2000);
      await shot(k1, '7-termin-form');
      // Titel eingeben
      const titel = k1.locator('input[placeholder*="Titel" i], input[placeholder*="Name" i]').first();
      if (await titel.count() > 0) {
        await titel.fill('Spielplatz mit Lara');
        await k1.waitForTimeout(500);
        // Teilnehmer hinzufügen — suche „Einladen", „Teilnehmer", „Personen"
        const einladen = k1.locator('button:has-text("Einladen"), button:has-text("Teilnehmer"), text=/Teilnehmer/').first();
        if (await einladen.count() > 0) {
          await einladen.click({ force: true });
          await k1.waitForTimeout(1500);
          await shot(k1, '7-einladen');
          const teilTxt = await k1.locator('body').innerText({ timeout: 2000 }).catch(() => '');
          note('7.teilnehmer-picker-text(snip)', teilTxt.replace(/\s+/g, ' ').slice(0, 400));
        } else { note('7.einladen-knopf', 'nicht gefunden'); }
      } else { note('7.termin-titel-input', 'nicht gefunden'); }
    } else { note('7.termin-im-plus-menu', 'nicht gefunden'); }
  } else { note('7.plus-knopf', 'nicht im Alltag'); }
} catch (e) { fail('7', e); }

// ============ SCHRITT 8: Aufgabe ============
console.log('\n=== 8: Aufgabe ===');
try {
  await k1.goto(BASE, { waitUntil: 'domcontentloaded' });
  await k1.waitForTimeout(2000); await dismissModal(k1);
  const alltagTile2 = k1.locator('button:has-text("Alltag")').first();
  if (await alltagTile2.count() > 0) { try { await alltagTile2.click({ timeout: 3000 }); await k1.waitForTimeout(1500); } catch {} }
  const plus2 = k1.locator('button:has(svg.lucide-plus)').first();
  if (await plus2.count() > 0) {
    await plus2.click({ force: true });
    await k1.waitForTimeout(800);
    await shot(k1, '8-plus-menu');
    const aufgBtn = k1.locator('text=Aufgabe').first();
    if (await aufgBtn.count() > 0) {
      await aufgBtn.click({ force: true });
      await k1.waitForTimeout(2000);
      await shot(k1, '8-aufgabe-form');
      const aufgTxt = await k1.locator('body').innerText({ timeout: 2000 }).catch(() => '');
      note('8.aufgabe-form-text(snip)', aufgTxt.replace(/\s+/g, ' ').slice(0, 400));
    } else { note('8.aufgabe-im-plus-menu', 'nicht gefunden'); }
  } else { note('8.plus-knopf', 'nicht im Alltag'); }
} catch (e) { fail('8', e); }

fs.writeFileSync('/tmp/tester-1288/v3-befunde.json', JSON.stringify(findings, null, 2));
console.log('\nBefunde -> /tmp/tester-1288/v3-befunde.json');
await elternCtx.close(); await k1Ctx.close(); await k2Ctx.close(); await fremdCtx.close();
await browser.close();
console.log('FERTIG');
