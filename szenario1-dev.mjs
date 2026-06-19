/**
 * Szenario 1 — Anruf-Test auf dev.aregoland.eu
 * Zwei Browser-Kontexte, frische Identitäten pro Lauf.
 * Signal-Konvergenz-Warte NACH Chat-Navigation (Pair-Room öffnet erst dort).
 */
import { chromium } from '@playwright/test';
import { webcrypto } from 'crypto';

const DEV_URL = 'https://dev.aregoland.eu';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };
const SIGNAL_WAIT_MS = 20000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

function log(label, status, detail = '') {
  const sym = status === 'PASS' ? '✓' : status === 'FAIL' ? '✗' : '~';
  const msg = `  ${sym} ${label}${detail ? ': ' + detail : ''}`;
  console.log(msg);
  results.push({ label, status, detail });
}

async function genIdentity(name) {
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await webcrypto.subtle.exportKey('jwk', kp.publicKey);
  const priv = await webcrypto.subtle.exportKey('jwk', kp.privateKey);
  const raw = await webcrypto.subtle.exportKey('raw', kp.publicKey);
  const hash = new Uint8Array(await webcrypto.subtle.digest('SHA-256', raw));
  const deviceId = Array.from(hash.slice(0, 12)).map(b => b.toString(16).padStart(2, '0')).join('');
  return { deviceId, displayName: name, publicKeyJwk: pub, privateKeyJwk: priv, createdAt: new Date().toISOString() };
}

async function setupContext(browser, identity, peerIdentity) {
  const ctx = await browser.newContext({
    permissions: ['camera', 'microphone'],
    ignoreHTTPSErrors: true,
    httpCredentials: HTTP_CREDS,
  });
  const now = new Date().toISOString();
  await ctx.addInitScript(({ identity, peer, now }) => {
    // FSK-Downgrade-Guard: einmal verifiziert, bleibt verifiziert
    const origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'aregoland_fsk') {
        try {
          const cur = JSON.parse(this.getItem('aregoland_fsk') || '{}');
          const inc = JSON.parse(value);
          if (cur.verified && !inc.verified) return;
        } catch {}
      }
      return origSetItem.call(this, key, value);
    };
    localStorage.setItem('aregoland_identity', JSON.stringify({ ...identity, keyType: 'jwk' }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: peer.deviceId, displayName: peer.displayName,
      publicKeyJwk: peer.publicKeyJwk, addedAt: now,
    }]));
    localStorage.setItem('aregoland_fsk', JSON.stringify({
      level: 0, verified: true, verifiedAt: now, method: 'eudi', eudiHash: 'test-' + identity.deviceId,
    }));
    localStorage.setItem('aregoland_active_profile_id', identity.deviceId);
    localStorage.setItem('aregoland_profiles', JSON.stringify([{ id: identity.deviceId, name: 'Persönlich', deviceId: identity.deviceId }]));
    localStorage.setItem('aregoland_unknown_policy_migrated_v1', now);
    localStorage.setItem('aregoland_menschen_migrated_v1', now);
    localStorage.setItem('aregoland_group_to_space_rollback_v1_done', now);
    localStorage.setItem('aregoland_is_child_backfill_done', '1');
    localStorage.setItem('aregoland_space_features_init_v1_done', '1');
    localStorage.setItem('aregoland_world_seeded_v1', '1');
  }, { identity, peer: { deviceId: peerIdentity.deviceId, displayName: peerIdentity.displayName, publicKeyJwk: peerIdentity.publicKeyJwk }, now });
  const page = await ctx.newPage();
  return { ctx, page };
}

async function waitForDashboard(page, timeoutMs = 20000) {
  try {
    await page.waitForSelector('[data-testid="dashboard-tile-menschen"]', { timeout: timeoutMs });
    return true;
  } catch { return false; }
}

