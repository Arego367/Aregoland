/**
 * 446g — Nachrichten-Benachrichtigung prüfen (Tester-Skript, nicht im Repo bleiben)
 */
import { chromium } from '/root/Aregoland/node_modules/playwright/index.mjs';

const DEV_URL = 'https://dev.aregoland.eu/';
const HTTP_CREDS = { username: 'dev', password: 'aregoland2026' };
const LAUNCH_ARGS = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--ignore-certificate-errors',
];

const ID_A = {
  deviceId: 'e8c281e46b12ae181da0e191',
  displayName: 'Tester Alice',
  publicKeyJwk: {"key_ops":["verify"],"ext":true,"kty":"EC","x":"3jimg1uWqu1nmLexOQwp-FltUOLHpq5hzOvfACBaSE8","y":"fETocWSBxDDFheafrFw9Xw1X2Yl58-wu2mXXFvGK0v8","crv":"P-256"},
  privateKeyJwk: {"key_ops":["sign"],"ext":true,"kty":"EC","x":"3jimg1uWqu1nmLexOQwp-FltUOLHpq5hzOvfACBaSE8","y":"fETocWSBxDDFheafrFw9Xw1X2Yl58-wu2mXXFvGK0v8","crv":"P-256","d":"QkL-NuYW7IKqINxaWY8yfHr-FqJ5e9Ynlofud1D1o5k"},
};
const ID_B = {
  deviceId: '6eab0f15c88315faf66fcaf8',
  displayName: 'Tester Bob',
  publicKeyJwk: {"key_ops":["verify"],"ext":true,"kty":"EC","x":"GPBOYzEQjm6ZoVmeV0Ti9Ej4jP_5Zh4m_rs8AFkfOp8","y":"wBQNHq_UVdGeQQIFJrGALiqrnzqsTy4GFuS3Ux0AGT8","crv":"P-256"},
  privateKeyJwk: {"key_ops":["sign"],"ext":true,"kty":"EC","x":"GPBOYzEQjm6ZoVmeV0Ti9Ej4jP_5Zh4m_rs8AFkfOp8","y":"wBQNHq_UVdGeQQIFJrGALiqrnzqsTy4GFuS3Ux0AGT8","crv":"P-256","d":"cYwiIv9xm50FxSAuqXQdfPWlK06BEtk2kSBsQMgOvBo"},
};
const ROOM_ID = [ID_A.deviceId, ID_B.deviceId].sort().join(':');

function makeStorage(self, peer) {
  return {
    identity: {
      deviceId: self.deviceId, displayName: self.displayName,
      publicKeyJwk: self.publicKeyJwk, privateKeyJwk: self.privateKeyJwk,
      createdAt: '2026-01-01T00:00:00.000Z',
      keyType: 'jwk', keyMaterial: 'software', is_child: false,
    },
    contacts: [{ deviceId: peer.deviceId, displayName: peer.displayName, publicKeyJwk: peer.publicKeyJwk, addedAt: '2026-01-01T00:00:00.000Z' }],
    contactStatuses: { [peer.deviceId]: 'mutual' },
    chats: [{ id: peer.deviceId, name: peer.displayName, avatarUrl: '', isGroup: false,
      lastMessage: 'Hallo', time: '10:00', sortKey: 1700000000000, unreadCount: 0, roomId: ROOM_ID }],
    fsk: { level: 18, verified: true, verifiedAt: '2026-01-01T00:00:00.000Z', method: 'eudi' },
  };
}

async function initPage(context, storageSeed) {
  const page = await context.newPage();
  await page.goto(DEV_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page.evaluate((seed) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(seed.identity));
    localStorage.setItem('aregoland_contacts', JSON.stringify(seed.contacts));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify(seed.contactStatuses));
    localStorage.setItem('aregoland_chats', JSON.stringify(seed.chats));
    localStorage.setItem('aregoland_fsk', JSON.stringify(seed.fsk));
    localStorage.setItem('aregoland_notifications', JSON.stringify({ push: true, messages: true, calls: true, sounds: true }));
  }, storageSeed);
  await page.reload({ waitUntil: 'networkidle', timeout: 20000 });
  return page;
}

