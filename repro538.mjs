/**
 * Repro 538 — Anrufe gehen nicht zwischen Browsern.
 * Faithful: (1) Anruf SOFORT (kein 20s-Warten) → Toast + Konvergenz-Zeit messen.
 *           (2) Multi-Device-Fan-out: Kontakt hat eine geteilte Geräte-Liste mit
 *               EINEM Extra-Gerät (offline-Phantom) → orchestrator-Pfad.
 */
import { chromium } from '@playwright/test';
import { webcrypto } from 'crypto';

const DEV_URL = 'https://dev.aregoland.eu';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function genIdentity(name) {
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await webcrypto.subtle.exportKey('jwk', kp.publicKey);
  const priv = await webcrypto.subtle.exportKey('jwk', kp.privateKey);
  const raw = await webcrypto.subtle.exportKey('raw', kp.publicKey);
  const hash = new Uint8Array(await webcrypto.subtle.digest('SHA-256', raw));
  const deviceId = Array.from(hash.slice(0, 12)).map(b => b.toString(16).padStart(2, '0')).join('');
  return { deviceId, displayName: name, publicKeyJwk: pub, privateKeyJwk: priv, createdAt: new Date().toISOString() };
}

// Ein Phantom-Gerät (gültig selbst-zertifiziert: deviceId == fingerprint von pub)
async function genPhantomDevice(name) {
  const id = await genIdentity(name);
  return { deviceId: id.deviceId, publicKeyJwk: id.publicKeyJwk, isMain: false, updatedAt: new Date().toISOString() };
}

async function setupContext(browser, identity, peerIdentity, extraPeerDevices, tag) {
  const ctx = await browser.newContext({
    permissions: ['camera', 'microphone'], ignoreHTTPSErrors: true, httpCredentials: HTTP_CREDS,
  });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ identity, peer, now, extraPeerDevices }) => {
    const origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'aregoland_fsk') {
        try { const cur = JSON.parse(this.getItem('aregoland_fsk') || '{}'); const inc = JSON.parse(value);
          if (cur.verified && !inc.verified) return; } catch {}
      }
      return origSetItem.call(this, key, value);
    };
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...identity, keyType: 'jwk' }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: peer.deviceId, displayName: peer.displayName, publicKeyJwk: peer.publicKeyJwk, addedAt: now }]));
    // Multi-Device: geteilte Geräte-Liste des Kontakts (bekanntes Gerät + Extras)
    if (extraPeerDevices && extraPeerDevices.length) {
      const roster = {};
      roster[peer.deviceId] = {
        devices: [
          { deviceId: peer.deviceId, publicKeyJwk: peer.publicKeyJwk, isMain: true, updatedAt: now },
          ...extraPeerDevices,
        ], updatedAt: now };
      localStorage.setItem('aregoland_contact_device_rosters', JSON.stringify(roster));
    }
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 0, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + identity.deviceId }));
    localStorage.setItem('aregoland_active_profile_id', identity.deviceId);
    localStorage.setItem('aregoland_profiles', JSON.stringify([{ id: identity.deviceId, name: 'Persönlich', deviceId: identity.deviceId }]));
    localStorage.setItem('aregoland_unknown_policy_migrated_v1', now);
    localStorage.setItem('aregoland_menschen_migrated_v1', now);
    localStorage.setItem('aregoland_group_to_space_rollback_v1_done', now);
    localStorage.setItem('aregoland_is_child_backfill_done', '1');
    localStorage.setItem('aregoland_space_features_init_v1_done', '1');
    localStorage.setItem('aregoland_world_seeded_v1', '1');
  }, { identity, peer: { deviceId: peerIdentity.deviceId, displayName: peerIdentity.displayName, publicKeyJwk: peerIdentity.publicKeyJwk }, now, extraPeerDevices });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    const t = m.text();
    if (/\[P2P\]|\[CallManager\]|\[CallOrchestrator\]|Signal-Session|BLOCKED|fail-closed/.test(t))
      console.log(`  {${tag}} ${t}`.slice(0, 200));
  });
  return { ctx, page };
}

async function waitForDashboard(page, t = 20000) {
  try { await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { timeout: t }); return true; } catch { return false; }
}
async function openChatWith(page, name) {
  await page.click('[data-testid="dashboard-tile-menschen"]');
  await page.waitForSelector(`[aria-label="Chat mit ${name} öffnen"]`, { timeout: 10000 });
  await page.click(`[aria-label="Chat mit ${name} öffnen"]`);
  await page.waitForSelector('[aria-label="Sprachanruf starten"]', { timeout: 10000 });
}
async function grabToast(page) {
  return await page.evaluate(() => {
    const txt = document.body.innerText;
    const m = txt.match(/[^\n]*(nochmal|Verbindung|Leitung|offline|gesperrt|möglich)[^\n]*/i);
    return m ? m[0].trim().slice(0, 140) : null;
  });
}

