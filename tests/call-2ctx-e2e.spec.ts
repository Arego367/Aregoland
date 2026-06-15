import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * Echter Zwei-Kontext-Anruf-Test (Aufgabe 448bn — Wurzel-Analyse 448be Punkt C).
 *
 * WARUM dieser Test existiert: tests/call-e2e.spec.ts baut zwei CallManager im
 * SELBEN Browser-Kontext und reicht die Signale synchron per setTimeout(0) durch.
 * Damit wird genau die Schicht UMGANGEN, in der Anruf/Chat bei 440/446/447/448
 * real gebrochen ist (Tester 448ax): das WS-Signaling, der Aufbau des
 * verschlüsselten Chat-DataChannels, die Verschlüsselungs-Konvergenz und das
 * Annehmen aus dem App-Banner heraus (Chat beim Empfänger zu).
 *
 * Dieser Test schließt die Lücke: ZWEI echte Browser-Kontexte verbinden ihre
 * echten P2PManager über einen ECHTEN Signaling-Server (eigener Subprozess wie
 * in den signaling-server/*.smoke.mjs) und WebRTC. Der Anruf läuft dann komplett
 * über den verschlüsselten DataChannel (sendCallSignal → onCallSignal), genau wie
 * im echten Betrieb — kein Mock, kein gemeinsamer Kontext, kein synchroner Shortcut.
 *
 * Hermetisch: eigener Server-Subprozess auf eigenem Port + temporäre DB. Der
 * Browser verbindet seinen WebSocket per Init-Skript-Shim auf genau diesen Server
 * (rein test-seitig, keine Produkt-Änderung). /turn-credentials wird auf 404
 * gestubbt → STUN-only, auf dem Loopback verbinden die Host-Kandidaten direkt.
 *
 * Was dieser Test NICHT kann (braucht echtes Handy → Tester/Aras): Klingelton-
 * KLANG und der echte Sperrbildschirm.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER = resolve(__dirname, '../signaling-server/server.js');
// Eigener Port + eigene DB pro Lauf → kein Konflikt mit dem Dev-Signaling (3001/3002)
// oder parallelen Smoke-Tests.
const PORT = String(30000 + (process.pid % 20000));
const DB = `/tmp/aregoland-call2ctx-${process.pid}.db`;
const WS_BASE = `ws://127.0.0.1:${PORT}`;

let server: ChildProcess;

test.beforeAll(async () => {
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
  server = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: DB, PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const errOut: string[] = [];
  server.stderr?.on('data', (b) => errOut.push(String(b)));

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Signaling-Server nicht bereit auf ${PORT}\n${errOut.join('')}`);
});

test.afterAll(async () => {
  server?.kill('SIGKILL');
  for (const p of [DB, DB + '-wal', DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch { /* egal */ }
  }
});

type Identity = { deviceId: string; displayName: string; is_child?: boolean; guardians?: string[] };

/**
 * Ein echter Teilnehmer-Kontext: eigener Browser-Kontext, eigener WebSocket auf
 * den Test-Server, echter P2PManager + CallManager, in den Pair-Room verbunden.
 * Manager liegen auf window, damit Folge-Schritte (call/accept/hangup) sie finden.
 */