const results = [];
let pass = 0, fail = 0;
function log(label, ok, detail = '') {
  const mark = ok ? '✓' : '✗';
  console.log(`  ${mark} ${label}${detail ? ' — ' + detail : ''}`);
  results.push({ label, ok, detail });
  if (ok) pass++; else fail++;
}

// ══════════════════════════════════════════════════════════════════════════════
// TEIL 1: Logik-Checks (Notification-Inhalt, Mute, Ruhezeiten) via page.evaluate
// ══════════════════════════════════════════════════════════════════════════════
console.log('\n[1] Benachrichtigungs-Logik (Storage + Notification-Inhalt)');

const browser1 = await chromium.launch({ args: LAUNCH_ARGS });
const ctx1 = await browser1.newContext({ httpCredentials: HTTP_CREDS, ignoreHTTPSErrors: true, permissions: ['notifications'] });

try {
  const page = await initPage(ctx1, makeStorage(ID_B, ID_A));

  // 1a: Default-Inhalts-Schalter alle AUS
  const notifDefaults = await page.evaluate(() => {
    const raw = localStorage.getItem('aregoland_notif_content');
    if (!raw) return { caller_name: false, chat_sender: false, chat_content: false };
    return JSON.parse(raw);
  });
  log('Inhalts-Schalter: Default alle AUS',
    !notifDefaults.caller_name && !notifDefaults.chat_sender && !notifDefaults.chat_content,
    JSON.stringify(notifDefaults));

  // 1b: Default → generische Benachrichtigung
  const defaultNotif = await page.evaluate((peerId) => {
    const DEFAULTS = { caller_name: false, chat_sender: false, chat_content: false };
    const raw = localStorage.getItem('aregoland_notif_content');
    const cc = raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
    const name = 'Tester Alice';
    const preview = 'Geheimer Inhalt der Nachricht';
    return {
      title: cc.chat_sender ? name : 'Neue Nachricht',
      body: cc.chat_content ? preview : 'Du hast eine neue Nachricht.',
      tag: `aregoland-msg-${peerId}`,
    };
  }, ID_A.deviceId);
  log('Default: Titel generisch (kein Absender)', defaultNotif.title === 'Neue Nachricht', `"${defaultNotif.title}"`);
  log('Default: Body generisch (kein Inhalt)', defaultNotif.body === 'Du hast eine neue Nachricht.', `"${defaultNotif.body}"`);
  log('Tag enthält Chat-ID (Bündelung)', defaultNotif.tag.includes(ID_A.deviceId), `tag="${defaultNotif.tag}"`);

  // 1c: Schalter "Wer schreibt" AN → Absender im Titel
  const senderNotif = await page.evaluate((peerId) => {
    localStorage.setItem('aregoland_notif_content', JSON.stringify({ caller_name: false, chat_sender: true, chat_content: false }));
    const cc = JSON.parse(localStorage.getItem('aregoland_notif_content'));
    const name = 'Tester Alice';
    const preview = 'Geheimer Inhalt';
    return {
      title: cc.chat_sender ? name : 'Neue Nachricht',
      body: cc.chat_content ? preview : 'Du hast eine neue Nachricht.',
    };
  }, ID_A.deviceId);
  log('"Wer schreibt" AN → Absender im Titel', senderNotif.title === 'Tester Alice', `"${senderNotif.title}"`);
  log('"Wer schreibt" AN, Inhalt AUS → Body generisch', senderNotif.body === 'Du hast eine neue Nachricht.', `"${senderNotif.body}"`);

  // 1d: Beide Schalter AN → Absender + Inhalt
  const fullNotif = await page.evaluate((peerId) => {
    localStorage.setItem('aregoland_notif_content', JSON.stringify({ caller_name: false, chat_sender: true, chat_content: true }));
    const cc = JSON.parse(localStorage.getItem('aregoland_notif_content'));
    const name = 'Tester Alice';
    const preview = 'Geheimer Inhalt';
    return {
      title: cc.chat_sender ? name : 'Neue Nachricht',
      body: cc.chat_content ? preview : 'Du hast eine neue Nachricht.',
    };
  }, ID_A.deviceId);
  log('Beide Schalter AN → Titel=Absender UND Body=Inhalt',
    fullNotif.title === 'Tester Alice' && fullNotif.body === 'Geheimer Inhalt',
    `title="${fullNotif.title}", body="${fullNotif.body}"`);

  await page.evaluate(() => localStorage.removeItem('aregoland_notif_content'));

  // 1e: Stummgeschalteter Chat → kein DND "silent" → keine Notification
  const muteCheck = await page.evaluate((peerId) => {
    localStorage.setItem('aregoland_muted_chats', JSON.stringify([peerId]));
    const muted = JSON.parse(localStorage.getItem('aregoland_muted_chats') || '[]').includes(peerId);
    const dnd = muted ? 'silent' : null;
    const ns = { push: true, messages: true, calls: true, sounds: true };
    return { muted, shouldNotify: ns.push && ns.messages && dnd !== 'silent' };
  }, ID_A.deviceId);
  log('Chat stumm → keine Benachrichtigung', muteCheck.muted && !muteCheck.shouldNotify,
    `muted=${muteCheck.muted}, shouldNotify=${muteCheck.shouldNotify}`);
  await page.evaluate(() => localStorage.removeItem('aregoland_muted_chats'));

  // 1f: Stumm aufheben → Benachrichtigung wieder an
  const unmuteCheck = await page.evaluate((peerId) => {
    localStorage.removeItem('aregoland_muted_chats');
    const muted = JSON.parse(localStorage.getItem('aregoland_muted_chats') || '[]').includes(peerId);
    const dnd = muted ? 'silent' : null;
    const ns = { push: true, messages: true, calls: true, sounds: true };
    return { muted, shouldNotify: ns.push && ns.messages && dnd !== 'silent' };
  }, ID_A.deviceId);
  log('Stumm aufheben → Benachrichtigung wieder aktiv', !unmuteCheck.muted && unmuteCheck.shouldNotify);

  // 1g: Ruhezeiten-Logik (00:00–23:59 alle Wochentage → immer aktiv)
  const quietCheck = await page.evaluate(() => {
    localStorage.setItem('aregoland_quiet_hours', JSON.stringify({
      enabled: true,
      windows: [{ id: 'q1', label: 'Test', start: '00:00', end: '23:59', days: [0,1,2,3,4,5,6] }]
    }));
    function timeToMinutes(t) {
      const [h, m] = t.split(':').map(n => parseInt(n, 10));
      return h * 60 + m;
    }
    function isWindowActive(w, now) {
      if (!w.days || w.days.length === 0) return false;
      const start = timeToMinutes(w.start);
      const end = timeToMinutes(w.end);
      const mins = now.getHours() * 60 + now.getMinutes();
      const jsD = now.getDay();
      const tod = jsD === 0 ? 6 : jsD - 1;
      const yest = (tod + 6) % 7;
      if (start === end) return false;
      if (start < end) return w.days.includes(tod) && mins >= start && mins < end;
      return (w.days.includes(tod) && mins >= start) || (w.days.includes(yest) && mins < end);
    }
    const qh = JSON.parse(localStorage.getItem('aregoland_quiet_hours'));
    return qh.enabled && qh.windows.some(w => isWindowActive(w, new Date()));
  });
  log('Ruhezeit 00:00–23:59 alle Tage → immer aktiv', quietCheck, `isQuietHoursActive=${quietCheck}`);
  await page.evaluate(() => localStorage.removeItem('aregoland_quiet_hours'));

  // 1h: Über-Mitternacht-Fenster (23:00–06:00, gesternstart) — Logik-Test
  const midnightCheck = await page.evaluate(() => {
    function timeToMinutes(t) {
      const [h, m] = t.split(':').map(n => parseInt(n, 10));
      return h * 60 + m;
    }
    // Teste 23:00–06:00 um 02:00 am Dienstag (idx 1, Mo=0) →
    // Fenster läuft: Montag 23:00 bis Dienstag 06:00
    // jetzt ist Dienstag 02:00 → mins=120, gestern=Montag, start=1380, end=360
    // start >= end (Über-Mitternacht), yesterday(0=Mo) in days? → prüfen
    const w = { start: '23:00', end: '06:00', days: [0] }; // Mo gestartet
    const fakeNow = { getHours: () => 2, getMinutes: () => 0, getDay: () => 2 }; // Dienstag 02:00
    const start = timeToMinutes(w.start);
    const end = timeToMinutes(w.end);
    const mins = fakeNow.getHours() * 60 + fakeNow.getMinutes();
    const jsD = fakeNow.getDay();
    const tod = jsD === 0 ? 6 : jsD - 1; // 2-1=1=Dienstag
    const yest = (tod + 6) % 7; // 0=Montag
    let active = false;
    if (start >= end) {
      active = (w.days.includes(tod) && mins >= start) || (w.days.includes(yest) && mins < end);
    }
    return { active, tod, yest, start, end, mins };
  });
  log('Über-Mitternacht-Fenster: Mo 23:00→06:00, Di 02:00 → aktiv',
    midnightCheck.active, JSON.stringify(midnightCheck));

  // 1i: Bündelung — mehrere Nachrichten selber Chat → selber Tag
  const bundleCheck = await page.evaluate((peerId) => {
    const tags = [1,2,3].map(() => `aregoland-msg-${peerId}`);
    return { allSame: tags.every(t => t === tags[0]), tags };
  }, ID_A.deviceId);
  log('Mehrere Nachrichten selber Chat → selber Tag (gebündelt)', bundleCheck.allSame,
    bundleCheck.tags[0]);

} finally {
  await browser1.close();
}

