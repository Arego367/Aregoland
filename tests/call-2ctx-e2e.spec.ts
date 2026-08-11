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
// Der Port MUSS unter 32768 bleiben: ab da beginnt der Bereich, aus dem der Kernel
// die Absender-Ports AUSGEHENDER Verbindungen zieht (`ip_local_port_range`
// 32768-60999). Ein noch offener Client-Socket kann dort zufaellig genau auf dem
// Port sitzen, auf dem wir horchen wollen → EADDRINUSE, und die Spec faellt ohne
// eigenes Verschulden um (so wurde das Gate auf 34270 grundlos rot).
//
// Aufteilung unter 32768: jede Spec bekommt ein eigenes 3000er-Band (12000-26999),
// die Server-Smokes liegen darueber bei 30717-30971. Eigenes Band je Spec = zwei
// parallele Playwright-Worker koennen sich nie treffen, egal welche PIDs sie haben.
const PORT = String(12000 + (process.pid % 3000));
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

/**
 * Ein echter Teilnehmer-Kontext: eigener Browser-Kontext, eigener WebSocket auf
 * den Test-Server, echter P2PManager + CallManager, in den Pair-Room verbunden.
 * Manager liegen auf window, damit Folge-Schritte (call/accept/hangup) sie finden.
 */
type Party = { ctx: BrowserContext; page: Page; deviceId: string };

/**
 * Phase 1 (497w) — eigener Browser-Kontext + ECHTE Software-Identität. Die
 * Geräte-ID wird aus dem Identitäts-Schlüssel ABGELEITET (createIdentity →
 * deriveDeviceId); frei erfundene IDs gehen seit 454cn nicht mehr, weil die
 * geprüfte Signal-Linie (454k) das Bundle self-zertifizierend an genau diese ID
 * bindet (verifyPeerBundle: deriveDeviceIdFromJwk muss die ID treffen). Darum
 * werden BEIDE Identitäten zuerst erzeugt; der Pair-Room ergibt sich dann aus den
 * abgeleiteten IDs. P2P/Call werden hier noch NICHT verdrahtet (das macht
 * connectParticipant in Phase 2, sobald beide IDs feststehen).
 */
async function createParticipant(
  browser: Browser,
  displayName: string,
  // optional: Kind-Konto, das diesen Verwalter (echte abgeleitete ID) trägt.
  childGuardianId?: string,
): Promise<Party> {
  const ctx = await browser.newContext({ permissions: ['camera', 'microphone'], ignoreHTTPSErrors: true });
  // Card 0.31: eigener Kontext = eigener Speicher, und der ist leer — ohne
  // gemerkte Sprach-Wahl käme beim Start die Sprachwahl statt der App.
  await ctx.addInitScript(() => localStorage.setItem('aregoland_language', 'de'));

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
  // ID-Kollisionsprüfung deterministisch auf „frei" — kein Netz-Hänger bei createIdentity.
  await page.route('**/identity/id-taken*', (r) => r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  // Leere Seite auf dem Vite-Origin: die App bootet NICHT (würde sich neu laden),
  // aber die /src-Modul-Importe gehen an den echten Dev-Server.
  await page.route('**/e2e-2ctx-blank', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('/e2e-2ctx-blank');

  const deviceId = await page.evaluate(async ({ displayName, childGuardianId }) => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    const id = await createIdentity(displayName);
    if (childGuardianId) {
      // Kind-Konto markieren — isChildAccount() liest is_child aus der Identität.
      const stored = JSON.parse(localStorage.getItem('aregoland_identity')!);
      stored.is_child = true;
      stored.guardians = [childGuardianId];
      localStorage.setItem('aregoland_identity', JSON.stringify(stored));
    }
    return id.deviceId as string;
  }, { displayName, childGuardianId });

  return { ctx, page, deviceId };
}

/**
 * Phase 2 (497w) — P2PManager + CallManager im schon erzeugten Kontext verdrahten
 * und in den Pair-Room verbinden. `withSignal` schaltet die geprüfte Signal-Linie
 * ein (Key-Manager + signiertes Live-Bundle wie in der echten App, App.tsx) —
 * nötig, seit 454cn Anrufe für ALLE Konten fail-closed NUR über die geprüfte
 * Linie zulässt. Ohne `withSignal` bleibt es bei der reinen ECDH-Erstkontakt-
 * Leitung — genau das braucht der 454g-fail-closed-Test, der das Blockieren über
 * ECDH prüft.
 */
async function connectParticipant(
  party: Party,
  peerId: string,
  room: string,
  withSignal: boolean,
  // 454v: optional einen bekannten Kontakt vorab in den Kontakt-Store legen.
  // Nötig, damit beim Kind das 454ar-Empfänger-Gate (Unbekannte werden verworfen)
  // NICHT greift und allein das 454g-ECDH-Gate den Anruf fail-closed verwirft.
  seedContacts: { deviceId: string; displayName: string }[] = [],
): Promise<void> {
  await party.page.evaluate(async ({ peerId, room, withSignal, seedContacts }) => {
    const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
    const { CallManager } = await import('/src/app/lib/call-manager.ts');
    const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);

    if (seedContacts.length) {
      // Minimaler Kontakt-Eintrag — für isUnknownSender (454ar) zählt nur die deviceId.
      localStorage.setItem('aregoland_contacts', JSON.stringify(
        seedContacts.map((c) => ({ deviceId: c.deviceId, displayName: c.displayName, publicKeyJwk: {}, addedAt: new Date().toISOString() })),
      ));
    }

    const p2p = new P2PManager();
    // Identity-Payload MIT publicKeyJwk — die Gegenseite prüft das Bundle gegen
    // diesen Schlüssel (self-zertifizierend an die abgeleitete Geräte-ID).
    p2p.setIdentityPayload(JSON.stringify({
      deviceId: identity.deviceId, displayName: identity.displayName, publicKeyJwk: identity.publicKeyJwk,
    }));

    if (withSignal) {
      // Geprüfte Signal-Linie aufsetzen — exakt wie App.tsx beim Start: Key-Manager
      // initialisieren, Store + signiertes Live-Bundle in den P2PManager geben. Das
      // Bundle reist im id-Handshake mit, beide Seiten leiten die X3DH-Session ab.
      const { getSigningKey } = await import('/src/app/auth/identity.ts');
      const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
      const result = await initializeKeyManager(identity.deviceId, getSigningKey(identity));
      p2p.setSignalStore(result.store);
      if (result.bundle) p2p.setSignalBundle(result.bundle);
    }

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
  }, { peerId, room, withSignal, seedContacts });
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

/**
 * 497w: Wartet, bis die GEPRÜFTE Signal-Linie (454k) im Pair-Room konvergiert ist
 * (getCallChannelSecurity === 'signal'). Erst dann lässt 454cn einen Anruf raus —
 * vorher (reine ECDH-Erstkontakt-Leitung) wird der Offer fail-closed blockiert.
 */
async function waitSignalReady(page: Page, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(() => (window as any).__p2p.getCallChannelSecurity((window as any).__room) === 'signal')) return true;
    await sleep(150);
  }
  return false;
}

