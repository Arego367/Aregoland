import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors', '--no-sandbox'] });
const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
const p = await ctx.newPage();
await p.goto('https://dev.aregoland.eu/', { waitUntil: 'domcontentloaded' });
await p.waitForSelector('text=Aregoland', { timeout: 15000 });
await p.locator('button:has-text("Loslegen")').first().click();
await p.waitForTimeout(2500);
const elternId = (await p.evaluate(() => JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}'))).aregolandId;
console.log('eltern.id', elternId);
// EUDI + FSK 18
await p.evaluate(async () => {
  const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
  await fetch('/eudi/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, eudi_hash: 'tester-' + i.aregolandId.slice(-8) }) });
  await fetch('/fsk/eudi-upgrade', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aregoland_id: i.aregolandId, verified_age: 42 }) });
});
// Kind anlegen
const childId = await p.evaluate(async (pid) => {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const spki = await crypto.subtle.exportKey('spki', kp.publicKey);
  const h = await crypto.subtle.digest('SHA-256', spki);
  const bytes = new Uint8Array(h);
  const ab = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, val = 0, out = '';
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += ab[(val >>> (bits - 5)) & 31]; bits -= 5; } if (out.length >= 12) break; }
  const aid = `AC-${out.slice(0, 4)}-${out.slice(4, 12)}`;
  await fetch('/child-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: aid, parent_id: pid }) });
  return aid;
}, elternId);
console.log('child.id', childId);

// Eltern-whoami
const w = await p.evaluate(async (pid) => {
  const r = await fetch('/whoami/' + encodeURIComponent(pid));
  return { s: r.status, b: await r.text() };
}, elternId);
console.log('eltern.whoami', w.b.slice(0, 600));

// child profile setzen
await p.evaluate(async ({ cid, pid }) => {
  await fetch('/child-profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ child_id: cid, parent_id: pid, firstName: 'Tim', lastName: 'Mustermann', nickname: '' }) });
}, { cid: childId, pid: elternId });

// FSK Upgrade Kind
await p.evaluate(async ({ cid }) => {
  const i = JSON.parse(localStorage.getItem('aregoland_identity') ?? '{}');
  const ts = new Date().toISOString();
  const data = cid + 'fsk' + ts;
  const key = await crypto.subtle.importKey('jwk', i.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
  const sigB = btoa(String.fromCharCode(...new Uint8Array(sig)));
  return await fetch('/child-settings/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guardian_id: i.aregolandId, child_id: cid, kategorie: 'fsk', aktion: 'fsk_upgrade_6', payload_encrypted: '', signature: sigB, timestamp: ts }) });
}, { cid: childId });

const w2 = await p.evaluate(async (pid) => {
  const r = await fetch('/whoami/' + encodeURIComponent(pid));
  return { s: r.status, b: await r.text() };
}, elternId);
console.log('eltern.whoami.nach-fsk-upgrade', w2.b.slice(0, 600));

const wk = await p.evaluate(async (cid) => {
  const r = await fetch('/whoami/' + encodeURIComponent(cid));
  return { s: r.status, b: await r.text() };
}, childId);
console.log('kind.whoami.nach-fsk-upgrade', wk.b.slice(0, 400));

await ctx.close(); await browser.close();
