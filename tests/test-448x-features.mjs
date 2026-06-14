/**
 * 448x — Feature-Audit nach 448s-w
 * 1. Verpasst-Badge in der Menschen-Liste
 * 2. Ablehnen-mit-Nachricht — UI prüfen
 * 3. Nachrichten-Offline-Queue — P2P-Mechanik
 */
import { chromium } from '@playwright/test';

const BASE = 'http://127.0.0.1:5173';
const results = [];
function log(label, ok, detail = '') {
  const marker = ok ? '✓' : '✗';
  console.log(`${marker} ${label}${detail ? ': ' + detail : ''}`);
  results.push({ label, ok, detail });
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});

// ─── TEST 1: Verpasst-Badge ────────────────────────────────────────────────
{
  const page = await browser.newPage();
  try {
    await page.goto(BASE + '/');

    await page.evaluate(() => {
      const deviceId = 'AC-TEST-448XC';
      const peerDeviceId = 'AC-TEST-448XD';
      const peerName = 'Tester D';

      localStorage.setItem('aregoland_identity', JSON.stringify({
        deviceId, displayName: 'Tester C',
        publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'AAAA' },
        privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'AAAA', d: 'AAAA' },
        createdAt: new Date().toISOString(),
      }));

      localStorage.setItem('aregoland_contacts', JSON.stringify([{
        deviceId: peerDeviceId, displayName: peerName,
        publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'BBBB', y: 'BBBB' },
        addedAt: new Date().toISOString(),
      }]));

      const roomId = [deviceId, peerDeviceId].sort().join(':');
      localStorage.setItem('aregoland_chats', JSON.stringify([{
        id: peerDeviceId, name: peerName, avatarUrl: '',
        isGroup: false, lastMessage: '', roomId,
        time: '', sortKey: Date.now(), unreadCount: 0,
      }]));

      localStorage.setItem('aregoland_contact_statuses', JSON.stringify({
        [peerDeviceId]: 'mutual'
      }));

      // Verpassten Anruf mit korrektem Format (calls.ts)
      localStorage.setItem('aregoland_call_log', JSON.stringify([{
        id: 'missed-test-448x',
        contactId: peerDeviceId,
        contactName: peerName,
        contactAvatar: '',
        callType: 'audio',
        direction: 'missed',
        timestamp: Date.now() - 60000,
        durationSeconds: null,
      }]));
    });

    await page.reload();
    await page.waitForTimeout(2000);

    // Zur Menschen-Seite navigieren
    await page.evaluate(() => { history.pushState(null, '', '/#/people'); });
    await page.waitForTimeout(1000);

    // Badge-Elemente prüfen
    const badgeInfo = await page.evaluate(() => {
      // Rote Akzent-Linie (bg-red-500/80) erscheint bei hasMissedCall
      const redLines = document.querySelectorAll('[class*="bg-red-500"]');
      // Telefon-Marker (aria-label enthält "missedCallBadge" text)
      const missedBadges = Array.from(document.querySelectorAll('[aria-label]'))
        .filter(el => el.getAttribute('aria-label')?.toLowerCase().includes('verpasst') ||
                      el.getAttribute('aria-label')?.includes('Verpasste'));
      // Prüfe body text ob "Tester D" sichtbar
      const bodyText = document.body.innerText;
      return {
        redLines: redLines.length,
        missedBadges: missedBadges.length,
        missedBadgeLabels: missedBadges.map(el => el.getAttribute('aria-label')),
        hasTesterD: bodyText.includes('Tester D'),
        currentHash: window.location.hash,
      };
    });

    log('Verpasst-Badge: Menschen-Seite geladen mit Tester D', badgeInfo.hasTesterD, 
      `hash: ${badgeInfo.currentHash}`);
    log('Verpasst-Badge: Rote Akzent-Linie bei verpasstem Anruf', badgeInfo.redLines > 0,
      `redLines: ${badgeInfo.redLines}`);
    log('Verpasst-Badge: Telefon-Marker (aria-label missedCallBadge)', badgeInfo.missedBadges > 0,
      badgeInfo.missedBadges > 0
        ? `gefunden: ${badgeInfo.missedBadgeLabels.join(', ')}`
        : 'nicht gefunden');

    // Screenshot
    await page.screenshot({ path: '/root/Aregoland/tests/screenshots/448x-missed-badge.png', fullPage: true });

  } catch (e) {
    log('Verpasst-Badge: Fehler', false, e.message);
  }
  await page.close();
}