async function run() {
  const multi = process.argv.includes('--multi');
  const [ALICE, BOB] = await Promise.all([genIdentity('Tester-Alice'), genIdentity('Tester-Bob')]);
  const extra = multi ? [await genPhantomDevice('Bob-Phantom')] : [];
  console.log(`\n=== Repro 538 ${multi ? '(MULTI-DEVICE Fan-out)' : '(Single-Device, SOFORT-Anruf)'} ===`);
  console.log(`Alice ${ALICE.deviceId}  Bob ${BOB.deviceId}  extraBobDevices=${extra.length}\n`);

  const browser = await chromium.launch({ headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--no-sandbox'] });
  try {
    const A = await setupContext(browser, ALICE, BOB, extra, 'A');
    const B = await setupContext(browser, BOB, ALICE, [], 'B');
    await Promise.all([A.page.goto(DEV_URL, { waitUntil: 'domcontentloaded' }), B.page.goto(DEV_URL, { waitUntil: 'domcontentloaded' })]);
    const [okA, okB] = await Promise.all([waitForDashboard(A.page), waitForDashboard(B.page)]);
    console.log(`App-Boot A:${okA} B:${okB}`);
    if (!okA || !okB) return;
    await Promise.all([openChatWith(A.page, 'Tester-Bob'), openChatWith(B.page, 'Tester-Alice')]);
    console.log('Chats offen. SOFORT (kein Warten) Anruf A→B...\n');

    const t0 = Date.now();
    await A.page.click('[aria-label="Sprachanruf starten"]');
    await sleep(1500);
    const toast = await grabToast(A.page);
    console.log(`\n>>> Sofort-Toast bei A nach Tap: ${toast ? JSON.stringify(toast) : 'KEINER'}`);

    // Erscheint ein eingehender Banner bei B? Wie lange dauert es?
    let bannerAt = null;
    for (let i = 0; i < 30; i++) {
      const n = await B.page.locator('[aria-label="Annehmen"], [aria-label="Videoanruf annehmen"]').count();
      if (n > 0) { bannerAt = Date.now() - t0; break; }
      await sleep(1000);
    }
    console.log(`>>> Eingehender Banner bei B: ${bannerAt !== null ? bannerAt + 'ms' : 'NIE (30s)'}`);

    if (bannerAt !== null) {
      await B.page.locator('[aria-label="Annehmen"], [aria-label="Videoanruf annehmen"]').first().click();
      let activeAt = null;
      for (let i = 0; i < 15; i++) {
        const txt = await A.page.evaluate(() => document.body.innerText);
        if (/\b\d{2}:\d{2}\b/.test(txt)) { activeAt = Date.now() - t0; break; }
        await sleep(1000);
      }
      console.log(`>>> Anruf AKTIV bei A (Timer): ${activeAt !== null ? activeAt + 'ms' : 'NIE (15s nach Annahme)'}`);
      await A.page.locator('[aria-label="Auflegen"]').click().catch(() => {});
    } else {
      // Anruf läuft evtl. noch — abbrechen + retry nach Konvergenz
      await A.page.locator('[aria-label="Abbrechen"], [aria-label="Auflegen"]').first().click().catch(() => {});
      console.log('\n--- Retry nach 18s Konvergenz-Warte ---');
      await sleep(18000);
      await A.page.click('[aria-label="Sprachanruf starten"]');
      await sleep(1500);
      console.log(`Retry-Toast: ${JSON.stringify(await grabToast(A.page))}`);
      let b2 = null;
      for (let i = 0; i < 15; i++) {
        if (await B.page.locator('[aria-label="Annehmen"]').count() > 0) { b2 = i; break; }
        await sleep(1000);
      }
      console.log(`Retry Banner bei B: ${b2 !== null ? 'JA nach ~' + b2 + 's' : 'NIE'}`);
      await A.page.locator('[aria-label="Abbrechen"], [aria-label="Auflegen"]').first().click().catch(() => {});
    }

    await A.ctx.close(); await B.ctx.close();
  } finally { await browser.close(); }
  console.log('\n=== fertig ===');
}
run().catch(e => { console.error('Fehler:', e.message); process.exit(1); });
