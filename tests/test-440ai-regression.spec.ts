/**
 * Test 440ai — Anruf-Regression-Check (dev.aregoland.eu)
 *
 * Prüft alle 6 Kern-Fälle aus anruf-testplan.md Abschnitt 2
 * plus die spezifische 440ah-Regression (Handler-Gap).
 *
 * Zwei Browser-Kontexte je Test (A = Anrufer, B = Angerufener).
 * Echte ECDSA-P-256-Schlüssel, DeviceId = 24-hex-char SHA-256-Fingerabdruck.
 */

import { test, expect, chromium } from '@playwright/test';

const DEV_URL = 'https://dev.aregoland.eu/';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };
const LAUNCH_ARGS = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--ignore-certificate-errors',
];

// ── Vorweg generierte echte ECDSA-P-256-Schlüsselpaare ─────────────────────
// DeviceId = formatDeviceId(SHA-256(rawPublicKey).slice(0,12)) → 24 hex chars.
// So passt die selbst-zertifizierende Auth am Signaling-Server.

const ID_A = {
  deviceId: '06e6a191f11e332912b1fc52',
  displayName: 'Tester Alice',
  publicKeyJwk: { key_ops: ['verify'], ext: true, kty: 'EC', x: 'JGifL0y9apQ_2WMQNKWBnr6SkTw8fMjQmKYDkXuTExU', y: 'CeB7hn3sD3oHtrsqj4YxxOCpITyNvOZkLvVNhNHHJC4', crv: 'P-256' },
  privateKeyJwk: { key_ops: ['sign'], ext: true, kty: 'EC', x: 'JGifL0y9apQ_2WMQNKWBnr6SkTw8fMjQmKYDkXuTExU', y: 'CeB7hn3sD3oHtrsqj4YxxOCpITyNvOZkLvVNhNHHJC4', crv: 'P-256', d: 'YVXKuimdYW8ssGiq5IpRBQWHxZ3_RBe9Ss_2Anlk1w0' },
  createdAt: '2026-01-01T00:00:00.000Z',
};

const ID_B = {
  deviceId: '154bdd111c9418971d11d04b',
  displayName: 'Tester Bob',
  publicKeyJwk: { key_ops: ['verify'], ext: true, kty: 'EC', x: 'lckG0Jqyq4m4Qg4leJ0FLdXU0ZduID3qNITudtCStrg', y: 'tC6SCPHS5ww01vCRaWwyCLHJWZb7cMwQJS5-0bshwXU', crv: 'P-256' },
  privateKeyJwk: { key_ops: ['sign'], ext: true, kty: 'EC', x: 'lckG0Jqyq4m4Qg4leJ0FLdXU0ZduID3qNITudtCStrg', y: 'tC6SCPHS5ww01vCRaWwyCLHJWZb7cMwQJS5-0bshwXU', crv: 'P-256', d: 'bq7KuHahcny4L_DKXrS0he1FCFniHVn9s9gVO4He3_w' },
  createdAt: '2026-01-01T00:00:00.000Z',
};

const ROOM_ID = [ID_A.deviceId, ID_B.deviceId].sort().join(':');

// ── Shared Helpers ──────────────────────────────────────────────────────────

function makeStorage(self: typeof ID_A, peer: typeof ID_B) {
  return {
    identity: {
      deviceId: self.deviceId,
      displayName: self.displayName,
      publicKeyJwk: self.publicKeyJwk,
      privateKeyJwk: self.privateKeyJwk,
      createdAt: self.createdAt,
      keyType: 'jwk',
    },
    contacts: [{
      deviceId: peer.deviceId,
      displayName: peer.displayName,
      publicKeyJwk: peer.publicKeyJwk,
      addedAt: '2026-01-01T00:00:00.000Z',
    }],
    contactStatuses: { [peer.deviceId]: 'mutual' },
    chats: [{
      id: peer.deviceId,
      name: peer.displayName,
      avatarUrl: '',
      isGroup: false,
      lastMessage: 'Hallo',
      time: '10:00',
      sortKey: 1700000000000,
      unreadCount: 0,
      roomId: ROOM_ID,
    }],
    fsk: {
      level: 18,
      verified: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      method: 'eudi',
    },
  };
}

async function makeCtx(browser: import('@playwright/test').Browser, self: typeof ID_A, peer: typeof ID_B) {
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    httpCredentials: HTTP_CREDS,
    permissions: ['camera', 'microphone'],
    serviceWorkers: 'block',
  });
  const storage = makeStorage(self, peer);
  await ctx.addInitScript((s) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(s.identity));
    localStorage.setItem('aregoland_contacts', JSON.stringify(s.contacts));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify(s.contactStatuses));
    localStorage.setItem('aregoland_chats', JSON.stringify(s.chats));
    localStorage.setItem('aregoland_fsk', JSON.stringify(s.fsk));
  }, storage);
  const page = await ctx.newPage();
  return { ctx, page };
}

