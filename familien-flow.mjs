#!/usr/bin/env node
/**
 * Familien-Flow End-to-End: Eltern + 2 Kinder. Schritte 1-6.
 */
import { chromium } from 'playwright';
import fs from 'fs';

const BASE = 'https://dev.aregoland.eu/';
const SHOTS = '/tmp/tester-1288/shots';
fs.mkdirSync(SHOTS, { recursive: true });

const findings = [];
const note = (label, value) => { console.log(`[NOTE] ${label}:`, value); findings.push({ label, value }); };
const fail = (where, err) => { console.error(`[FAIL] ${where}:`, err?.message ?? err); findings.push({ where, error: String(err?.message ?? err) }); };

const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors', '--no-sandbox', '--use-fake-ui-for-media-stream'] });
async function newCtx(name) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, permissions: ['camera', 'microphone'] });
  ctx.on('console', m => { const t = m.type(); if (t === 'error' || t === 'warning') console.log(`[${name} ${t}]`, m.text().slice(0, 200)); });
  return ctx;
}
async function shot(page, n) { try { await page.screenshot({ path: `${SHOTS}/${n}.png` }); } catch {} }
async function getIdentity(page) { return await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}'); } catch { return null; } }); }
async function getFsk(page) { return await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_fsk') ?? 'null'); } catch { return null; } }); }

const elternCtx = await newCtx('Eltern');
const k1Ctx = await newCtx('K1');
const k2Ctx = await newCtx('K2');
const eltern = await elternCtx.newPage();
const k1 = await k1Ctx.newPage();
const k2 = await k2Ctx.newPage();

// SCHRITT 1: Eltern-Loslegen
console.log('\n=== SCHRITT 1: Eltern-Loslegen ===');
try {
  await eltern.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await eltern.waitForSelector('text=Aregoland', { timeout: 15000 });
  await shot(eltern, '01-welcome');
  const lbtn = eltern.locator('button:has-text("Loslegen")').first();
  if (!await lbtn.count()) { fail('1.loslegen', 'Loslegen-Knopf fehlt'); }
  else {
    await lbtn.click(); await eltern.waitForTimeout(2500); await shot(eltern, '01-dashboard');
    const id = await getIdentity(eltern);
    note('eltern.id', id?.aregolandId);
    note('eltern.accountType', id?.accountType ?? '(unset)');
    note('eltern.fsk-initial', (await getFsk(eltern))?.level ?? '(unset)');
  }
} catch (e) { fail('1', e); }

// SCHRITT 1.5: Eltern FSK 18 via EUDI
console.log('\n=== 1.5: Eltern auf FSK 18 (EUDI) ===');
try {
  const r = await eltern.evaluate(async () => {
    const id = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    const reg = await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: id.aregolandId, eudi_hash: 'tester-' + id.aregolandId.slice(-8) }) });
    const up = await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: id.aregolandId, verified_age: 42 }) });
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
    return { reg: { s: reg.status, b: await reg.text() }, up: { s: up.status, b: await up.text() } };
  });
  note('eltern.eudi-register', JSON.stringify(r.reg));
  note('eltern.fsk-eudi-upgrade', JSON.stringify(r.up));
  note('eltern.fsk-lokal-nach', (await getFsk(eltern))?.level);
} catch (e) { fail('1.5', e); }

// SCHRITT 1b: Profil-Namen setzen via UI
console.log('\n=== 1b: Eltern Anzeigename ===');
try {
  // Header-Menu öffnen — 3-Punkte-Knopf
  const moreBtn = eltern.locator('header button:has(svg.lucide-more-vertical)').first();
  const moreCount = await moreBtn.count();
  note('eltern.header-3-punkte-count', moreCount);
  if (moreCount > 0) { await moreBtn.click(); await eltern.waitForTimeout(500); await shot(eltern, '01b-menu'); }
  // "Mein Konto" / "Einstellungen"
  const mkBtn = eltern.locator('button:has-text("Mein Konto"), button:has-text("Einstellungen")').first();
  if (await mkBtn.count() > 0) { await mkBtn.click(); await eltern.waitForTimeout(1500); await shot(eltern, '01b-konto'); }
  // Profil
  const prof = eltern.locator('button:has-text("Profil")').first();
  if (await prof.count() > 0) { await prof.click(); await eltern.waitForTimeout(1000); await shot(eltern, '01b-profil'); }
  // Vorname
  const vn = eltern.locator('input[placeholder*="Vorname" i]').first();
  if (await vn.count() > 0) {
    await vn.fill('Mama');
    const nn = eltern.locator('input[placeholder*="Nachname" i]').first();
    if (await nn.count() > 0) await nn.fill('Mustermann');
    const sv = eltern.locator('button:has-text("Speichern")').first();
    if (await sv.count() > 0) { await sv.click(); await eltern.waitForTimeout(800); note('eltern.profil', 'Mama Mustermann gespeichert'); }
    else note('eltern.profil-save', 'Speichern-Knopf fehlt');
    await shot(eltern, '01b-gespeichert');
  } else note('eltern.profil-vorname', 'Vorname-Input nicht gefunden');
} catch (e) { fail('1b', e); }

