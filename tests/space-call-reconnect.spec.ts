import { test, expect } from '@playwright/test';

/**
 * Aufgabe 51 — Ein laufender Space-Call ueberlebt einen Server-Neustart.
 *
 * Der Signaling-Server haelt kein persistentes Roster. Bricht die WS-Verbindung
 * (Server-Neustart), darf der `SpaceCallManager` den aktiven Call NICHT
 * abbrechen: die P2P-Mesh-Verbindungen laufen weiter, der Manager verbindet
 * sich mit Backoff neu und tritt dem Call-Raum erneut bei. Der Server baut sein
 * RAM-Roster aus den Re-Joins selbst wieder auf.
 *
 * Der Test mockt `window.WebSocket`, treibt die Signaling-Sequenz manuell und
 * prueft das Verhalten isoliert (kein echter Server). Es gibt keinen weiteren
 * Mesh-Teilnehmer, daher entsteht keine RTCPeerConnection — der reine
 * Signaling-/State-Pfad wird getestet.
 *
 * 448cf — Harness an den aktuellen Code angepasst (vorher faelschlich rot):
 *  1. Ziel ist die EIGENE Socket des Managers (`mgr.ws`). `page.goto('/')` startet
 *     die ganze App, und deren Inbox-Listener (use-inbox-listener.ts) oeffnet
 *     selbst eine `/ws-signal`-Socket. `signalSockets()[0]` war daher die
 *     Inbox-Socket, nicht die des Space-Calls — `space_call_joined` lief ins Leere.
 *  2. 202g-Handshake nachgebildet: auth → auth_ok → join → space_call_joined.
 *     Erst nach `auth_ok` sendet der Manager das `join`.
 *  3. `MockWS.OPEN` auch auf der Instanz (wie beim echten WebSocket), sonst greift
 *     der `ws.readyState !== ws.OPEN`-Guard in `onopen` und es geht kein `auth` raus.
 *  4. Reconnect-Callback heisst `onReconnectingChange` (frueher onSignalingReconnecting).
 */

