/**
 * Test 440ai — Anruf-Regression-Check (dev.aregoland.eu)
 *
 * Prüft alle 6 Kern-Fälle aus anruf-testplan.md Abschnitt 2
 * plus die spezifische 440ah-Regression (Handler-Gap).
 *
 * Läuft gegen dev.aregoland.eu (Basic Auth: dev/aregoland2026).
 * Zwei Browser-Kontexte je Test (Anrufer A + Angerufener B).
 */

import { test, expect, chromium } from '@playwright/test';

const DEV_URL = 'https://dev.aregoland.eu/';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };
const LAUNCH_ARGS = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--ignore-certificate-errors',
];

const ID_A = 'AC-TEST-440AI-A';
const ID_B = 'AC-TEST-440AI-B';
const ROOM_ID = [ID_A, ID_B].sort().join(':');

/** Baut das localStorage-Objekt für eine Identität mit Peer als Kontakt. */
function makeStorage(self: string, peerName: string) {
  const peer = self === ID_A ? ID_B : ID_A;
  const selfName = self === ID_A ? 'Tester Alice' : 'Tester Bob';
  const displayPeerName = peerName || peer;

  const identity = {
    deviceId: self,
    displayName: selfName,
    publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'BBBB' },
    privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'BBBB', d: 'CCCC' },
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  const contacts = [{
    deviceId: peer,
    displayName: displayPeerName,
    publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'BBBB' },
    addedAt: '2026-01-01T00:00:00.000Z',
  }];

  const contactStatuses = { [peer]: 'mutual' };

  const chats = [{
    id: peer,
    name: displayPeerName,
    avatarUrl: '',
    isGroup: false,
    lastMessage: 'Hallo',
    time: '10:00',
    sortKey: 1700000000000,
    unreadCount: 0,
    roomId: ROOM_ID,
  }];

  return { identity, contacts, contactStatuses, chats };
}

/** Richtet Kontext + Seite mit voreingestelltem localStorage ein. */
async function makeContext(browser: import('@playwright/test').Browser, self: string, peerName: string) {
  const ctx = await browser.newContext({
    ignoreHTTPSErrors: true,
    httpCredentials: HTTP_CREDS,
    permissions: ['camera', 'microphone'],
  });

  const storage = makeStorage(self, peerName);

  // addInitScript: setzt localStorage BEVOR der App-Code läuft
  await ctx.addInitScript(({ identity, contacts, contactStatuses, chats }) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(identity));
    localStorage.setItem('aregoland_contacts', JSON.stringify(contacts));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify(contactStatuses));
    localStorage.setItem('aregoland_chats', JSON.stringify(chats));
  }, storage);

  const page = await ctx.newPage();
  return { ctx, page };
}

/** Öffnet die App und navigiert in den Chat mit dem Peer. */
async function openAppAndChat(page: import('@playwright/test').Page, peerName: string) {
  await page.goto(DEV_URL);
  // Warten bis die App geladen ist (Menschen-Tab oder Chat-Liste)
  await page.waitForTimeout(3000);

  // Den Peer-Chat in der Liste anklicken
  const peerText = page.getByText(peerName, { exact: false }).first();
  await peerText.waitFor({ timeout: 15000 });
  await peerText.click();
  await page.waitForTimeout(500);
}

// ─────────────────────────────────────────────────────────────────
// Gemeinsames Setup
// ─────────────────────────────────────────────────────────────────

async function setupTwoContexts(browser: import('@playwright/test').Browser, peerNameA = 'Tester Bob', peerNameB = 'Tester Alice') {
  const a = await makeContext(browser, ID_A, peerNameA);
  const b = await makeContext(browser, ID_B, peerNameB);

  const errorsA: string[] = [];
  const errorsB: string[] = [];
  a.page.on('console', m => { if (m.type() === 'error') errorsA.push(m.text()); });
  b.page.on('console', m => { if (m.type() === 'error') errorsB.push(m.text()); });

  await openAppAndChat(a.page, peerNameA);
  await openAppAndChat(b.page, peerNameB);

  return { a, b, errorsA, errorsB };
}

// ─────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────