// ─── TEST 2: IncomingCallBanner mit Ablehnen-mit-Nachricht ────────────────
{
  const page = await browser.newPage();
  try {
    await page.goto(BASE + '/');

    await page.evaluate(() => {
      localStorage.setItem('aregoland_identity', JSON.stringify({
        deviceId: 'AC-TEST-448XA',
        displayName: 'Tester A',
        publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'AAAA' },
        privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'AAAA', d: 'AAAA' },
        createdAt: new Date().toISOString(),
      }));
      localStorage.setItem('aregoland_contacts', JSON.stringify([{
        deviceId: 'AC-TEST-448XB', displayName: 'Tester B',
        publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'BBBB', y: 'BBBB' },
        addedAt: new Date().toISOString(),
      }]));
      localStorage.setItem('aregoland_contact_statuses', JSON.stringify({ 'AC-TEST-448XB': 'mutual' }));
    });

    await page.reload();
    await page.waitForTimeout(2000);

    // Simuliere eingehenden Anruf über das App-Event
    const callInjected = await page.evaluate(async () => {
      try {
        // Suche nach dem React-Root und versuche über das custom Event einen Anruf zu simulieren
        // Die App hört auf 'aregolandnative:call-accepted' und 'aregolandnative:call-rejected'
        // Aber eingehende Anrufe kommen über den P2P-Manager / WebSocket
        // Direkterer Weg: window.__aregolandCallManager__ wenn vorhanden
        const cm = (window as any).__callManager__ ?? (window as any).callManager ?? null;
        if (cm) {
          return { found: true, state: cm.getState?.() };
        }
        // Prüfe ob aregoland:incoming-call Event funktioniert
        return { found: false };
      } catch (e: any) {
        return { error: e.message };
      }
    });

    // Zweiter Versuch: IncomingCallBanner direkt per React inspizieren
    // → wir schauen stattdessen ob die Komponente in der gebauten App überhaupt existiert
    const bannerCodeCheck = await page.evaluate(async () => {
      try {
        // Durch Lesen des app-bundle: suche nach 'rejectWithMessage' String
        const scripts = Array.from(document.querySelectorAll('script[src]'));
        const bundleUrl = scripts.find(s => s.src.includes('index') || s.src.includes('main') || s.src.includes('app'));
        if (!bundleUrl) return { noBundleFound: true };
        
        // Fetch den Bundle-Text und suche nach dem String
        const resp = await fetch(bundleUrl.src);
        const text = await resp.text();
        return {
          hasRejectWithMessage: text.includes('rejectWithMessage'),
          hasMitNachrichtAblehnen: text.includes('Mit Nachricht ablehnen'),
          hasIncomingCallBanner: text.includes('IncomingCallBanner'),
          bundleSize: text.length,
        };
      } catch (e: any) {
        return { error: e.message };
      }
    });

    log('Ablehnen-mit-Nachricht: rejectWithMessage in Bundle', 
      bannerCodeCheck.hasRejectWithMessage === true,
      JSON.stringify(bannerCodeCheck));

    // Test: IncomingCallBanner durch direkten Modul-Import
    const bannerImport = await page.evaluate(async () => {
      try {
        const mod = await import('/src/app/components/IncomingCallBanner.tsx');
        return { 
          found: true, 
          exports: Object.keys(mod),
          isDefault: typeof mod.default === 'function',
        };
      } catch (e: any) {
        return { error: e.message };
      }
    });
    
    log('Ablehnen-mit-Nachricht: IncomingCallBanner.tsx importierbar', bannerImport.found === true,
      JSON.stringify(bannerImport));

    // Test: reject-Vorlage Einstellungen
    const templateCheck = await page.evaluate(async () => {
      try {
        // Prüfe ob Vorlagen-Einstellungen im Code sind
        const mods = [
          '/src/app/lib/reject-templates.ts',
          '/src/app/lib/call-reject-templates.ts',
          '/src/app/lib/reject-messages.ts',
        ];
        for (const mod of mods) {
          try {
            const m = await import(mod);
            return { found: mod, exports: Object.keys(m) };
          } catch {}
        }
        
        // Prüfe localStorage für gespeicherte Vorlagen
        const keys = Object.keys(localStorage).filter(k => k.includes('template') || k.includes('reject'));
        return { notFound: true, localStorageKeys: keys };
      } catch (e: any) {
        return { error: e.message };
      }
    });

    log('Ablehnen-mit-Nachricht: Vorlagen-Modul vorhanden', !templateCheck.notFound,
      JSON.stringify(templateCheck));

  } catch (e) {
    log('Ablehnen-mit-Nachricht: Fehler', false, e.message);
  }
  await page.close();
}