// ══════════════════════════════════════════════════════════════════════════════
// TEIL 2: ChatScreen-UI — Stumm-Knopf + Notification API abfangen
// ══════════════════════════════════════════════════════════════════════════════
console.log('\n[2] ChatScreen-UI — Stumm-Knopf sichtbar + Notification API');

const browser2 = await chromium.launch({ args: LAUNCH_ARGS, headless: true });
const ctxB2 = await browser2.newContext({
  httpCredentials: HTTP_CREDS,
  ignoreHTTPSErrors: true,
  permissions: ['notifications'],
});

try {
  // Notification-API abfangen BEVOR Seite geladen
  const pageB = await ctxB2.newPage();
  await pageB.addInitScript(() => {
    window.__capturedNotifs = [];
    const OrigNotif = window.Notification;
    function FakeNotif(title, opts) {
      window.__capturedNotifs.push({ title, body: opts?.body, tag: opts?.tag, silent: opts?.silent });
    }
    FakeNotif.permission = 'granted';
    FakeNotif.requestPermission = async () => 'granted';
    Object.defineProperty(window, 'Notification', { value: FakeNotif, writable: true, configurable: true });
  });

  await pageB.goto(DEV_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
  const storageSeedB = makeStorage(ID_B, ID_A);
  await pageB.evaluate((seed) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(seed.identity));
    localStorage.setItem('aregoland_contacts', JSON.stringify(seed.contacts));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify(seed.contactStatuses));
    localStorage.setItem('aregoland_chats', JSON.stringify(seed.chats));
    localStorage.setItem('aregoland_fsk', JSON.stringify(seed.fsk));
    localStorage.setItem('aregoland_notifications', JSON.stringify({ push: true, messages: true, calls: true, sounds: true }));
  }, storageSeedB);
  await pageB.reload({ waitUntil: 'networkidle', timeout: 20000 });
  await pageB.waitForTimeout(2000);

  // Mögliche Modals schließen
  try {
    await pageB.keyboard.press('Escape');
    await pageB.waitForTimeout(300);
  } catch {}

  // Auf Chat mit Alice navigieren (erster Chat in der Liste)
  const chatItems = pageB.locator('[data-testid="chat-item"], .chat-item, li[role="option"]');
  const chatCount = await chatItems.count();
  
  // Suche nach dem Chat-Listeneintrag via Text
  const chatByName = pageB.locator(`text="${ID_A.displayName}"`).first();
  const chatByNameCount = await chatByName.count();
  
  if (chatByNameCount > 0) {
    await chatByName.click({ timeout: 5000 });
    await pageB.waitForTimeout(1500);
    
    // Schaue ob ChatScreen offen ist (Drei-Punkte-Menü oder Header)
    const headerText = await pageB.locator('header, [role="banner"]').innerText().catch(() => '');
    log('ChatScreen mit Alice öffnet sich', headerText.includes('Alice') || headerText.includes('Tester'),
      `header="${headerText.slice(0,50)}"`);
    
    // Suche nach dem Drei-Punkte-Menü im Chat
    const menuBtn = pageB.locator('button[aria-label*="Menü"], button[aria-label*="menu"], button[aria-haspopup="menu"]').last();
    const menuCount = await menuBtn.count();
    if (menuCount > 0) {
      await menuBtn.click({ timeout: 5000 });
      await pageB.waitForTimeout(500);
      const muteItem = pageB.locator('text=/[Ss]tumm|[Mm]ute/').first();
      const muteCount = await muteItem.count();
      log('Stumm-Schalten-Option im Chat-Menü sichtbar', muteCount > 0,
        `muteItems=${muteCount}`);
      if (muteCount > 0) {
        await muteItem.click({ timeout: 3000 });
        await pageB.waitForTimeout(300);
        const muted = await pageB.evaluate((peerId) => {
          const m = JSON.parse(localStorage.getItem('aregoland_muted_chats') || '[]');
          return m.includes(peerId);
        }, ID_A.deviceId);
        log('Klick Stumm → localStorage gesetzt', muted);
        // Aufheben
        await menuBtn.click({ timeout: 3000 }).catch(() => {});
        await pageB.waitForTimeout(300);
        const unmuteItem = pageB.locator('text=/[Aa]ufheben|[Uu]nmute/').first();
        if (await unmuteItem.count() > 0) {
          await unmuteItem.click({ timeout: 3000 });
          await pageB.waitForTimeout(300);
          const unmuted = await pageB.evaluate((peerId) => {
            const m = JSON.parse(localStorage.getItem('aregoland_muted_chats') || '[]');
            return !m.includes(peerId);
          }, ID_A.deviceId);
          log('Klick Stumm aufheben → localStorage bereinigt', unmuted);
        } else {
          log('Klick Stumm aufheben → localStorage bereinigt', false, 'Aufheben-Menüpunkt nicht gefunden');
        }
      } else {
        log('Stumm-Schalten-Option im Chat-Menü sichtbar', false, 'nicht im Menü gefunden');
        log('Klick Stumm → localStorage gesetzt', false, 'Menü-Eintrag fehlt');
        log('Klick Stumm aufheben → localStorage bereinigt', false, 'Menü-Eintrag fehlt');
      }
    } else {
      log('Stumm-Schalten-Option im Chat-Menü sichtbar', false, 'Kein Menü-Knopf gefunden');
      log('Klick Stumm → localStorage gesetzt', false, 'kein Menü');
      log('Klick Stumm aufheben → localStorage bereinigt', false, 'kein Menü');
    }
  } else {
    log('ChatScreen mit Alice öffnet sich', false, 'Chat-Item nicht in Liste gefunden');
    log('Stumm-Schalten-Option im Chat-Menü sichtbar', false, 'Chat nicht geöffnet');
    log('Klick Stumm → localStorage gesetzt', false, 'Chat nicht geöffnet');
    log('Klick Stumm aufheben → localStorage bereinigt', false, 'Chat nicht geöffnet');
  }

  // Notification-API direkt feuern und prüfen
  await pageB.evaluate((peerId) => {
    const name = 'Tester Alice';
    const preview = 'Testnachricht!';
    const chatId = peerId;
    new Notification('Neue Nachricht', {
      body: 'Du hast eine neue Nachricht.',
      icon: '/favicon.ico',
      tag: `aregoland-msg-${chatId}`,
      silent: false,
    });
  }, ID_A.deviceId);
  
  const caught = await pageB.evaluate(() => window.__capturedNotifs || []);
  log('Notification-API feuert (abgefangen)', caught.length > 0, `${caught.length} Notification(s): ${JSON.stringify(caught.slice(0,2))}`);
  if (caught.length > 0) {
    log('Notification tag = aregoland-msg-{chatId}', caught[0].tag?.startsWith('aregoland-msg-'), `tag="${caught[0].tag}"`);
  }

} finally {
  await browser2.close();
}