test('aktiver Call ueberlebt WS-Abbruch und tritt automatisch wieder bei', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const JOINED = {
      type: 'space_call_joined',
      spaceId: 'space-1',
      participants: ['AC-ME'],
      moderatorId: 'AC-ME',
      startTime: 1,
      mode: 'mesh',
    };
    const AUTH_OK = { type: 'auth_ok' };

    // ── Mock-WebSocket, manuell steuerbar ────────────────────────────────
    // OPEN/CLOSED auch als Instanz-Felder: der echte WebSocket stellt sie ueber
    // die Prototype-Kette auf der Instanz bereit, der Manager liest `ws.OPEN`.
    class MockWS {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      CONNECTING = 0;
      OPEN = 1;
      CLOSING = 2;
      CLOSED = 3;
      url: string;
      readyState = 0;
      sent: string[] = [];
      onopen: ((ev: any) => void) | null = null;
      onmessage: ((ev: any) => void) | null = null;
      onerror: ((ev: any) => void) | null = null;
      onclose: ((ev: any) => void) | null = null;
      constructor(url: string) { this.url = url; }
      send(d: string) { this.sent.push(d); }
      close() { this.readyState = 3; } // gewollter Schluss durch Manager
    }
    (window as any).WebSocket = MockWS;

    const hasFrame = (ws: any, pred: (m: any) => boolean) =>
      ws.sent.some((s: string) => {
        try { return pred(JSON.parse(s)); } catch { return false; }
      });
    const hasAuth = (ws: any) => hasFrame(ws, (m) => m.type === 'auth');
    const hasJoinFor = (ws: any, room: string) =>
      hasFrame(ws, (m) => m.type === 'join' && m.room === room);

    const { SpaceCallManager } = await import('/src/app/lib/space-call-manager.ts');

    const states: string[] = [];
    const reconnectEvents: boolean[] = [];
    const mgr = new SpaceCallManager({
      onStateChange: (s: string) => states.push(s),
      onParticipantsChange: () => {},
      onLocalStream: () => {},
      onError: () => {},
      onModeratorsChange: () => {},
      onKicked: () => {},
      onMutedByModerator: () => {},
      onScreenShareChange: () => {},
      onReconnectingChange: (r: boolean) => reconnectEvents.push(r),
    });

    // Die EIGENE Signaling-Socket des Managers holen (nicht die der App).
    const waitMgrSocket = async (prev: any): Promise<any> => {
      for (let i = 0; i < 150; i++) {
        const w = (mgr as any).ws;
        if (w && w !== prev && w instanceof MockWS) return w;
        await sleep(20);
      }
      return null;
    };

    // Eine Socket durch den vollen 202g-Handshake bis 'active' treiben.
    const driveToActive = async (ws: any) => {
      ws.readyState = 1;
      ws.onopen?.({});
      // onopen ist async (holt den Eigentums-Nachweis) → auf das 'auth' warten.
      for (let i = 0; i < 60 && !hasAuth(ws); i++) await sleep(10);
      const authSent = hasAuth(ws);
      ws.onmessage?.({ data: JSON.stringify(AUTH_OK) }); // Server bestaetigt auth
      await sleep(20);
      const joinSent = hasJoinFor(ws, 'space-call:space-1');
      ws.onmessage?.({ data: JSON.stringify(JOINED) });  // Server bestaetigt Raum-Join
      await sleep(40);
      return { authSent, joinSent };
    };

    // 3887: no house call without E2EE hooks — keys that seal, nothing more.
    const e2ee = {
      loadOwnKey: async () => new Uint8Array(32).fill(1),
      loadPeerKey: async () => new Uint8Array(32).fill(1),
      distribute: async () => {}, rotateAndDistribute: async () => {},
      subscribeKeyChanges: () => () => {},
    };
    // join() resolved erst nach `space_call_joined` — daher nicht awaiten.
    void mgr.join('space-1', 'AC-ME', 'audio', e2ee as any);

    const ws1 = await waitMgrSocket(null);
    const h1 = await driveToActive(ws1);
    const stateAfterJoin = mgr.getState();

    // ── Server-Neustart: WS schliesst unerwartet ─────────────────────────
    ws1.readyState = 3;
    ws1.onclose?.({});
    await sleep(50);
    const stateAfterDrop = mgr.getState(); // muss 'active' bleiben

    // Reconnect mit Backoff abwarten (erste Verzoegerung ~500ms).
    const ws2 = await waitMgrSocket(ws1);
    const reconnected = !!ws2;

    let joinFrame2 = false;
    let stateAfterReconnect: string | null = null;
    if (ws2) {
      const h2 = await driveToActive(ws2);
      joinFrame2 = h2.joinSent;
      stateAfterReconnect = mgr.getState();
    }

    // Vor dem Teardown festhalten — destroy() laeuft regulaer ueber 'idle'.
    const statesDuringCall = [...states];
    mgr.destroy();
    return {
      authFrame1: h1.authSent,
      joinFrame1: h1.joinSent,
      stateAfterJoin,
      stateAfterDrop,
      reconnected,
      joinFrame2,
      stateAfterReconnect,
      reconnectEvents,
      statesDuringCall,
    };
  });

  expect(result.authFrame1).toBe(true);
  expect(result.joinFrame1).toBe(true);
  expect(result.stateAfterJoin).toBe('active');
  // KERN: WS-Abbruch raeumt den Call NICHT ab.
  expect(result.stateAfterDrop).toBe('active');
  // Manager baut die Verbindung neu auf und tritt dem Raum erneut bei.
  expect(result.reconnected).toBe(true);
  expect(result.joinFrame2).toBe(true);
  expect(result.stateAfterReconnect).toBe('active');
  // UI bekommt erst „reconnecting", nach Erfolg „wiederhergestellt".
  expect(result.reconnectEvents).toEqual([true, false]);
  // Call ging waehrend Abbruch+Reconnect nie durch 'idle' (kein Cleanup).
  expect(result.statesDuringCall).not.toContain('idle');
});

/**
 * 3687 — die Leitung schließt, bevor der Server den Beitritt bestätigt (ein
 * Server-Schluss ohne Fehler-Ereignis): der Beitritt scheitert mit
 * `join_failed` und der Manager steht wieder auf 'idle', statt für immer auf
 * 'joining' zu hängen.
 */