// ─── TEST 3: Nachrichten-Offline-Queue ────────────────────────────────────
{
  const page = await browser.newPage();
  try {
    await page.goto(BASE + '/');
    await page.waitForTimeout(500);

    const queueCheck = await page.evaluate(async () => {
      try {
        // Prüfe pending messages Storage
        const mods = [
          '/src/app/lib/pending-messages.ts',
          '/src/app/lib/message-pending.ts',
        ];
        for (const mod of mods) {
          try {
            const m = await import(mod);
            return { found: mod, exports: Object.keys(m) };
          } catch {}
        }

        // Direkt im chats.ts suchen
        const chats = await import('/src/app/lib/chats.ts');
        const pendingFns = Object.keys(chats).filter(k => k.toLowerCase().includes('pending') || k.toLowerCase().includes('queue'));
        return { inChats: pendingFns };
      } catch (e: any) {
        return { error: e.message };
      }
    });

    log('Nachrichten-Queue: Pending-Message-Modul', 
      !!(queueCheck.found || (queueCheck.inChats && queueCheck.inChats.length > 0)),
      JSON.stringify(queueCheck));

    // Prüfe ob beim Wiederherstellen der Verbindung Nachrichten rausgeschickt werden
    const reconnectCheck = await page.evaluate(async () => {
      try {
        const p2p = await import('/src/app/lib/p2p.ts');
        const fns = Object.keys(p2p).filter(k => k.toLowerCase().includes('pending') || 
          k.toLowerCase().includes('flush') || k.toLowerCase().includes('drain') ||
          k.toLowerCase().includes('reconnect'));
        return { p2pFns: fns, allFns: Object.keys(p2p).slice(0, 20) };
      } catch (e: any) {
        // Versuche p2p-manager.ts
        try {
          const p2pm = await import('/src/app/lib/p2p-manager.ts');
          const fns = Object.keys(p2pm).filter(k => k.toLowerCase().includes('pending') || 
            k.toLowerCase().includes('flush') || k.toLowerCase().includes('drain'));
          return { p2pmFns: fns };
        } catch (e2: any) {
          return { error: e.message + ' | ' + e2.message };
        }
      }
    });

    log('Nachrichten-Queue: flush/drain-Funktionen', 
      !!(reconnectCheck.p2pFns?.length > 0 || reconnectCheck.p2pmFns?.length > 0),
      JSON.stringify(reconnectCheck));

  } catch (e) {
    log('Nachrichten-Queue: Fehler', false, e.message);
  }
  await page.close();
}

await browser.close();

// ─── Zusammenfassung ──────────────────────────────────────────────────────
console.log('\n=== ZUSAMMENFASSUNG ===');
const passed = results.filter(r => r.ok).length;
const failed = results.filter(r => !r.ok).length;
console.log(`${passed} grün, ${failed} rot`);
for (const r of results.filter(r => !r.ok)) {
  console.log(`  ROT: ${r.label} — ${r.detail}`);
}