/** Anruf starten (Anrufer-Seite). */
async function startCall(page: Page, type: 'audio' | 'video'): Promise<void> {
  await page.evaluate((t) => (window as any).__cm.startCall(t, (window as any).__send), type);
}

/**
 * 558i — Zählt die WIRKLICH EMPFANGENEN Audio-Pakete dieser Seite über die echten
 * WebRTC-Statistiken (inbound-rtp/audio, packetsReceived). 'active' allein beweist
 * nur, dass die Leitung steht — NICHT, dass Ton fließt. Aras' Befund „ich höre mich
 * selbst, aber den anderen nicht" ist genau Einweg-Ton: eine Seite empfängt 0 Pakete.
 * Der RTCPeerConnection liegt zur Laufzeit offen auf dem CallManager (TS-`private`
 * ist nur Compile-Zeit) → über __cm.pc erreichbar, ohne Produktiv-Code zu ändern.
 */
async function inboundAudioPackets(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const pc = (window as any).__cm?.pc as RTCPeerConnection | undefined | null;
    if (!pc) return -1;
    const stats = await pc.getStats();
    let packets = 0;
    stats.forEach((r: any) => {
      if (r.type === 'inbound-rtp' && r.kind === 'audio') packets += r.packetsReceived || 0;
    });
    return packets;
  });
}

