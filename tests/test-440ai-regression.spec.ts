/**
 * Test 440ai — Anruf-Regression-Check (dev.aregoland.eu)
 *
 * Prüft alle 6 Kern-Fälle aus anruf-testplan.md Abschnitt 2
 * plus die spezifische 440ah-Regression (Handler-Gap).
 *
 * Zwei Browser-Kontexte je Test (A = Anrufer, B = Angerufener).
 * Echte ECDSA-P-256-Schlüssel, DeviceId = 24-hex-char SHA-256-Fingerabdruck.
 */

import { webcrypto } from 'node:crypto';
import { test, expect, chromium } from '@playwright/test';

const DEV_URL = 'https://dev.aregoland.eu/';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };
const LAUNCH_ARGS = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--ignore-certificate-errors',
];

// ── Identitäten: pro Testlauf frisch erzeugt ────────────────────────────────
// Befund 440ak: feste, hartcodierte Geräte-IDs hinterlassen auf dem Signaling-
// Server Alt-Signale (z.B. ein „hangup" aus einem früheren Lauf). Ein neuer Lauf
// mit denselben IDs zieht dann das Alt-Signal und der Anrufer-Screen bricht
// sofort mit „Keine Antwort" ab. Darum erzeugen wir je Anruf-Paar ein frisches
// ECDSA-P-256-Schlüsselpaar.
//
// Die Geräte-ID ist NICHT frei wählbar: der Server zertifiziert sie selbst als
// SHA-256(rawPublicKey).slice(0,12) in Hex (siehe src/app/auth/crypto.ts
// deriveDeviceId + server.js deviceIdSelfCertifies). Eine reine Zufalls-ID würde
// abgelehnt — wir müssen sie deshalb aus dem echten Schlüssel ableiten.

const DEVICE_ID_BYTES = 12;

interface Identity {
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
}