async function setupParticipant(
  browser: Browser,
  identity: Identity,
  peerId: string,
  room: string,
  // 454v: optional einen bekannten Kontakt vorab in den Kontakt-Store legen.
  // Nötig, damit beim Kind das 454ar-Empfänger-Gate (Unbekannte werden verworfen)
  // NICHT greift und allein das 454g-ECDH-Gate den Anruf fail-closed verwirft.
  seedContacts: { deviceId: string; displayName: string }[] = [],
): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ permissions: ['camera', 'microphone'], ignoreHTTPSErrors: true });

  // Test-seitiger Shim: lenkt JEDEN WebSocket auf /ws-signal auf den Test-Server.
  // Läuft vor dem App-Code, ändert NICHTS am Produkt-Code.
  await ctx.addInitScript((wsBase) => {
    const Orig = window.WebSocket;
    // @ts-expect-error — Test-Shim, ersetzt den Konstruktor.
    window.WebSocket = class extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        if (typeof url === 'string' && url.includes('/ws-signal')) url = `${wsBase}/ws-signal`;
        super(url, protocols);
      }
    };
  }, WS_BASE);

  const page = await ctx.newPage();
  // STUN-only erzwingen: /turn-credentials schnell auf 404 → buildIceServers fällt
  // sofort auf STUN zurück (kein Hänger). Loopback verbindet über Host-Kandidaten.
  await page.route('**/turn-credentials', (r) => r.fulfill({ status: 404, body: '' }));
  // Leere Seite auf dem Vite-Origin: die App bootet NICHT (würde sich neu laden),
  // aber die /src-Modul-Importe gehen an den echten Dev-Server.
  await page.route('**/e2e-2ctx-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/e2e-2ctx-blank');

  await page.evaluate(async ({ identity, peerId, room, seedContacts }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const { CallManager } = await import('/src/app/lib/call-manager.ts');

    localStorage.setItem('aregoland_identity', JSON.stringify({ ...identity, createdAt: new Date().toISOString() }));
    if (seedContacts.length) {
      // Minimaler Kontakt-Eintrag — für isUnknownSender (454ar) zählt nur die deviceId.
      localStorage.setItem('aregoland_contacts', JSON.stringify(
        seedContacts.map((c) => ({ deviceId: c.deviceId, displayName: c.displayName, publicKeyJwk: {}, addedAt: new Date().toISOString() })),
      ));
    }

    const p2p = new P2PManager();
    p2p.setIdentityPayload(JSON.stringify(identity));
    const cm = new CallManager();
    cm.setDeviceIds(identity.deviceId, peerId);

    const w = window as any;
    w.__states = [];
    cm.onStateChange((s: string) => w.__states.push(s));
    // Eingehende Anruf-Signale: genau der App-Pfad, wenn der Chat ZU ist —
    // der Offer kommt über den DataChannel an (onCallSignal), nicht aus einem
    // offenen ChatScreen. Das ist das „Annehmen übers Banner".
    p2p.onCallSignal((rid: string, sig: any) => {
      void cm.handleSignal(sig, (s: any) => p2p.sendCallSignal(rid, s));
    });

    w.__p2p = p2p;
    w.__cm = cm;
    w.__room = room;
    w.__send = (s: any) => p2p.sendCallSignal(room, s);
    p2p.connect(room);
  }, { identity, peerId, room, seedContacts });

  return { ctx, page };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitP2PConnected(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(() => (window as any).__p2p.isConnected((window as any).__room))) return true;
    await sleep(150);
  }
  return false;
}

async function waitForState(page: Page, state: string, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate((s) => (window as any).__states.includes(s), state)) return true;
    await sleep(150);
  }
  return false;
}

async function getState(page: Page): Promise<string> {
  return page.evaluate(() => (window as any).__cm.getState());
}

/** Anruf starten (Anrufer-Seite). */
async function startCall(page: Page, type: 'audio' | 'video'): Promise<void> {
  await page.evaluate((t) => (window as any).__cm.startCall(t, (window as any).__send), type);
}

/**
 * Annehmen mit Retry: handleOffer erstellt den PC asynchron (await buildIceServers).
 * Ein zu früher acceptCall liefe ins Leere (PC noch null). Wir wiederholen, bis der
 * State über 'incoming' hinaus geht — robust gegen das Aufbau-Timing.
 */
async function acceptCall(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const st = await page.evaluate(() => { (window as any).__cm.acceptCall(); return (window as any).__cm.getState(); });
    if (st === 'connecting' || st === 'active') return true;
    await sleep(200);
  }
  return false;
}

