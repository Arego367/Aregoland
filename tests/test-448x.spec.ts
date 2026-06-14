/**
 * 448x — Feature-Audit nach 448s-w
 * 1. Verpasst-Badge in der Menschen-Liste  
 * 2. Ablehnen-mit-Nachricht — Modul und Vorlagen prüfen
 * 3. Nachrichten-Offline-Queue — Pending-Mechanik prüfen
 */
import { test, expect } from '@playwright/test';

const PEER_ID = 'AC-TEST-448XD';
const MY_ID = 'AC-TEST-448XC';

async function setupWithRealKeys(page: any) {
  await page.goto('/');
  await page.waitForTimeout(500);

  // Echte ECDSA-Schlüssel über Web Crypto generieren
  await page.evaluate(async ({ myId, peerId }: any) => {
    const keyPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
    );
    const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
    const privJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

    const identity = { deviceId: myId, displayName: 'Tester C', publicKeyJwk: pubJwk, privateKeyJwk: privJwk, createdAt: new Date().toISOString() };
    localStorage.setItem('aregoland_identity', JSON.stringify(identity));

    // FSK als verifiziert setzen (sonst Onboarding-Screen)
    localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 12, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' }));

    // Kontakt
    const peerKeyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const peerPubJwk = await crypto.subtle.exportKey('jwk', peerKeyPair.publicKey);
    localStorage.setItem('aregoland_contacts', JSON.stringify([{
      deviceId: peerId, displayName: 'Tester D', publicKeyJwk: peerPubJwk, addedAt: new Date().toISOString(),
    }]));

    const roomId = [myId, peerId].sort().join(':');
    localStorage.setItem('aregoland_chats', JSON.stringify([{
      id: peerId, name: 'Tester D', avatarUrl: '', isGroup: false,
      lastMessage: '', roomId, time: '', sortKey: Date.now(), unreadCount: 0,
    }]));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify({ [peerId]: 'mutual' }));

    // Verpassten Anruf im korrekten calls.ts-Format
    localStorage.setItem('aregoland_call_log', JSON.stringify([{
      id: 'missed-test-448x',
      contactId: peerId,
      contactName: 'Tester D',
      contactAvatar: '',
      callType: 'audio',
      direction: 'missed',
      timestamp: Date.now() - 60000,
      durationSeconds: null,
    }]));
  }, { myId: MY_ID, peerId: PEER_ID });

  await page.reload();
  await page.waitForTimeout(2500);
}

// ─── Test 1: Verpasst-Badge ──────────────────────────────────────────────

test('448x-1: Verpasst-Badge in Menschen-Liste', async ({ page }) => {
  await setupWithRealKeys(page);

  await page.screenshot({ path: 'tests/screenshots/448x-0-after-setup.png', fullPage: true });

  // Dashboard sollte sichtbar sein — "Menschen"-Kachel anklicken
  const menscbenKachel = page.locator('text=Menschen').first();
  const kachelVisible = await menscbenKachel.isVisible();
  
  if (kachelVisible) {
    await menscbenKachel.click();
    await page.waitForTimeout(1500);
  } else {
    // Alternativ: über React-State navigieren
    await page.evaluate(() => {
      const ev = new CustomEvent('aregoland:navigate', { detail: { screen: 'menschen' } });
      window.dispatchEvent(ev);
    });
    await page.waitForTimeout(1000);
  }

  await page.screenshot({ path: 'tests/screenshots/448x-1-menschen.png', fullPage: true });

  // Tester D in der Liste
  const hasTesterD = await page.locator('text=Tester D').count();
  expect(hasTesterD, 'Tester D in Menschen-Liste').toBeGreaterThan(0);

  // Rote Akzentlinie (bg-red-500) bei verpasstem Anruf
  const redLine = await page.locator('[class*="bg-red-500"]').count();
  expect(redLine, 'Rote Akzentlinie bei verpasstem Anruf').toBeGreaterThan(0);

  // Telefon-Marker badge
  const phoneBadge = await page.locator('[aria-label*="Verpasste"]').count();
  expect(phoneBadge, 'Telefon-Marker-Badge für verpassten Anruf').toBeGreaterThan(0);
});

// ─── Test 2: Ablehnen-mit-Nachricht ──────────────────────────────────────

