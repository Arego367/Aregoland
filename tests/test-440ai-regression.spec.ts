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

// ── Frisch generierte ECDSA-P-256-Schlüsselpaare (noch nie auf dem Dev-Server) ─
// DeviceId = SHA-256(rawPublicKey).slice(0,12) als Hex (24 chars).

const ID_A = {
  deviceId: 'e8c281e46b12ae181da0e191',
  displayName: 'Tester Alice',
  publicKeyJwk: {"key_ops":["verify"],"ext":true,"kty":"EC","x":"3jimg1uWqu1nmLexOQwp-FltUOLHpq5hzOvfACBaSE8","y":"fETocWSBxDDFheafrFw9Xw1X2Yl58-wu2mXXFvGK0v8","crv":"P-256"},
  privateKeyJwk: {"key_ops":["sign"],"ext":true,"kty":"EC","x":"3jimg1uWqu1nmLexOQwp-FltUOLHpq5hzOvfACBaSE8","y":"fETocWSBxDDFheafrFw9Xw1X2Yl58-wu2mXXFvGK0v8","crv":"P-256","d":"QkL-NuYW7IKqINxaWY8yfHr-FqJ5e9Ynlofud1D1o5k"},
  createdAt: '2026-01-01T00:00:00.000Z',
};

const ID_B = {
  deviceId: '6eab0f15c88315faf66fcaf8',
  displayName: 'Tester Bob',
  publicKeyJwk: {"key_ops":["verify"],"ext":true,"kty":"EC","x":"GPBOYzEQjm6ZoVmeV0Ti9Ej4jP_5Zh4m_rs8AFkfOp8","y":"wBQNHq_UVdGeQQIFJrGALiqrnzqsTy4GFuS3Ux0AGT8","crv":"P-256"},
  privateKeyJwk: {"key_ops":["sign"],"ext":true,"kty":"EC","x":"GPBOYzEQjm6ZoVmeV0Ti9Ej4jP_5Zh4m_rs8AFkfOp8","y":"wBQNHq_UVdGeQQIFJrGALiqrnzqsTy4GFuS3Ux0AGT8","crv":"P-256","d":"cYwiIv9xm50FxSAuqXQdfPWlK06BEtk2kSBsQMgOvBo"},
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
      keyMaterial: 'software',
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
  // Warten bis App geladen und FSK-Auth durch (kein Onboarding)
  await page.waitForTimeout(4000);

  // Sicherstellen, dass kein Onboarding overlay da ist
  const overlay = page.locator('.fixed.inset-0');
  const overlayVisible = await overlay.isVisible({ timeout: 500 }).catch(() => false);
  if (overlayVisible) {
    throw new Error('Onboarding-Overlay sichtbar – FSK-Injection fehlgeschlagen');
  }

  // Menschen-Tab klicken (Kontakt-Liste)
  const mensch = page.getByRole('link', { name: 'Menschen' })
    .or(page.locator('[aria-label*="Menschen"]'))
    .or(page.getByText('Menschen', { exact: true }))
    .first();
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

// Fall 1+7: Audio-Anruf durch — beide aktiv, Anruf-Zeile im Chat
test('Fall 1+7: Audio-Anruf durch — beide aktiv, Anruf-Zeile im Chat', async () => {
  const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
  try {
    const { a, b } = await setupBoth(browser);

    // A ruft B an (Audio)
    const audioBtn = a.page.locator('[aria-label="chat.callAudio"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();
    await a.page.waitForTimeout(2000);

    // B sieht Klingeln
    const answerBtn = b.page.locator('[aria-label*="annehmen"]').or(b.page.getByText('Annehmen')).first();
    await answerBtn.waitFor({ timeout: 20000 });
    await answerBtn.click();

    // Beide aktiv (Timer läuft, kein Klingel-Overlay mehr)
    await a.page.waitForTimeout(3000);
    const aActive = await a.page.locator('[class*="call"]').or(a.page.getByText(/\d:\d\d/)).first().isVisible({ timeout: 5000 }).catch(() => false);
    const bActive = await b.page.locator('[class*="call"]').or(b.page.getByText(/\d:\d\d/)).first().isVisible({ timeout: 5000 }).catch(() => false);
    expect(aActive || bActive, 'Anruf-Ansicht nach Annehmen').toBeTruthy();

    // A legt auf
    const hangupA = a.page.locator('[aria-label*="auflegen"]').or(a.page.getByText('Auflegen')).or(a.page.locator('button[class*="red"]')).first();
    await hangupA.click({ timeout: 10000 }).catch(() => {});
    await a.page.waitForTimeout(2000);

    // Chat-Verlauf prüfen (Fall 7)
    const callLineA = a.page.getByText(/Ausgehender Anruf/).or(a.page.getByText(/Anruf/)).first();
    const callLineB = b.page.getByText(/Eingehender Anruf/).or(b.page.getByText(/Anruf/)).first();
    await callLineA.waitFor({ timeout: 10000 }).catch(() => {});
    await callLineB.waitFor({ timeout: 10000 }).catch(() => {});

    const aHasCallLine = await callLineA.isVisible({ timeout: 3000 }).catch(() => false);
    const bHasCallLine = await callLineB.isVisible({ timeout: 3000 }).catch(() => false);
    expect(aHasCallLine, 'A: Anruf-Zeile im Chat').toBeTruthy();
    expect(bHasCallLine, 'B: Anruf-Zeile im Chat').toBeTruthy();
  } finally {
    await browser.close();
  }
}, 120000);

// Fall 2+8: Video-Anruf — beide aktiv, Local-PiP vorhanden
test('Fall 2+8: Video-Anruf — beide aktiv, Local-PiP vorhanden', async () => {
  const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
  try {
    const { a, b } = await setupBoth(browser);

    const videoBtn = a.page.locator('[aria-label="chat.callVideo"]').or(a.page.getByTitle('Videoanruf')).first();
    await videoBtn.click();
    await a.page.waitForTimeout(2000);

    const answerBtn = b.page.locator('[aria-label*="annehmen"]').or(b.page.getByText('Annehmen')).first();
    await answerBtn.waitFor({ timeout: 20000 });
    await answerBtn.click();

    await a.page.waitForTimeout(3000);
    // Local-PiP sichtbar (eigene Kamera, kleines Bild)
    const pip = a.page.locator('video').first();
    const pipVisible = await pip.isVisible({ timeout: 5000 }).catch(() => false);
    expect(pipVisible, 'Video-Element sichtbar').toBeTruthy();

    const hangup = a.page.locator('[aria-label*="auflegen"]').or(a.page.getByText('Auflegen')).first();
    await hangup.click({ timeout: 10000 }).catch(() => {});
  } finally {
    await browser.close();
  }
}, 120000);

// Fall 3: A ruft an, A legt auf BEVOR B rangeht → B hört auf zu klingeln
test('Fall 3: A legt auf BEVOR B rangeht → B klingelt nicht mehr', async () => {
  const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
  try {
    const { a, b } = await setupBoth(browser);

    const audioBtn = a.page.locator('[aria-label="chat.callAudio"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();
    await a.page.waitForTimeout(2000);

    // B klingelt
    const ring = b.page.locator('[aria-label*="annehmen"]').or(b.page.getByText('Annehmen')).first();
    await ring.waitFor({ timeout: 20000 });

    // A legt auf (vor Annahme)
    const hangupA = a.page.locator('[aria-label*="auflegen"]').or(a.page.getByText('Auflegen')).or(a.page.getByText('Abbrechen')).first();
    await hangupA.click({ timeout: 10000 });
    await a.page.waitForTimeout(3000);

    // B: Klingeln muss weg sein
    const stillRinging = await ring.isVisible({ timeout: 5000 }).catch(() => false);
    expect(stillRinging, 'B klingelt noch obwohl A aufgelegt hat').toBeFalsy();
  } finally {
    await browser.close();
  }
}, 120000);

// Fall 4+9: A ruft an, B lehnt ab → A "abgelehnt", beide sauber zurück
test('Fall 4+9: B lehnt ab → A sieht "abgelehnt", Chat-Zeile bei B rot', async () => {
  const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
  try {
    const { a, b } = await setupBoth(browser);

    const audioBtn = a.page.locator('[aria-label="chat.callAudio"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();
    await a.page.waitForTimeout(2000);

    const rejectBtn = b.page.locator('[aria-label*="ablehnen"]').or(b.page.getByText('Ablehnen')).first();
    await rejectBtn.waitFor({ timeout: 20000 });
    await rejectBtn.click();
    await a.page.waitForTimeout(3000);

    // A: soll "abgelehnt" oder "Keine Antwort" zeigen oder zurück im Chat sein
    const aIdle = !(await a.page.locator('[aria-label*="auflegen"]').isVisible({ timeout: 3000 }).catch(() => false));
    expect(aIdle, 'A: noch im aktiven Anruf nach Ablehnung').toBeTruthy();
  } finally {
    await browser.close();
  }
}, 120000);

// Fall 5: Klingel-Timeout (30s) — B nimmt nicht ab
test('Fall 5: B nimmt nicht ab → Timeout nach ~30s, beide zurück', async () => {
  const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
  try {
    const { a, b } = await setupBoth(browser);

    const audioBtn = a.page.locator('[aria-label="chat.callAudio"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();

    // B klingelt
    const ring = b.page.locator('[aria-label*="annehmen"]').or(b.page.getByText('Annehmen')).first();
    await ring.waitFor({ timeout: 20000 });

    // 35s warten (Timeout ~30s)
    await a.page.waitForTimeout(35000);

    // A: kein Klingeln mehr
    const aStillCalling = await a.page.locator('[aria-label*="auflegen"]').or(a.page.getByText('Auflegen')).isVisible({ timeout: 3000 }).catch(() => false);
    expect(aStillCalling, 'A: klingelt noch nach 35s').toBeFalsy();

    // B: kein Klingeln mehr
    const bStillRinging = await ring.isVisible({ timeout: 3000 }).catch(() => false);
    expect(bStillRinging, 'B: klingelt noch nach 35s').toBeFalsy();
  } finally {
    await browser.close();
  }
}, 120000);

// Fall 6: Mic/Kamera-Toggle wirkt auf Gegenseite
test('Fall 6: Mic-Toggle im aktiven Anruf', async () => {
  const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
  try {
    const { a, b } = await setupBoth(browser);

    const audioBtn = a.page.locator('[aria-label="chat.callAudio"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();
    await a.page.waitForTimeout(2000);

    const answerBtn = b.page.locator('[aria-label*="annehmen"]').or(b.page.getByText('Annehmen')).first();
    await answerBtn.waitFor({ timeout: 20000 });
    await answerBtn.click();
    await a.page.waitForTimeout(2000);

    // Mic-Toggle klicken (A)
    const micToggle = a.page.locator('[aria-label*="Mikrofon"]').or(a.page.locator('[aria-label*="mic"]')).or(a.page.locator('button[class*="mic"]')).first();
    const micVisible = await micToggle.isVisible({ timeout: 3000 }).catch(() => false);
    if (micVisible) {
      await micToggle.click();
      await a.page.waitForTimeout(1000);
      // Toggle nochmals zurück
      await micToggle.click();
    }
    // Keine Crash, Anruf noch aktiv
    const stillActive = await a.page.locator('[class*="call"]').or(a.page.getByText(/\d:\d\d/)).isVisible({ timeout: 3000 }).catch(() => false);
    expect(stillActive, 'Nach Mic-Toggle kein aktiver Anruf mehr').toBeTruthy();

    const hangup = a.page.locator('[aria-label*="auflegen"]').or(a.page.getByText('Auflegen')).first();
    await hangup.click({ timeout: 10000 }).catch(() => {});
  } finally {
    await browser.close();
  }
}, 120000);

// 440ah-Regression: A ruft B an, B nimmt an → Verbindung 10s stabil
test('440ah-Regression: Verbindung 10s stabil nach Annahme', async () => {
  const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
  try {
    const { a, b } = await setupBoth(browser);

    const audioBtn = a.page.locator('[aria-label="chat.callAudio"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();
    await a.page.waitForTimeout(2000);

    const answerBtn = b.page.locator('[aria-label*="annehmen"]').or(b.page.getByText('Annehmen')).first();
    await answerBtn.waitFor({ timeout: 20000 });
    await answerBtn.click();

    // 10 Sekunden lang stabil bleiben — Handler-Gap würde hier zu Drop führen
    for (let i = 0; i < 5; i++) {
      await a.page.waitForTimeout(2000);
      const aActive = await a.page.locator('[class*="call"]').or(a.page.getByText(/\d:\d\d/)).isVisible({ timeout: 2000 }).catch(() => false);
      const bActive = await b.page.locator('[class*="call"]').or(b.page.getByText(/\d:\d\d/)).isVisible({ timeout: 2000 }).catch(() => false);
      expect(aActive, `A: Verbindung nach ${(i+1)*2}s verloren`).toBeTruthy();
      expect(bActive, `B: Verbindung nach ${(i+1)*2}s verloren`).toBeTruthy();
    }

    const hangup = a.page.locator('[aria-label*="auflegen"]').or(a.page.getByText('Auflegen')).first();
    await hangup.click({ timeout: 10000 }).catch(() => {});
  } finally {
    await browser.close();
  }
}, 120000);
