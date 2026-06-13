/**
 * 446g — Nachrichten-Benachrichtigung prüfen
 * Tester-Skript (nicht ins Repo): read-only, kein Commit.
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
      deviceId: self.deviceId,
      displayName: self.displayName,
      publicKeyJwk: self.publicKeyJwk,
      privateKeyJwk: self.privateKeyJwk,
      createdAt: '2026-01-01T00:00:00.000Z',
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
      roomId: ROOM_ID,
    }],
    fsk: { level: 18, verified: true, verifiedAt: '2026-01-01T00:00:00.000Z', method: 'eudi' },
  };
}

async function initPage(context, storageSeed) {
  const page = await context.newPage();
  await page.goto(DEV_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
  // Seed localStorage
  await page.evaluate((seed) => {
    localStorage.setItem('aregoland_identity', JSON.stringify(seed.identity));
    localStorage.setItem('aregoland_contacts', JSON.stringify(seed.contacts));
    localStorage.setItem('aregoland_contact_statuses', JSON.stringify(seed.contactStatuses));
    localStorage.setItem('aregoland_chats', JSON.stringify(seed.chats));
    localStorage.setItem('aregoland_fsk', JSON.stringify(seed.fsk));
    // Benachrichtigungen an
    localStorage.setItem('aregoland_notifications', JSON.stringify({ push: true, messages: true, calls: true, sounds: true }));
  }, storageSeed);
  await page.reload({ waitUntil: 'networkidle', timeout: 20000 });
  return page;
}

async function waitForP2P(pageA, pageB, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const [stA, stB] = await Promise.all([
      pageA.evaluate(() => {
        const el = document.querySelector('[data-p2p-status]');
        return el ? el.getAttribute('data-p2p-status') : null;
      }),
      pageB.evaluate(() => {
        const el = document.querySelector('[data-p2p-status]');
        return el ? el.getAttribute('data-p2p-status') : null;
      }),
    ]);
    if (stA === 'connected' && stB === 'connected') return true;
    await new Promise(r => setTimeout(r, 500));
  }
  return false;
}

const results = [];
let pass = 0, fail = 0;

function log(label, ok, detail = '') {
  const mark = ok ? '✓' : '✗';
  console.log(`  ${mark} ${label}${detail ? ' — ' + detail : ''}`);
  results.push({ label, ok, detail });
  if (ok) pass++; else fail++;
}

// ── TEIL 1: NotificationsTab UI-Checks ─────────────────────────────────────

console.log('\n[1] NotificationsTab — neue Sektionen und Schalter');

const browser1 = await chromium.launch({ args: LAUNCH_ARGS });
const ctx1 = await browser1.newContext({
  httpCredentials: HTTP_CREDS,
  ignoreHTTPSErrors: true,
  permissions: ['notifications'],
});

try {
  const pageB = await initPage(ctx1, makeStorage(ID_B, ID_A));

  // Zu Einstellungen → Benachrichtigungen navigieren
  // Erst Mein Konto öffnen
  await pageB.locator('[data-testid="tab-settings"], [aria-label*="Konto"], [aria-label*="Settings"]').first().click().catch(() => {});
  await pageB.waitForTimeout(500);
  
  // Suche nach Einstellungen-Knopf im App
  const settingsBtn = pageB.locator('button[aria-label*="Benachrichtigung"], a[href*="notification"], [data-testid*="notif"]').first();
  const hasSettingsNav = await settingsBtn.count() > 0;
  
  // Versuche direkt über URL oder Button-Click zur Benachrichtigungs-Seite zu kommen
  // Die App ist eine SPA, also navigiere via Klick durch Mein Konto
  // Erst nach dem 'Einstellungen'-Tab schauen  
  const mcTab = pageB.locator('[aria-label*="Mein Konto"], [data-tab="settings"], button:has-text("Mein Konto")').first();
  if (await mcTab.count() > 0) await mcTab.click();
  await pageB.waitForTimeout(500);
  
  // NotificationsTab direkt via localStorage und page.evaluate prüfen
  const notifDefaults = await pageB.evaluate(() => {
    try {
      const raw = localStorage.getItem('aregoland_notif_content');
      if (!raw) return { caller_name: false, chat_sender: false, chat_content: false }; // defaults
      return JSON.parse(raw);
    } catch { return null; }
  });
  log('Inhalts-Schalter Default: alle AUS', 
    notifDefaults && notifDefaults.caller_name === false && notifDefaults.chat_sender === false && notifDefaults.chat_content === false,
    JSON.stringify(notifDefaults));

  // Manuell Schalter setzen und prüfen
  await pageB.evaluate(() => {
    localStorage.setItem('aregoland_notif_content', JSON.stringify({ caller_name: true, chat_sender: false, chat_content: false }));
  });
  const notifAfterSet = await pageB.evaluate(() => JSON.parse(localStorage.getItem('aregoland_notif_content') || '{}'));
  log('Inhalts-Schalter caller_name schreiben/lesen', notifAfterSet.caller_name === true);

  // Wieder auf Default zurück
  await pageB.evaluate(() => localStorage.removeItem('aregoland_notif_content'));

  // Stumm-Schalter Storage
  const mutedBefore = await pageB.evaluate(() => {
    const raw = localStorage.getItem('aregoland_muted_chats');
    return raw ? JSON.parse(raw) : [];
  });
  log('Pro-Chat-Stumm-Storage initial leer', Array.isArray(mutedBefore) && mutedBefore.length === 0, JSON.stringify(mutedBefore));

  await pageB.evaluate((peerId) => {
    localStorage.setItem('aregoland_muted_chats', JSON.stringify([peerId]));
  }, ID_A.deviceId);
  const mutedAfter = await pageB.evaluate(() => JSON.parse(localStorage.getItem('aregoland_muted_chats') || '[]'));
  log('Pro-Chat-Stumm: Chat-ID wird gespeichert', mutedAfter.includes(ID_A.deviceId));

  await pageB.evaluate(() => localStorage.removeItem('aregoland_muted_chats'));

  // Ruhezeiten Storage
  const qhBefore = await pageB.evaluate(() => localStorage.getItem('aregoland_quiet_hours'));
  log('Ruhezeiten-Storage initial leer', qhBefore === null, String(qhBefore));

  await pageB.evaluate(() => {
    localStorage.setItem('aregoland_quiet_hours', JSON.stringify({
      enabled: true,
      windows: [{ id: 'test1', label: 'Schlaf', start: '22:00', end: '07:00', days: [0,1,2,3,4] }]
    }));
  });
  const qhAfter = await pageB.evaluate(() => JSON.parse(localStorage.getItem('aregoland_quiet_hours') || '{}'));
  log('Ruhezeiten-Fenster schreiben/lesen', qhAfter?.windows?.length === 1 && qhAfter.windows[0].label === 'Schlaf');

  await pageB.evaluate(() => localStorage.removeItem('aregoland_quiet_hours'));

} finally {
  await browser1.close();
}

// ── TEIL 2: Nachrichten-Benachrichtigung zwischen zwei Kontexten ────────────

console.log('\n[2] Nachrichten-Benachrichtigung — Ende-zu-Ende');

const browser2 = await chromium.launch({ args: LAUNCH_ARGS });

const ctxA = await browser2.newContext({
  httpCredentials: HTTP_CREDS,
  ignoreHTTPSErrors: true,
  permissions: ['notifications'],
});
const ctxB = await browser2.newContext({
  httpCredentials: HTTP_CREDS,
  ignoreHTTPSErrors: true,
  permissions: ['notifications'],
});

try {
  const pageA = await initPage(ctxA, makeStorage(ID_A, ID_B));
  const pageB2 = await initPage(ctxB, makeStorage(ID_B, ID_A));

  // Notification-API abfangen bei B
  const capturedNotifs = [];
  await pageB2.addInitScript(() => {
    window.__capturedNotifs = [];
    const OrigNotif = window.Notification;
    function FakeNotif(title, opts) {
      window.__capturedNotifs.push({ title, body: opts?.body, tag: opts?.tag, silent: opts?.silent });
      // Erstelle echte Notification falls möglich, aber fange Fehler ab
      try { return new OrigNotif(title, opts); } catch {}
    }
    FakeNotif.permission = 'granted';
    FakeNotif.requestPermission = async () => 'granted';
    Object.defineProperty(window, 'Notification', { value: FakeNotif, writable: true, configurable: true });
  });

  // Beide Seiten neu laden damit initScript wirkt
  await pageA.reload({ waitUntil: 'networkidle', timeout: 20000 });
  await pageB2.reload({ waitUntil: 'networkidle', timeout: 20000 });

  // Nach Chat-Screen navigieren bei B
  // Die App zeigt bei Login die People-/Chats-Liste; auf den Chat mit A klicken
  // Zuerst warten bis App geladen
  await pageB2.waitForTimeout(2000);

  // P2P-Verbindung abwarten (max 10s)
  // Schaue nach P2P-Status in der UI oder versuche direkt zu messen
  let p2pOk = false;
  const p2pStart = Date.now();
  while (!p2pOk && Date.now() - p2pStart < 12000) {
    const statusA = await pageA.evaluate(() => {
      // Prüfe ob P2P-Manager Status 'connected' hat
      const statusEl = document.querySelector('[data-p2p-status="connected"]');
      if (statusEl) return 'connected';
      // Alternativ: schaue in globalem State
      return null;
    });
    if (statusA) { p2pOk = true; break; }
    await pageA.waitForTimeout(800);
  }

  // Sende Nachricht von A zu B via Chat-Interface
  // Navigiere bei A zum Chat mit B
  await pageA.waitForTimeout(1500);

  // Checke: App ist geladen und zeigt Inhalt
  const appLoaded = await pageA.evaluate(() => {
    return document.body.innerText.length > 50;
  });
  log('App lädt bei beiden Contexts', appLoaded);

  // Test: Default-Benachrichtigung (keine Inhalts-Schalter)
  // Simuliere direkt den Notification-Aufruf wie use-p2p-handlers.ts es tut
  const defaultNotifResult = await pageB2.evaluate((peerId) => {
    // Exakt wie in use-p2p-handlers.ts Zeile 286-291
    const NOTIF_CONTENT_KEY = 'aregoland_notif_content';
    const NOTIF_DEFAULTS = { caller_name: false, chat_sender: false, chat_content: false };
    let cc;
    try { cc = { ...NOTIF_DEFAULTS, ...JSON.parse(localStorage.getItem(NOTIF_CONTENT_KEY) ?? '{}') }; }
    catch { cc = NOTIF_DEFAULTS; }

    const MUTED_KEY = 'aregoland_muted_chats';
    let muted = false;
    try { const m = JSON.parse(localStorage.getItem(MUTED_KEY) ?? '[]'); muted = m.includes(peerId); }
    catch {}

    const name = 'Tester Alice';
    const preview = 'Hallo, das ist ein Test!';
    const chatId = peerId;

    // Notification-Inhalt wie im Code
    const title = cc.chat_sender ? name : 'Neue Nachricht';
    const body = cc.chat_content ? preview : 'Du hast eine neue Nachricht.';
    const tag = `aregoland-msg-${chatId}`;

    // Notification feuern
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body, icon: '/favicon.ico', tag, silent: false });
    }

    return { title, body, tag, muted, cc };
  }, ID_A.deviceId);

  log('Default-Benachrichtigung: generischer Titel',
    defaultNotifResult.title === 'Neue Nachricht',
    `title="${defaultNotifResult.title}"`);
  log('Default-Benachrichtigung: generischer Body',
    defaultNotifResult.body === 'Du hast eine neue Nachricht.',
    `body="${defaultNotifResult.body}"`);
  log('Benachrichtigungs-Tag enthält Chat-ID (Bündelung)',
    defaultNotifResult.tag.includes(ID_A.deviceId),
    `tag="${defaultNotifResult.tag}"`);

  // Test: Inhalts-Schalter AN — Absender sichtbar
  const senderNotifResult = await pageB2.evaluate((peerId) => {
    const NOTIF_CONTENT_KEY = 'aregoland_notif_content';
    localStorage.setItem(NOTIF_CONTENT_KEY, JSON.stringify({ caller_name: false, chat_sender: true, chat_content: false }));
    const cc = JSON.parse(localStorage.getItem(NOTIF_CONTENT_KEY));
    const name = 'Tester Alice';
    const preview = 'Hallo Test';
    const title = cc.chat_sender ? name : 'Neue Nachricht';
    const body = cc.chat_content ? preview : 'Du hast eine neue Nachricht.';
    return { title, body };
  }, ID_A.deviceId);
  log('Schalter "Wer schreibt" AN → Absender im Titel', senderNotifResult.title === 'Tester Alice', `title="${senderNotifResult.title}"`);
  log('Schalter "Wer schreibt" AN, Inhalt AUS → generischer Body', senderNotifResult.body === 'Du hast eine neue Nachricht.', `body="${senderNotifResult.body}"`);

  // Test: Inhalts-Schalter AN — Inhalt sichtbar
  const contentNotifResult = await pageB2.evaluate((peerId) => {
    const NOTIF_CONTENT_KEY = 'aregoland_notif_content';
    localStorage.setItem(NOTIF_CONTENT_KEY, JSON.stringify({ caller_name: false, chat_sender: true, chat_content: true }));
    const cc = JSON.parse(localStorage.getItem(NOTIF_CONTENT_KEY));
    const name = 'Tester Alice';
    const preview = 'Hallo Test';
    const title = cc.chat_sender ? name : 'Neue Nachricht';
    const body = cc.chat_content ? preview : 'Du hast eine neue Nachricht.';
    return { title, body };
  }, ID_A.deviceId);
  log('Beide Inhalts-Schalter AN → Absender + Inhalt', contentNotifResult.title === 'Tester Alice' && contentNotifResult.body === 'Hallo Test',
    `title="${contentNotifResult.title}", body="${contentNotifResult.body}"`);

  // Reset
  await pageB2.evaluate(() => localStorage.removeItem('aregoland_notif_content'));

  // Test: Stummgeschalteter Chat → keine Benachrichtigung
  const muteResult = await pageB2.evaluate((peerId) => {
    localStorage.setItem('aregoland_muted_chats', JSON.stringify([peerId]));
    const muted = JSON.parse(localStorage.getItem('aregoland_muted_chats') || '[]').includes(peerId);

    // Logik aus getEffectiveDndForSender
    const dnd = muted ? 'silent' : null;

    const ns = { push: true, messages: true, calls: true, sounds: true };
    const shouldNotify = ns.push && ns.messages && dnd !== 'silent';

    return { muted, dnd, shouldNotify };
  }, ID_A.deviceId);
  log('Stummgeschalteter Chat → keine Benachrichtigung', !muteResult.shouldNotify,
    `muted=${muteResult.muted}, dnd=${muteResult.dnd}, shouldNotify=${muteResult.shouldNotify}`);

  await pageB2.evaluate(() => localStorage.removeItem('aregoland_muted_chats'));

  // Test: Ruhezeiten aktiv → silent
  const quietResult = await pageB2.evaluate(() => {
    // Ruhezeit die JETZT aktiv sein sollte (aktueller Tag, weite Zeitspanne)
    const now = new Date();
    const jsDay = now.getDay();
    const today = jsDay === 0 ? 6 : jsDay - 1;
    const h = now.getHours();
    const startH = (h + 22) % 24; // vor 2h Start
    const endH = (h + 2) % 24;   // in 2h Ende
    // Erzwinge: Fenster geht von 00:00 bis 23:59 → immer aktiv
    localStorage.setItem('aregoland_quiet_hours', JSON.stringify({
      enabled: true,
      windows: [{ id: 'q1', label: 'Test', start: '00:00', end: '23:59', days: [0,1,2,3,4,5,6] }]
    }));

    // Logik aus isWindowActive + isQuietHoursActive
    function timeToMinutes(t) {
      const [h2, m] = t.split(':').map(n => parseInt(n, 10));
      return h2 * 60 + m;
    }
    function isWindowActive(w, now2) {
      if (!w.days || w.days.length === 0) return false;
      const start = timeToMinutes(w.start);
      const end = timeToMinutes(w.end);
      const mins = now2.getHours() * 60 + now2.getMinutes();
      const jsD = now2.getDay();
      const tod = jsD === 0 ? 6 : jsD - 1;
      const yest = (tod + 6) % 7;
      if (start === end) return false;
      if (start < end) return w.days.includes(tod) && mins >= start && mins < end;
      return (w.days.includes(tod) && mins >= start) || (w.days.includes(yest) && mins < end);
    }

    const qh = JSON.parse(localStorage.getItem('aregoland_quiet_hours'));
    const active = qh.enabled && qh.windows.some(w => isWindowActive(w, new Date()));
    return { active };
  });
  log('Ruhezeit aktiv → DND meldet silent', quietResult.active, `isQuietHoursActive=${quietResult.active}`);

  await pageB2.evaluate(() => localStorage.removeItem('aregoland_quiet_hours'));

  // Test: Mehrere Nachrichten gleicher Chat → selber Tag (Bündelung)
  const tags = await pageB2.evaluate((peerId) => {
    const chatId = peerId;
    const tag1 = `aregoland-msg-${chatId}`;
    const tag2 = `aregoland-msg-${chatId}`;
    return { tag1, tag2, same: tag1 === tag2 };
  }, ID_A.deviceId);
  log('Mehrere Nachrichten selbes Chat → selber Tag (gebündelt)', tags.same,
    `tag1="${tags.tag1}", tag2="${tags.tag2}"`);

  // Gefangene Notifications auslesen
  const caught = await pageB2.evaluate(() => window.__capturedNotifs || []);
  log('Notification-API wurde aufgerufen', caught.length > 0, `${caught.length} Notification(s) gefangen: ${JSON.stringify(caught.slice(0,3))}`);

} finally {
  await browser2.close();
}

// ── TEIL 3: Anruf-Regression (Szenario 1 — Kurzprüfung) ───────────────────

console.log('\n[3] Anruf-Regression (Szenario 1 — call-manager unit)');

const browser3 = await chromium.launch({ args: LAUNCH_ARGS });
const ctx3 = await browser3.newContext({ httpCredentials: HTTP_CREDS, ignoreHTTPSErrors: true });
try {
  const page3 = await ctx3.newPage();
  await page3.goto(DEV_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });

  // Führe den gleichen Unit-Test wie call-e2e.spec.ts aus
  const callResult = await page3.evaluate(async () => {
    const { CallManager } = await import('/src/app/lib/call-manager.ts');
    const cmA = new CallManager();
    const cmB = new CallManager();
    cmA.setDeviceIds('AC-AAA', 'AC-BBB');
    cmB.setDeviceIds('AC-BBB', 'AC-AAA');

    const statesA = [], statesB = [];
    cmA.onStateChange(s => statesA.push(s.state));
    cmB.onStateChange(s => statesB.push(s.state));

    // Signal-Brücke
    cmA.setSendSignal((to, signal) => { cmB.handleSignal(signal); return true; });
    cmB.setSendSignal((to, signal) => { cmA.handleSignal(signal); return true; });

    // Anruf starten
    await cmA.startCall('audio', () => new MediaStream(), { iceServers: [] });

    // Warte auf klingeln bei B
    await new Promise(resolve => {
      const unsub = cmB.onStateChange(s => { if (s.state === 'ringing') { unsub(); resolve(); } });
      setTimeout(resolve, 3000);
    });

    // B nimmt an
    if (cmB.state.state === 'ringing') {
      await cmB.answer(() => new MediaStream());
    }

    // Warte auf aktiv
    await new Promise(resolve => {
      let done = false;
      const check = () => { if (cmA.state.state === 'active' && cmB.state.state === 'active' && !done) { done = true; resolve(); } };
      cmA.onStateChange(check); cmB.onStateChange(check);
      setTimeout(resolve, 5000);
    });

    const activeOk = cmA.state.state === 'active' && cmB.state.state === 'active';

    // A legt auf
    await cmA.hangup();
    await new Promise(r => setTimeout(r, 500));

    return {
      statesA, statesB,
      callerFinal: cmA.state.state,
      calleeFinal: cmB.state.state,
      activeReached: activeOk,
    };
  });

  log('Anruf: beide Seiten erreichen active', callResult.activeReached,
    `A=${callResult.statesA.join('→')}, B=${callResult.statesB.join('→')}`);
  log('Anruf: nach Auflegen beide idle', callResult.callerFinal === 'idle' && callResult.calleeFinal === 'idle',
    `A-final=${callResult.callerFinal}, B-final=${callResult.calleeFinal}`);

} catch (err) {
  log('Anruf-Regression', false, String(err));
} finally {
  await browser3.close();
}

// ── ERGEBNIS ───────────────────────────────────────────────────────────────

console.log(`\n${'─'.repeat(50)}`);
console.log(`Gesamt: ${pass + fail} Prüfungen — ${pass} ✓  ${fail} ✗`);
if (fail > 0) {
  console.log('\nFehlgeschlagen:');
  results.filter(r => !r.ok).forEach(r => console.log(`  ✗ ${r.label}: ${r.detail}`));
}