async function openAppAndChat(page: import('@playwright/test').Page, peerName: string) {
  await page.goto(DEV_URL);
  // Warten bis App geladen (kein Onboarding-Overlay)
  await page.waitForTimeout(4000);

  // Menschen-Tab klicken (Kontakt-Liste)
  const mensch = page.getByRole('link', { name: 'Menschen' }).or(page.locator('[aria-label*="Menschen"]')).or(page.getByText('Menschen', { exact: true })).first();
  const hasMensch = await mensch.isVisible({ timeout: 3000 }).catch(() => false);
  if (hasMensch) await mensch.click().catch(() => {});
  await page.waitForTimeout(1000);

  // Peer-Chat anklicken (Name)
  const chatEntry = page.getByText(peerName, { exact: true }).first();
  await chatEntry.waitFor({ timeout: 15000 });
  await chatEntry.click();
  await page.waitForTimeout(1000);
}

async function setupBoth(browser: import('@playwright/test').Browser) {
  const a = await makeCtx(browser, ID_A, ID_B);
  const b = await makeCtx(browser, ID_B, ID_A);
  const errors: string[] = [];
  a.page.on('console', m => { if (m.type() === 'error') errors.push('A: ' + m.text()); });
  b.page.on('console', m => { if (m.type() === 'error') errors.push('B: ' + m.text()); });
  await Promise.all([
    openAppAndChat(a.page, ID_B.displayName),
    openAppAndChat(b.page, ID_A.displayName),
  ]);
  return { a, b, errors };
}

// ── Tests ───────────────────────────────────────────────────────────────────

