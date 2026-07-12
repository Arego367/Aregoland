/**
 * 609bc — Kinder-Karten echt: Verwalter-Sicht aus linked_children (Verwalten →
 * direkt Einstellungen/Familie, + Kind hinzufügen → QR-Flow), Kind-Sicht mit
 * eigenen Verwaltern und Schutz-Hinweis. UI-Durchlauf am Dev-Server (5199).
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
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  log('Kinder-Zähler „1 Kind · geschützt"', (await page.textContent('body')).includes('1 Kind · geschützt') ? 'PASS' : 'FAIL');
  await page.getByRole('button', { name: /Kinder/ }).last().click();
  await sleep(600);
  const body = await page.textContent('body');
  log('Echtes Kind (Lena) in der Karte', body.includes('Lena') ? 'PASS' : 'FAIL');
  log('Kein Folgt-Hinweis mehr (alles gebaut)', body.includes('folgen als Nächstes') ? 'FAIL' : 'PASS');
  log('Keine Beispiel-Kinder mehr (Max)', body.includes('Max') ? 'FAIL' : 'PASS');
  await page.screenshot({ path: 'test-results/609bc-kinder-echt.png' });

  // Verwalten → FamilyTab beim Kind (Kind-Detail, Titel = Name; im Kreis, nicht mehr Einstellungen)
  await page.getByRole('button', { name: 'Lena verwalten' }).click();
  await sleep(1200);
  const manageBody = await page.textContent('body');
  log('„Verwalten" öffnet die Kind-Verwaltung (Lena)', manageBody.includes('Lena') && manageBody.includes('FSK') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bc-verwalten.png' });
  // Frisch in den Kreis (aus dem Kind-Detail wären zwei Zurück-Schritte nötig).
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3500);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  // „Kind hinzufügen" jetzt über das Kreis-Kopf-Menü → FamilyTab im Add-Modus
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await sleep(400);
  await page.getByRole('menuitem', { name: 'Kind hinzufügen' }).click();
  await sleep(1000);
  log('„Kind hinzufügen" öffnet die Kind-Verwaltung (QR)', (await page.textContent('body')).includes('Familie & Kinder') ? 'PASS' : 'FAIL');
  await page.screenshot({ path: 'test-results/609bc-addchild-qr.png' });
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
    localStorage.setItem('aregoland_contact_categories', JSON.stringify({ [mama.deviceId]: ['family'] }));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + lena.deviceId }));
    localStorage.setItem('aregoland_language', 'de');
  }, { lena, mama, now });
  const page = await ctx.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await page.getByRole('button', { name: /^Kreis$/ }).first().click();
  await sleep(1200);
  const body = await page.textContent('body');
  log('Kind-Sicht: „Dein geschützter Bereich"', body.includes('Dein geschützter Bereich') ? 'PASS' : 'FAIL');
  await page.getByRole('button', { name: /Dein geschützter Bereich/ }).click();
  await sleep(600);
  const body2 = await page.textContent('body');
  log('Kind-Sicht: Schutz-Hinweis in Du-Form', body2.includes('nur du und deine Verwalter') ? 'PASS' : 'FAIL');
  log('Kind-Sicht: Verwalter (Mama) gelistet', body2.includes('Mama') ? 'PASS' : 'FAIL');
  log('Kind-Sicht: KEIN „Kind hinzufügen"', body2.includes('Kind hinzufügen') ? 'FAIL' : 'PASS');
  await page.screenshot({ path: 'test-results/609bc-kind-sicht.png' });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => r.status !== 'PASS').length;
console.log(failed === 0 ? `\nALLE ${results.length} CHECKS BESTANDEN` : `\n${failed} CHECKS FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
