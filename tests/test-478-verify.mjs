/**
 * Verifikations-Test Aufgabe 478c
 *
 * Verwalter gibt Kontakt für gelocktes Kind (FSK 0) frei.
 * FIX: Kind schickt danach eine Rück-Anfrage an den Kontakt.
 *
 * Wichtig: verifyEcdsaSignature am Server holt den Schlüssel aus onlineIdentityKeys
 * (WS-Session). Deshalb muss der Verwalter per Browser eingeloggt sein, bevor
 * der API-POST an /child-settings/approve-contact geht.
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

const AUTH_HEADER = 'Basic ' + Buffer.from(`${HTTP_CREDS.username}:${HTTP_CREDS.password}`).toString('base64');

async function apiPost(path, body) {
  const resp = await fetch(DEV_URL + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': AUTH_HEADER },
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

/**
 * Verwalter-Browser: Konto einloggen (WS-Auth legt Schlüssel in onlineIdentityKeys).
 * Danach ist guardianApproveContact via API möglich.
 */
async function openGuardianBrowser(browser, guardianId, guardianKP, childId, childKP, contactId, contactKP, now) {
  const ctxOpts = { ignoreHTTPSErrors: true, httpCredentials: HTTP_CREDS, serviceWorkers: 'block' };
  const ctx = await browser.newContext(ctxOpts);

  await ctx.addInitScript((d) => {
    const ls = localStorage;
    ls.setItem('aregoland_identity', JSON.stringify(d.identity));
    ls.setItem('aregoland_contacts', JSON.stringify(d.contacts));
    ls.setItem('aregoland_linked_children', JSON.stringify(d.linkedChildren));
    ls.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: d.now, method: 'eudi', eudiHash: 'test' }));
    ls.setItem('aregoland_active_profile_id', d.identity.deviceId);
    ls.setItem('aregoland_profiles', JSON.stringify([{ id: d.identity.deviceId, name: 'Persönlich', deviceId: d.identity.deviceId, isSeparated: false, isHidden: false, createdAt: d.now }]));
    ls.setItem('aregoland_unknown_policy_migrated_v1', d.now);
    ls.setItem('aregoland_menschen_migrated_v1', d.now);
    ls.setItem('aregoland_group_to_space_rollback_v1_done', d.now);
    ls.setItem('aregoland_is_child_backfill_done', '1');
    ls.setItem('aregoland_space_features_init_v1_done', '1');
    ls.setItem('aregoland_world_seeded_v1', '1');
  }, {
    now,
    identity: {
      deviceId: guardianId, displayName: 'Tester-Verwalter-478',
      publicKeyJwk: guardianKP.publicKeyJwk, privateKeyJwk: guardianKP.privateKeyJwk,
      createdAt: now, keyType: 'jwk', keyMaterial: 'software', is_child: false,
    },
    contacts: [
      { deviceId: contactId, displayName: 'Tester-KZ-478', publicKeyJwk: contactKP.publicKeyJwk, addedAt: now, alId: null },
    ],
    linkedChildren: [{
      childId, displayName: 'Tester-Kind-478', alId: null,
      publicKeyJwk: childKP.publicKeyJwk, fsk_stufe: 0,
    }],
  });

  // /whoami mocken (sonst lädt Family-Tab von Live-DB ohne Mock-Kinder)
  await ctx.route('**/whoami/**', async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        linked_children: [{ child_id: childId, fsk_stufe: 0, firstName: 'Tester-Kind', lastName: '478', displayName: 'Tester-Kind-478', al_id: null, public_key_jwk: childKP.publicKeyJwk }],
        guardian_settings_allowed: true, device_id: guardianId,
      }),
    });
  });

  const page = await ctx.newPage();
  await page.goto(DEV_URL, { waitUntil: 'domcontentloaded' });

  // Warten bis WS auth_ok → Schlüssel ist jetzt in onlineIdentityKeys
  const wsConnected = await new Promise((resolve) => {
    let done = false;
    page.on('websocket', ws => {
      ws.on('framereceived', f => {
        try {
          const msg = JSON.parse(f.payload);
          if ((msg?.type === 'auth_ok' || msg?.type === 'joined') && !done) {
            done = true;
            resolve(true);
          }
        } catch {}
      });
    });
    setTimeout(() => { if (!done) { done = true; resolve(false); } }, 8000);
  });

  log(`  Verwalter-Browser WS verbunden: ${wsConnected ? '✓' : '✗ (Timeout)'}`);
  return { ctx, page };
}