// SCHRITT 2/3: Kind 1 + 2 anlegen
console.log('\n=== 2/3: Kind 1 + 2 ===');
const elternId = (await getIdentity(eltern))?.aregolandId;
note('parent-id', elternId);

async function setupChild(page, name) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('text=Aregoland', { timeout: 15000 });
  await shot(page, `02-${name}-welcome`);
  if (!elternId) { fail(`2.${name}`, 'keine Eltern-Id'); return null; }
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
    const b32 = out.slice(0, 12);
    const aid = `AC-${b32.slice(0, 4)}-${b32.slice(4, 12)}`;
    const idnt = { aregolandId: aid, displayName: aid, publicKeyJwk: pub, privateKeyJwk: priv, createdAt: new Date().toISOString(), keyMaterial: 'software', keyType: 'jwk', accountType: 'child', parentId: pid, fsk: 0, is_child: true, guardians: [pid] };
    localStorage.setItem('aregoland_identity', JSON.stringify(idnt));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 0, verified: false, verifiedAt: null, method: null }));
    let lk = null;
    try { const r = await fetch('/child-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: aid, parent_id: pid }) }); lk = { s: r.status, b: await r.text() }; } catch (e) { lk = { err: String(e.message) }; }
    return { aid, lk };
  }, elternId);
  note(`${name}.id`, r?.aid);
  note(`${name}.child-link`, JSON.stringify(r?.lk));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  await shot(page, `02-${name}-reload`);
  const idA = await getIdentity(page);
  note(`${name}.accountType-reload`, idA?.accountType);
  note(`${name}.fsk-reload`, (await getFsk(page))?.level);
  return r?.aid;
}
const k1Id = await setupChild(k1, 'k1');
const k2Id = await setupChild(k2, 'k2');

// SCHRITT 3b: Was Kinder bei FSK 0 sehen
console.log('\n=== 3b: Was Kinder bei FSK 0 sehen ===');
try {
  const txt = await k1.locator('body').innerText({ timeout: 3000 }).catch(() => '');
  note('k1.ui-text-snip', txt.replace(/\s+/g, ' ').slice(0, 400));
  const kw = ['FSK 0', 'gesperrt', 'Verwalter', 'Eltern', 'frei', 'noch nicht', 'Verifizierung'].filter(s => txt.toLowerCase().includes(s.toLowerCase()));
  note('k1.fsk0.keywords', kw.join(' / ') || '(keine)');
  // Versuch Menschen-Bereich öffnen
  const mens = k1.locator('button:has-text("Menschen"), text=/Menschen/').first();
  if (await mens.count() > 0) { try { await mens.click({ timeout: 2000 }); await k1.waitForTimeout(1200); } catch {} }
  await shot(k1, '03b-menschen');
  const txtMens = await k1.locator('body').innerText({ timeout: 3000 }).catch(() => '');
  note('k1.menschen-text-snip', txtMens.replace(/\s+/g, ' ').slice(0, 400));
} catch (e) { fail('3b', e); }

