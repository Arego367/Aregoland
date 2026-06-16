/**
 * Repro-Test Aufgabe 467 — "Kontakt bei Kind freigeben, erscheint nicht unter Menschen"
 *
 * Navigation: Mein Konto → Einstellungen → Familie & Kinder → Kind anklicken
 *             → Einstellungen-Reiter → Kontakte freigeben → Kontakt antippen
 */

import { chromium } from 'playwright';

const DEV_URL = 'https://dev.aregoland.eu/';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };
const KEY_ALGO = { name: 'ECDSA', namedCurve: 'P-256' };

const log = (msg) => console.log(`[${new Date().toISOString().slice(11,19)}] ${msg}`);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function genKeyPair() {
  const kp = await globalThis.crypto.subtle.generateKey(KEY_ALGO, true, ['sign', 'verify']);
  const publicKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.publicKey);
  const privateKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.privateKey);
  return { publicKey: kp.publicKey, privateKey: kp.privateKey, publicKeyJwk, privateKeyJwk };
}

async function deriveDeviceId(publicKey) {
  const raw = await globalThis.crypto.subtle.exportKey('raw', publicKey);
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  return Array.from(hash.slice(0, 12)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function signData(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data)
  );
  return Buffer.from(new Uint8Array(sig)).toString('base64');
}

async function apiPost(path, body) {
  const resp = await fetch(DEV_URL + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Basic ' + Buffer.from(`${HTTP_CREDS.username}:${HTTP_CREDS.password}`).toString('base64'),
    },
    body: JSON.stringify(body),
  });
  const rb = resp.ok ? await resp.json().catch(() => ({})) : await resp.text().catch(() => '');
  return { status: resp.status, body: rb };
}

async function registerOnServer(deviceId, kp, displayName) {
  const ts = new Date().toISOString();
  const sig = await signData(kp.privateKey, deviceId + 'directory' + ts);
  return apiPost('directory', { deviceId, displayName, publicKeyJwk: kp.publicKeyJwk, signature: sig, timestamp: ts });
}

async function linkChildToGuardian(childId, childKP, guardianId) {
  const ts = new Date().toISOString();
  const sig = await signData(childKP.privateKey, childId + 'child_link' + guardianId + ts);
  return apiPost('child-link', { child_id: childId, parent_id: guardianId, child_public_key_jwk: childKP.publicKeyJwk, signature: sig, timestamp: ts });
}

async function clickIfVisible(page, selector, label, timeoutMs = 3000) {
  try {
    const el = page.locator(selector).first();
    if (await el.isVisible({ timeout: timeoutMs })) {
      await el.click({ force: true });
      await sleep(1200);
      log(`  ✓ Geklickt: ${label}`);
      return true;
    }
  } catch {}
  log(`  ✗ Nicht gefunden: ${label} (${selector})`);
  return false;
}

