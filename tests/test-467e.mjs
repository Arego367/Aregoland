/**
 * Test Aufgabe 467e — Kind ZUERST online, dann Verwalter gibt Kontakt frei
 * Fokus: [467]-Logs sichtbar? (Build strippt console.*), localStorage-Prüfung,
 *        Guardian-UI-Meldung (inline "freigegeben" vs. Fehlertext)
 */
import { chromium } from 'playwright';

const DEV_URL = 'https://dev.aregoland.eu/';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };
const KEY_ALGO = { name: 'ECDSA', namedCurve: 'P-256' };

const log = (msg) => console.log(`[${new Date().toISOString().slice(11,19)}] ${msg}`);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function genKeyPair() {
  const kp = await globalThis.crypto.subtle.generateKey(KEY_ALGO, true, ['sign', 'verify']);
  const pubJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.publicKey);
  const privJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.privateKey);
  return { publicKey: kp.publicKey, privateKey: kp.privateKey, publicKeyJwk: pubJwk, privateKeyJwk: privJwk };
}

async function deriveDeviceId(publicKey) {
  const raw = await globalThis.crypto.subtle.exportKey('raw', publicKey);
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  return Array.from(hash.slice(0, 12)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function signData(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data));
  return Buffer.from(new Uint8Array(sig)).toString('base64');
}

async function apiPost(path, body) {
  const resp = await fetch(DEV_URL + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Basic ' + Buffer.from('dev:aregoland2026').toString('base64') },
    body: JSON.stringify(body),
  });
  const rb = resp.ok ? await resp.json().catch(() => ({})) : await resp.text().catch(() => '');
  return { status: resp.status, body: rb };
}