/**
 * Verwalter-Signatur für approve-contact — Browser-seitig erstellen
 * (damit die Signatur vom gleichen Schlüssel kommt, der im onlineIdentityKeys steht).
 */
async function guardianApproveContactViaBrowser(page, childId, contactId, contactKP, guardianId, guardianKP, parentPublicKeyJwk) {
  return page.evaluate(async (d) => {
    const enc = new TextEncoder();
    const ts = new Date().toISOString();

    // Private Key aus localStorage importieren
    const idRaw = localStorage.getItem('aregoland_identity');
    const id = JSON.parse(idRaw);
    const privKey = await crypto.subtle.importKey(
      'jwk', id.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']
    );

    const dataToSign = d.childId + 'approve_contact' + d.contactId + ts;
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privKey, enc.encode(dataToSign));
    const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig)));

    const resp = await fetch('/child-settings/approve-contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        parent_id: d.guardianId,
        child_id: d.childId,
        contact_device_id: d.contactId,
        contact_public_key_jwk: d.contactPublicKeyJwk,
        parent_public_key_jwk: d.parentPublicKeyJwk,
        signature: sigB64,
        timestamp: ts,
      }),
    });
    const body = await resp.json().catch(() => ({}));
    return { status: resp.status, body };
  }, {
    childId,
    contactId,
    contactPublicKeyJwk: contactKP.publicKeyJwk,
    parentPublicKeyJwk: guardianKP.publicKeyJwk,
    guardianId,
  });
}

/**
 * Kind-Browser öffnen und auf child_contact_approved warten.
 */
async function openChildBrowser(browser, childId, childKP, guardianId, now, extraContacts = []) {
  const ctxOpts = { ignoreHTTPSErrors: true, httpCredentials: HTTP_CREDS, serviceWorkers: 'block' };
  const ctx = await browser.newContext(ctxOpts);

  await ctx.addInitScript((d) => {
    const ls = localStorage;
    ls.setItem('aregoland_identity', JSON.stringify(d.identity));
    ls.setItem('aregoland_fsk', JSON.stringify(d.fsk));
    if (d.contacts.length > 0) ls.setItem('aregoland_contacts', JSON.stringify(d.contacts));
    ls.setItem('aregoland_active_profile_id', d.identity.deviceId);
    ls.setItem('aregoland_profiles', JSON.stringify([{ id: d.identity.deviceId, name: 'Persönlich', deviceId: d.identity.deviceId, isSeparated: false, isHidden: false, createdAt: d.now }]));
    ls.setItem('aregoland_unknown_policy_migrated_v1', d.now);
    ls.setItem('aregoland_menschen_migrated_v1', d.now);
    ls.setItem('aregoland_group_to_space_rollback_v1_done', d.now);
    ls.setItem('aregoland_is_child_backfill_done', '1');
    ls.setItem('aregoland_space_features_init_v1_done', '1');
    ls.setItem('aregoland_world_seeded_v1', '1');
  }, {
    now,
    identity: {
      deviceId: childId, displayName: 'Tester-Kind-478',
      publicKeyJwk: childKP.publicKeyJwk, privateKeyJwk: childKP.privateKeyJwk,
      createdAt: now, keyType: 'jwk', keyMaterial: 'software',
      is_child: true, guardians: [guardianId],
    },
    fsk: { level: 0, verified: false, verifiedAt: null, method: null },
    contacts: extraContacts,
  });

  const page = await ctx.newPage();
  const wsMessages = [];
  const consoleLogs = [];
  page.on('websocket', ws => {
    ws.on('framereceived', f => {
      try {
        const msg = JSON.parse(f.payload);
        if (msg?.type) {
          wsMessages.push(msg);
          if (/child_contact|contact_request|contact_approved|approve/.test(msg.type)) {
            log(`  Kind-WS: ${JSON.stringify(msg).slice(0, 200)}`);
          }
        }
      } catch {}
    });
  });
  page.on('console', m => {
    const text = m.text().slice(0, 300);
    consoleLogs.push(`[${m.type()}] ${text}`);
    if (/\[297\]|\[454af\]|\[478\]|verworfen|guardian|contact|FSK/.test(text)) {
      log(`  Kind-Konsole: ${text}`);
    }
  });

  await page.goto(DEV_URL, { waitUntil: 'domcontentloaded' });
  return { ctx, page, wsMessages, consoleLogs };
}