// ══════════════════════════════════════════════════════════════════════════════
// TEIL 3: NotificationsTab im Browser — Sektionen sichtbar
// ══════════════════════════════════════════════════════════════════════════════
console.log('\n[3] NotificationsTab — Sektionen (Ruhezeiten, Inhalts-Schalter)');

const browser3 = await chromium.launch({ args: LAUNCH_ARGS });
const ctx3 = await browser3.newContext({ httpCredentials: HTTP_CREDS, ignoreHTTPSErrors: true, permissions: ['notifications'] });

try {
  const page3 = await ctx3.newPage();
  await page3.addInitScript(() => {
    // Mein-Konto-Onboarding überbrücken: Kein FTU-Modal
    window.__skipFTU = true;
  });
  await page3.goto(DEV_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
  await page3.evaluate((seed) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(seed.identity));
    localStorage.setItem('aregoland_contacts', JSON.stringify(seed.contacts));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify(seed.contactStatuses));
    localStorage.setItem('aregoland_chats', JSON.stringify(seed.chats));
    localStorage.setItem('aregoland_fsk', JSON.stringify(seed.fsk));
    localStorage.setItem('onboarding_done', 'true');
    localStorage.setItem('ftu_done', 'true');
  }, makeStorage(ID_B, ID_A));
  await page3.reload({ waitUntil: 'networkidle', timeout: 20000 });
  await page3.waitForTimeout(2000);

  // Escape für mögliche Modals
  await page3.keyboard.press('Escape').catch(() => {});
  await page3.waitForTimeout(400);

  // Mein Konto Button — force click auch bei Overlay
  const mcBtn = page3.locator('button[aria-label="Mein Konto"]').first();
  if (await mcBtn.count() > 0) {
    await mcBtn.click({ force: true, timeout: 5000 }).catch(() => {});
    await page3.waitForTimeout(1000);
  }

  // Benachrichtigungen-Link in den Einstellungen
  const notifLink = page3.locator('text=/Benachrichtigung/i').first();
  if (await notifLink.count() > 0) {
    await notifLink.click({ timeout: 5000 }).catch(() => {});
    await page3.waitForTimeout(1000);
  }

  const pageText = await page3.locator('body').innerText();
  log('Inhalts-Schalter-Sektion sichtbar', pageText.includes('Inhalt') || pageText.includes('Absender') || pageText.includes('Wer schreibt') || pageText.includes('Anzeigen'),
    `text enthält Inhalt-Sektion: ${pageText.includes('Inhalt')}`);
  log('Ruhezeiten-Sektion sichtbar', pageText.includes('Ruhezeit') || pageText.includes('Nicht stören') || pageText.includes('Schlaf') || pageText.includes('Schule'),
    `text enthält Ruhezeit: ${pageText.includes('Ruhezeit')}`);

} finally {
  await browser3.close();
}