// SCHRITT 4: FSK hochstufen + Namen
console.log('\n=== 4: FSK hochstufen ===');
async function fskUp(childId, level) {
  return await eltern.evaluate(async ({ childId, level }) => {
    const id = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    const priv = id.privateKeyJwk;
    if (!priv) return { err: 'no-priv' };
    const ts = new Date().toISOString();
    const kat = 'fsk';
    const akt = 'fsk_upgrade_' + level;
    const data = childId + kat + ts;
    const key = await crypto.subtle.importKey('jwk', priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
    const sigB = btoa(String.fromCharCode(...new Uint8Array(sig)));
    const r = await fetch('/child-settings/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guardian_id: id.aregolandId, child_id: childId, kategorie: kat, aktion: akt, payload_encrypted: '', signature: sigB, timestamp: ts }) });
    return { s: r.status, b: await r.text() };
  }, { childId, level });
}
try {
  for (const [n, id] of [['k1', k1Id], ['k2', k2Id]]) { if (!id) continue; note(`4.${n}.fsk6`, JSON.stringify(await fskUp(id, 6))); }
  // Server-Stand prüfen
  for (const [n, id] of [['k1', k1Id], ['k2', k2Id]]) {
    if (!id) continue;
    const r = await eltern.evaluate(async (cid) => { const r = await fetch('/user-settings/' + encodeURIComponent(cid)); return { s: r.status, b: (await r.text()).slice(0, 400) }; }, id);
    note(`4.${n}.server-stand`, JSON.stringify(r));
  }
  // Lokaler Kind-FSK
  await k1.reload({ waitUntil: 'domcontentloaded' }); await k1.waitForTimeout(2500);
  note('k1.fsk-lokal-nach-upgrade', (await getFsk(k1))?.level);
  await k2.reload({ waitUntil: 'domcontentloaded' }); await k2.waitForTimeout(2500);
  note('k2.fsk-lokal-nach-upgrade', (await getFsk(k2))?.level);
  // Namen
  for (const [n, id, first] of [['k1', k1Id, 'Tim'], ['k2', k2Id, 'Lara']]) {
    if (!id) continue;
    const r = await eltern.evaluate(async ({ cid, first }) => {
      const idnt = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
      const r = await fetch('/child-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: cid, parent_id: idnt.aregolandId, firstName: first, lastName: 'Mustermann', nickname: '' }) });
      return { s: r.status, b: await r.text() };
    }, { cid: id, first });
    note(`4.${n}.name-${first}`, JSON.stringify(r));
  }
} catch (e) { fail('4', e); }

// SCHRITT 4b: FamilyTab im UI
console.log('\n=== 4b: FamilyTab im UI ===');
try {
  // Wenn UI bereits in einem Tab ist, gehe zurück zum Dashboard
  await eltern.goto(BASE, { waitUntil: 'domcontentloaded' });
  await eltern.waitForTimeout(2000);
  const more = eltern.locator('header button:has(svg.lucide-more-vertical)').first();
  if (await more.count() > 0) { await more.click(); await eltern.waitForTimeout(400); }
  const mk = eltern.locator('button:has-text("Mein Konto"), button:has-text("Einstellungen")').first();
  if (await mk.count() > 0) { await mk.click(); await eltern.waitForTimeout(1500); await shot(eltern, '04b-mk'); }
  const fam = eltern.locator('button:has-text("Familie")').first();
  if (await fam.count() > 0) { try { await fam.click({ timeout: 3000 }); await eltern.waitForTimeout(1500); } catch {} }
  await shot(eltern, '04b-familie');
  const t = await eltern.locator('body').innerText({ timeout: 3000 }).catch(() => '');
  note('4b.familie-text', t.replace(/\s+/g, ' ').slice(0, 500));
  note('4b.k1-sichtbar', (k1Id && (t.includes(k1Id.slice(-6)) || t.includes('Tim'))) ? 'ja' : 'nein');
  note('4b.k2-sichtbar', (k2Id && (t.includes(k2Id.slice(-6)) || t.includes('Lara'))) ? 'ja' : 'nein');
} catch (e) { fail('4b', e); }

// SCHRITT 5: Kontakt-Verknüpfung + Approval
console.log('\n=== 5: Kontakte + Approval ===');
try {
  // K1: Plus-Knopf in Menschen?
  await k1.goto(BASE, { waitUntil: 'domcontentloaded' }); await k1.waitForTimeout(1500);
  const m = k1.locator('button:has-text("Menschen"), text=/Menschen/').first();
  if (await m.count() > 0) { try { await m.click({ timeout: 2000 }); await k1.waitForTimeout(1200); } catch {} }
  await shot(k1, '05-k1-menschen');
  const plus = k1.locator('button:has(svg.lucide-plus)').first();
  const pc = await plus.count();
  note('5.k1.plus-count', pc);
  if (pc > 0) note('5.k1.plus-disabled', await plus.isDisabled().catch(() => null));

  // K2 versucht K1 zu erreichen — Plus-Knopf wäre auf K2 vermutlich auch ausgegraut.
  // Direkt Server-Anfrage simulieren: nachrichten-bevor-kontakt → Eltern-Inbox?
  const probe = await k2.evaluate(async (pid) => {
    const idnt = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    const ws = window.__aregolandWs;
    if (!ws || ws.readyState !== 1) return { err: 'no-ws', s: ws?.readyState };
    const mid = 'p-' + Date.now();
    ws.send(JSON.stringify({ type: 'message', to: pid, from: idnt.aregolandId, from_display_name: 'Lara-Probe', content: 'Hallo Tim Probe', message_id: mid, ciphertext: 'plain:Hallo Tim Probe' }));
    return { sent: true, mid };
  }, k1Id);
  note('5.probe-k2-to-k1', JSON.stringify(probe));
  await k1.waitForTimeout(2500);
  await eltern.waitForTimeout(2000);
  const inbox = await eltern.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_parent_inbox') ?? '[]'); } catch { return []; } });
  note('5.eltern.inbox.count', Array.isArray(inbox) ? inbox.length : 'n/a');
  note('5.eltern.inbox(snip)', JSON.stringify(inbox).slice(0, 500));
  const k1Msgs = await k1.evaluate(() => { try { return JSON.parse(localStorage.getItem('aregoland_messages') ?? '[]'); } catch { return []; } });
  note('5.k1.msgs-count', Array.isArray(k1Msgs) ? k1Msgs.length : 'n/a');
  await shot(eltern, '05-eltern-inbox');
} catch (e) { fail('5', e); }

// SCHRITT 6: Chat-Test mit Workaround-Kontakt-Verknüpfung
console.log('\n=== 6: Chat-Test ===');
try {
  // Kontakt-Mutual setzen (umgehe Approval — wir wollen den Chat-Mechanismus testen)
  const mutualContacts = async (page, peerId, peerName) => {
    return await page.evaluate(({ peerId, peerName }) => {
      const c = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]');
      c.push({ aregolandId: peerId, displayName: peerName, addedAt: new Date().toISOString(), guardianApproved: true });
      localStorage.setItem('aregoland_contacts', JSON.stringify(c));
      const a = JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '[]');
      if (!a.includes(peerId)) a.push(peerId);
      localStorage.setItem('aregoland_guardian_approved', JSON.stringify(a));
      return c.length;
    }, { peerId, peerName });
  };
  await mutualContacts(k1, k2Id, 'Lara');
  await mutualContacts(k2, k1Id, 'Tim');
  await k1.reload({ waitUntil: 'domcontentloaded' }); await k1.waitForTimeout(2500);
  await k2.reload({ waitUntil: 'domcontentloaded' }); await k2.waitForTimeout(2500);
  // Sicher dass WS verbunden ist
  await k1.waitForFunction(() => window.__aregolandWs && window.__aregolandWs.readyState === 1, { timeout: 5000 }).catch(() => null);
  await k2.waitForFunction(() => window.__aregolandWs && window.__aregolandWs.readyState === 1, { timeout: 5000 }).catch(() => null);

  // K1 → K2
  const send = await k1.evaluate(async (pid) => {
    const idnt = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    const ws = window.__aregolandWs;
    if (!ws || ws.readyState !== 1) return { err: 'no-ws', s: ws?.readyState };
    const mid = 'c-' + Date.now();
    ws.send(JSON.stringify({ type: 'message', to: pid, from: idnt.aregolandId, from_display_name: 'Tim', content: 'Hallo Lara!', message_id: mid, ciphertext: 'plain:Hallo Lara!' }));
    return { sent: true, mid, ts: Date.now() };
  }, k2Id);
  note('6.k1.send', JSON.stringify(send));

  const t0 = Date.now();
  let got = null;
  for (let i = 0; i < 30; i++) {
    await k2.waitForTimeout(200);
    got = await k2.evaluate(() => {
      const m = JSON.parse(localStorage.getItem('aregoland_messages') ?? '[]');
      return m.slice(-1)[0];
    });
    if (got) break;
  }
  note('6.k2.recv', JSON.stringify(got));
  note('6.latenz-ms', Date.now() - t0);
  await shot(k2, '06-k2-recv');
} catch (e) { fail('6', e); }

// Auf späteren Lauf verschieben: Offline-Test braucht persistenten User
fs.writeFileSync('/tmp/tester-1288/befunde.json', JSON.stringify(findings, null, 2));
console.log('Befunde -> /tmp/tester-1288/befunde.json');
await elternCtx.close(); await k1Ctx.close(); await k2Ctx.close();
await browser.close();
console.log('FERTIG.');
