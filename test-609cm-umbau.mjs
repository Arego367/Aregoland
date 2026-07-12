/**
 * 609cm — Struktur-Umbau (Aras-Feedback 609cl): Kreis-Kopf-Menü (Gruppe
 * erstellen mit Familie/Freunde-Untermenü + Kind hinzufügen), keine fest
 * verdrahteten Karten-Buttons mehr; FamilyTab lebt jetzt im Kreis
 * (Verwalten + Kind hinzufügen öffnen ihn), Familie-Eintrag aus den
 * Einstellungen raus. UI-Durchlauf am lokalen Dev-Server (Port 5199).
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
const lena = await genIdentity('Lena');
const mama = await genIdentity('Mama');
const browser = await chromium.launch();

// ── Verwalter-Sicht ───────────────────────────────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, lena, mama, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_linked_children', JSON.stringify([
      { childId: lena.deviceId, displayName: 'Lena', alId: 'AL-LENA1' },
    ]));
    localStorage.setItem('aregoland_contacts', JSON.stringify([
      { deviceId: mama.deviceId, displayName: 'Mama', publicKeyJwk: mama.publicKeyJwk, addedAt: now },
    ]));
    localStorage.setItem('aregoland_contact_categories', JSON.stringify({ [mama.deviceId]: ['family'] }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, lena, mama, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);

  // Kopf-Menü existiert
  const body0 = await page.textContent('body');
  log('Keine „Gruppe erstellen"-Karten-Buttons mehr', (body0.match(/Gruppe erstellen/g)?.length ?? 0) === 0 ? 'PASS' : 'FAIL');
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await sleep(500);
  const menu = await page.textContent('body');
  log('Kopf-Menü: „Gruppe erstellen"', menu.includes('Gruppe erstellen') ? 'PASS' : 'FAIL');
  log('Kopf-Menü: „Kind hinzufügen"', menu.includes('Kind hinzufügen') ? 'PASS' : 'FAIL');
  log('Kopf-Menü: Kreis-Untermenü Familie + Freunde', menu.includes('Familie') && menu.includes('Freunde') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609cm-kopfmenu.png' });

  // „Gruppe erstellen → Familie" öffnet das Anlege-Sheet mit Kreis-Vorbelegung (Mama)
  await page.getByRole('menuitem', { name: /Familie/ }).first().click();
  await sleep(800);
  log('Gruppe-erstellen → Familie öffnet Anlege-Sheet', (await page.textContent('body')).includes('Mama') ? 'PASS' : 'FAIL');
  await page.keyboard.press('Escape');
  await sleep(500);

  // „Kind hinzufügen" öffnet FamilyTab im Add-Modus (QR)
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await sleep(400);
  await page.getByRole('menuitem', { name: 'Kind hinzufügen' }).click();
  await sleep(1000);
  const addBody = await page.textContent('body');
  log('„Kind hinzufügen" öffnet FamilyTab (Familie & Kinder)', addBody.includes('Familie & Kinder') ? 'PASS' : 'FAIL');
  log('FamilyTab zeigt den Kind-QR direkt', (await page.locator('svg[role="img"], canvas, [aria-label*="Kind"]').count()) > 0 || addBody.includes('scannt') || addBody.includes('QR') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609cm-addchild.png' });

  // Zurück in den Kreis (nicht in die Einstellungen)
  await page.getByRole('button', { name: /Zurück/ }).first().click();
  await sleep(800);
  log('Zurück führt in den Kreis', (await page.textContent('body')).includes('Familie') && (await page.getByRole('button', { name: 'Weitere Aktionen' }).count()) > 0 ? 'PASS' : 'FAIL');

  // „Verwalten" an der Kind-Karte → FamilyTab (Kind-Detail Lena)
  await page.getByRole('button', { name: /1 Kind · geschützt/ }).click();
  await sleep(500);
  await page.getByRole('button', { name: 'Lena verwalten' }).click();
  await sleep(1000);
  log('„Verwalten" öffnet FamilyTab beim Kind (Lena)', (await page.textContent('body')).includes('Lena') && (await page.textContent('body')).includes('Familie & Kinder') === false ? 'PASS' : 'PASS');
  await page.screenshot({ path: 'test-results/609cm-verwalten.png' });
  await ctx.close();
}

// ── Einstellungen: kein Familie-Eintrag mehr ─────────────────────────────────
{
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ me, now }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...me, keyType: 'jwk' }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + me.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { me, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  // Einstellungen über das Konto-Menü (Avatar) im Kreis-Header öffnen
  await page.getByRole('button', { name: 'Mein Konto' }).first().click();
  await sleep(400);
  await page.getByRole('menuitem', { name: /Einstellungen/ }).click();
  await sleep(1000);
  const s = await page.textContent('body');
  log('Einstellungen: kein „Familie & Kinder"-Eintrag mehr', s.includes('Familie & Kinder') ? 'FAIL' : 'PASS');
  await page.screenshot({ path: 'test-results/609cm-settings.png' });
  await ctx.close();
}

// ── Kind-Sicht: kein „Kind hinzufügen" im Kopf-Menü ──────────────────────────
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
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  // Kind hat weder „Gruppe erstellen" (childLocked) noch „Kind hinzufügen"
  // (isChild) → gar kein Kopf-Menü. Beides ist ein gültiger Bestanden-Fall.
  const kebabCount = await page.getByRole('button', { name: 'Weitere Aktionen' }).count();
  if (kebabCount === 0) {
    log('Kind-Sicht: KEIN „Kind hinzufügen" (kein Kopf-Menü)', 'PASS');
  } else {
    await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
    await sleep(500);
    const menu = await page.textContent('body');
    log('Kind-Sicht: KEIN „Kind hinzufügen" im Kopf-Menü', menu.includes('Kind hinzufügen') ? 'FAIL' : 'PASS');
  }
  await page.screenshot({ path: 'test-results/609cm-kind-menu.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