// Längere Test-Laufzeit zulassen: WebRTC-ICE kann je nach Netz/CI ein paar
// Sekunden brauchen. Lokal verbindet der Anruf in < 1 s.
test.describe('Anruf 1:1 über echten Signaling-Server (zwei Kontexte)', () => {
  test.describe.configure({ timeout: 90_000 });

  test('Voller Audio-Anruf: anrufen → annehmen (Chat zu, übers Banner) → aktiv beidseitig → auflegen → idle', async ({ browser }) => {
    const room = ['AC-CALLER-AUD', 'AC-CALLEE-AUD'].sort().join(':');
    const caller = await setupParticipant(browser, { deviceId: 'AC-CALLER-AUD', displayName: 'Anrufer' }, 'AC-CALLEE-AUD', room);
    const callee = await setupParticipant(browser, { deviceId: 'AC-CALLEE-AUD', displayName: 'Angerufener' }, 'AC-CALLER-AUD', room);

    try {
      expect(await waitP2PConnected(caller.page, 25_000), 'Anrufer-P2P verbindet').toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000), 'Angerufener-P2P verbindet').toBe(true);

      await startCall(caller.page, 'audio');
      expect(await waitForState(callee.page, 'incoming', 15_000), 'Angerufener klingelt (Offer über DataChannel angekommen)').toBe(true);

      expect(await acceptCall(callee.page, 12_000), 'Annehmen greift').toBe(true);

      // KERN: beide Seiten erreichen 'active' — der Anruf verschwindet NICHT beim Anrufer.
      expect(await waitForState(caller.page, 'active', 30_000), 'Anrufer wird aktiv').toBe(true);
      expect(await waitForState(callee.page, 'active', 30_000), 'Angerufener wird aktiv').toBe(true);

      await caller.page.evaluate(() => (window as any).__cm.hangup());
      await sleep(1500);
      expect(await getState(caller.page)).toBe('idle');
      expect(await getState(callee.page)).toBe('idle');
    } finally {
      await caller.ctx.close();
      await callee.ctx.close();
    }
  });

  test('Video-Anruf erreicht aktiv auf beiden Seiten', async ({ browser }) => {
    const room = ['AC-CALLER-VID', 'AC-CALLEE-VID'].sort().join(':');
    const caller = await setupParticipant(browser, { deviceId: 'AC-CALLER-VID', displayName: 'Anrufer' }, 'AC-CALLEE-VID', room);
    const callee = await setupParticipant(browser, { deviceId: 'AC-CALLEE-VID', displayName: 'Angerufener' }, 'AC-CALLER-VID', room);

    try {
      expect(await waitP2PConnected(caller.page, 25_000)).toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000)).toBe(true);

      await startCall(caller.page, 'video');
      expect(await waitForState(callee.page, 'incoming', 15_000)).toBe(true);
      expect(await acceptCall(callee.page, 12_000)).toBe(true);

      expect(await waitForState(caller.page, 'active', 30_000)).toBe(true);
      expect(await waitForState(callee.page, 'active', 30_000)).toBe(true);
    } finally {
      await caller.ctx.close();
      await callee.ctx.close();
    }
  });

  test('Angerufener lehnt ab → Anrufer hört auf zu klingeln (über echten Kanal)', async ({ browser }) => {
    const room = ['AC-CALLER-REJ', 'AC-CALLEE-REJ'].sort().join(':');
    const caller = await setupParticipant(browser, { deviceId: 'AC-CALLER-REJ', displayName: 'Anrufer' }, 'AC-CALLEE-REJ', room);
    const callee = await setupParticipant(browser, { deviceId: 'AC-CALLEE-REJ', displayName: 'Angerufener' }, 'AC-CALLER-REJ', room);

    try {
      expect(await waitP2PConnected(caller.page, 25_000)).toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000)).toBe(true);

      await startCall(caller.page, 'audio');
      expect(await waitForState(callee.page, 'incoming', 15_000)).toBe(true);

      await callee.page.evaluate(() => (window as any).__cm.reject());
      // Der reject schickt hangup über den echten DataChannel → Anrufer zurück auf idle.
      expect(await waitForState(caller.page, 'idle', 15_000)).toBe(true);
      expect(await getState(callee.page)).toBe('idle');
    } finally {
      await caller.ctx.close();
      await callee.ctx.close();
    }
  });

  test('Eltern-Kind 454g: Kind klingelt NICHT über die ungeprüfte ECDH-Leitung (fail-closed, ein- UND ausgehend)', async ({ browser }) => {
    // 454v — an 454g angepasst (vorher: „Anruf bleibt auf beiden Seiten aktiv",
    // 448au). 454g (Kind-fail-closed) lässt ein Kind-Konto einen 1:1-Anruf NUR
    // über die geprüfte Signal-Sitzung annehmen bzw. tätigen. Über die schwache
    // ECDH-Erstkontakt-Leitung wird der Anruf-Offer fail-closed verworfen —
    // eingehend in dispatchCallSignal, ausgehend in sendCallSignal. Der Harness
    // baut bewusst nur eine ECDH-Sitzung auf (keine geprüfte Signal-Sitzung), also
    // greift hier exakt dieser Schutz. Im echten Betrieb steht die geprüfte Linie
    // dank 454k schon beim Kontakt-Pairing → das Kind klingelt dann normal (separat
    // live bestätigt: 454s/454ab/454am). Die aktive-beidseitig-Anruf-Mechanik
    // selbst (Aras 448au, „verschwindet nicht beim Anrufer") deckt der Erwachsenen-
    // Audio-/Video-Test über GENAU denselben Code-Pfad weiter ab.
    //
    // Damit hier wirklich 454g (ECDH) der Grund ist und nicht das 454ar-Gate
    // (Unbekannte werden beim Kind verworfen): das Kind trägt den Verwalter als
    // bekannten Kontakt (seedContacts) → das 454ar-Gate lässt durch, allein das
    // ECDH-Gate hält den Anruf zurück.
    const parentId = 'AC-ELTERN-EK';
    const childId = 'AC-KIND-EK';
    const room = [parentId, childId].sort().join(':');

    // Richtung 1: Eltern (Erwachsen) ruft Kind an → Offer kommt am Kind an, wird
    // beim Empfangen aber fail-closed verworfen (dispatchCallSignal, 454g).
    {
      const parent = await setupParticipant(browser, { deviceId: parentId, displayName: 'Eltern' }, childId, room);
      const child = await setupParticipant(browser, { deviceId: childId, displayName: 'Emma', is_child: true, guardians: [parentId] }, parentId, room, [{ deviceId: parentId, displayName: 'Eltern' }]);
      try {
        expect(await waitP2PConnected(parent.page, 25_000), 'Eltern-Kind-P2P verbindet').toBe(true);
        expect(await waitP2PConnected(child.page, 25_000)).toBe(true);

        await startCall(parent.page, 'audio');
        // Positiv-Signal: der Anruf wurde wirklich gestartet (Anrufer klingelt) …
        expect(await waitForState(parent.page, 'ringing', 5_000), 'Eltern (Anrufer) startet den Anruf').toBe(true);
        // … aber das Kind erreicht NIE 'incoming' — der Offer wird fail-closed verworfen.
        expect(await waitForState(child.page, 'incoming', 6_000), 'Kind klingelt NICHT über ECDH (454g fail-closed)').toBe(false);
        expect(await getState(child.page), 'Kind bleibt idle').toBe('idle');

        await parent.page.evaluate(() => (window as any).__cm.hangup());
      } finally {
        await parent.ctx.close();
        await child.ctx.close();
      }
    }

    // Richtung 2: Kind ruft Eltern an → der Offer wird schon beim SENDEN blockiert
    // (sendCallSignal, 454g) → die Eltern bekommen nie ein 'incoming'.
    {
      const parent = await setupParticipant(browser, { deviceId: parentId, displayName: 'Eltern' }, childId, room);
      const child = await setupParticipant(browser, { deviceId: childId, displayName: 'Emma', is_child: true, guardians: [parentId] }, parentId, room, [{ deviceId: parentId, displayName: 'Eltern' }]);
      try {
        expect(await waitP2PConnected(parent.page, 25_000)).toBe(true);
        expect(await waitP2PConnected(child.page, 25_000)).toBe(true);

        await startCall(child.page, 'audio');
        // Das Kind startet den Anruf lokal (geht in 'ringing') …
        expect(await waitForState(child.page, 'ringing', 5_000), 'Kind (Anrufer) startet den Anruf lokal').toBe(true);
        // … aber der Offer geht nicht raus → die Eltern klingeln NICHT.
        expect(await waitForState(parent.page, 'incoming', 6_000), 'Eltern klingeln NICHT — Kind-Offer über ECDH blockiert (454g)').toBe(false);
        expect(await getState(parent.page), 'Eltern bleiben idle').toBe('idle');

        await child.page.evaluate(() => (window as any).__cm.hangup());
      } finally {
        await parent.ctx.close();
        await child.ctx.close();
      }
    }
  });

  /**
   * 448bs — Notweg-Relay: Der direkte DataChannel ist tot (eingefrorene Android-
   * WebView meldet „offen", verschluckt aber jeden Send), TROTZDEM verbindet der
   * Anruf — über den server-vermittelten, Ende-zu-Ende versiegelten Notweg. Genau
   * Aras' Symptom (448au/ay/bd): Kanal scheinbar offen, Annehmen-Signal verschwindet.
   *
   * Test-Trick (rein test-seitig, kein Produkt-Code): Nachdem P2P steht (Session
   * etabliert), wird auf BEIDEN Seiten `RTCDataChannel.prototype.send` zu einem
   * No-Op — jeder DataChannel-Send geht ins Leere, ohne zu werfen, exakt wie eine
   * eingefrorene WebView. Der WS-Relay (WebSocket.send) bleibt unberührt. Käme das
   * Signal NUR über den DataChannel, bliebe der Anruf hängen; er verbindet hier
   * ausschließlich dank des Notwegs.
   */
  async function freezeDataChannel(page: Page): Promise<void> {
    await page.evaluate(() => {
      // Sends ins Leere laufen lassen (kein Wurf) — wie eine eingefrorene WebView.
      (RTCDataChannel.prototype as any).send = function () { /* verschluckt */ };
    });
  }

  test('Notweg-Relay: DataChannel tot → Anruf verbindet trotzdem über den versiegelten Server-Relay (Aras 448au)', async ({ browser }) => {
    const room = ['AC-CALLER-RLY', 'AC-CALLEE-RLY'].sort().join(':');
    const caller = await setupParticipant(browser, { deviceId: 'AC-CALLER-RLY', displayName: 'Anrufer' }, 'AC-CALLEE-RLY', room);
    const callee = await setupParticipant(browser, { deviceId: 'AC-CALLEE-RLY', displayName: 'Angerufener' }, 'AC-CALLER-RLY', room);

    try {
      // 1. P2P muss erst sauber stehen — die Session (Versiegelung) entsteht im
      //    DataChannel-Handshake; der Notweg nutzt SIE, nicht den Kanal selbst.
      expect(await waitP2PConnected(caller.page, 25_000), 'Anrufer-P2P verbindet').toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000), 'Angerufener-P2P verbindet').toBe(true);

      // 2. Beide DataChannels „einfrieren": ab jetzt kommt KEIN Anruf-Signal mehr
      //    über den direkten Kanal durch — nur noch der Notweg-Relay kann liefern.
      await freezeDataChannel(caller.page);
      await freezeDataChannel(callee.page);

      // 3. Anrufen — der Offer kann nur über den Relay ankommen.
      await startCall(caller.page, 'audio');
      expect(await waitForState(callee.page, 'incoming', 15_000), 'Offer kommt über den Notweg-Relay an').toBe(true);

      // 4. Annehmen — die Answer kann nur über den Relay zurück.
      expect(await acceptCall(callee.page, 12_000), 'Annehmen greift').toBe(true);

      // 5. KERN: beide Seiten werden aktiv, OBWOHL der direkte Kanal tot ist.
      //    Der Anruf verschwindet NICHT mehr beim Anrufer.
      expect(await waitForState(caller.page, 'active', 30_000), 'Anrufer wird aktiv (über Notweg)').toBe(true);
      expect(await waitForState(callee.page, 'active', 30_000), 'Angerufener wird aktiv (über Notweg)').toBe(true);

      // 6. Auflegen läuft ebenfalls über den Notweg.
      await caller.page.evaluate(() => (window as any).__cm.hangup());
      await sleep(1500);
      expect(await getState(caller.page)).toBe('idle');
      expect(await getState(callee.page)).toBe('idle');
    } finally {
      await caller.ctx.close();
      await callee.ctx.close();
    }
  });
});