/**
 * Kontakt-Browser öffnen — lauscht auf contact_request vom Kind.
 */
async function openContactBrowser(browser, contactId, contactKP, now) {
  const ctxOpts = { ignoreHTTPSErrors: true, httpCredentials: HTTP_CREDS, serviceWorkers: 'block' };
  const ctx = await browser.newContext(ctxOpts);

  await ctx.addInitScript((d) => {
    const ls = localStorage;
    ls.setItem('aregoland_identity', JSON.stringify(d.identity));
    ls.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: d.now, method: 'eudi', eudiHash: 'test' }));
    ls.setItem('aregoland_active_profile_id', d.identity.deviceId);
    ls.setItem('aregoland_profiles', JSON.stringify([{ id: d.identity.deviceId, name: 'Persönlich', deviceId: d.identity.deviceId, isSeparated: false, isHidden: false, createdAt: d.now }]));
    ls.setItem('aregoland_unknown_policy_migrated_v1', d.now);
    ls.setItem('aregoland_menschen_migrated_v1', d.now);
    ls.setItem('aregoland_group_to_space_rollback_v1_done', d.now);
    ls.setItem('aregoland_is_child_backfill_done', '1');
    ls.setItem('aregoland_space_features_init_v1_done', '1');
    ls.setItem('aregoland_world_seeded_v1', '1');
  }, {
    now,
    identity: {
      deviceId: contactId, displayName: 'Tester-KZ-478',
      publicKeyJwk: contactKP.publicKeyJwk, privateKeyJwk: contactKP.privateKeyJwk,
      createdAt: now, keyType: 'jwk', keyMaterial: 'software', is_child: false,
    },
  });

  const page = await ctx.newPage();
  const wsMessages = [];
  const consoleLogs = [];
  page.on('websocket', ws => {
    ws.on('framereceived', f => {
      try {
        const msg = JSON.parse(f.payload);
        if (msg?.type) {
          wsMessages.push(msg);
          if (/contact_request|contact_approved/.test(msg.type)) {
            log(`  Kontakt-WS: ${JSON.stringify(msg).slice(0, 250)}`);
          }
        }
      } catch {}
    });
  });
  page.on('console', m => {
    consoleLogs.push(`[${m.type()}] ${m.text().slice(0, 200)}`);
  });

  await page.goto(DEV_URL, { waitUntil: 'domcontentloaded' });
  return { ctx, page, wsMessages, consoleLogs };
}