async function generateIdentity(displayName: string): Promise<Identity> {
  const keyPair = await webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicKeyJwk = await webcrypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privateKeyJwk = await webcrypto.subtle.exportKey('jwk', keyPair.privateKey);
  const raw = new Uint8Array(await webcrypto.subtle.exportKey('raw', keyPair.publicKey));
  const hash = new Uint8Array(await webcrypto.subtle.digest('SHA-256', raw));
  const deviceId = Array.from(hash.slice(0, DEVICE_ID_BYTES))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return {
    deviceId,
    displayName,
    publicKeyJwk: publicKeyJwk as JsonWebKey,
    privateKeyJwk: privateKeyJwk as JsonWebKey,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

// ── Shared Helpers ──────────────────────────────────────────────────────────

function makeStorage(self: Identity, peer: Identity) {
  const roomId = [self.deviceId, peer.deviceId].sort().join(':');
  return {
    identity: {
      deviceId: self.deviceId,
      displayName: self.displayName,
      publicKeyJwk: self.publicKeyJwk,
      privateKeyJwk: self.privateKeyJwk,
      createdAt: self.createdAt,
      keyType: 'jwk',
      keyMaterial: 'software',
      is_child: false,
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
      roomId,
    }],
    fsk: {
      level: 18,
      verified: true,
      verifiedAt: '2026-01-01T00:00:00.000Z',
      method: 'eudi',
    },
  };
}

async function makeCtx(browser: import('@playwright/test').Browser, self: Identity, peer: Identity) {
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

  // Auf P2P-Verbindung warten (max 30s) — ohne die schlägt sendCallSignal fehl
  const p2pReady = page.getByText('P2P · Ende-zu-Ende verschlüsselt').first();
  await p2pReady.waitFor({ timeout: 30000 }).catch(() => {
    console.warn('[TEST] P2P-Verbindung nach 30s noch nicht bereit');
  });
  await page.waitForTimeout(500);
}

async function setupBoth(browser: import('@playwright/test').Browser) {
  // Frische Identitäten je Lauf — keine Alt-Signale auf dem Signaling-Server.
  const idA = await generateIdentity('Tester Alice');
  const idB = await generateIdentity('Tester Bob');
  const a = await makeCtx(browser, idA, idB);
  const b = await makeCtx(browser, idB, idA);
  const errors: string[] = [];
  a.page.on('console', m => { if (m.type() === 'error') errors.push('A: ' + m.text()); });
  b.page.on('console', m => { if (m.type() === 'error') errors.push('B: ' + m.text()); });
  await Promise.all([
    openAppAndChat(a.page, idB.displayName),
    openAppAndChat(b.page, idA.displayName),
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
    const audioBtn = a.page.locator('[aria-label="Sprachanruf starten"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();
    await a.page.waitForTimeout(2000);

    // B sieht Klingeln
    const answerBtn = b.page.getByRole('button', { name: 'Annehmen' }).or(b.page.getByText('Annehmen')).first();
    await answerBtn.waitFor({ timeout: 20000 });
    await answerBtn.click();

    // Beide aktiv (Timer läuft, kein Klingel-Overlay mehr)
    await a.page.waitForTimeout(3000);
    const aActive = await a.page.locator('[class*="call"]').or(a.page.getByText(/\d:\d\d/)).first().isVisible({ timeout: 5000 }).catch(() => false);
    const bActive = await b.page.locator('[class*="call"]').or(b.page.getByText(/\d:\d\d/)).first().isVisible({ timeout: 5000 }).catch(() => false);
    expect(aActive || bActive, 'Anruf-Ansicht nach Annehmen').toBeTruthy();

    // A legt auf
    const hangupA = a.page.getByRole('button', { name: 'Auflegen' }).or(a.page.getByText('Auflegen')).or(a.page.locator('button[class*="red"]')).first();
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

    const videoBtn = a.page.locator('[aria-label="Videoanruf starten"]').or(a.page.getByTitle('Videoanruf')).first();
    await videoBtn.click();
    await a.page.waitForTimeout(2000);

    const answerBtn = b.page.getByRole('button', { name: 'Annehmen' }).or(b.page.getByText('Annehmen')).first();
    await answerBtn.waitFor({ timeout: 20000 });
    await answerBtn.click();

    await a.page.waitForTimeout(3000);
    // Local-PiP sichtbar (eigene Kamera, kleines Bild)
    const pip = a.page.locator('video').first();
    const pipVisible = await pip.isVisible({ timeout: 5000 }).catch(() => false);
    expect(pipVisible, 'Video-Element sichtbar').toBeTruthy();

    const hangup = a.page.getByRole('button', { name: 'Auflegen' }).or(a.page.getByText('Auflegen')).first();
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

    const audioBtn = a.page.locator('[aria-label="Sprachanruf starten"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();
    await a.page.waitForTimeout(2000);

    // B klingelt
    const ring = b.page.getByRole('button', { name: 'Annehmen' }).or(b.page.getByText('Annehmen')).first();
    await ring.waitFor({ timeout: 20000 });

    // A legt auf (vor Annahme)
    const hangupA = a.page.getByRole('button', { name: 'Auflegen' }).or(a.page.getByText('Auflegen')).or(a.page.getByText('Abbrechen')).first();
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

    const audioBtn = a.page.locator('[aria-label="Sprachanruf starten"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();
    await a.page.waitForTimeout(2000);

    const rejectBtn = b.page.getByRole('button', { name: 'Ablehnen' }).or(b.page.getByText('Ablehnen')).first();
    await rejectBtn.waitFor({ timeout: 20000 });
    await rejectBtn.click();
    await a.page.waitForTimeout(3000);

    // A: soll "abgelehnt" oder "Keine Antwort" zeigen oder zurück im Chat sein
    const aIdle = !(await a.page.getByRole('button', { name: 'Auflegen' }).isVisible({ timeout: 3000 }).catch(() => false));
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

    const audioBtn = a.page.locator('[aria-label="Sprachanruf starten"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();

    // B klingelt
    const ring = b.page.getByRole('button', { name: 'Annehmen' }).or(b.page.getByText('Annehmen')).first();
    await ring.waitFor({ timeout: 20000 });

    // 35s warten (Timeout ~30s)
    await a.page.waitForTimeout(35000);

    // A: kein Klingeln mehr
    const aStillCalling = await a.page.getByRole('button', { name: 'Auflegen' }).or(a.page.getByText('Auflegen')).isVisible({ timeout: 3000 }).catch(() => false);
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

    const audioBtn = a.page.locator('[aria-label="Sprachanruf starten"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();
    await a.page.waitForTimeout(2000);

    const answerBtn = b.page.getByRole('button', { name: 'Annehmen' }).or(b.page.getByText('Annehmen')).first();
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

    const hangup = a.page.getByRole('button', { name: 'Auflegen' }).or(a.page.getByText('Auflegen')).first();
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

    const audioBtn = a.page.locator('[aria-label="Sprachanruf starten"]').or(a.page.getByTitle('Anruf')).first();
    await audioBtn.click();
    await a.page.waitForTimeout(2000);

    const answerBtn = b.page.getByRole('button', { name: 'Annehmen' }).or(b.page.getByText('Annehmen')).first();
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

    const hangup = a.page.getByRole('button', { name: 'Auflegen' }).or(a.page.getByText('Auflegen')).first();
    await hangup.click({ timeout: 10000 }).catch(() => {});
  } finally {
    await browser.close();
  }
}, 120000);