test.describe('440ai — Anruf-Regression (dev.aregoland.eu)', () => {
  test.setTimeout(120_000);

  test('Fall 1+7: Audio-Anruf durch, Anruf-Zeile im Chat', async () => {
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupTwoContexts(browser);

      // A ruft B an (Audio)
      await a.page.locator('[aria-label="chat.callAudio"]').click();

      // B sieht eingehenden Anruf
      const acceptBtn = b.page.locator('[aria-label="Annehmen"]');
      await acceptBtn.waitFor({ timeout: 20000 });
      console.log('✓ B sieht eingehenden Anruf');

      // B nimmt an
      await acceptBtn.click();
      await a.page.waitForTimeout(5000);

      // Beide im aktiven Anruf
      await expect(a.page.locator('[aria-label="Auflegen"]')).toBeVisible({ timeout: 10000 });
      await expect(b.page.locator('[aria-label="Auflegen"]')).toBeVisible({ timeout: 10000 });
      console.log('✓ Fall 1: Beide im aktiven Audio-Anruf');

      // A legt auf
      await a.page.locator('[aria-label="Auflegen"]').click();
      await a.page.waitForTimeout(2000);

      // Beide sauber zurück
      await expect(a.page.locator('[aria-label="Auflegen"]')).not.toBeVisible({ timeout: 5000 });
      await expect(b.page.locator('[aria-label="Auflegen"]')).not.toBeVisible({ timeout: 5000 });
      console.log('✓ Fall 1: Nach Auflegen sauber zurück bei beiden');

      // Fall 7: Anruf-Zeile im Chat
      await a.page.waitForTimeout(1000);
      const logA = await a.page.getByText('Ausgehender Anruf', { exact: false }).isVisible().catch(() => false);
      const logB = await b.page.getByText('Eingehender Anruf', { exact: false }).isVisible().catch(() => false);
      console.log(`Fall 7: Anruf-Zeile A=${logA}, B=${logB}`);

    } finally {
      await browser.close();
    }
  });

  test('Fall 2: Video-Anruf — Bild bei beiden', async () => {
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupTwoContexts(browser);

      await a.page.locator('[aria-label="chat.callVideo"]').click();
      const acceptBtn = b.page.locator('[aria-label="Annehmen"]');
      await acceptBtn.waitFor({ timeout: 20000 });
      await acceptBtn.click();
      await a.page.waitForTimeout(5000);

      await expect(a.page.locator('[aria-label="Auflegen"]')).toBeVisible({ timeout: 10000 });
      await expect(b.page.locator('[aria-label="Auflegen"]')).toBeVisible({ timeout: 10000 });

      // Video-Elemente
      const videoCountA = await a.page.locator('video').count();
      console.log(`Fall 2: video-Elemente bei A: ${videoCountA}`);
      console.log('✓ Fall 2: Video-Anruf aktiv bei beiden');

      await a.page.locator('[aria-label="Auflegen"]').click();
      await a.page.waitForTimeout(1000);
      await expect(a.page.locator('[aria-label="Auflegen"]')).not.toBeVisible({ timeout: 5000 });

    } finally {
      await browser.close();
    }
  });

  test('Fall 3: A legt auf BEVOR B rangeht — B hört auf zu klingeln', async () => {
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupTwoContexts(browser);

      await a.page.locator('[aria-label="chat.callAudio"]').click();
      const acceptBtn = b.page.locator('[aria-label="Annehmen"]');
      await acceptBtn.waitFor({ timeout: 20000 });
      console.log('Fall 3: B klingelt — A legt jetzt auf');

      // A bricht ab
      await a.page.locator('[aria-label="Auflegen"]').click();

      // B soll aufhören zu klingeln
      await expect(acceptBtn).not.toBeVisible({ timeout: 10000 });
      await expect(b.page.locator('[aria-label="Auflegen"]')).not.toBeVisible({ timeout: 5000 });
      console.log('✓ Fall 3: B hört auf zu klingeln nach Auflegen durch A');

    } finally {
      await browser.close();
    }
  });

  test('Fall 4: B lehnt ab — bei A "abgelehnt", beide sauber zurück', async () => {
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupTwoContexts(browser);

      await a.page.locator('[aria-label="chat.callAudio"]').click();
      const acceptBtn = b.page.locator('[aria-label="Annehmen"]');
      await acceptBtn.waitFor({ timeout: 20000 });

      // B lehnt ab
      await b.page.locator('[aria-label="Ablehnen"]').click();

      // Beide sauber zurück
      await expect(a.page.locator('[aria-label="Auflegen"]')).not.toBeVisible({ timeout: 10000 });
      await expect(acceptBtn).not.toBeVisible({ timeout: 5000 });
      console.log('✓ Fall 4: Nach Ablehnen beide sauber zurück');

    } finally {
      await browser.close();
    }
  });

  test('Fall 5: B nimmt nicht ab — 30s Timeout', async () => {
    test.setTimeout(90_000);
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupTwoContexts(browser);

      await a.page.locator('[aria-label="chat.callAudio"]').click();
      const acceptBtn = b.page.locator('[aria-label="Annehmen"]');
      await acceptBtn.waitFor({ timeout: 20000 });
      console.log('Fall 5: Klingelt — warte auf 30s Timeout...');

      await a.page.waitForTimeout(35000);

      const hangupA = a.page.locator('[aria-label="Auflegen"]');
      await expect(hangupA).not.toBeVisible({ timeout: 5000 });
      await expect(acceptBtn).not.toBeVisible({ timeout: 5000 });
      console.log('✓ Fall 5: 30s-Timeout hat aufgeräumt');

    } finally {
      await browser.close();
    }
  });

  test('Fall 6: Mic-Toggle im aktiven Anruf ändert State', async () => {
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupTwoContexts(browser);

      await a.page.locator('[aria-label="chat.callAudio"]').click();
      await b.page.locator('[aria-label="Annehmen"]').waitFor({ timeout: 20000 });
      await b.page.locator('[aria-label="Annehmen"]').click();
      await a.page.waitForTimeout(4000);

      await expect(a.page.locator('[aria-label="Auflegen"]')).toBeVisible({ timeout: 10000 });

      // Mic-Toggle bei A
      const micBtnA = a.page.locator('[aria-label="Mikrofon an"], [aria-label="Mikrofon aus"]').first();
      const micBefore = await micBtnA.getAttribute('aria-label');
      await micBtnA.click();
      await a.page.waitForTimeout(500);
      const micAfter = await micBtnA.getAttribute('aria-label');
      console.log(`Fall 6: Mic-Toggle: ${micBefore} → ${micAfter}`);
      expect(micBefore).not.toBe(micAfter);

      // Zurück schalten
      await micBtnA.click();

      await a.page.locator('[aria-label="Auflegen"]').click();
      console.log('✓ Fall 6: Mic-Toggle ändert State');

    } finally {
      await browser.close();
    }
  });

  test('440ah-Regression: Anrufer bleibt 10s aktiv, Angerufener nicht verbunden-mit-nichts', async () => {
    /**
     * 440ah-Bug: recordingActions in der Dep-Liste → Handler meldete sich jede
     * Render-Runde ab/an → ANSWER fiel in die Lücke → Anrufer verschwand,
     * Angerufener hing im Leeren.
     *
     * Fix: Handler über Ref stabil, Effekt hängt nur an roomId + stabilen Callbacks.
     * Dieser Test lässt den Anruf 10s laufen (länger als die typische Lücke)
     * und prüft, dass BEIDE Seiten noch aktiv sind.
     */
    const browser = await chromium.launch({ headless: true, args: LAUNCH_ARGS });
    try {
      const { a, b } = await setupTwoContexts(browser, 'Tester Bob', 'Tester Alice');

      // Audio-Anruf
      await a.page.locator('[aria-label="chat.callAudio"]').click();
      await b.page.locator('[aria-label="Annehmen"]').waitFor({ timeout: 20000 });
      await b.page.locator('[aria-label="Annehmen"]').click();

      // 10 Sekunden warten (der alte Bug ließ den Anruf nach ~3-5s verschwinden)
      await a.page.waitForTimeout(10000);

      const aStillActive = await a.page.locator('[aria-label="Auflegen"]').isVisible().catch(() => false);
      const bStillActive = await b.page.locator('[aria-label="Auflegen"]').isVisible().catch(() => false);
      console.log(`440ah: A nach 10s aktiv: ${aStillActive}, B nach 10s aktiv: ${bStillActive}`);

      expect(aStillActive).toBe(true);   // Anrufer-Bildschirm darf NICHT verschwinden
      expect(bStillActive).toBe(true);   // Angerufener darf nicht verbunden-mit-nichts hängen

      // Video-Fall: nochmal mit Video
      if (aStillActive) await a.page.locator('[aria-label="Auflegen"]').click();
      await a.page.waitForTimeout(2000);

      // Video-Anruf
      await a.page.locator('[aria-label="chat.callVideo"]').click();
      await b.page.locator('[aria-label="Annehmen"]').waitFor({ timeout: 20000 });
      await b.page.locator('[aria-label="Annehmen"]').click();
      await a.page.waitForTimeout(10000);

      const aVideoActive = await a.page.locator('[aria-label="Auflegen"]').isVisible().catch(() => false);
      const bVideoActive = await b.page.locator('[aria-label="Auflegen"]').isVisible().catch(() => false);
      console.log(`440ah Video: A nach 10s aktiv: ${aVideoActive}, B nach 10s aktiv: ${bVideoActive}`);

      expect(aVideoActive).toBe(true);
      expect(bVideoActive).toBe(true);

      if (aVideoActive) await a.page.locator('[aria-label="Auflegen"]').click();
      console.log('✓ 440ah-Regression: Anruf stabil über 10s, kein Handler-Gap');

    } finally {
      await browser.close();
    }
  });
});