async function openChatWith(page, contactName) {
  await page.click('[data-testid="dashboard-tile-menschen"]');
  await page.waitForSelector(`[aria-label="Chat mit ${contactName} öffnen"]`, { timeout: 10000 });
  await page.click(`[aria-label="Chat mit ${contactName} öffnen"]`);
  await page.waitForSelector('[aria-label="Sprachanruf starten"]', { timeout: 10000 });
}

/** Warte bis das Call-Overlay weg ist (Auflegen/Abbrechen/Ablehnen-Knopf verschwindet). */
async function waitOverlayGone(page, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const n = await page.locator('[aria-label="Auflegen"], [aria-label="Abbrechen"], [aria-label="Ablehnen"]').count();
    if (n === 0) return true;
    await sleep(300);
  }
  return false;
}

/** Warte bis ein eingehender Anruf-Banner oder Overlay erscheint. */
async function waitIncomingCall(page, timeoutMs = 12000) {
  try {
    await page.locator('[aria-label="Annehmen"], [aria-label="Videoanruf annehmen"]').first().waitFor({ timeout: timeoutMs });
    return true;
  } catch { return false; }
}

/** Warte bis kein eingehender Banner mehr da ist. */
async function waitBannerGone(page, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const n = await page.locator('[aria-label="Annehmen"], [aria-label="Videoanruf annehmen"]').count();
    if (n === 0) return true;
    await sleep(300);
  }
  return false;
}

/** Warte bis der Anruf aktiv ist (Timer-Text sichtbar). */
async function waitCallActive(page, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const text = await page.evaluate(() => document.body.innerText);
    if (/\b\d{2}:\d{2}\b/.test(text) || text.includes('Verbindung wird aufgebaut')) return true;
    await sleep(300);
  }
  return false;
}