async function main() {
  log('=== AUFGABE 478c — VERIFIKATION FIX ===');

  // Schlüsselpaare erzeugen
  const guardianKP = await genKeyPair();
  const childKP    = await genKeyPair();
  const contactKP  = await genKeyPair();
  const guardianId = await deriveDeviceId(guardianKP.publicKey);
  const childId    = await deriveDeviceId(childKP.publicKey);
  const contactId  = await deriveDeviceId(contactKP.publicKey);

  log(`  Verwalter : ${guardianId}`);
  log(`  Kind      : ${childId}`);
  log(`  Kontakt   : ${contactId}`);

  // Server-Registrierung
  log('Server-Registrierung ...');
  const [rG, rC, rContact] = await Promise.all([
    registerOnServer(guardianId, guardianKP, 'Tester-Verwalter-478'),
    registerOnServer(childId, childKP, 'Tester-Kind-478'),
    registerOnServer(contactId, contactKP, 'Tester-KZ-478'),
  ]);
  if ([rG.status, rC.status, rContact.status].some(s => s !== 200)) {
    log(`ABBRUCH: Registrierung fehlgeschlagen. ${rG.status} ${rC.status} ${rContact.status}`);
    process.exit(1);
  }
  log(`  Alle registriert ✓`);

  // Kind ↔ Verwalter verknüpfen
  const lnk = await linkChildToGuardian(childId, childKP, guardianId);
  log(`  /child-link HTTP ${lnk.status}`);
  if (lnk.status !== 200) { log('ABBRUCH'); process.exit(1); }

  const browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--ignore-certificate-errors'],
  });
  const now = new Date().toISOString();

  // ══════ TEST 1: Frische Freigabe ══════
  log('\n══════ TEST 1: Frische Freigabe ══════');

  // Alle drei Browser gleichzeitig öffnen
  const [
    { ctx: guardCtx, page: guardPage },
    { ctx: childCtx, page: childPage, wsMessages: childWs, consoleLogs: childConsole },
    { ctx: contactCtx, page: contactPage, wsMessages: contactWs },
  ] = await Promise.all([
    openGuardianBrowser(browser, guardianId, guardianKP, childId, childKP, contactId, contactKP, now),
    openChildBrowser(browser, childId, childKP, guardianId, now),
    openContactBrowser(browser, contactId, contactKP, now),
  ]);

  // 3s Wartezeit damit alle WS-Sessions etabliert sind
  await sleep(3000);
  log('Alle drei Browser verbunden. Triggere Freigabe ...');

  // Freigabe im Verwalter-Browser auslösen (Signatur kommt von der WS-Session)
  const approveResp = await guardianApproveContactViaBrowser(guardPage, childId, contactId, contactKP, guardianId, guardianKP);
  log(`  /child-settings/approve-contact HTTP ${approveResp.status}: ${JSON.stringify(approveResp.body).slice(0,100)}`);

  if (approveResp.status !== 200) {
    log(`  → Server lehnt Freigabe ab! Fehler: ${JSON.stringify(approveResp.body)}`);
    log('  Mögliche Ursachen: WS-Auth nicht abgeschlossen, oder Server-Validierung anders als erwartet.');
  }

  // 8s warten: WS-Push kommt zum Kind → applyApprovedContact → sendContactRequest → Kontakt empfängt
  await sleep(8000);

  // Auswertung Kind
  const kindContacts = await childPage.evaluate(() =>
    JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]')
  );
  const kindApproved = await childPage.evaluate(() =>
    JSON.parse(localStorage.getItem('aregoland_guardian_approved') ?? '[]')
  );
  const kindLearnedKeys = await childPage.evaluate(() =>
    JSON.parse(localStorage.getItem('aregoland_learned_identity_keys') ?? '{}')
  );
  const kontaktBeiKind = kindContacts.some(c => c.deviceId === contactId);
  const kontaktIstApproved = Array.isArray(kindApproved) && kindApproved.includes(contactId);
  const schluesselGelernt = !!kindLearnedKeys[contactId];

  // WS-Frame von child_contact_approved inspizieren
  const approvedWsMsg = childWs.find(f => f.type === 'child_contact_approved');
  if (approvedWsMsg) {
    log(`\n  child_contact_approved WS-Felder: ${Object.keys(approvedWsMsg).join(', ')}`);
    const hasKey = !!approvedWsMsg.contact_public_key_jwk;
    const hasSig = !!approvedWsMsg.signature;
    const hasTs  = !!approvedWsMsg.timestamp;
    const hasParentKey = !!approvedWsMsg.parent_public_key_jwk;
    log(`  → contact_public_key_jwk: ${hasKey ? '✓' : '✗ FEHLT'}`);
    log(`  → signature:              ${hasSig ? '✓' : '✗ FEHLT'}`);
    log(`  → timestamp:              ${hasTs  ? '✓' : '✗ FEHLT'}`);
    log(`  → parent_public_key_jwk:  ${hasParentKey ? '✓' : '✗ FEHLT'}`);
  } else {
    log(`  Kind-WS-Frames: ${childWs.map(f=>f.type).join(', ') || '(keine)'}`);
  }

  // Auswertung Kontakt
  const contactReceivedRequest = contactWs.some(f => f.type === 'contact_request');
  const contactContacts = await contactPage.evaluate(() =>
    JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]')
  );

  log(`\n  [KIND]    Kontakt bei Kind angekommen:       ${kontaktBeiKind ? '✓' : '✗'}`);
  log(`  [KIND]    guardian_approved gesetzt:          ${kontaktIstApproved ? '✓' : '✗'}`);
  log(`  [KIND]    storeLearnedIdentityKey gelaufen:   ${schluesselGelernt ? '✓' : '✗'}`);
  log(`  [KONTAKT] contact_request WS empfangen:       ${contactReceivedRequest ? '✓' : '✗'}`);
  log(`  [KONTAKT] Kontakte gespeichert: ${contactContacts.length}`);

  // Konsolen-Fehler beim Kind?
  const kindErrors = childConsole.filter(l => l.startsWith('[error]') || /verworfen|FAIL|297\]|454af/.test(l));
  if (kindErrors.length > 0) {
    log(`  Kind-Konsolen-Fehler:`);
    kindErrors.forEach(e => log(`    ${e}`));
  }

  await childPage.screenshot({ path: '/tmp/t478-1-kind.png' });
  await contactPage.screenshot({ path: '/tmp/t478-1-kontakt.png' });
  await guardCtx.close();
  await childCtx.close();
  await contactCtx.close();

  const test1KindOK = kontaktBeiKind && kontaktIstApproved;
  const test1RueckOK = contactReceivedRequest;

  // ══════ TEST 2: Reparatur-Pfad ══════
  log('\n══════ TEST 2: Reparatur-Pfad (Zurückziehen + Erneut freigeben) ══════');
  // Für Test 2: Kind bereits mit Kontakt vorbelegt (simuliert kaputten Zustand vor dem Fix)
  // → Freigabe läuft durch (alreadyKnown=true → saveContact+sendContactRequest übersprungen)
  // → Verwalter zieht zurück (revoke → Kind entfernt Kontakt aus contacts)
  // → Verwalter gibt erneut frei → alreadyKnown=false → sendContactRequest geht raus

  // Für Test 2 brauche ich eine /revoke API - prüfen ob sie existiert
  const revokeTest = await fetch(DEV_URL + 'child-settings/revoke-contact', {
    method: 'OPTIONS',
    headers: { 'Authorization': AUTH_HEADER },
  });
  log(`  /revoke-contact: ${revokeTest.status} ${revokeTest.statusText}`);
  // 404 = existiert nicht, alles andere = existiert

  // Vereinfachter Reparatur-Test:
  // 1. Verwalter-Browser frisch öffnen
  // 2. Kind MIT vorbelegt Kontakt starten (alreadyKnown=true)
  // 3. Freigabe triggern → alreadyKnown → kein sendContactRequest (erwartetes Verhalten)
  // 4. Manuell den Kontakt aus Kind-localStorage entfernen (simuliert revoke)
  // 5. Erneute Freigabe → !alreadyKnown → sendContactRequest geht raus (zu prüfender Fix)

  const guardKP2 = await genKeyPair();
  const childKP2 = await genKeyPair();
  const contact2KP = await genKeyPair();
  const guard2Id = await deriveDeviceId(guardKP2.publicKey);
  const child2Id = await deriveDeviceId(childKP2.publicKey);
  const contact2Id = await deriveDeviceId(contact2KP.publicKey);

  log(`  Neue IDs — Verwalter2: ${guard2Id.slice(0,8)}…, Kind2: ${child2Id.slice(0,8)}…`);

  const [r2G, r2C, r2Contact] = await Promise.all([
    registerOnServer(guard2Id, guardKP2, 'Tester-V2-478'),
    registerOnServer(child2Id, childKP2, 'Tester-K2-478'),
    registerOnServer(contact2Id, contact2KP, 'Tester-KZ2-478'),
  ]);
  log(`  Registrierung: ${r2G.status} ${r2C.status} ${r2Contact.status}`);
  const lnk2 = await linkChildToGuardian(child2Id, childKP2, guard2Id);
  log(`  Verknüpfung: HTTP ${lnk2.status}`);

  // Kaputten Zustand simulieren: Kind hat Kontakt bereits in aregoland_contacts
  const brokenContacts = [{
    deviceId: contact2Id, displayName: 'Tester-KZ2-478',
    publicKeyJwk: contact2KP.publicKeyJwk, addedAt: now,
  }];

  const [
    { ctx: guard2Ctx, page: guard2Page },
    { ctx: child2Ctx, page: child2Page, wsMessages: child2Ws },
    { ctx: contact2Ctx, page: contact2Page, wsMessages: contact2Ws },
  ] = await Promise.all([
    openGuardianBrowser(browser, guard2Id, guardKP2, child2Id, childKP2, contact2Id, contact2KP, now),
    openChildBrowser(browser, child2Id, childKP2, guard2Id, now, brokenContacts),
    openContactBrowser(browser, contact2Id, contact2KP, now),
  ]);

  await sleep(3000);

  // SCHRITT A: Freigabe mit alreadyKnown=true → kein sendContactRequest
  log('  Schritt A: Freigabe (Kind hat Kontakt schon → alreadyKnown) ...');
  const approveA = await guardianApproveContactViaBrowser(guard2Page, child2Id, contact2Id, contact2KP, guard2Id, guardKP2);
  log(`  approve HTTP ${approveA.status}`);
  await sleep(4000);

  const contactWsA = contact2Ws.some(f => f.type === 'contact_request');
  log(`  Rück-Anfrage bei alreadyKnown: ${contactWsA ? '✓ (unerwartet — Echo-Bremse sollte das verhindern)' : 'nein (erwartet — alreadyKnown greift)'}`);

  // SCHRITT B: Kontakt beim Kind manuell entfernen (simuliert revoke-contact)
  log('  Schritt B: Kontakt beim Kind entfernen (revoke-Simulation) ...');
  await child2Page.evaluate((cId) => {
    const contacts = JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]');
    const filtered = contacts.filter(c => c.deviceId !== cId);
    localStorage.setItem('aregoland_contacts', JSON.stringify(filtered));
    // guardian_approved auch leeren für sauberen Neustart
    localStorage.setItem('aregoland_guardian_approved', '{}');
    // Learned keys leeren
    localStorage.setItem('aregoland_learned_identity_keys', '{}');
    console.log('[TEST] Kontakt aus localStorage entfernt → alreadyKnown wird false');
  }, contact2Id);
  await sleep(500);

  // SCHRITT C: Erneute Freigabe → alreadyKnown=false → sendContactRequest SOLL laufen
  log('  Schritt C: Erneute Freigabe (frischer Zustand) ...');
  const approveC = await guardianApproveContactViaBrowser(guard2Page, child2Id, contact2Id, contact2KP, guard2Id, guardKP2);
  log(`  approve HTTP ${approveC.status}`);
  await sleep(8000);

  const contactWsC = contact2Ws.filter(f => f.type === 'contact_request');
  const kind2Contacts = await child2Page.evaluate(() =>
    JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]')
  );

  log(`  Kind2 hat Kontakt nach erneuter Freigabe: ${kind2Contacts.some(c => c.deviceId === contact2Id) ? '✓' : '✗'}`);
  log(`  Rück-Anfrage bei Kontakt2 nach Reparatur: ${contactWsC.length > 0 ? '✓ (' + contactWsC.length + ' mal)' : '✗'}`);

  await child2Page.screenshot({ path: '/tmp/t478-2-kind.png' });
  await contact2Page.screenshot({ path: '/tmp/t478-2-kontakt.png' });
  await guard2Ctx.close();
  await child2Ctx.close();
  await contact2Ctx.close();

  const test2ReparaturOK = contactWsC.length > 0;

  // Zusammenfassung
  log('\n══════ ERGEBNIS ══════');
  log(`TEST 1 — Frische Freigabe:`);
  log(`  Kontakt erscheint bei Kind + guardian_approved: ${test1KindOK ? '✓ PASS' : '✗ FAIL'}`);
  log(`  Rück-Anfrage kommt bei Kontakt an:             ${test1RueckOK ? '✓ PASS' : '✗ FAIL'}`);
  log(`TEST 2 — Reparatur-Pfad:`);
  log(`  Rück-Anfrage nach Entfernen+Erneut-Freigeben:  ${test2ReparaturOK ? '✓ PASS' : '✗ FAIL'}`);

  const allPass = test1KindOK && test1RueckOK && test2ReparaturOK;
  log(`\nGESAMT: ${allPass ? '✓ ALLE TESTS BESTANDEN' : '✗ MINDESTENS EIN TEST FEHLGESCHLAGEN'}`);
  log('Screenshots: /tmp/t478-*.png');

  await browser.close();
  process.exit(allPass ? 0 : 1);
}

main().catch(e => { console.error('FEHLER:', e.message, '\n', e.stack); process.exit(1); });