test('448x-2: Ablehnen-mit-Nachricht — reject-templates.ts vollständig', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(500);

  const result = await page.evaluate(async () => {
    try {
      const mod = await import('/src/app/lib/reject-templates.ts');
      return { 
        found: true, 
        exports: Object.keys(mod),
        hasDefault: typeof (mod as any).defaultRejectTemplate === 'function' || typeof (mod as any).defaultRejectTemplate === 'string',
        hasLoad: typeof (mod as any).loadRejectTemplates === 'function',
        hasUserLoad: typeof (mod as any).loadUserRejectTemplates === 'function',
        hasAdd: typeof (mod as any).addRejectTemplate === 'function',
        hasRemove: typeof (mod as any).removeRejectTemplate === 'function',
      };
    } catch (e: any) { return { error: e.message }; }
  });

  expect(result.found, 'reject-templates.ts vorhanden').toBe(true);
  expect(result.hasLoad, 'loadRejectTemplates vorhanden').toBe(true);
  expect(result.hasUserLoad, 'loadUserRejectTemplates vorhanden').toBe(true);
  expect(result.hasAdd, 'addRejectTemplate vorhanden').toBe(true);
  expect(result.hasRemove, 'removeRejectTemplate vorhanden').toBe(true);
  
  console.log('reject-templates.ts exports:', JSON.stringify(result));
});

test('448x-3: Ablehnen-mit-Nachricht — App verdrahtet rejectIncomingCallWithMessage', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(500);

  // IncomingCallBanner.tsx prüfen
  const bannerResult = await page.evaluate(async () => {
    try {
      // Laden der Quelle direkt
      const resp = await fetch('/src/app/components/IncomingCallBanner.tsx');
      const src = await resp.text();
      return {
        found: true,
        hasRejectWithMessage: src.includes('onRejectWithMessage'),
        hasShowTemplates: src.includes('showTemplates'),
        hasDefaultText: src.includes('Ich kann jetzt nicht') || src.includes('loadUserRejectTemplates'),
        hasGroupDiv: src.includes('role="group"'),
        len: src.length,
      };
    } catch (e: any) { return { error: e.message }; }
  });

  expect(bannerResult.found, 'IncomingCallBanner.tsx lesbar').toBe(true);
  expect(bannerResult.hasRejectWithMessage, 'onRejectWithMessage im Banner').toBe(true);
  expect(bannerResult.hasShowTemplates, 'Vorlagen-Toggle im Banner').toBe(true);
  
  console.log('Banner:', JSON.stringify(bannerResult));
});

// ─── Test 3: Nachrichten-Offline-Queue ───────────────────────────────────

test('448x-4: Pending-Messages Queue in chats.ts vollständig', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(500);

  const result = await page.evaluate(async () => {
    try {
      const chats = await import('/src/app/lib/chats.ts');
      const fns = Object.keys(chats);
      const pendingFns = fns.filter(k => k.toLowerCase().includes('pending'));
      return {
        pendingFns,
        hasSave: pendingFns.some(k => k.startsWith('save')),
        hasLoad: pendingFns.some(k => k.startsWith('load')),
        hasRemove: pendingFns.some(k => k.startsWith('remove')),
        hasClear: pendingFns.some(k => k.startsWith('clear') || k.startsWith('delete')),
        hasGetRooms: pendingFns.some(k => k.startsWith('get')),
      };
    } catch (e: any) { return { error: e.message }; }
  });

  expect(result.pendingFns?.length ?? 0, 'Pending-Funktionen in chats.ts').toBeGreaterThan(0);
  expect(result.hasSave, 'savePendingMessage vorhanden').toBe(true);
  expect(result.hasLoad, 'loadPendingMessages vorhanden').toBe(true);
  
  console.log('Pending-Funktionen:', JSON.stringify(result));
});

test('448x-5: Nachrichten-Nachsenden — App.tsx verdrahtet pendingMessages', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(500);

  const result = await page.evaluate(async () => {
    try {
      const resp = await fetch("/src/app/hooks/use-p2p-handlers.ts");
      const src = await resp.text();
      return {
        hasSavePending: src.includes("loadPendingMessages"),
        hasFlushPending: src.includes("flushPending"),
        hasOnConnect: src.includes("connected") && src.includes("flushPending"),
        hasOnlineReconnect: src.includes('wasOffline') || src.includes('reconnect') || src.includes('online'),
      };
    } catch (e: any) { return { error: e.message }; }
  });

  expect(result.hasSavePending, 'use-p2p-handlers.ts lädt PendingMessages').toBe(true);
  expect(result.hasFlushPending, 'flushPending() in use-p2p-handlers.ts vorhanden').toBe(true);
  expect(result.hasOnConnect, 'flushPending beim "connected"-Event aufgerufen').toBe(true);

  console.log('Pending-Verdrahtung:', JSON.stringify(result));
});
