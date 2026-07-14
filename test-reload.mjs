import { chromium } from 'playwright';
import fs from 'fs';

const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors', '--no-sandbox'] });
async function setup(ctxName, asEltern) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const p = await ctx.newPage();
  p.on('console', m => { if (m.type() === 'error') console.log(`[${ctxName}.err]`, m.text().slice(0, 150)); });
  return { ctx, p };
}

const { ctx: ec, p: eltern } = await setup('Eltern', true);
await eltern.goto('https://dev.aregoland.eu/', { waitUntil: 'domcontentloaded' });
await eltern.waitForSelector('text=Aregoland', { timeout: 15000 });
await eltern.locator('button:has-text("Loslegen")').first().click();
await eltern.waitForTimeout(2500);
const ev = eltern.locator('button:has-text("Verstanden")').first(); if (await ev.count() > 0) { await ev.click(); await eltern.waitForTimeout(500); }
await eltern.evaluate(async () => {
  const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
  await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, eudi_hash: 'eltern-' + i.aregolandId.slice(-6) }) });
  await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, verified_age: 42 }) });
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
});
await eltern.reload({ waitUntil: 'domcontentloaded' }); await eltern.waitForTimeout(3000);
const elternId = (await eltern.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity')))).aregolandId;
console.log('eltern', elternId);

async function newKind(name, pid) {
  const { ctx, p } = await setup(name);
  await p.goto('https://dev.aregoland.eu/', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('text=Aregoland', { timeout: 15000 });
  const r = await p.evaluate(async (pid) => {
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
    const idnt = { aregolandId: aid, displayName: name + '-test', publicKeyJwk: pub, privateKeyJwk: priv, createdAt: new Date().toISOString(), keyMaterial: 'software', keyType: 'jwk', accountType: 'child', parentId: pid, fsk: 0, is_child: true, guardians: [pid] };
    localStorage.setItem('aregoland_identity', JSON.stringify(idnt));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 0, verified: false, verifiedAt: null, method: null }));
    await fetch('/child-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: aid, parent_id: pid }) });
    return aid;
  }, pid);
  await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForTimeout(3000);
  const v = p.locator('button:has-text("Verstanden")').first(); if (await v.count() > 0) { await v.click(); await p.waitForTimeout(500); }
  // FSK 6 EUDI-Mock
  await p.evaluate(async () => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, eudi_hash: 'kid-' + i.aregolandId.slice(-6) }) });
    await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, verified_age: 6 }) });
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));
  });
  // Display Name in user_directory eintragen — über das directory-Endpoint
  await p.evaluate(async (firstLast) => {
    const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
    await fetch('/directory', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, display_name: firstLast, public_key_jwk: i.publicKeyJwk, first_name: firstLast.split(' ')[0], last_name: firstLast.split(' ')[1] ?? '' }) });
  }, name);
  await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForTimeout(5000);
  const vv = p.locator('button:has-text("Verstanden")').first(); if (await vv.count() > 0) { await vv.click(); await p.waitForTimeout(500); }
  return { ctx, p, aid: r };
}

const k1 = await newKind('Tim Mustermann', elternId);
const k2 = await newKind('Lara Mustermann', elternId);
console.log('k1', k1.aid);
console.log('k2', k2.aid);

// Beide Kinder nochmal reloaden, damit family_contacts beide Geschwister sieht
await k1.p.reload({ waitUntil: 'domcontentloaded' }); await k1.p.waitForTimeout(5000);
await k2.p.reload({ waitUntil: 'domcontentloaded' }); await k2.p.waitForTimeout(5000);

const c1 = await k1.p.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
const c2 = await k2.p.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
console.log('k1 contacts', JSON.stringify(c1.map(x => x.displayName)));
console.log('k2 contacts', JSON.stringify(c2.map(x => x.displayName)));

const a1 = await k1.p.evaluate(() => JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '[]'));
const a2 = await k2.p.evaluate(() => JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '[]'));
console.log('k1 approved', JSON.stringify(a1));
console.log('k2 approved', JSON.stringify(a2));

await ec.close(); await k1.ctx.close(); await k2.ctx.close();
await browser.close();
console.log('DONE');
