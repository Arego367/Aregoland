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

    // ── Mock-WebSocket, manuell steuerbar ────────────────────────────────
    const instances: any[] = [];
    class MockWS {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSING = 2;
      static CLOSED = 3;
      url: string;
      readyState = 0;
      sent: string[] = [];
      onopen: ((ev: any) => void) | null = null;
      onmessage: ((ev: any) => void) | null = null;
      onerror: ((ev: any) => void) | null = null;
      onclose: ((ev: any) => void) | null = null;
      constructor(url: string) {
        this.url = url;
        instances.push(this);
      }
      send(d: string) { this.sent.push(d); }
      close() { this.readyState = 3; } // gewollter Schluss durch Manager
    }
    (window as any).WebSocket = MockWS;

    // Nur die Signaling-Sockets des Managers betrachten.
    const signalSockets = () => instances.filter((w) => w.url.includes('/ws-signal'));
    const hasJoinFor = (ws: any, room: string) =>
      ws.sent.some((s: string) => {
        try { const m = JSON.parse(s); return m.type === 'join' && m.room === room; }
        catch { return false; }
      });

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
      onSignalingReconnecting: (r: boolean) => reconnectEvents.push(r),
    });

    // join() resolved erst nach `space_call_joined` — daher nicht awaiten.
    void mgr.join('space-1', 'AC-ME', 'audio');

    // Erste Signaling-Verbindung abwarten und Join bestaetigen.
    for (let i = 0; i < 100 && signalSockets().length < 1; i++) await sleep(20);
    const ws1 = signalSockets()[0];
    ws1.readyState = 1;
    ws1.onopen?.({});
    await sleep(20);
    const joinFrame1 = hasJoinFor(ws1, 'space-call:space-1');
    ws1.onmessage?.({ data: JSON.stringify(JOINED) });
    await sleep(50);
    const stateAfterJoin = mgr.getState();

    // ── Server-Neustart: WS schliesst unerwartet ─────────────────────────
    ws1.readyState = 3;
    ws1.onclose?.({});
    await sleep(50);
    const stateAfterDrop = mgr.getState(); // muss 'active' bleiben

    // Reconnect mit Backoff abwarten (erste Verzoegerung ~1000ms).
    for (let i = 0; i < 80 && signalSockets().length < 2; i++) await sleep(50);
    const reconnected = signalSockets().length >= 2;

    let joinFrame2 = false;
    let stateAfterReconnect: string | null = null;
    if (reconnected) {
      const ws2 = signalSockets()[1];
      ws2.readyState = 1;
      ws2.onopen?.({});
      await sleep(20);
      joinFrame2 = hasJoinFor(ws2, 'space-call:space-1');
      ws2.onmessage?.({ data: JSON.stringify(JOINED) });
      await sleep(50);
      stateAfterReconnect = mgr.getState();
    }

    mgr.destroy();
    return {
      stateAfterJoin,
      joinFrame1,
      stateAfterDrop,
      reconnected,
      joinFrame2,
      stateAfterReconnect,
      reconnectEvents,
      states,
    };
  });

  expect(result.stateAfterJoin).toBe('active');
  expect(result.joinFrame1).toBe(true);
  // KERN: WS-Abbruch raeumt den Call NICHT ab.
  expect(result.stateAfterDrop).toBe('active');
  // Manager baut die Verbindung neu auf und tritt dem Raum erneut bei.
  expect(result.reconnected).toBe(true);
  expect(result.joinFrame2).toBe(true);
  expect(result.stateAfterReconnect).toBe('active');
  // UI bekommt erst „reconnecting", nach Erfolg „wiederhergestellt".
  expect(result.reconnectEvents).toEqual([true, false]);
  // Call ging nie durch 'idle' (kein Cleanup).
  expect(result.states).not.toContain('idle');
});