async function main() {
  log('=== 467e: Kind ZUERST online, dann Verwalter gibt Kontakt frei ===');

  // Schlüsselpaare
  const guardianKP = await genKeyPair();
  const childKP    = await genKeyPair();
  const contactKP  = await genKeyPair();
  const guardianId = await deriveDeviceId(guardianKP.publicKey);
  const childId    = await deriveDeviceId(childKP.publicKey);
  const contactId  = await deriveDeviceId(contactKP.publicKey);
  log(`Verwalter: ${guardianId}`);
  log(`Kind:      ${childId}`);
  log(`Kontakt:   ${contactId}`);

  // Registrierung
  const ts0 = new Date().toISOString();
  const [rG, rC, rKo] = await Promise.all([
    apiPost('directory', { deviceId: guardianId, displayName: 'Tester-V-467e', publicKeyJwk: guardianKP.publicKeyJwk, signature: await signData(guardianKP.privateKey, guardianId + 'directory' + ts0), timestamp: ts0 }),
    apiPost('directory', { deviceId: childId,    displayName: 'Tester-K-467e', publicKeyJwk: childKP.publicKeyJwk,    signature: await signData(childKP.privateKey,    childId    + 'directory' + ts0), timestamp: ts0 }),
    apiPost('directory', { deviceId: contactId,  displayName: 'Tester-Ko-467e',publicKeyJwk: contactKP.publicKeyJwk,  signature: await signData(contactKP.privateKey,  contactId  + 'directory' + ts0), timestamp: ts0 }),
  ]);
  log(`Verwalter-Reg HTTP ${rG.status}, Kind-Reg HTTP ${rC.status}, Kontakt-Reg HTTP ${rKo.status}`);

  const lnk = await apiPost('child-link', { child_id: childId, parent_id: guardianId, child_public_key_jwk: childKP.publicKeyJwk, signature: await signData(childKP.privateKey, childId + 'child_link' + guardianId + ts0), timestamp: ts0 });
  log(`Kind-Verknüpfung HTTP ${lnk.status}: ${JSON.stringify(lnk.body).slice(0,80)}`);
  if (lnk.status !== 200) { log('Abbruch: Verknüpfung fehlgeschlagen'); process.exit(1); }

  const now = new Date().toISOString();
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--ignore-certificate-errors'],
  });

  // ── SCHRITT 1: Kind-Browser zuerst öffnen ────────────────────────────────
  log('\n[Kind-Browser öffnen — VOR dem Verwalter]');
  const childCtx = await browser.newContext({
    ignoreHTTPSErrors: true, httpCredentials: HTTP_CREDS, serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
  });
  await childCtx.addInitScript((d) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(d.identity));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 0, verified: false, verifiedAt: null, method: null }));
    localStorage.setItem('aregoland_active_profile_id', d.identity.deviceId);
    localStorage.setItem('aregoland_profiles', JSON.stringify([{ id: d.identity.deviceId, name: 'Persönlich', deviceId: d.identity.deviceId, isSeparated: false, isHidden: false, createdAt: d.now }]));
    localStorage.setItem('aregoland_unknown_policy_migrated_v1', d.now);
    localStorage.setItem('aregoland_menschen_migrated_v1', d.now);
    localStorage.setItem('aregoland_is_child_backfill_done', '1');
    localStorage.setItem('aregoland_space_features_init_v1_done', '1');
    localStorage.setItem('aregoland_world_seeded_v1', '1');
    localStorage.setItem('aregoland_contacts', JSON.stringify([]));
  }, { now, identity: { deviceId: childId, displayName: 'Tester-K-467e', publicKeyJwk: childKP.publicKeyJwk, privateKeyJwk: childKP.privateKeyJwk, createdAt: now, keyType: 'jwk', keyMaterial: 'software', is_child: true, guardians: [guardianId] } });

  const childPage = await childCtx.newPage();
  const childLogs = [];
  const childWarnings = [];
  childPage.on('console', m => {
    const txt = `[${m.type()}] ${m.text()}`;
    childLogs.push(txt);
    // Alles loggen was mit 467, 297, 454 oder approve/contact/child zu tun hat
    if (/467|297|454|approve|child_contact|applyApproved|verworfen|Kontakt|guardian/.test(m.text())) {
      childWarnings.push(txt);
      log(`  CHILD-CONSOLE: ${txt.slice(0, 300)}`);
    }
  });
  await childPage.goto(DEV_URL, { waitUntil: 'domcontentloaded' });
  log('Kind-Seite geladen, warte auf WS-Verbindung (5 s) …');
  await sleep(5000);
  await childPage.screenshot({ path: '/tmp/467e-01-kind-online.png' });
  
  // Prüfe WS-Verbindungsstatus
  const kindLS1 = await childPage.evaluate(() => ({
    kontakte: JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'),
    approvedContacts: JSON.parse(localStorage.getItem('aregoland_approved_contacts') ?? '{}'),
    guardianApproved: JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '{}'),
  }));
  log(`Kind-localStorage VOR Freigabe: Kontakte=${kindLS1.kontakte.length}`);

  // ── SCHRITT 2: Verwalter-Browser öffnen ──────────────────────────────────
  log('\n[Verwalter-Browser öffnen]');
  const guardianCtx = await browser.newContext({
    ignoreHTTPSErrors: true, httpCredentials: HTTP_CREDS, serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },
  });
  await guardianCtx.addInitScript((d) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(d.identity));
    localStorage.setItem('aregoland_contacts', JSON.stringify(d.contacts));
    localStorage.setItem('aregoland_linked_children', JSON.stringify(d.linkedChildren));
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: d.now, method: 'eudi', eudiHash: 'test' }));
    localStorage.setItem('aregoland_active_profile_id', d.identity.deviceId);
    localStorage.setItem('aregoland_profiles', JSON.stringify([{ id: d.identity.deviceId, name: 'Persönlich', deviceId: d.identity.deviceId, isSeparated: false, isHidden: false, createdAt: d.now }]));
    localStorage.setItem('aregoland_unknown_policy_migrated_v1', d.now);
    localStorage.setItem('aregoland_menschen_migrated_v1', d.now);
    localStorage.setItem('aregoland_is_child_backfill_done', '1');
    localStorage.setItem('aregoland_space_features_init_v1_done', '1');
    localStorage.setItem('aregoland_world_seeded_v1', '1');
  }, {
    now,
    identity: { deviceId: guardianId, displayName: 'Tester-V-467e', publicKeyJwk: guardianKP.publicKeyJwk, privateKeyJwk: guardianKP.privateKeyJwk, createdAt: now, keyType: 'jwk', keyMaterial: 'software', is_child: false },
    contacts: [{ deviceId: contactId, displayName: 'Tester-Ko-467e', publicKeyJwk: contactKP.publicKeyJwk, addedAt: now, alId: null }],
    linkedChildren: [{ childId, displayName: 'Tester-K-467e', alId: null, publicKeyJwk: childKP.publicKeyJwk, fsk_stufe: 0 }],
  });

  await guardianCtx.route('**/whoami/**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      linked_children: [{ child_id: childId, fsk_stufe: 0, firstName: 'Tester-Kind', lastName: '467e', displayName: 'Tester-K-467e', al_id: null, public_key_jwk: childKP.publicKeyJwk }],
      guardian_settings_allowed: true, device_id: guardianId,
    })});
  });

  let approveResp = null;
  await guardianCtx.route('**/child-settings/approve-contact', async (route) => {
    const body = await route.request().postData() ?? '{}';
    log(`\n→ POST /child-settings/approve-contact`);
    try { const p = JSON.parse(body); log(`  parent: ${p.parent_id}, child: ${p.child_id}, contact: ${p.contact_device_id}`); } catch {}
    const r = await route.fetch();
    const rb = await r.text();
    approveResp = { status: r.status(), body: rb };
    log(`  ← HTTP ${r.status()}: ${rb.slice(0, 200)}`);
    await route.fulfill({ response: r, body: rb });
  });

  const guardianPage = await guardianCtx.newPage();
  const guardianLogs = [];
  guardianPage.on('console', m => { guardianLogs.push(`[${m.type()}] ${m.text().slice(0,200)}`); });
  
  await guardianPage.goto(DEV_URL, { waitUntil: 'domcontentloaded' });
  await sleep(2000);
  await guardianPage.screenshot({ path: '/tmp/467e-02-verwalter-start.png' });

  // Navigation: Mein Konto → Einstellungen
  log('\nNavigation: Mein-Konto-Button …');
  await guardianPage.click('[aria-label="Mein Konto"]', { force: true }).catch(() => {});
  await sleep(800);
  await guardianPage.screenshot({ path: '/tmp/467e-03-dropdown.png' });
  
  const einstellungenItem = guardianPage.locator('[role="menuitem"]').filter({ hasText: 'Einstellungen' }).first();
  if (await einstellungenItem.isVisible({ timeout: 2000 }).catch(() => false)) {
    await einstellungenItem.click();
    await sleep(1500);
    log('  ✓ Einstellungen-Menüpunkt geklickt');
  } else {
    log(`  Body: ${(await guardianPage.textContent('body')).slice(0, 200).replace(/\s+/g,' ')}`);
  }
  await guardianPage.screenshot({ path: '/tmp/467e-04-settings.png' });

  // Familie & Kinder
  log('\nNavigation: Familie & Kinder …');
  const famBtn = guardianPage.locator('text=Familie & Kinder').first();
  if (await famBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    await famBtn.click({ force: true });
    await sleep(2000);
    log('  ✓ Familie & Kinder geklickt');
  } else {
    log(`  NICHT GEFUNDEN. Body: ${(await guardianPage.textContent('body')).slice(0, 400).replace(/\s+/g,' ')}`);
  }
  await guardianPage.screenshot({ path: '/tmp/467e-05-familietab.png' });

  // Kind anklicken
  log('\nNavigation: Kind anklicken …');
  for (const t of ['Tester-K-467e', 'Tester-Kind']) {
    const el = guardianPage.locator(`text=${t}`).first();
    if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
      await el.click({ force: true }); await sleep(1500);
      log(`  ✓ Kind "${t}" angeklickt`); break;
    }
  }
  await guardianPage.screenshot({ path: '/tmp/467e-06-kind-detail.png' });

  // Einstellungen-Reiter im Kind-Detail
  log('\nKind-Detail → Einstellungen-Reiter …');
  for (const t of ['Einstellungen', 'Settings']) {
    const el = guardianPage.locator(`[role="tab"]:has-text("${t}"), button:has-text("${t}")`).first();
    if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
      await el.click({ force: true }); await sleep(1000);
      log(`  ✓ Reiter "${t}" geklickt`); break;
    }
  }
  await guardianPage.screenshot({ path: '/tmp/467e-07-kind-einstellungen.png' });

  // Kontakte freigeben
  log('\nKontakte freigeben …');
  const freigabeVis = await guardianPage.locator('text=Kontakte freigeben').isVisible({ timeout: 3000 }).catch(() => false);
  log(`  "Kontakte freigeben"-Karte sichtbar: ${freigabeVis}`);

  let contactButtonFound = false;
  if (freigabeVis) {
    await guardianPage.locator('text=Kontakte freigeben').scrollIntoViewIfNeeded().catch(() => {});
    await sleep(300);
    await guardianPage.screenshot({ path: '/tmp/467e-08-kontakte-karte.png' });

    // Kontakt-Button
    const btns = [
      guardianPage.locator('[aria-label*="Tester-Ko"]').first(),
      guardianPage.locator('button:has-text("Tester-Ko-467e")').first(),
      guardianPage.locator('[data-testid*="contact"]').first(),
    ];
    for (const btn of btns) {
      if (await btn.isVisible({ timeout: 1500 }).catch(() => false)) {
        log('  ✓ Kontakt-Button gefunden — klicke …');
        await btn.click({ force: true });
        contactButtonFound = true;
        break;
      }
    }
    if (!contactButtonFound) {
      // Zeige was in der Karte steht
      const karteText = await guardianPage.locator('text=Kontakte freigeben').locator('xpath=ancestor::*[4]').textContent().catch(() => '?');
      log(`  ✗ Kontakt-Button nicht gefunden. Karten-Inhalt: ${karteText.slice(0, 300).replace(/\s+/g,' ')}`);
    }
  } else {
    log(`  Body (ausschnitt): ${(await guardianPage.textContent('body')).slice(0, 600).replace(/\s+/g,' ')}`);
  }

  // Warten auf Server-Antwort und WS-Delivery
  await sleep(5000);
  await guardianPage.screenshot({ path: '/tmp/467e-09-nach-klick.png' });

  // ── Auswertung: Guardian-UI ──────────────────────────────────────────────
  log('\n=== AUSWERTUNG ===');
  if (!approveResp) {
    log('KEIN approve-contact-Request abgefangen (Navigation/Klick fehlgeschlagen)');
  } else {
    log(`Server: HTTP ${approveResp.status}, Body: ${approveResp.body.slice(0, 400)}`);
  }

  // Guardian-UI: inline Meldung
  const inlineOk   = await guardianPage.locator('text=ist jetzt bei').isVisible({ timeout: 1000 }).catch(() => false);
  const inlineFail = await guardianPage.locator('text=hat nicht geklappt').isVisible({ timeout: 1000 }).catch(() => false);
  log(`Guardian-UI "ist jetzt bei": ${inlineOk}`);
  log(`Guardian-UI "hat nicht geklappt": ${inlineFail}`);
  
  // Ganzer Guardian-Body-Ausschnitt für Meldungs-Diagnose
  const guardianBody = (await guardianPage.textContent('body')).replace(/\s+/g,' ');
  log(`Guardian-Body (nach Klick): ${guardianBody.slice(0,500)}`);

  // ── Auswertung: Kind-localStorage nach Delivery-Wartezeit ───────────────
  log('\n[Kind wartet auf WS-Delivery, prüfe localStorage nach 6 s] …');
  await sleep(2000);
  await childPage.screenshot({ path: '/tmp/467e-10-kind-nach-delivery.png' });

  const kindLS2 = await childPage.evaluate(() => ({
    kontakte: JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'),
    approvedContacts: JSON.parse(localStorage.getItem('aregoland_approved_contacts') ?? '{}'),
    guardianApproved: JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '{}'),
    inboxPending: JSON.parse(localStorage.getItem('aregoland_inbox_pending') ?? '[]'),
    allKeys: Object.keys(localStorage).filter(k => k.startsWith('aregoland_')),
  }));
  log(`Kind-Kontakte NACH Freigabe: ${kindLS2.kontakte.length}`);
  if (kindLS2.kontakte.length > 0) {
    log(`  Kontakte: ${JSON.stringify(kindLS2.kontakte.map(c => ({ id: c.deviceId?.slice(0,12), name: c.displayName })))}`);
    const hatKontakt = kindLS2.kontakte.some(c => c.deviceId === contactId);
    log(`  Tester-Ko-467e vorhanden: ${hatKontakt}`);
  }
  log(`Kind approved_contacts: ${JSON.stringify(kindLS2.approvedContacts).slice(0,200)}`);
  log(`Kind guardian_approved: ${JSON.stringify(kindLS2.guardianApproved).slice(0,200)}`);
  log(`Kind inbox_pending: ${JSON.stringify(kindLS2.inboxPending).slice(0,200)}`);
  log(`Kind localStorage keys: ${kindLS2.allKeys.join(', ')}`);

  // ── Console-Log-Auswertung ───────────────────────────────────────────────
  log('\n--- Kind-Console-Logs (alle) ---');
  childLogs.forEach((l, i) => { if (i < 40) log(`  ${l.slice(0,200)}`); });
  if (childLogs.length > 40) log(`  … und ${childLogs.length - 40} weitere`);

  log('\n--- [467]-spezifische Kind-Logs ---');
  const logs467 = childLogs.filter(l => l.includes('467'));
  if (logs467.length === 0) {
    log('  KEINE [467]-Logs — wie erwartet, da vite.config.ts esbuild.drop:[console] alle console.* im Build entfernt');
  } else {
    logs467.forEach(l => log('  ' + l));
  }

  log('\n--- [297]-Logs (Kind) ---');
  const logs297 = childLogs.filter(l => l.includes('297') || l.includes('verworfen'));
  logs297.forEach(l => log('  ' + l));
  if (logs297.length === 0) log('  (keine)');

  log('\nScreenshots: /tmp/467e-*.png');
  await browser.close();
  log('=== FERTIG ===');
}

main().catch(e => { console.error('FEHLER:', e.message, '\n', e.stack?.slice(0,500)); process.exit(1); });