async function main() {
  log('=== AUFGABE 467 — REPRO: Kontakt bei Kind freigeben ===');

  // ── 1. Konten und Verknüpfung ─────────────────────────────────────────────
  log('Erzeuge Schlüsselpaare …');
  const guardianKP = await genKeyPair();
  const childKP    = await genKeyPair();
  const contactKP  = await genKeyPair();
  const guardianId = await deriveDeviceId(guardianKP.publicKey);
  const childId    = await deriveDeviceId(childKP.publicKey);
  const contactId  = await deriveDeviceId(contactKP.publicKey);
  log(`  Verwalter : ${guardianId}`);
  log(`  Kind      : ${childId}`);
  log(`  Kontakt   : ${contactId}`);

  log('Server-Registrierung …');
  const [rG, rC, rContact] = await Promise.all([
    registerOnServer(guardianId, guardianKP, 'Tester-Verwalter-467'),
    registerOnServer(childId, childKP, 'Tester-Kind-467'),
    registerOnServer(contactId, contactKP, 'Tester-Kontakt-467'),
  ]);
  log(`  Verwalter HTTP ${rG.status}: ${JSON.stringify(rG.body).slice(0,50)}`);
  log(`  Kind HTTP ${rC.status}: ${JSON.stringify(rC.body).slice(0,50)}`);
  log(`  Kontakt HTTP ${rContact.status}: ${JSON.stringify(rContact.body).slice(0,50)}`);

  log('Kind ↔ Verwalter verknüpfen …');
  const lnk = await linkChildToGuardian(childId, childKP, guardianId);
  log(`  /child-link HTTP ${lnk.status}: ${JSON.stringify(lnk.body).slice(0,60)}`);
  if (lnk.status !== 200) { log('Abbruch: Verknüpfung fehlgeschlagen.'); process.exit(1); }
  await sleep(500);

  // ── 2. Browser ──────────────────────────────────────────────────────────────
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--ignore-certificate-errors'],
  });
  const now = new Date().toISOString();

  const guardianCtx = await browser.newContext({
    ignoreHTTPSErrors: true,
    httpCredentials: HTTP_CREDS,
    serviceWorkers: 'block',
    viewport: { width: 390, height: 844 },  // iPhone-ähnlich
  });

  // localStorage komplett vorbereiten (Onboarding überspringen)
  await guardianCtx.addInitScript((d) => {
    const ls = localStorage;
    ls.setItem('aregoland_identity', JSON.stringify(d.identity));
    ls.setItem('aregoland_contacts', JSON.stringify(d.contacts));
    ls.setItem('aregoland_linked_children', JSON.stringify(d.linkedChildren));
    ls.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: d.now, method: 'eudi', eudiHash: 'test' }));
    ls.setItem('aregoland_active_profile_id', d.identity.deviceId);
    ls.setItem('aregoland_profiles', JSON.stringify([{
      id: d.identity.deviceId, name: 'Persönlich', deviceId: d.identity.deviceId,
      isSeparated: false, isHidden: false, createdAt: d.now,
    }]));
    ls.setItem('aregoland_unknown_policy_migrated_v1', d.now);
    ls.setItem('aregoland_menschen_migrated_v1', d.now);
    ls.setItem('aregoland_group_to_space_rollback_v1_done', d.now);
    ls.setItem('aregoland_is_child_backfill_done', '1');
    ls.setItem('aregoland_space_features_init_v1_done', '1');
    ls.setItem('aregoland_world_seeded_v1', '1');
  }, {
    now,
    identity: {
      deviceId: guardianId, displayName: 'Tester-Verwalter-467',
      publicKeyJwk: guardianKP.publicKeyJwk, privateKeyJwk: guardianKP.privateKeyJwk,
      createdAt: now, keyType: 'jwk', keyMaterial: 'software', is_child: false,
    },
    contacts: [{
      deviceId: contactId, displayName: 'Tester-Kontakt-467',
      publicKeyJwk: contactKP.publicKeyJwk, addedAt: now, alId: null,
    }],
    linkedChildren: [{
      childId, displayName: 'Tester-Kind-467',
      alId: null, publicKeyJwk: childKP.publicKeyJwk, fsk_stufe: 0,
    }],
  });

  // /whoami → linked_children (signiert vom Client, Server antwortet mit Daten)
  await guardianCtx.route('**/whoami/**', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        linked_children: [{
          child_id: childId, fsk_stufe: 0,
          firstName: 'Tester-Kind', lastName: '467',
          displayName: 'Tester-Kind-467', al_id: null,
          public_key_jwk: childKP.publicKeyJwk,
        }],
        guardian_settings_allowed: true,
        device_id: guardianId,
      }),
    });
    log('  [Mock] /whoami geantwortet');
  });

  // approve-contact belauschen
  let approveResp = null;
  await guardianCtx.route('**/child-settings/approve-contact', async (route) => {
    const postBody = await route.request().postData() ?? '';
    log(`\n→ POST /child-settings/approve-contact abgefangen`);
    const parsed = JSON.parse(postBody);
    log(`  parent_id: ${parsed.parent_id}`);
    log(`  child_id:  ${parsed.child_id}`);
    log(`  contact:   ${parsed.contact_device_id}`);
    const r = await route.fetch();
    const rBody = await r.text();
    approveResp = { status: r.status(), body: rBody };
    log(`  → HTTP ${r.status()}: ${rBody.slice(0, 200)}`);
    await route.fulfill({ response: r, body: rBody });
  });

  const page = await guardianCtx.newPage();
  const consoleWarns = [];
  page.on('console', m => {
    if (m.type() === 'error') consoleWarns.push(`[error] ${m.text().slice(0, 200)}`);
  });

  log('\nLade App …');
  await page.goto(DEV_URL, { waitUntil: 'domcontentloaded' });
  await sleep(3000);
  await page.screenshot({ path: '/tmp/r467-01-start.png' });
  log(`Startseite: ${(await page.textContent('body')).slice(0, 150).replace(/\s+/g, ' ')}`);

  // ── Navigation: Mein Konto → Dropdown → Einstellungen ─────────────────────
  log('\nSchritt 1: Mein-Konto-Dropdown öffnen …');
  // Der Avatar-Button mit aria-label="Mein Konto" öffnet das Dropdown
  await page.click('[aria-label="Mein Konto"]', { force: true });
  await sleep(1000);
  await page.screenshot({ path: '/tmp/r467-02-dropdown.png' });
  log(`Dropdown: ${(await page.textContent('body')).slice(0, 200).replace(/\s+/g, ' ')}`);

  // ── Navigation: "Einstellungen" im Dropdown klicken ────────────────────────
  log('\nSchritt 2: "Einstellungen" im Dropdown klicken …');
  // Das Dropdown hat Items; "Einstellungen" ist eines davon (als [role=menuitem] oder button)
  const einstellungenItem = page.locator('[role="menuitem"]:has-text("Einstellungen"), [role="menuitem"] >> text=Einstellungen').first();
  if (await einstellungenItem.isVisible({ timeout: 2000 }).catch(() => false)) {
    await einstellungenItem.click();
    await sleep(1500);
    log('  ✓ Einstellungen via menuitem geklickt');
  } else {
    // Fallback: normaler Button/Link mit Text "Einstellungen"
    const fallback = page.locator('button:has-text("Einstellungen"), a:has-text("Einstellungen")').first();
    if (await fallback.isVisible({ timeout: 2000 }).catch(() => false)) {
      await fallback.click();
      await sleep(1500);
      log('  ✓ Einstellungen via button geklickt');
    } else {
      log('  ✗ Einstellungen nicht gefunden!');
    }
  }
  await page.screenshot({ path: '/tmp/r467-03-settings-screen.png' });
  log(`Settings-Screen: ${(await page.textContent('body')).slice(0, 300).replace(/\s+/g, ' ')}`);

  // ── Navigation: "Familie & Kinder" im Settings ─────────────────────────────
  log('\nSchritt 3: "Familie & Kinder" anklicken …');
  const familieBtn = page.locator('text=Familie & Kinder').first();
  if (await familieBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
    await familieBtn.click({ force: true });
    await sleep(2000);
    log('  ✓ Familie & Kinder geklickt');
  } else {
    log(`  ✗ "Familie & Kinder" nicht gefunden. Inhalt: ${(await page.textContent('body')).slice(0, 400).replace(/\s+/g,' ')}`);
  }
  await page.screenshot({ path: '/tmp/r467-04-family-tab.png' });
  log(`FamilyTab: ${(await page.textContent('body')).slice(0, 400).replace(/\s+/g, ' ')}`);

  // ── Navigation: Kind anklicken ─────────────────────────────────────────────
  log('\nSchritt 4: Kind "Tester-Kind" anklicken …');
  for (const txt of ['Tester-Kind-467', 'Tester-Kind']) {
    const el = page.locator(`text=${txt}`).first();
    if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
      await el.click({ force: true });
      await sleep(1500);
      log(`  ✓ Kind "${txt}" geklickt`);
      break;
    }
  }
  await page.screenshot({ path: '/tmp/r467-05-kind-detail.png' });
  log(`Kind-Detail: ${(await page.textContent('body')).slice(0, 400).replace(/\s+/g, ' ')}`);

  // ── Navigation: "Einstellungen"-Reiter im Kind-Detail ─────────────────────
  log('\nSchritt 5: "Einstellungen"-Reiter im Kind-Detail …');
  // Die Tabs im Kind-Detail (Profil | Einstellungen | Verlauf)
  for (const txt of ['Einstellungen', 'Settings']) {
    const el = page.locator(`[role="tab"]:has-text("${txt}"), button:has-text("${txt}")`).first();
    if (await el.isVisible({ timeout: 2000 }).catch(() => false)) {
      await el.click({ force: true });
      await sleep(1000);
      log(`  ✓ Reiter "${txt}" geklickt`);
      break;
    }
  }
  await page.screenshot({ path: '/tmp/r467-06-kind-einstellungen.png' });
  log(`Kind-Einstellungen: ${(await page.textContent('body')).slice(0, 500).replace(/\s+/g, ' ')}`);

  // ── Kontakte freigeben ──────────────────────────────────────────────────────
  log('\nSchritt 6: Kontakte freigeben …');
  const freigabeVis = await page.locator('text=Kontakte freigeben').isVisible({ timeout: 3000 }).catch(() => false);
  log(`  "Kontakte freigeben"-Karte sichtbar: ${freigabeVis}`);

  if (freigabeVis) {
    // Scrollen falls nötig
    await page.locator('text=Kontakte freigeben').scrollIntoViewIfNeeded().catch(() => {});
    await sleep(500);
    await page.screenshot({ path: '/tmp/r467-07-kontakte-karte.png' });

    // Kontakt-Knopf
    log('  Suche Kontakt-Knopf …');
    const kontaktBtn = page.locator('[aria-label*="Tester-Kontakt"]').first();
    let btn = kontaktBtn;
    if (!await kontaktBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
      btn = page.locator('button:has-text("Tester-Kontakt-467")').first();
    }
    if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
      log('  ✓ Kontakt-Knopf gefunden — klicke …');
      await btn.click({ force: true });
      await sleep(4000); // Warte auf Server-Antwort
    } else {
      log(`  ✗ Kontakt-Knopf nicht gefunden`);
      log(`  Kontakte-freigeben-Bereich: ${await page.locator('text=Kontakte freigeben').locator('xpath=..').textContent().catch(() => '?')}`);
    }
  } else {
    log(`  Vollständiger Seiten-Inhalt: ${(await page.textContent('body')).slice(0, 600).replace(/\s+/g, ' ')}`);
  }
  await page.screenshot({ path: '/tmp/r467-08-nach-klick.png' });
  log(`Nach Klick: ${(await page.textContent('body')).slice(0, 400).replace(/\s+/g, ' ')}`);

  // ── Auswertung ───────────────────────────────────────────────────────────────
  log('\n=== AUSWERTUNG ===');
  if (!approveResp) {
    log('KEIN approve-contact-Request abgefangen. Navigation oder Klick hat nicht geklappt.');
  } else {
    log(`Server-Antwort: HTTP ${approveResp.status}`);
    log(`Server-Body: ${approveResp.body.slice(0, 400)}`);

    if (approveResp.status !== 200) {
      log('\n→ FALL A: Server lehnt Freigabe ab!');
      const errMsg = await page.locator('text=Das Freigeben hat nicht geklappt').isVisible({ timeout: 2000 }).catch(() => false);
      log(`  Fehlermeldung sichtbar: ${errMsg}`);
      if (errMsg) log('  → Fix arbeitet korrekt: Verwalter sieht jetzt den Fehler (vorher wurde er ignoriert).');
    } else {
      log('\n→ FALL B: Server nimmt Freigabe an (HTTP 200).');
      const succMsg = await page.locator('text=ist jetzt bei').isVisible({ timeout: 2000 }).catch(() => false);
      log(`  Erfolgsmeldung sichtbar: ${succMsg}`);

      // Kind-Browser
      log('\nÖffne Kind-Browser …');
      const childCtx = await browser.newContext({
        ignoreHTTPSErrors: true, httpCredentials: HTTP_CREDS, serviceWorkers: 'block',
      });
      await childCtx.addInitScript((d) => {
        const ls = localStorage;
        ls.setItem('aregoland_identity', JSON.stringify(d.identity));
        ls.setItem('aregoland_fsk', JSON.stringify({ level: 0, verified: false, verifiedAt: null, method: null }));
        ls.setItem('aregoland_active_profile_id', d.identity.deviceId);
        ls.setItem('aregoland_profiles', JSON.stringify([{ id: d.identity.deviceId, name: 'Persönlich', deviceId: d.identity.deviceId, isSeparated: false, isHidden: false, createdAt: d.now }]));
        ls.setItem('aregoland_unknown_policy_migrated_v1', d.now);
        ls.setItem('aregoland_menschen_migrated_v1', d.now);
        ls.setItem('aregoland_is_child_backfill_done', '1');
        ls.setItem('aregoland_space_features_init_v1_done', '1');
      }, { now, identity: { deviceId: childId, displayName: 'Tester-Kind-467', publicKeyJwk: childKP.publicKeyJwk, privateKeyJwk: childKP.privateKeyJwk, createdAt: now, keyType: 'jwk', keyMaterial: 'software', is_child: true, guardians: [guardianId] } });

      const childPage = await childCtx.newPage();
      const childLogs = [];
      childPage.on('console', m => {
        const t = m.text();
        childLogs.push(`[${m.type()}] ${t.slice(0, 300)}`);
        if (/\[297\]|\[454af\]|verworfen|approve|child_contact/.test(t)) log(`  Kind-Konsole: ${t.slice(0, 200)}`);
      });
      await childPage.goto(DEV_URL, { waitUntil: 'domcontentloaded' });
      await sleep(6000);
      await childPage.screenshot({ path: '/tmp/r467-09-kind.png' });
      const kindContacts = await childPage.evaluate(() => JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'));
      const kindApproved = await childPage.evaluate(() => JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '{}'));
      log(`  Kind-Kontakte (${kindContacts.length}): ${kindContacts.map(c => c.deviceId).join(', ')}`);
      log(`  Guardian-Approved: ${JSON.stringify(kindApproved).slice(0, 200)}`);
      const kontaktBeiKind = kindContacts.some(c => c.deviceId === contactId);
      log(`  Kontakt bei Kind angekommen: ${kontaktBeiKind}`);
      if (!kontaktBeiKind) {
        log('  → FALL B BESTÄTIGT: Freigabe angenommen, aber Kontakt fehlt.');
        log('  Kind-Konsole (alle):');
        childLogs.slice(0, 20).forEach(l => log('    ' + l));
      }
      await childCtx.close();
    }
  }

  if (consoleWarns.length > 0) {
    log('\nVerwalter-Fehler:');
    consoleWarns.slice(0, 10).forEach(w => log('  ' + w));
  }

  log('\nScreenshots: /tmp/r467-0*.png');
  await browser.close();
  log('=== FERTIG ===');
}

main().catch(e => { console.error('FEHLER:', e.message, '\n', e.stack); process.exit(1); });