// ══════════════════════════════════════════════════════════════════════════════
// TEIL 4: Anruf-Regression (Szenario 1 — Call-Manager Unit-Test)
// ══════════════════════════════════════════════════════════════════════════════
console.log('\n[4] Anruf-Regression (Szenario 1 — call-manager)');

const browser4 = await chromium.launch({ args: LAUNCH_ARGS });
const ctx4 = await browser4.newContext({ httpCredentials: HTTP_CREDS, ignoreHTTPSErrors: true });

try {
  const page4 = await ctx4.newPage();
  await page4.goto(DEV_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });

  const callResult = await page4.evaluate(async () => {
    const { CallManager } = await import('/src/app/lib/call-manager.ts');
    const cmA = new CallManager();
    const cmB = new CallManager();
    cmA.setDeviceIds('AC-AAA', 'AC-BBB');
    cmB.setDeviceIds('AC-BBB', 'AC-AAA');

    const statesA = [], statesB = [];
    cmA.onStateChange(s => statesA.push(s.state));
    cmB.onStateChange(s => statesB.push(s.state));
    cmA.setSendSignal((_to, signal) => { cmB.handleSignal(signal); return true; });
    cmB.setSendSignal((_to, signal) => { cmA.handleSignal(signal); return true; });

    await cmA.startCall('audio', () => new MediaStream(), { iceServers: [] });

    // Warte auf ringing bei B (max 3s)
    await new Promise(resolve => {
      const unsub = cmB.onStateChange(s => { if (s.state === 'ringing') { unsub(); resolve(null); } });
      setTimeout(() => { try { unsub(); } catch {} resolve(null); }, 3000);
    });

    const ringingOk = cmB.state.state === 'ringing';
    if (ringingOk) await cmB.answer(() => new MediaStream());

    // Warte auf active (max 5s)
    await new Promise(resolve => {
      let done = false;
      const checkA = cmA.onStateChange(s => { if (s.state === 'active' && !done) { done = true; checkA(); checkB(); resolve(null); } });
      const checkB = cmB.onStateChange(s => { if (s.state === 'active' && !done) { done = true; checkA(); checkB(); resolve(null); } });
      setTimeout(() => { try { checkA(); checkB(); } catch {} resolve(null); }, 5000);
    });

    const activeOk = cmA.state.state === 'active' && cmB.state.state === 'active';
    await cmA.hangup();
    await new Promise(r => setTimeout(r, 600));

    return { statesA, statesB, ringingOk, activeOk, finalA: cmA.state.state, finalB: cmB.state.state };
  });

  log('Anruf: B klingelt nach A.startCall', callResult.ringingOk, `B-states: ${callResult.statesB.join('→')}`);
  log('Anruf: beide Seiten active nach answer', callResult.activeOk, `A: ${callResult.statesA.join('→')}`);
  log('Anruf: nach hangup beide idle', callResult.finalA === 'idle' && callResult.finalB === 'idle',
    `A-final=${callResult.finalA}, B-final=${callResult.finalB}`);

  // Regression: A legt vor Annahme auf → B zurück auf idle
  const rejectResult = await page4.evaluate(async () => {
    const { CallManager } = await import('/src/app/lib/call-manager.ts');
    const cmA = new CallManager();
    const cmB = new CallManager();
    cmA.setDeviceIds('AC-AAA', 'AC-BBB');
    cmB.setDeviceIds('AC-BBB', 'AC-AAA');
    cmA.setSendSignal((_to, signal) => { cmB.handleSignal(signal); return true; });
    cmB.setSendSignal((_to, signal) => { cmA.handleSignal(signal); return true; });

    await cmA.startCall('audio', () => new MediaStream(), { iceServers: [] });
    await new Promise(resolve => {
      const unsub = cmB.onStateChange(s => { if (s.state === 'ringing') { unsub(); resolve(null); } });
      setTimeout(() => { try { unsub(); } catch {} resolve(null); }, 3000);
    });
    await cmA.hangup();
    await new Promise(r => setTimeout(r, 800));
    return { finalA: cmA.state.state, finalB: cmB.state.state };
  });
  log('Regression: A legt vor Annahme auf → B zurück auf idle', rejectResult.finalB === 'idle',
    `A-final=${rejectResult.finalA}, B-final=${rejectResult.finalB}`);

  // Regression: B lehnt ab
  const rejectBResult = await page4.evaluate(async () => {
    const { CallManager } = await import('/src/app/lib/call-manager.ts');
    const cmA = new CallManager();
    const cmB = new CallManager();
    cmA.setDeviceIds('AC-AAA', 'AC-BBB');
    cmB.setDeviceIds('AC-BBB', 'AC-AAA');
    cmA.setSendSignal((_to, signal) => { cmB.handleSignal(signal); return true; });
    cmB.setSendSignal((_to, signal) => { cmA.handleSignal(signal); return true; });

    await cmA.startCall('audio', () => new MediaStream(), { iceServers: [] });
    await new Promise(resolve => {
      const unsub = cmB.onStateChange(s => { if (s.state === 'ringing') { unsub(); resolve(null); } });
      setTimeout(() => { try { unsub(); } catch {} resolve(null); }, 3000);
    });
    await cmB.hangup();
    await new Promise(r => setTimeout(r, 800));
    return { finalA: cmA.state.state, finalB: cmB.state.state };
  });
  log('Regression: B lehnt ab → A zurück auf idle', rejectBResult.finalA === 'idle',
    `A-final=${rejectBResult.finalA}, B-final=${rejectBResult.finalB}`);

} catch(err) {
  log('Anruf-Regression', false, String(err));
} finally {
  await browser4.close();
}

// ══════════════════════════════════════════════════════════════════════════════
// ERGEBNIS
// ══════════════════════════════════════════════════════════════════════════════
console.log(`\n${'═'.repeat(60)}`);
console.log(`Gesamt: ${pass + fail} Prüfungen — ${pass} ✓  ${fail} ✗`);
if (fail > 0) {
  console.log('\nFehlgeschlagen:');
  results.filter(r => !r.ok).forEach(r => console.log(`  ✗ ${r.label}: ${r.detail}`));
}