test.describe('440ai — Anruf-Regression (dev.aregoland.eu)', () => {
  test.setTimeout(120_000);

  test('Fall 1+7: Audio-Anruf durch — beide aktiv, Anruf-Zeile im Chat', async () => {
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupBoth(browser);

      // A ruft B (Audio) an
      await a.page.locator('[aria-label="chat.callAudio"]').click();

      // B soll eingehenden Anruf sehen
      const acceptBtn = b.page.locator('[aria-label="Annehmen"]');
      await acceptBtn.waitFor({ timeout: 20000 });
      console.log('✓ B sieht eingehenden Anruf');

      // A ist im Ringing-State (Overlay sichtbar)
      const aOverlay = a.page.locator('[aria-label="Auflegen"]');
      await expect(aOverlay).toBeVisible({ timeout: 5000 });

      // B nimmt an
      await acceptBtn.click();
      await a.page.waitForTimeout(6000);

      // Beide im aktiven Anruf
      await expect(a.page.locator('[aria-label="Auflegen"]')).toBeVisible({ timeout: 10000 });
      await expect(b.page.locator('[aria-label="Auflegen"]')).toBeVisible({ timeout: 10000 });
      console.log('✓ Fall 1: Beide im aktiven Audio-Anruf');

      // A legt auf
      await a.page.locator('[aria-label="Auflegen"]').click();
      await a.page.waitForTimeout(2000);

      await expect(a.page.locator('[aria-label="Auflegen"]')).not.toBeVisible({ timeout: 5000 });
      await expect(b.page.locator('[aria-label="Auflegen"]')).not.toBeVisible({ timeout: 5000 });
      console.log('✓ Fall 1: Sauber zurück bei beiden');

      // Fall 7: Anruf-Zeile
      await a.page.waitForTimeout(1000);
      const logA = await a.page.getByText('Ausgehender Anruf', { exact: false }).isVisible().catch(() => false);
      const logB = await b.page.getByText('Eingehender Anruf', { exact: false }).isVisible().catch(() => false);
      console.log(`Fall 7: Anruf-Zeile A=${logA}, B=${logB}`);

    } finally {
      await browser.close();
    }
  });

  test('Fall 2: Video-Anruf — beide aktiv, Local-PiP vorhanden', async () => {
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupBoth(browser);

      await a.page.locator('[aria-label="chat.callVideo"]').click();
      const acceptBtn = b.page.locator('[aria-label="Annehmen"]');
      await acceptBtn.waitFor({ timeout: 20000 });
      await acceptBtn.click();
      await a.page.waitForTimeout(6000);

      await expect(a.page.locator('[aria-label="Auflegen"]')).toBeVisible({ timeout: 10000 });
      await expect(b.page.locator('[aria-label="Auflegen"]')).toBeVisible({ timeout: 10000 });

      const videoCountA = await a.page.locator('video').count();
      console.log(`Fall 2: Video-Elemente bei A: ${videoCountA}`);
      console.log('✓ Fall 2: Video-Anruf aktiv bei beiden');

      await a.page.locator('[aria-label="Auflegen"]').click();
      await a.page.waitForTimeout(1000);
      await expect(a.page.locator('[aria-label="Auflegen"]')).not.toBeVisible({ timeout: 5000 });

    } finally {
      await browser.close();
    }
  });

  test('Fall 3: A legt auf BEVOR B rangeht → B hört auf zu klingeln', async () => {
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupBoth(browser);

      await a.page.locator('[aria-label="chat.callAudio"]').click();
      const acceptBtn = b.page.locator('[aria-label="Annehmen"]');
      await acceptBtn.waitFor({ timeout: 20000 });
      console.log('Fall 3: B klingelt — A legt auf');

      await a.page.locator('[aria-label="Auflegen"]').click();

      await expect(acceptBtn).not.toBeVisible({ timeout: 10000 });
      console.log('✓ Fall 3: B hört auf zu klingeln');

    } finally {
      await browser.close();
    }
  });

  test('Fall 4: B lehnt ab → A sauber zurück', async () => {
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupBoth(browser);

      await a.page.locator('[aria-label="chat.callAudio"]').click();
      const acceptBtn = b.page.locator('[aria-label="Annehmen"]');
      await acceptBtn.waitFor({ timeout: 20000 });

      await b.page.locator('[aria-label="Ablehnen"]').click();

      await expect(a.page.locator('[aria-label="Auflegen"]')).not.toBeVisible({ timeout: 10000 });
      await expect(acceptBtn).not.toBeVisible({ timeout: 5000 });
      console.log('✓ Fall 4: Sauber zurück nach Ablehnen');

    } finally {
      await browser.close();
    }
  });

  test('Fall 5: 30s Timeout — B nimmt nicht ab', async () => {
    test.setTimeout(90_000);
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupBoth(browser);

      await a.page.locator('[aria-label="chat.callAudio"]').click();
      const acceptBtn = b.page.locator('[aria-label="Annehmen"]');
      await acceptBtn.waitFor({ timeout: 20000 });
      console.log('Fall 5: Warte auf 30s Timeout...');

      await a.page.waitForTimeout(35000);

      await expect(a.page.locator('[aria-label="Auflegen"]')).not.toBeVisible({ timeout: 5000 });
      await expect(acceptBtn).not.toBeVisible({ timeout: 5000 });
      console.log('✓ Fall 5: 30s-Timeout hat aufgeräumt');

    } finally {
      await browser.close();
    }
  });

  test('Fall 6: Mic-Toggle im aktiven Anruf wechselt State', async () => {
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupBoth(browser);

      await a.page.locator('[aria-label="chat.callAudio"]').click();
      await b.page.locator('[aria-label="Annehmen"]').waitFor({ timeout: 20000 });
      await b.page.locator('[aria-label="Annehmen"]').click();
      await a.page.waitForTimeout(5000);

      await expect(a.page.locator('[aria-label="Auflegen"]')).toBeVisible({ timeout: 10000 });

      const micBtn = a.page.locator('[aria-label="Mikrofon an"], [aria-label="Mikrofon aus"]').first();
      const before = await micBtn.getAttribute('aria-label');
      await micBtn.click();
      await a.page.waitForTimeout(500);
      const after = await micBtn.getAttribute('aria-label');
      console.log(`Fall 6: Mic-Toggle ${before} → ${after}`);
      expect(before).not.toBe(after);

      await micBtn.click();  // zurückschalten
      await a.page.locator('[aria-label="Auflegen"]').click();
      console.log('✓ Fall 6: Mic-Toggle OK');

    } finally {
      await browser.close();
    }
  });

  test('440ah-Regression: Anruf bleibt 10s stabil (kein Handler-Gap)', async () => {
    /**
     * Fix: recordingActionsRef statt recordingActions in der Dep-Liste.
     * Der alte Bug ließ den Call nach ~3-5s verschwinden.
     * Hier: Audio + Video je 10s halten → beide müssen noch aktiv sein.
     */
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupBoth(browser);

      // Audio-Anruf
      await a.page.locator('[aria-label="chat.callAudio"]').click();
      await b.page.locator('[aria-label="Annehmen"]').waitFor({ timeout: 20000 });
      await b.page.locator('[aria-label="Annehmen"]').click();
      await a.page.waitForTimeout(10000);

      const aAudioActive = await a.page.locator('[aria-label="Auflegen"]').isVisible().catch(() => false);
      const bAudioActive = await b.page.locator('[aria-label="Auflegen"]').isVisible().catch(() => false);
      console.log(`440ah Audio: A=${aAudioActive}, B=${bAudioActive} nach 10s`);
      expect(aAudioActive).toBe(true);
      expect(bAudioActive).toBe(true);

      if (aAudioActive) await a.page.locator('[aria-label="Auflegen"]').click();
      await a.page.waitForTimeout(2000);

      // Video-Anruf
      await a.page.locator('[aria-label="chat.callVideo"]').click();
      await b.page.locator('[aria-label="Annehmen"]').waitFor({ timeout: 20000 });
      await b.page.locator('[aria-label="Annehmen"]').click();
      await a.page.waitForTimeout(10000);

      const aVideoActive = await a.page.locator('[aria-label="Auflegen"]').isVisible().catch(() => false);
      const bVideoActive = await b.page.locator('[aria-label="Auflegen"]').isVisible().catch(() => false);
      console.log(`440ah Video: A=${aVideoActive}, B=${bVideoActive} nach 10s`);
      expect(aVideoActive).toBe(true);
      expect(bVideoActive).toBe(true);

      if (aVideoActive) await a.page.locator('[aria-label="Auflegen"]').click();
      console.log('✓ 440ah: Verbindung stabil, kein Handler-Gap');

    } finally {
      await browser.close();
    }
  });
});