test('Leitung zu vor dem Beitritt: join scheitert statt auf joining zu hängen', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    class MockWS {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      CONNECTING = 0;
      OPEN = 1;
      CLOSING = 2;
      CLOSED = 3;
      url: string;
      readyState = 0;
      sent: string[] = [];
      onopen: ((ev: any) => void) | null = null;
      onmessage: ((ev: any) => void) | null = null;
      onerror: ((ev: any) => void) | null = null;
      onclose: ((ev: any) => void) | null = null;
      constructor(url: string) { this.url = url; }
      send(d: string) { this.sent.push(d); }
      close() { this.readyState = 3; }
    }
    (window as any).WebSocket = MockWS;

    const { SpaceCallManager } = await import('/src/app/lib/space-call-manager.ts');
    const errors: string[] = [];
    const mgr = new SpaceCallManager({
      onStateChange: () => {},
      onParticipantsChange: () => {},
      onLocalStream: () => {},
      onError: (e: { code: string }) => errors.push(e.code),
      onModeratorsChange: () => {},
      onKicked: () => {},
      onMutedByModerator: () => {},
      onScreenShareChange: () => {},
    });
    // 3887: no house call without E2EE hooks — keys that seal, nothing more.
    const e2ee = {
      loadOwnKey: async () => new Uint8Array(32).fill(1),
      loadPeerKey: async () => new Uint8Array(32).fill(1),
      distribute: async () => {}, rotateAndDistribute: async () => {},
      subscribeKeyChanges: () => () => {},
    };
    const joined = mgr.join('space-1', 'AC-ME', 'audio', e2ee as any);

    let ws: any = null;
    for (let i = 0; i < 150 && !ws; i++) {
      const w = (mgr as any).ws;
      if (w instanceof MockWS) ws = w;
      else await sleep(20);
    }
    if (!ws) return { socket: false, settled: false, state: mgr.getState(), errors };
    ws.readyState = 1;
    ws.onopen?.({});
    await sleep(50);
    ws.readyState = 3;
    ws.onclose?.({ code: 4001, reason: '' });

    const settled = await Promise.race([joined.then(() => true), sleep(1000).then(() => false)]);
    const state = mgr.getState();
    mgr.destroy();
    return { socket: true, settled, state, errors };
  });

  expect(result.socket).toBe(true);
  expect(result.settled).toBe(true);
  expect(result.state).toBe('idle');
  expect(result.errors).toEqual(['join_failed']);
});

/**
 * 3799 — die Leitung geht nie auf (WebKit hält ein WebSocket ohne open, error
 * oder close): nach der Frist holt der Beitritt eine zweite Leitung; geht
 * auch die nicht auf, scheitert er mit `join_failed` und steht wieder auf
 * 'idle', statt für immer auf 'joining' zu hängen.
 */
test('Leitung geht nie auf: zweiter Versuch, dann scheitert der Beitritt', async ({ page }) => {
  await page.goto('/');

  const result = await page.evaluate(async () => {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    class MockWS {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      CONNECTING = 0;
      OPEN = 1;
      CLOSING = 2;
      CLOSED = 3;
      url: string;
      readyState = 0;
      closed = false;
      onopen: ((ev: any) => void) | null = null;
      onmessage: ((ev: any) => void) | null = null;
      onerror: ((ev: any) => void) | null = null;
      onclose: ((ev: any) => void) | null = null;
      constructor(url: string) { this.url = url; }
      send() {}
      close() { this.closed = true; this.readyState = 3; }
    }
    (window as any).WebSocket = MockWS;

    const { SpaceCallManager } = await import('/src/app/lib/space-call-manager.ts');
    const errors: string[] = [];
    const mgr = new SpaceCallManager({
      onStateChange: () => {},
      onParticipantsChange: () => {},
      onLocalStream: () => {},
      onError: (e: { code: string }) => errors.push(e.code),
      onModeratorsChange: () => {},
      onKicked: () => {},
      onMutedByModerator: () => {},
      onScreenShareChange: () => {},
    });
    (mgr as any).lineOpenTimeoutMs = 300;
    // 3887: no house call without E2EE hooks — keys that seal, nothing more.
    const e2ee = {
      loadOwnKey: async () => new Uint8Array(32).fill(1),
      loadPeerKey: async () => new Uint8Array(32).fill(1),
      distribute: async () => {}, rotateAndDistribute: async () => {},
      subscribeKeyChanges: () => () => {},
    };
    const joined = mgr.join('space-1', 'AC-ME', 'audio', e2ee as any);

    // Only the manager's own lines count — the app's inbox listener opens
    // sockets of its own on the same mock (448cf).
    const own = new Set<any>();
    let done = false;
    void joined.then(() => { done = true; });
    const until = Date.now() + 5000;
    while (!done && Date.now() < until) {
      const w = (mgr as any).ws;
      if (w instanceof MockWS) own.add(w);
      await sleep(20);
    }
    const settled = done;
    const state = mgr.getState();
    const lines = own.size;
    const allClosed = [...own].every((w) => w.closed);
    mgr.destroy();
    return { settled, state, errors, lines, allClosed };
  });

  expect(result.settled).toBe(true);
  expect(result.lines).toBe(2);
  expect(result.allClosed).toBe(true);
  expect(result.state).toBe('idle');
  expect(result.errors).toEqual(['join_failed']);
});
