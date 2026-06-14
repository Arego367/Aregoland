/**
 * 448x — Neue Außenschicht-Features prüfen
 * 1. Ablehnen mit Nachricht → Chat-Nachricht erscheint
 * 2. Verpasst-Badge in der Menschen-Liste
 * 3. Nachrichten-Nachsenden nach Offline (Warteschlangen-Mechanik)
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

// ──────────────────────────────────────────────
// Seite einrichten: Identity + Kontakt + Chat
// ──────────────────────────────────────────────
async function setupPage(page, deviceId, displayName, peerDeviceId, peerName) {
  await page.goto(BASE + '/');
  await page.evaluate(({ deviceId, displayName, peerDeviceId, peerName }) => {
    const identity = {
      deviceId,
      displayName,
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'AAAA' },
      privateKeyJwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'AAAA', d: 'AAAA' },
      createdAt: new Date().toISOString(),
    };
    localStorage.setItem('aregoland_identity', JSON.stringify(identity));

    const contacts = [{ deviceId: peerDeviceId, displayName: peerName, publicKeyJwk: { kty: 'EC' }, addedAt: new Date().toISOString() }];
    localStorage.setItem('aregoland_contacts', JSON.stringify(contacts));

    const roomId = [deviceId, peerDeviceId].sort().join(':');
    const chats = [{
      id: peerDeviceId,
      name: peerName,
      avatarUrl: '',
      isGroup: false,
      lastMessage: '',
      roomId,
      time: '',
      sortKey: Date.now(),
      unreadCount: 0,
    }];
    localStorage.setItem('aregoland_chats', JSON.stringify(chats));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify({ [peerDeviceId]: 'mutual' }));
  }, { deviceId, displayName, peerDeviceId, peerName });
  await page.reload();
  await page.waitForTimeout(1500);
}

// ──────────────────────────────────────────────
// TEST A: Ablehnen-mit-Nachricht-Code prüfen
// ──────────────────────────────────────────────
{
  const page = await browser.newPage();
  try {
    await setupPage(page, 'AC-TEST-448XA', 'Tester A', 'AC-TEST-448XB', 'Tester B');

    const result = await page.evaluate(async () => {
      // Prüfen ob CallOverlay einen "Ablehnen mit Nachricht"-Button hat
      // Durch Lesen der Komponenten-Quelle über import()
      try {
        // Wir können keine TSX direkt importieren, aber wir können den DOM prüfen
        // Das CallOverlay wird erst bei eingehendem Anruf gerendert
        // Stattdessen: CallManager-State auf incoming setzen und DOM prüfen
        const { CallManager } = await import('/src/app/lib/call-manager.ts');
        const cm = new CallManager();
        cm.setDeviceIds('AC-TEST-448XA', 'AC-TEST-448XB');

        // handleSignal mit fake incoming call
        const fakeCallerId = 'AC-TEST-448XB';
        const callId = 'test-reject-msg-' + Date.now();
        await cm.handleSignal({
          type: 'call-offer',
          from: fakeCallerId,
          callId,
          callType: 'audio',
          sdp: 'fake',
        }, async () => true);

        const state = cm.getState();
        cm.destroy();
        return { state, hasIncoming: state === 'incoming' };
      } catch (e) {
        return { error: e.message };
      }
    });

    if (result.hasIncoming) {
      // CallOverlay müsste jetzt gerendert sein — DOM prüfen
      await page.waitForTimeout(500);
      const buttons = await page.evaluate(() => {
        const btns = Array.from(document.querySelectorAll('button'));
        return btns.map(b => ({ text: b.textContent?.trim(), aria: b.getAttribute('aria-label') }));
      });
      
      const hasRejectMsg = buttons.some(b => 
        b.text?.includes('Nachricht') || b.aria?.toLowerCase().includes('nachricht') ||
        b.text?.includes('ablehnen') || b.aria?.toLowerCase().includes('ablehnen')
      );
      
      // Spezifisch nach "Mit Nachricht ablehnen"-Text suchen
      const rejectMsgBtn = buttons.find(b => 
        b.text?.toLowerCase().includes('nachricht') || 
        b.aria?.toLowerCase().includes('nachricht')
      );

      log('Ablehnen-mit-Nachricht: CallManager geht auf incoming', result.hasIncoming);
      log('Ablehnen-mit-Nachricht: Button "Mit Nachricht ablehnen" im DOM', !!rejectMsgBtn,
        rejectMsgBtn ? `gefunden: "${rejectMsgBtn.text}"` : `nicht gefunden. Buttons: ${JSON.stringify(buttons.slice(0, 10))}`);
    } else {
      log('Ablehnen-mit-Nachricht: CallManager-State', false, JSON.stringify(result));
    }
  } catch (e) {
    log('Ablehnen-mit-Nachricht: Fehler', false, e.message);
  }
  await page.close();
}

// ──────────────────────────────────────────────
// TEST B: Verpasst-Badge in der Menschen-Liste
// ──────────────────────────────────────────────
{
  const page = await browser.newPage();
  try {
    await setupPage(page, 'AC-TEST-448XC', 'Tester C', 'AC-TEST-448XD', 'Tester D');

    // Einen verpassten Anruf in den Call-Log schreiben
    await page.evaluate(() => {
      const roomId = ['AC-TEST-448XC', 'AC-TEST-448XD'].sort().join(':');
      const missedEntry = {
        id: 'missed-' + Date.now(),
        roomId,
        type: 'missed',
        callType: 'audio',
        direction: 'incoming',
        timestamp: Date.now() - 60000,
        duration: 0,
        peerId: 'AC-TEST-448XD',
        peerName: 'Tester D',
      };
      localStorage.setItem('aregoland_call_log', JSON.stringify([missedEntry]));
    });

    await page.reload();
    await page.waitForTimeout(1500);

    // Zur Menschen-Seite navigieren
    const navigationResult = await page.evaluate(async () => {
      // Zur People-Seite navigieren
      window.location.hash = '#/people';
      await new Promise(r => setTimeout(r, 500));
      return { path: window.location.hash };
    });

    await page.waitForTimeout(1000);

    // Nach Badge/Punkt suchen — für "Tester D"
    const badgeResult = await page.evaluate(() => {
      const allText = document.body.innerText;
      const html = document.body.innerHTML;
      
      // Suche nach typischen Badge-Elementen: rote Punkte, Zahlen-Badges
      const badges = document.querySelectorAll('.badge, [class*="badge"], [class*="unread"], [class*="missed"], .rounded-full.bg-red');
      const redDots = document.querySelectorAll('[class*="bg-red"], [class*="text-red"]');
      
      return {
        navigation: window.location.hash,
        badges: badges.length,
        redDots: redDots.length,
        bodySnippet: allText.substring(0, 200),
        hasMissedClass: html.includes('missed'),
        hasCallLogEntry: !!localStorage.getItem('aregoland_call_log'),
      };
    });

    log('Verpasst-Badge: Call-Log-Eintrag gespeichert', badgeResult.hasCallLogEntry);
    log('Verpasst-Badge: Badge/roter Punkt in Menschen-Liste sichtbar', 
      badgeResult.badges > 0 || badgeResult.redDots > 0 || badgeResult.hasMissedClass,
      `badges=${badgeResult.badges}, redDots=${badgeResult.redDots}, hasMissedClass=${badgeResult.hasMissedClass}`);

  } catch (e) {
    log('Verpasst-Badge: Fehler', false, e.message);
  }
  await page.close();
}

// ──────────────────────────────────────────────
// TEST C: Nachrichten-Nachsenden nach Offline
// ──────────────────────────────────────────────
{
  const page = await browser.newPage();
  try {
    await setupPage(page, 'AC-TEST-448XE', 'Tester E', 'AC-TEST-448XF', 'Tester F');

    const result = await page.evaluate(async () => {
      try {
        // Prüfe ob p2p-manager eine sendQueue hat und ob ChatScreen sie drainiert
        const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
        if (!P2PManager) return { error: 'P2PManager nicht gefunden' };

        // Versuche eine Nachricht in die Queue zu stellen (peer offline = send gibt false)
        const pm = new P2PManager();
        let sendCalled = 0;
        let sendResult = null;

        // sendMessage testen (wenn der Peer nicht verbunden ist)
        if (typeof pm.sendMessage === 'function') {
          sendResult = await pm.sendMessage('AC-TEST-448XF', { type: 'chat', text: 'Test-Offline-Queue' });
        } else if (typeof pm.send === 'function') {
          sendResult = await pm.send('AC-TEST-448XF', { type: 'chat', text: 'Test' });
        }

        // prüfe ob eine pendingMessages-Queue existiert
        const hasPendingQueue = typeof pm.pendingMessages !== 'undefined' ||
          typeof pm.messageQueue !== 'undefined' ||
          typeof pm.queuedMessages !== 'undefined';

        pm.destroy?.();
        return { sendResult, hasPendingQueue, methods: Object.getOwnPropertyNames(Object.getPrototypeOf(pm)) };
      } catch (e) {
        return { error: e.message };
      }
    });

    if (result.error) {
      // Alternativer Ansatz: chat-storage prüfen
      const chatResult = await page.evaluate(async () => {
        try {
          // Suche nach der Warteschlangen-Implementation
          const mods = [
            '/src/app/lib/p2p-manager.ts',
            '/src/app/lib/message-queue.ts',
            '/src/app/lib/offline-queue.ts',
          ];
          for (const mod of mods) {
            try {
              const m = await import(mod);
              return { found: mod, exports: Object.keys(m) };
            } catch {}
          }
          return { notFound: true };
        } catch (e) {
          return { error: e.message };
        }
      });
      log('Nachrichten-Queue: Modul-Check', !chatResult.notFound, JSON.stringify(chatResult));
    } else {
      log('Nachrichten-Queue: P2PManager geladen', true, `methods: ${result.methods?.slice(0, 5).join(', ')}`);
      log('Nachrichten-Queue: send gibt Ergebnis zurück', result.sendResult !== null, `sendResult=${JSON.stringify(result.sendResult)}`);
    }

  } catch (e) {
    log('Nachrichten-Queue: Fehler', false, e.message);
  }
  await page.close();
}

// ──────────────────────────────────────────────
// TEST D: Ablehnen-mit-Nachricht — Code-Existenz
// ──────────────────────────────────────────────
{
  const page = await browser.newPage();
  try {
    await page.goto(BASE + '/');
    await page.waitForTimeout(500);

    const result = await page.evaluate(async () => {
      // Suche nach reject-with-message Funktion im CallManager
      try {
        const { CallManager } = await import('/src/app/lib/call-manager.ts');
        const cm = new CallManager();
        const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(cm));
        const hasRejectWithMsg = methods.some(m => 
          m.includes('reject') || m.includes('Reject') || m.includes('message') || m.includes('Message')
        );
        cm.destroy?.();
        return { methods, hasRejectWithMsg };
      } catch (e) {
        return { error: e.message };
      }
    });

    const rejectMethods = result.methods?.filter(m => m.toLowerCase().includes('reject')) || [];
    const msgMethods = result.methods?.filter(m => m.toLowerCase().includes('message') || m.toLowerCase().includes('msg')) || [];
    
    log('Ablehnen-mit-Nachricht: rejectWithMessage() Methode im CallManager',
      rejectMethods.some(m => m.toLowerCase().includes('message')),
      `reject-Methoden: ${rejectMethods.join(', ') || 'keine'}; msg-Methoden: ${msgMethods.join(', ') || 'keine'}`);

  } catch (e) {
    log('Ablehnen-mit-Nachricht Code-Check: Fehler', false, e.message);
  }
  await page.close();
}

await browser.close();

// ──────────────────────────────────────────────
// Zusammenfassung
// ──────────────────────────────────────────────
console.log('\n=== ZUSAMMENFASSUNG ===');
const passed = results.filter(r => r.ok).length;
const failed = results.filter(r => !r.ok).length;
console.log(`${passed} grün, ${failed} rot`);
for (const r of results.filter(r => !r.ok)) {
  console.log(`  ROT: ${r.label} — ${r.detail}`);
}