/** Wartet, bis die Seite mindestens [min] Audio-Pakete empfangen hat (Ton fließt). */
async function waitInboundAudio(page: Page, min: number, ms: number): Promise<number> {
  const end = Date.now() + ms;
  let last = 0;
  while (Date.now() < end) {
    last = await inboundAudioPackets(page);
    if (last >= min) return last;
    await sleep(250);
  }
  return last;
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
    const caller = await createParticipant(browser, 'Anrufer');
    const callee = await createParticipant(browser, 'Angerufener');
    const room = [caller.deviceId, callee.deviceId].sort().join(':');
    // 550q: Anruf ist kontakte-only (shouldDropIncomingFrom). Beide Seiten
    // tragen sich gegenseitig als Kontakt ein, sonst verwirft der stille Abwurf
    // den eingehenden Offer und der Angerufene klingelt nie.
    await connectParticipant(caller, callee.deviceId, room, true, [{ deviceId: callee.deviceId, displayName: 'Angerufener' }]);
    await connectParticipant(callee, caller.deviceId, room, true, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

    try {
      expect(await waitP2PConnected(caller.page, 25_000), 'Anrufer-P2P verbindet').toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000), 'Angerufener-P2P verbindet').toBe(true);
      // 497w: erst wenn die geprüfte Signal-Linie steht, lässt 454cn den Anruf raus.
      expect(await waitSignalReady(caller.page, 20_000), 'Anrufer: geprüfte Signal-Linie steht').toBe(true);
      expect(await waitSignalReady(callee.page, 20_000), 'Angerufener: geprüfte Signal-Linie steht').toBe(true);

      await startCall(caller.page, 'audio');
      expect(await waitForState(callee.page, 'incoming', 15_000), 'Angerufener klingelt (Offer über DataChannel angekommen)').toBe(true);

      expect(await acceptCall(callee.page, 12_000), 'Annehmen greift').toBe(true);

      // KERN: beide Seiten erreichen 'active' — der Anruf verschwindet NICHT beim Anrufer.
      expect(await waitForState(caller.page, 'active', 30_000), 'Anrufer wird aktiv').toBe(true);
      expect(await waitForState(callee.page, 'active', 30_000), 'Angerufener wird aktiv').toBe(true);

      // 558i: Ton muss in BEIDE Richtungen fließen. 'active' beweist nur die Leitung;
      // Aras' „ich höre mich selbst, aber den anderen nicht" ist Einweg-Ton. Beide
      // Seiten müssen echte Audio-Pakete empfangen (Fake-Mikro sendet einen Ton).
      const callerRx = await waitInboundAudio(caller.page, 5, 15_000);
      const calleeRx = await waitInboundAudio(callee.page, 5, 15_000);
      expect(callerRx, 'Anrufer empfängt Audio-Pakete vom Angerufenen (nicht Einweg-Ton)').toBeGreaterThanOrEqual(5);
      expect(calleeRx, 'Angerufener empfängt Audio-Pakete vom Anrufer (nicht Einweg-Ton)').toBeGreaterThanOrEqual(5);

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
    const caller = await createParticipant(browser, 'Anrufer');
    const callee = await createParticipant(browser, 'Angerufener');
    const room = [caller.deviceId, callee.deviceId].sort().join(':');
    // 550q: Anruf ist kontakte-only (shouldDropIncomingFrom). Beide Seiten
    // tragen sich gegenseitig als Kontakt ein, sonst verwirft der stille Abwurf
    // den eingehenden Offer und der Angerufene klingelt nie.
    await connectParticipant(caller, callee.deviceId, room, true, [{ deviceId: callee.deviceId, displayName: 'Angerufener' }]);
    await connectParticipant(callee, caller.deviceId, room, true, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

    try {
      expect(await waitP2PConnected(caller.page, 25_000)).toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000)).toBe(true);
      expect(await waitSignalReady(caller.page, 20_000)).toBe(true);
      expect(await waitSignalReady(callee.page, 20_000)).toBe(true);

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
    const caller = await createParticipant(browser, 'Anrufer');
    const callee = await createParticipant(browser, 'Angerufener');
    const room = [caller.deviceId, callee.deviceId].sort().join(':');
    // 550q: Anruf ist kontakte-only (shouldDropIncomingFrom). Beide Seiten
    // tragen sich gegenseitig als Kontakt ein, sonst verwirft der stille Abwurf
    // den eingehenden Offer und der Angerufene klingelt nie.
    await connectParticipant(caller, callee.deviceId, room, true, [{ deviceId: callee.deviceId, displayName: 'Angerufener' }]);
    await connectParticipant(callee, caller.deviceId, room, true, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

    try {
      expect(await waitP2PConnected(caller.page, 25_000)).toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000)).toBe(true);
      expect(await waitSignalReady(caller.page, 20_000)).toBe(true);
      expect(await waitSignalReady(callee.page, 20_000)).toBe(true);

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
    // ECDH-Gate hält den Anruf zurück. 497w: BEIDE Seiten verbinden bewusst OHNE
    // Signal-Linie (connectParticipant withSignal=false) — nur ECDH, exakt der
    // Fall, den 454g/454cn fail-closed blockieren.

    // Richtung 1: Eltern (Erwachsen) ruft Kind an → Offer kommt am Kind an, wird
    // beim Empfangen aber fail-closed verworfen (dispatchCallSignal, 454g).
    {
      const parent = await createParticipant(browser, 'Eltern');
      const child = await createParticipant(browser, 'Emma', parent.deviceId);
      const room = [parent.deviceId, child.deviceId].sort().join(':');
      await connectParticipant(parent, child.deviceId, room, false);
      await connectParticipant(child, parent.deviceId, room, false, [{ deviceId: parent.deviceId, displayName: 'Eltern' }]);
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
      const parent = await createParticipant(browser, 'Eltern');
      const child = await createParticipant(browser, 'Emma', parent.deviceId);
      const room = [parent.deviceId, child.deviceId].sort().join(':');
      await connectParticipant(parent, child.deviceId, room, false);
      await connectParticipant(child, parent.deviceId, room, false, [{ deviceId: parent.deviceId, displayName: 'Eltern' }]);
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
    const caller = await createParticipant(browser, 'Anrufer');
    const callee = await createParticipant(browser, 'Angerufener');
    const room = [caller.deviceId, callee.deviceId].sort().join(':');
    // 550q: Anruf ist kontakte-only (shouldDropIncomingFrom). Beide Seiten
    // tragen sich gegenseitig als Kontakt ein, sonst verwirft der stille Abwurf
    // den eingehenden Offer und der Angerufene klingelt nie.
    await connectParticipant(caller, callee.deviceId, room, true, [{ deviceId: callee.deviceId, displayName: 'Angerufener' }]);
    await connectParticipant(callee, caller.deviceId, room, true, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

    try {
      // 1. P2P muss erst sauber stehen — die Session (Versiegelung) entsteht im
      //    DataChannel-Handshake; der Notweg nutzt SIE, nicht den Kanal selbst.
      expect(await waitP2PConnected(caller.page, 25_000), 'Anrufer-P2P verbindet').toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000), 'Angerufener-P2P verbindet').toBe(true);
      // 497w: die geprüfte Signal-Linie konvergiert über den DataChannel-id-Handshake
      // — das MUSS vor dem Einfrieren passieren, sonst stünde nur ECDH (454cn blockt).
      expect(await waitSignalReady(caller.page, 20_000), 'Anrufer: geprüfte Signal-Linie steht').toBe(true);
      expect(await waitSignalReady(callee.page, 20_000), 'Angerufener: geprüfte Signal-Linie steht').toBe(true);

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

  /**
   * 538x — Cross-Netz, direkter Kanal NIE sendebereit: Sind beide Geräte in
   * verschiedenen Netzen (WLAN ↔ Mobilfunk, NAT/Firewall), kommt der direkte
   * WebRTC-DataChannel oft GAR NICHT zustande — `isEncryptionReady` ist dauerhaft
   * false, jedes Anruf-Signal kann NUR über den versiegelten Notweg-Relay raus.
   *
   * Genau hier brach der Anruf vor 538x: sendCallSignal gab trotz erfolgreichem
   * Relay `false` zurück (Erfolg hing allein am DataChannel), worauf die
   * CallManager-Warteschlange (flushOutgoing) am Offer/Answer festhielt und die
   * dahinter eingereihten ICE-Kandidaten NIE rausschickte. Ergebnis: Es klingelte
   * ('incoming' kommt über den Relay an), aber die Medienverbindung kam nie
   * zustande — der Anruf wurde nie 'active' (Aras' "klingelt, aber keine
   * Verbindung/kein Ton"). Erst die korrigierte Rückgabe (Relay zählt als
   * zugestellt) lässt die ICE-Kandidaten fließen → beide Seiten werden 'active'.
   *
   * Unterschied zum Notweg-Test oben: dort bleibt der Kanal `readyState==='open'`
   * (nur `send` ist ein No-Op) → `isEncryptionReady` blieb true und der Bug wurde
   * NICHT getroffen. Hier wird der direkte Weg wirklich als unbenutzbar markiert.
   */
  async function forceDirectChannelUnusable(page: Page): Promise<void> {
    await page.evaluate(() => {
      // Test-seitig: der direkte DataChannel gilt dauerhaft als NICHT sendebereit —
      // exakt der Cross-Netz-Fall, in dem nur der Notweg-Relay (WS) trägt. Die
      // Pair-Session (Versiegelung) bleibt unberührt, der Relay funktioniert weiter.
      (window as any).__p2p.isEncryptionReady = () => false;
    });
  }

  test('Cross-Netz (538x): direkter Kanal nie sendebereit → Anruf wird über den Relay AKTIV (ICE fließt)', async ({ browser }) => {
    const caller = await createParticipant(browser, 'Anrufer');
    const callee = await createParticipant(browser, 'Angerufener');
    const room = [caller.deviceId, callee.deviceId].sort().join(':');
    // 550q: Anruf ist kontakte-only (shouldDropIncomingFrom). Beide Seiten
    // tragen sich gegenseitig als Kontakt ein, sonst verwirft der stille Abwurf
    // den eingehenden Offer und der Angerufene klingelt nie.
    await connectParticipant(caller, callee.deviceId, room, true, [{ deviceId: callee.deviceId, displayName: 'Angerufener' }]);
    await connectParticipant(callee, caller.deviceId, room, true, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

    try {
      // Session muss erst über den Kanal-Handshake stehen — der Relay nutzt sie.
      expect(await waitP2PConnected(caller.page, 25_000), 'Anrufer-P2P verbindet').toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000), 'Angerufener-P2P verbindet').toBe(true);
      expect(await waitSignalReady(caller.page, 20_000), 'Anrufer: geprüfte Signal-Linie steht').toBe(true);
      expect(await waitSignalReady(callee.page, 20_000), 'Angerufener: geprüfte Signal-Linie steht').toBe(true);

      // Ab jetzt: direkter Weg unbenutzbar auf BEIDEN Seiten — nur noch Relay.
      await forceDirectChannelUnusable(caller.page);
      await forceDirectChannelUnusable(callee.page);

      await startCall(caller.page, 'audio');
      expect(await waitForState(callee.page, 'incoming', 15_000), 'Offer kommt über den Relay an').toBe(true);
      expect(await acceptCall(callee.page, 12_000), 'Annehmen greift').toBe(true);

      // KERN (538x): Beide Seiten werden AKTIV — die ICE-Kandidaten beider Seiten
      // erreichen die Gegenseite ausschließlich über den Relay. Vor dem Fix blieb
      // es bei 'incoming'/'connecting' hängen, weil die ICE nie rausging.
      expect(await waitForState(caller.page, 'active', 30_000), 'Anrufer wird aktiv (ICE über Relay)').toBe(true);
      expect(await waitForState(callee.page, 'active', 30_000), 'Angerufener wird aktiv (ICE über Relay)').toBe(true);

      await caller.page.evaluate(() => (window as any).__cm.hangup());
      await sleep(1500);
      expect(await getState(caller.page)).toBe('idle');
      expect(await getState(callee.page)).toBe('idle');
    } finally {
      await caller.ctx.close();
      await callee.ctx.close();
    }
  });

  /**
   * 502a — Startup-Race: In App.tsx werden die Verbindungen für persistierte Chats
   * gestartet, WÄHREND der Signal-Key-Manager (Store + Bundle) noch asynchron lädt.
   * connectParticipant oben setzt Store/Bundle korrekt VOR connect — dieser Test
   * dreht die Reihenfolge bewusst um (erst connect, Signal erst danach), genau wie
   * die App es real tat. Vor dem Fix blieb die Verbindung dann dauerhaft auf der
   * ECDH-Leitung hängen (Bundle fehlte im id-Handshake) → 454cn verwarf Anruf UND
   * Chat still ("mal geht, mal nicht"). setSignalBundle heilt offene Conns jetzt
   * per erneutem id-Handshake → beide konvergieren doch auf Signal und der Anruf
   * baut auf. Deckt damit dieselbe Gate (geprüfte Signal-Linie), die auch der Chat
   * (chatFailClosed) verlangt.
   */
  async function connectDeferredSignal(
    party: Party,
    peerId: string,
    room: string,
    // 550q: kontakte-only — den Peer vorab als Kontakt eintragen, sonst greift
    // der stille Abwurf (shouldDropIncomingFrom) und der Offer kommt nie an.
    seedContacts: { deviceId: string; displayName: string }[] = [],
  ): Promise<void> {
    await party.page.evaluate(async ({ peerId, room, seedContacts }) => {
      const { P2PManager } = await import('/src/app/lib/p2p-manager.ts');
      const { CallManager } = await import('/src/app/lib/call-manager.ts');
      const identity = JSON.parse(localStorage.getItem('aregoland_identity')!);
      if (seedContacts.length) {
        localStorage.setItem('aregoland_contacts', JSON.stringify(
          seedContacts.map((c) => ({ deviceId: c.deviceId, displayName: c.displayName, publicKeyJwk: {}, addedAt: new Date().toISOString() })),
        ));
      }
      const p2p = new P2PManager();
      p2p.setIdentityPayload(JSON.stringify({
        deviceId: identity.deviceId, displayName: identity.displayName, publicKeyJwk: identity.publicKeyJwk,
      }));
      const cm = new CallManager();
      cm.setDeviceIds(identity.deviceId, peerId);
      const w = window as any;
      w.__states = [];
      cm.onStateChange((s: string) => w.__states.push(s));
      p2p.onCallSignal((rid: string, sig: any) => { void cm.handleSignal(sig, (s: any) => p2p.sendCallSignal(rid, s)); });
      w.__p2p = p2p; w.__cm = cm; w.__room = room; w.__send = (s: any) => p2p.sendCallSignal(room, s);

      // *** Genau die App-Reihenfolge: erst verbinden, Signal-Setup kommt ASYNC danach. ***
      p2p.connect(room);
      setTimeout(() => {
        void (async () => {
          const { getSigningKey } = await import('/src/app/auth/identity.ts');
          const { initializeKeyManager } = await import('/src/app/lib/signal/key-manager.ts');
          const result = await initializeKeyManager(identity.deviceId, getSigningKey(identity));
          p2p.setSignalStore(result.store);
          if (result.bundle) p2p.setSignalBundle(result.bundle);
        })();
      }, 600);
    }, { peerId, room, seedContacts });
  }

  test('Startup-Race (502a): Signal-Setup erst NACH connect → konvergiert doch, Anruf baut auf', async ({ browser }) => {
    const caller = await createParticipant(browser, 'Anrufer');
    const callee = await createParticipant(browser, 'Angerufener');
    const room = [caller.deviceId, callee.deviceId].sort().join(':');
    await connectDeferredSignal(caller, callee.deviceId, room, [{ deviceId: callee.deviceId, displayName: 'Angerufener' }]);
    await connectDeferredSignal(callee, caller.deviceId, room, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

    try {
      expect(await waitP2PConnected(caller.page, 25_000)).toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000)).toBe(true);
      // KERN: trotz verkehrter Reihenfolge konvergieren beide auf die geprüfte
      // Signal-Linie (das Race-Netz in setSignalBundle heilt die offenen Conns).
      expect(await waitSignalReady(caller.page, 25_000), 'Anrufer konvergiert auf Signal').toBe(true);
      expect(await waitSignalReady(callee.page, 25_000), 'Angerufener konvergiert auf Signal').toBe(true);

      await startCall(caller.page, 'audio');
      expect(await waitForState(callee.page, 'incoming', 15_000), 'Offer kommt an').toBe(true);
      expect(await acceptCall(callee.page, 12_000), 'Annehmen greift').toBe(true);
      expect(await waitForState(caller.page, 'active', 30_000), 'Anrufer wird aktiv').toBe(true);
      expect(await waitForState(callee.page, 'active', 30_000), 'Angerufener wird aktiv').toBe(true);
    } finally {
      await caller.ctx.close();
      await callee.ctx.close();
    }
  });

  /**
   * 550y — Aufwachen / Cross-Netz mit TOTEM DataChannel: der RESPONDER holt eine
   * SCHON etablierte Signal-Session aus dem Store zurück, statt auf einen
   * id-Handshake ÜBER DEN DataChannel zu warten.
   *
   * Aras' Bug (550v): „Anruf von Handy auf Kind Handy. Beim gesperrten/geschlossenen
   * klingelt es weiter, Annehmen tut nichts, beide Seiten." Wurzel: Anrufe sind
   * fail-closed auf die geprüfte Signal-Linie (454cn). Der Responder setzte seine
   * In-Memory-Session aber NUR aus einem eingehenden {t:'id'}/{t:'sig'} über den
   * DataChannel — und sendIdHandshake hat KEINEN Notweg-Relay. Öffnet der
   * DataChannel nach dem Aufwachen / bei strengem NAT nie, blieb der Responder ohne
   * Session → eingehender Offer wird verworfen, eigene Answer blockiert → Endlos-
   * Klingeln. Fix: startWebRTC holt eine bereits etablierte Session für BEIDE Rollen
   * aus dem Store zurück; der versiegelte Notweg-Relay trägt Offer/Answer dann auch
   * ganz ohne DataChannel.
   *
   * Aufbau: 1) beide konvergieren regulär über den DataChannel auf Signal — DAMIT
   * liegt die etablierte X3DH-Session persistent im Store beider Seiten. 2) Der
   * DataChannel wird auf BEIDEN Seiten tot gestellt (send = No-Op) UND der
   * Angerufene als „kaltes" Gerät mit FRISCHEM P2PManager neu aufgebaut (gleiche
   * Identität → gleicher persistenter Store, aber leere In-Memory-Session, kein
   * konvergierter Kanal). 3) Da kein id-Handshake mehr über den toten Kanal kommt,
   * KANN die geprüfte Linie beim frischen Angerufenen nur noch aus dem Store-Restore
   * stammen. 4) Anruf läuft komplett über den Relay: Offer kommt an, Annehmen
   * greift, beide werden aktiv.
   */
  test('550y — Aufwachen/Cross-Netz: frischer Angerufener mit totem DataChannel holt Session aus dem Store → Anruf verbindet über Relay', async ({ browser }) => {
    const caller = await createParticipant(browser, 'Anrufer');
    const callee = await createParticipant(browser, 'Angerufener');
    const room = [caller.deviceId, callee.deviceId].sort().join(':');
    await connectParticipant(caller, callee.deviceId, room, true, [{ deviceId: callee.deviceId, displayName: 'Angerufener' }]);
    await connectParticipant(callee, caller.deviceId, room, true, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

    try {
      // 1. Regulär konvergieren — die X3DH-Session landet persistent im Store beider.
      expect(await waitP2PConnected(caller.page, 25_000), 'Anrufer-P2P verbindet').toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000), 'Angerufener-P2P verbindet').toBe(true);
      expect(await waitSignalReady(caller.page, 20_000), 'Anrufer: Signal-Linie steht (Store gefüllt)').toBe(true);
      expect(await waitSignalReady(callee.page, 20_000), 'Angerufener: Signal-Linie steht (Store gefüllt)').toBe(true);

      // 2. DataChannel auf BEIDEN Seiten tot stellen — ab jetzt kommt KEIN
      //    id-Handshake mehr über den Kanal durch (auch für frisch erzeugte Kanäle,
      //    da der Patch auf dem Prototyp sitzt).
      await freezeDataChannel(caller.page);
      await freezeDataChannel(callee.page);

      // 3. Den Angerufenen als „kaltes" Gerät neu aufbauen: alte Verbindung weg,
      //    FRISCHER P2PManager (leere In-Memory-Session) mit GLEICHER Identität →
      //    der persistente Store trägt die etablierte Session weiter. Der frische
      //    Manager joint als Responder; ein id-Handshake über den toten Kanal ist
      //    unmöglich → die Signal-Linie kann nur aus dem Store-Restore kommen.
      await callee.page.evaluate(() => { (window as any).__p2p.disconnectAll(); });
      await sleep(500);
      await connectParticipant(callee, caller.deviceId, room, true, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

      // KERN: der frische Angerufene konvergiert OHNE DataChannel-id-Handshake auf
      //       die geprüfte Signal-Linie — allein durch den Store-Restore (550y).
      expect(await waitSignalReady(callee.page, 25_000), 'Frischer Angerufener holt Signal-Session aus dem Store (ohne DataChannel)').toBe(true);

      // 4. Anruf läuft komplett über den versiegelten Notweg-Relay.
      await startCall(caller.page, 'audio');
      expect(await waitForState(callee.page, 'incoming', 15_000), 'Offer kommt über den Relay an (Store-Session entsiegelt)').toBe(true);
      expect(await acceptCall(callee.page, 12_000), 'Annehmen greift (Answer über Relay)').toBe(true);
      expect(await waitForState(caller.page, 'active', 30_000), 'Anrufer wird aktiv (über Relay)').toBe(true);
      expect(await waitForState(callee.page, 'active', 30_000), 'Angerufener wird aktiv (über Relay)').toBe(true);
    } finally {
      await caller.ctx.close();
      await callee.ctx.close();
    }
  });

  /**
   * 538/550y — id-Handshake über den `id_relay`-Notweg: der direkte Chat-DataChannel
   * öffnet NIE (Erstkontakt cross-Netz / strenges NAT/CGNAT), die geprüfte
   * Signal-Linie konvergiert TROTZDEM — über den server-vermittelten Notweg.
   *
   * Wurzel: `sendIdHandshake` war an den offenen DataChannel gefesselt (`ch.send`
   * only). Ohne Kanal konvergierte `signalSession` nie → `getCallChannelSecurity`
   * blieb `null`/`'ecdh'` → der Anruf-Offer ging nie raus / wurde fail-closed
   * verworfen (454cn). Fix: der id-Handshake reist über GENAU EINEN Transport —
   * DataChannel wenn offen, sonst `id_relay` (analog `call_relay`); ausgelöst direkt
   * nach der ECDH-`sessionKey`-Ableitung (Initiator im answer-WS-Handler, Responder
   * nach dem Answer-Senden in startWebRTC).
   *
   * Test-Trick: `RTCPeerConnection.prototype.addIceCandidate` wird zum No-Op → keine
   * PeerConnection verbindet je, der DataChannel öffnet NIE. offer/answer (mit `ek`)
   * laufen weiter über das WS-Signaling, also steht der ECDH-`sessionKey` — der
   * id-Handshake kann NUR über `id_relay` ankommen. Ohne den Fix bleibt
   * `waitSignalReady` aus (verifiziert per Temp-Revert).
   */
  async function blockDataChannelEverOpening(page: Page): Promise<void> {
    await page.evaluate(() => {
      (RTCPeerConnection.prototype as any).addIceCandidate = function () { return Promise.resolve(); };
    });
  }

  test('538/550y — id_relay: DataChannel öffnet NIE → Signal-Linie konvergiert über den Notweg (Erstkontakt cross-Netz)', async ({ browser }) => {
    const caller = await createParticipant(browser, 'Anrufer');
    const callee = await createParticipant(browser, 'Angerufener');
    const room = [caller.deviceId, callee.deviceId].sort().join(':');
    // DataChannel kann auf KEINER Seite je öffnen (kein ICE wird angewandt).
    await blockDataChannelEverOpening(caller.page);
    await blockDataChannelEverOpening(callee.page);
    await connectParticipant(caller, callee.deviceId, room, true, [{ deviceId: callee.deviceId, displayName: 'Angerufener' }]);
    await connectParticipant(callee, caller.deviceId, room, true, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

    try {
      // KERN: OHNE je einen offenen DataChannel konvergiert die geprüfte Signal-Linie
      //       allein über den id_relay-Notweg (Erstkontakt, keine Vor-Session).
      expect(await waitSignalReady(caller.page, 25_000), 'Anrufer konvergiert auf Signal über id_relay').toBe(true);
      expect(await waitSignalReady(callee.page, 25_000), 'Angerufener konvergiert auf Signal über id_relay').toBe(true);

      // Folge: der Anruf-Offer kommt über den call_relay an (kein fail-closed mehr),
      // Annehmen greift — die Answer geht über den Relay zurück.
      await startCall(caller.page, 'audio');
      expect(await waitForState(callee.page, 'incoming', 15_000), 'Offer kommt über den Relay an (Signal-Linie steht)').toBe(true);
      expect(await acceptCall(callee.page, 12_000), 'Annehmen greift (Answer über Relay)').toBe(true);
    } finally {
      await caller.ctx.close();
      await callee.ctx.close();
    }
  });

  /**
   * Anruf-Schnellstart — der Anruf hängt nicht mehr am DataChannel-Aufbau.
   * (a) Session-Frühladen: Ein frisch verbundener Anrufer hat die geprüfte
   *     Signal-Linie SOFORT aus dem persistierten Store — auch wenn die
   *     Gegenseite offline ist und nie ein peer_joined/startWebRTC lief.
   *     Vorher wurde die Session erst in startWebRTC geladen: ohne Peer blieb
   *     getCallChannelSecurity null und sendCallSignal blockte den Offer —
   *     der Anrufer konnte gar nicht erst losklingeln.
   * (b) Der Anrufer klingelt ins Leere los; Offer + Klingel-ICE wiederholen
   *     sich alle 2 s über den call_relay (der Server puffert nichts). Joint
   *     der Angerufene erst SPÄTER (Kaltstart am gesperrten Gerät), trifft ihn
   *     das nächste wiederholte Offer direkt nach seinem WS-Join — sein eigenes
   *     Session-Frühladen entsiegelt es, der Anruf verbindet in Sekunden statt
   *     nach der vollen Aufwach-Kette (WebRTC-Aushandlung + id-Handshake).
   */
  test('Anruf-Schnellstart: Anrufer startet ohne Gegenseite (Session-Frühladen), spät joinender Angerufener verbindet', async ({ browser }) => {
    const caller = await createParticipant(browser, 'Anrufer');
    const callee = await createParticipant(browser, 'Angerufener');
    const room = [caller.deviceId, callee.deviceId].sort().join(':');
    await connectParticipant(caller, callee.deviceId, room, true, [{ deviceId: callee.deviceId, displayName: 'Angerufener' }]);
    await connectParticipant(callee, caller.deviceId, room, true, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

    try {
      // 1. Regulär konvergieren — die X3DH-Session landet persistent im Store beider.
      expect(await waitP2PConnected(caller.page, 25_000), 'Vorlauf: Anrufer-P2P verbindet').toBe(true);
      expect(await waitP2PConnected(callee.page, 25_000), 'Vorlauf: Angerufener-P2P verbindet').toBe(true);
      expect(await waitSignalReady(caller.page, 20_000), 'Vorlauf: Anrufer konvergiert (Store gefüllt)').toBe(true);
      expect(await waitSignalReady(callee.page, 20_000), 'Vorlauf: Angerufener konvergiert (Store gefüllt)').toBe(true);

      // 2. Beide Geräte „aus": alle Verbindungen weg (In-Memory-Sessions weg).
      await caller.page.evaluate(() => { (window as any).__p2p.disconnectAll(); });
      await callee.page.evaluate(() => { (window as any).__p2p.disconnectAll(); });
      await sleep(500);

      // 3. NUR der Anrufer kommt zurück (frischer Manager, leere In-Memory-Session).
      //    Die Gegenseite bleibt offline → es gibt KEIN peer_joined, KEIN startWebRTC.
      await connectParticipant(caller, callee.deviceId, room, true, [{ deviceId: callee.deviceId, displayName: 'Angerufener' }]);

      // KERN (a): Signal-Linie steht allein durchs Frühladen aus dem Store —
      // ohne Peer, ohne DataChannel, ohne id-Handshake.
      expect(await waitSignalReady(caller.page, 10_000), 'Anrufer: Signal-Linie ohne Gegenseite (Frühladen aus dem Store)').toBe(true);

      // 4. Anruf startet ins Leere — Offer + Klingel-ICE wiederholen sich via Relay.
      await startCall(caller.page, 'audio');
      expect(await waitForState(caller.page, 'ringing', 5_000), 'Anrufer klingelt sofort los').toBe(true);
      await sleep(3_000); // mindestens ein Offer-Resend-Intervall verstreichen lassen

      // 5. JETZT kommt der Angerufene „kalt" online (frischer Manager, Store trägt).
      await connectParticipant(callee, caller.deviceId, room, true, [{ deviceId: caller.deviceId, displayName: 'Anrufer' }]);

      // KERN (b): das wiederholte Relay-Offer trifft den Spät-Joiner → Klingeln,
      // Annehmen, beidseitig aktiv — ohne die volle Aufwach-Kette abzuwarten.
      expect(await waitForState(callee.page, 'incoming', 12_000), 'Spät joinender Angerufener bekommt das wiederholte Offer').toBe(true);
      expect(await acceptCall(callee.page, 12_000), 'Annehmen greift').toBe(true);
      expect(await waitForState(caller.page, 'active', 30_000), 'Anrufer aktiv').toBe(true);
      expect(await waitForState(callee.page, 'active', 30_000), 'Angerufener aktiv').toBe(true);
    } finally {
      await caller.ctx.close();
      await callee.ctx.close();
    }
  });
});
