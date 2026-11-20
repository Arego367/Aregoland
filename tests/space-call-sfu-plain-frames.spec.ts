import { test, expect, type Page } from '@playwright/test';

/**
 * 5134 — a house call crosses the SFU threshold with a device whose frame
 * transforms do nothing (the Linux app's WebKitGTK, src/app/lib/frame-e2ee.ts).
 *
 * Over the SFU the frame transform (livekit-client's E2EE) is the only
 * end-to-end layer; the SFU itself ends SRTP. Such a device would publish its
 * voice and picture readable to the SFU. So it never connects there: it asks no
 * token, builds no LiveKit room, leaves the call (`space_call_leave`) and says
 * why (`frames_unsupported`). A device with working transforms switches as
 * before — the same run with Chrome's own user agent is the counter-measure.
 *
 * No real SFU: `livekit-client` is a stand-in that counts the rooms made; the
 * real `SpaceCallManager` runs on a mock signaling socket (as
 * `space-call-sfu-lost.spec.ts`).
 * Counter-check: tests/mutants/tests/space-call-sfu-plain-frames.spec.ts.patch.
 */

const FAKE_LIVEKIT = `
const RoomEvent = { Connected: 'connected', Reconnecting: 'reconnecting', Reconnected: 'reconnected',
  Disconnected: 'disconnected', TrackSubscribed: 'trackSubscribed', TrackUnsubscribed: 'trackUnsubscribed',
  ParticipantDisconnected: 'participantDisconnected' };
const ConnectionState = { Disconnected: 'disconnected', Connecting: 'connecting', Connected: 'connected', Reconnecting: 'reconnecting' };
const Track = { Source: { Camera: 'camera', Microphone: 'microphone', ScreenShare: 'screen_share' } };
const VideoPresets = { h720: { resolution: { width: 1280, height: 720 }, encoding: {} } };
const DisconnectReason = { CLIENT_INITIATED: 1, SERVER_SHUTDOWN: 3 };
class BaseKeyProvider { constructor() {} onSetEncryptionKey() {} }
class Room {
  constructor() {
    this.handlers = {};
    this.state = ConnectionState.Disconnected;
    this.localParticipant = { trackPublications: new Map(), publishTrack: async () => ({}), unpublishTrack: async () => {} };
    (window.__fakeRooms ||= []).push(this);
  }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); return this; }
  emit(ev, ...a) { for (const fn of this.handlers[ev] || []) fn(...a); }
  async connect() { this.state = ConnectionState.Connected; this.emit(RoomEvent.Connected); }
  async setE2EEEnabled() {}
  disconnect() { this.state = ConnectionState.Disconnected; this.emit(RoomEvent.Disconnected, DisconnectReason.CLIENT_INITIATED); }
}
export { Room, RoomEvent, Track, VideoPresets, ConnectionState, BaseKeyProvider, DisconnectReason };
`;

/** The Linux app's WebKitGTK user agent (no Chrome in it). */
const LINUX_WEBKIT_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

/** One call of three over the threshold (2): what the device did. */
async function runCall(page: Page) {
  await page.route(/\/node_modules\/\.vite\/deps\/livekit-client\.js/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: FAKE_LIVEKIT }),
  );
  await page.goto('/');
  return page.evaluate(async () => {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    class MockWS {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
      url: string; readyState = 0; sent: string[] = [];
      onopen: ((ev: any) => void) | null = null;
      onmessage: ((ev: any) => void) | null = null;
      onerror: ((ev: any) => void) | null = null;
      onclose: ((ev: any) => void) | null = null;
      constructor(url: string) { this.url = url; }
      send(d: string) { this.sent.push(d); }
      close() { this.readyState = 3; }
    }
    (window as any).WebSocket = MockWS;
    const frames = (ws: any) => ws.sent.map((s: string) => { try { return JSON.parse(s); } catch { return {}; } });
    const until = async (pred: () => boolean, ms = 3000) => {
      for (let i = 0; i < ms / 20 && !pred(); i++) await sleep(20);
      return pred();
    };

    const { SpaceCallManager } = await import('/src/app/lib/space-call-manager.ts');
    const errors: string[] = [];
    const mgr = new SpaceCallManager({
      onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
      onError: (e: { code: string }) => errors.push(e.code), onModeratorsChange: () => {}, onKicked: () => {},
      onMutedByModerator: () => {}, onScreenShareChange: () => {},
    } as any);
    const e2ee = {
      loadOwnKey: async () => new Uint8Array(32).fill(1),
      loadPeerKey: async () => new Uint8Array(32).fill(1),
      distribute: async () => {}, rotateAndDistribute: async () => {},
      subscribeKeyChanges: () => () => {},
    };
    void mgr.join('space-1', 'AC-A', 'audio', e2ee as any);
    let ws: any = null;
    await until(() => { ws = (mgr as any).ws; return ws instanceof MockWS; });
    ws.readyState = 1;
    ws.onopen?.({});
    await until(() => frames(ws).some((m: any) => m.type === 'auth'));
    ws.onmessage?.({ data: JSON.stringify({ type: 'auth_ok' }) });
    await sleep(20);
    ws.onmessage?.({ data: JSON.stringify({
      type: 'space_call_joined', spaceId: 'space-1', participants: ['AC-A', 'AC-B', 'AC-C'], moderatorId: 'AC-A', startTime: 1,
      mode: 'mesh', sfuAvailable: true, sfuThreshold: 2, sfuUrl: 'wss://node.example/sfu',
    }) });
    const tokenRequests = () => frames(ws).filter((m: any) => m.type === 'space_call_sfu_token_request');
    const left = () => frames(ws).some((m: any) => m.type === 'space_call_leave');
    await until(() => tokenRequests().length > 0 || left(), 3000);
    const req = tokenRequests()[0];
    if (req) {
      ws.onmessage?.({ data: JSON.stringify({ type: 'space_call_sfu_token', requestId: req.requestId, url: 'wss://node.example/sfu', token: 't' }) });
      await until(() => mgr.getMode() === 'sfu', 2000);
    }
    await sleep(200);
    const out = {
      tokenRequests: tokenRequests().length,
      rooms: ((window as any).__fakeRooms || []).length,
      mode: mgr.getMode(),
      state: mgr.getState(),
      left: left(),
      errors,
    };
    mgr.destroy();
    return out;
  });
}

test.describe('Linux app at the SFU threshold: stays out of the SFU (5134)', () => {
  test.use({ userAgent: LINUX_WEBKIT_UA });
  test('no token, no room, leaves the call and says why', async ({ page }) => {
    const r = await runCall(page);
    expect(r.tokenRequests).toBe(0);
    expect(r.rooms).toBe(0);
    expect(r.left).toBe(true);
    expect(r.state).toBe('idle');
    expect(r.errors).toEqual(['frames_unsupported']);
  });
});

test('a device with working frame transforms switches to the SFU as before', async ({ page }) => {
  const r = await runCall(page);
  expect(r.tokenRequests).toBe(1);
  expect(r.rooms).toBe(1);
  expect(r.mode).toBe('sfu');
  expect(r.state).toBe('active');
  expect(r.left).toBe(false);
  expect(r.errors).toEqual([]);
});