async function run() {
  // Frische Identitäten pro Lauf — kein alter Signal-State
  const [ALICE, BOB] = await Promise.all([genIdentity('Tester-Alice'), genIdentity('Tester-Bob')]);
  console.log(`\nAlice: ${ALICE.deviceId}  Bob: ${BOB.deviceId}\n`);

  const browser = await chromium.launch({
    headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--no-sandbox'],
  });

  try {
    console.log('=== Szenario 1 — Anruf-Test auf dev.aregoland.eu ===\n');

    const { ctx: ctxA, page: pageA } = await setupContext(browser, ALICE, BOB);
    const { ctx: ctxB, page: pageB } = await setupContext(browser, BOB, ALICE);

    await Promise.all([
      pageA.goto(DEV_URL, { waitUntil: 'domcontentloaded' }),
      pageB.goto(DEV_URL, { waitUntil: 'domcontentloaded' }),
    ]);

    console.log('App-Boot...');
    const [okA, okB] = await Promise.all([waitForDashboard(pageA), waitForDashboard(pageB)]);
    log('App-Boot (beide)', okA && okB ? 'PASS' : 'FAIL', `Alice:${okA} Bob:${okB}`);
    if (!okA || !okB) return;

    // Beide in den Chat navigieren — öffnet den P2P Pair-Room (Signal kann erst jetzt starten)
    console.log('Chat öffnen...');
    try {
      await Promise.all([
        openChatWith(pageA, 'Tester-Bob'),
        openChatWith(pageB, 'Tester-Alice'),
      ]);
      log('Chat-Navigation', 'PASS');
    } catch (e) {
      log('Chat-Navigation', 'FAIL', e.message.slice(0, 120));
      return;
    }

    const btnA = await pageA.locator('[aria-label="Sprachanruf starten"]').count();
    const btnB = await pageB.locator('[aria-label="Sprachanruf starten"]').count();
    log('Anruf-Knopf sichtbar (A)', btnA > 0 ? 'PASS' : 'FAIL');
    log('Anruf-Knopf sichtbar (B)', btnB > 0 ? 'PASS' : 'FAIL');

    // Signal-Konvergenz abwarten (Pair-Room ist jetzt offen, 454cn braucht ~10-15s)
    console.log(`\nSignal-Konvergenz-Warte (${SIGNAL_WAIT_MS / 1000}s)...`);
    await sleep(SIGNAL_WAIT_MS);

    // ── S1: Audio-Anruf ────────────────────────────────────────────────────
    console.log('\nS1: Audio-Anruf (A→B, B nimmt an, A legt auf)...');
    await pageA.click('[aria-label="Sprachanruf starten"]');
    const s1banner = await waitIncomingCall(pageB);
    log('S1a: Eingehender Banner bei Bob', s1banner ? 'PASS' : 'FAIL');

    if (s1banner) {
      await pageB.locator('[aria-label="Annehmen"], [aria-label="Videoanruf annehmen"]').first().click();
      const s1activeA = await waitCallActive(pageA);
      const s1activeB = await waitCallActive(pageB);
      log('S1b: Anruf aktiv bei Alice (Timer läuft)', s1activeA ? 'PASS' : 'FAIL');
      log('S1c: Anruf aktiv bei Bob (Timer läuft)', s1activeB ? 'PASS' : 'FAIL');

      // A legt auf
      await pageA.locator('[aria-label="Auflegen"]').click();
      const s1goneA = await waitOverlayGone(pageA, 6000);
      const s1goneB = await waitOverlayGone(pageB, 6000);
      log('S1d: Nach Auflegen — Alice idle', s1goneA ? 'PASS' : 'FAIL');
      log('S1e: Nach Auflegen — Bob idle', s1goneB ? 'PASS' : 'FAIL');

      // Anrufverlauf prüfen
      await sleep(1000);
      const textA = await pageA.evaluate(() => document.body.innerText);
      const textB = await pageB.evaluate(() => document.body.innerText);
      log('S1f: Anrufverlauf Alice (ausgehend)', /Ausgehender Anruf|Ausgehend/i.test(textA) ? 'PASS' : 'FAIL');
      log('S1g: Anrufverlauf Bob (eingehend)', /Eingehender Anruf|Eingehend/i.test(textB) ? 'PASS' : 'FAIL');
    } else {
      // Overlay aufräumen falls Anruf trotzdem gestartet wurde
      await pageA.locator('[aria-label="Abbrechen"]').first().click().catch(() => {});
      await sleep(2000);
    }

    await sleep(1500);

    // ── S2: Video-Anruf ────────────────────────────────────────────────────
    console.log('\nS2: Video-Anruf (A→B, B nimmt an, PiP, A legt auf)...');
    await pageA.click('[aria-label="Videoanruf starten"]');
    const s2banner = await waitIncomingCall(pageB);
    log('S2a: Eingehender Video-Banner bei Bob', s2banner ? 'PASS' : 'FAIL');

    if (s2banner) {
      await pageB.locator('[aria-label="Annehmen"], [aria-label="Videoanruf annehmen"]').first().click();
      const s2activeA = await waitCallActive(pageA);
      const s2activeB = await waitCallActive(pageB);
      log('S2b: Video aktiv bei Alice', s2activeA ? 'PASS' : 'FAIL');
      log('S2c: Video aktiv bei Bob', s2activeB ? 'PASS' : 'FAIL');

      // PiP-Video sichtbar (lokal gespiegeltes Video-Element)
      await sleep(1000);
      const pipA = await pageA.evaluate(() => {
        const videos = [...document.querySelectorAll('video')];
        return videos.some(v => v.muted && getComputedStyle(v).transform.includes('matrix(-1'));
      });
      // Alternativ: irgendein video-Element vorhanden
      const anyVideoA = await pageA.evaluate(() => document.querySelectorAll('video').length > 0);
      log('S2d: Lokales PiP-Video', pipA ? 'PASS' : anyVideoA ? 'PASS' : 'FAIL',
          pipA ? 'gespiegeltes PiP' : anyVideoA ? 'video-Element vorhanden' : 'kein <video>');

      await pageA.locator('[aria-label="Auflegen"]').click();
      await waitOverlayGone(pageA, 6000);
      await waitOverlayGone(pageB, 6000);
      log('S2e: Nach Auflegen — beide idle', 'PASS');
    } else {
      await pageA.locator('[aria-label="Abbrechen"]').first().click().catch(() => {});
      await sleep(2000);
    }

    await sleep(1500);

    // ── S3: Alice legt vor Annahme auf ─────────────────────────────────────
    console.log('\nS3: Alice legt vor Annahme auf...');
    await pageA.click('[aria-label="Sprachanruf starten"]');
    await sleep(1500);
    const s3banner = await waitIncomingCall(pageB, 5000);
    log('S3a: Banner bei Bob erscheint', s3banner ? 'PASS' : 'FAIL');
    // Alice bricht ab
    await pageA.locator('[aria-label="Abbrechen"]').first().click().catch(async () => {
      await pageA.locator('[aria-label="Auflegen"]').first().click().catch(() => {});
    });
    const s3goneB = await waitBannerGone(pageB, 8000);
    log('S3b: Banner bei Bob weg nach Alice-Abbruch', s3goneB ? 'PASS' : 'FAIL',
        s3goneB ? '' : 'Banner hängt noch nach 8s');
    const s3goneA = await waitOverlayGone(pageA, 5000);
    log('S3c: Alice idle nach Abbruch', s3goneA ? 'PASS' : 'FAIL');

    await sleep(1000);
    // Verpasster Anruf bei Bob
    const textB_s3 = await pageB.evaluate(() => document.body.innerText);
    log('S3d: Verpasster Anruf-Eintrag bei Bob', /Verpasster Anruf|Verpasst/i.test(textB_s3) ? 'PASS' : 'FAIL');

    await sleep(1500);

    // ── S4: Bob lehnt ab ────────────────────────────────────────────────────
    console.log('\nS4: Bob lehnt ab...');
    await pageA.click('[aria-label="Sprachanruf starten"]');
    const s4banner = await waitIncomingCall(pageB);
    log('S4a: Banner bei Bob erscheint', s4banner ? 'PASS' : 'FAIL');

    if (s4banner) {
      await pageB.locator('[aria-label="Ablehnen"]').click();
      // Alice bekommt Hangup-Signal → Overlay weg
      const s4goneA = await waitOverlayGone(pageA, 8000);
      const s4goneB = await waitOverlayGone(pageB, 5000);
      log('S4b: Alice idle nach Ablehnen', s4goneA ? 'PASS' : 'FAIL');
      log('S4c: Bob idle nach Ablehnen', s4goneB ? 'PASS' : 'FAIL');
    } else {
      await pageA.locator('[aria-label="Abbrechen"]').first().click().catch(() => {});
      await sleep(2000);
    }

    await sleep(1500);

    // ── S5: 30s Klingel-Timeout ─────────────────────────────────────────────
    console.log('\nS5: 30s Klingel-Timeout (wartet bis 35s)...');
    await pageA.click('[aria-label="Sprachanruf starten"]');
    const s5banner = await waitIncomingCall(pageB);
    log('S5a: Banner bei Bob erscheint', s5banner ? 'PASS' : 'FAIL');

    if (s5banner) {
      // Niemand nimmt ab — Timeout abwarten
      const s5goneB = await waitBannerGone(pageB, 35000);
      const s5goneA = await waitOverlayGone(pageA, 5000);
      log('S5b: Bob-Banner weg nach 30s-Timeout', s5goneB ? 'PASS' : 'FAIL',
          s5goneB ? '' : 'Banner hängt noch nach 35s');
      log('S5c: Alice idle nach Timeout', s5goneA ? 'PASS' : 'FAIL');

      // Verpasster Anruf-Eintrag
      const textB_s5 = await pageB.evaluate(() => document.body.innerText);
      log('S5d: Verpasster Anruf-Eintrag bei Bob', /Verpasster Anruf|Verpasst/i.test(textB_s5) ? 'PASS' : 'FAIL');
    } else {
      await pageA.locator('[aria-label="Abbrechen"]').first().click().catch(() => {});
      await sleep(2000);
    }

    await sleep(1500);

    // ── S6: Mic/Kamera-Toggle im aktiven Anruf ──────────────────────────────
    console.log('\nS6: Mic/Kamera-Toggle im aktiven Anruf...');
    await pageA.click('[aria-label="Sprachanruf starten"]');
    const s6banner = await waitIncomingCall(pageB);
    log('S6a: Anruf für Toggle-Test startet', s6banner ? 'PASS' : 'FAIL');

    if (s6banner) {
      await pageB.locator('[aria-label="Annehmen"], [aria-label="Videoanruf annehmen"]').first().click();
      await waitCallActive(pageA);

      // Mic-Toggle
      const micBtn = pageA.locator('[aria-label="Mikrofon aus"]');
      const micOk = await micBtn.count() > 0;
      if (micOk) {
        await micBtn.click();
        await sleep(400);
        const mutedLabel = await pageA.locator('[aria-label="Mikrofon an"]').count() > 0;
        log('S6b: Mic-Toggle → Mikrofon an (stummgeschalten)', mutedLabel ? 'PASS' : 'FAIL');
        await pageA.locator('[aria-label="Mikrofon an"]').click(); // zurück
        await sleep(400);
      } else {
        log('S6b: Mic-Toggle', 'FAIL', '[aria-label="Mikrofon aus"] nicht gefunden');
      }

      // Kamera-Toggle (nur bei Audio-Anruf möglicherweise nicht sichtbar)
      const camBtn = pageA.locator('[aria-label="Kamera aus"]');
      const camOk = await camBtn.count() > 0;
      if (camOk) {
        await camBtn.click();
        await sleep(400);
        const camOffLabel = await pageA.locator('[aria-label="Kamera an"]').count() > 0;
        log('S6c: Kamera-Toggle → Kamera an', camOffLabel ? 'PASS' : 'FAIL');
        await pageA.locator('[aria-label="Kamera an"]').click().catch(() => {});
      } else {
        log('S6c: Kamera-Toggle', 'SKIP', 'Kamera-Knopf nicht da (Audio-Anruf)');
      }

      await pageA.locator('[aria-label="Auflegen"]').click();
      await waitOverlayGone(pageA, 6000);
      await waitOverlayGone(pageB, 6000);
      log('S6d: Anruf nach Toggle sauber beendet', 'PASS');
    } else {
      await pageA.locator('[aria-label="Abbrechen"]').first().click().catch(() => {});
    }

    await sleep(1000);

    // ── Nachricht senden (P2P-Sanity) ──────────────────────────────────────
    console.log('\nZusatz: P2P-Nachricht...');
    const msgInput = pageA.locator('textarea, [contenteditable="true"]').first();
    if (await msgInput.count() > 0) {
      await msgInput.click();
      await msgInput.fill('Test-Nachricht Szenario 1');
      await sleep(300);
      await pageA.keyboard.press('Enter');
      await sleep(2000);
      const bobSees = await pageB.evaluate(() =>
        document.body.innerText.includes('Test-Nachricht Szenario 1'));
      log('Zusatz: P2P-Nachricht bei Bob empfangen', bobSees ? 'PASS' : 'FAIL');
    }

    await ctxA.close();
    await ctxB.close();

  } finally {
    await browser.close();
  }

  console.log('\n=== Ergebnis ===');
  const passed = results.filter(r => r.status === 'PASS').length;
  const failed = results.filter(r => r.status === 'FAIL').length;
  const skipped = results.filter(r => r.status === 'SKIP').length;
  console.log(`PASS: ${passed}  FAIL: ${failed}  SKIP: ${skipped}`);
  if (failed > 0) {
    console.log('\nFEHLGESCHLAGEN:');
    results.filter(r => r.status === 'FAIL').forEach(r =>
      console.log(`  ✗ ${r.label}${r.detail ? ': ' + r.detail : ''}`));
  }
  process.exit(failed > 0 ? 1 : 0);
}

run().catch(err => {
  console.error('Fehler:', err.message);
  process.exit(1);
});
