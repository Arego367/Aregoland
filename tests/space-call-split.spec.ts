import { test, expect, type Page } from '@playwright/test';

/**
 * 3510fn — a call spread over two of the house's servers, as the app sees it.
 *
 * Our server assigns each participant a server (3510fl `assignCallSfuNode`)
 * and answers its token request with THAT server's address — here the second
 * one, while the call's own server is the first. The forwarder (3510fm,
 * daemon/forwarder/) brings the authors of the other server into this room
 * under their own identities, sealed as they came. Measured, with the real
 * `SpaceCallManager` and `LiveKitManager` on a stand-in `livekit-client`:
 *   1. the app connects to the server named in the token answer, not to the
 *      call's own server it heard of when joining;
 *   2. a forwarded author appears as the participant it is: its stream under
 *      its own id, its key set under its own id (the app's own key under
 *      ours) — no change to the encryption;
 *   3. the author leaves the other server (its copy leaves this one) → its
 *      stream goes.
 */

const FAKE_LIVEKIT = `
const RoomEvent = { Connected: 'connected', Reconnecting: 'reconnecting', Reconnected: 'reconnected',
  Disconnected: 'disconnected', TrackSubscribed: 'trackSubscribed', TrackUnsubscribed: 'trackUnsubscribed',
  ParticipantDisconnected: 'participantDisconnected' };
const ConnectionState = { Disconnected: 'disconnected', Connecting: 'connecting', Connected: 'connected', Reconnecting: 'reconnecting' };
const Track = { Source: { Camera: 'camera', Microphone: 'microphone', ScreenShare: 'screen_share' } };
const VideoPresets = { h720: { resolution: { width: 1280, height: 720 }, encoding: {} } };
const DisconnectReason = { CLIENT_INITIATED: 1, SERVER_SHUTDOWN: 3 };
class BaseKeyProvider {
  constructor() {}
  onSetEncryptionKey(_material, identity) { (window.__keysSet ||= []).push(identity); }
}
class Room {
  constructor() {
    this.handlers = {};
    this.state = ConnectionState.Disconnected;
    this.localParticipant = { trackPublications: new Map(), publishTrack: async () => ({}), unpublishTrack: async () => {} };
    (window.__fakeRooms ||= []).push(this);
  }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); return this; }
  emit(ev, ...a) { for (const fn of this.handlers[ev] || []) fn(...a); }
  async connect(url) { this.url = url; this.state = ConnectionState.Connected; this.emit(RoomEvent.Connected); }
  async setE2EEEnabled() {}
  disconnect() { this.state = ConnectionState.Disconnected; this.emit(RoomEvent.Disconnected, DisconnectReason.CLIENT_INITIATED); }
}
export { Room, RoomEvent, Track, VideoPresets, ConnectionState, BaseKeyProvider, DisconnectReason };
`;

async function serveFakeLivekit(page: Page) {
  await page.route(/\/node_modules\/\.vite\/deps\/livekit-client\.js/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: FAKE_LIVEKIT }),
  );
}

test('3510fn: on the assigned server, a forwarded author is the participant it is', async ({ page }) => {
  await serveFakeLivekit(page);
  await page.goto('/');
  const r = await page.evaluate(async () => {
    const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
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
    const key = (n: number) => new Uint8Array(32).fill(n);
    const e2ee = {
      loadOwnKey: async () => key(1),
      loadPeerKey: async (id: string) => (id === 'AC-C' ? key(3) : id === 'AC-B' ? key(2) : null),
      distribute: async () => {}, rotateAndDistribute: async () => {},
      subscribeKeyChanges: () => () => {},
    };

    const { SpaceCallManager } = await import('/src/app/lib/space-call-manager.ts');
    const mgr = new SpaceCallManager({
      onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
      onError: () => {}, onModeratorsChange: () => {}, onKicked: () => {},
      onMutedByModerator: () => {}, onScreenShareChange: () => {}, onSfuStrandedChange: () => {}, onSfuJoined: () => {},
    } as any);
    void mgr.join('space-1', 'AC-A', 'audio', e2ee as any);
    let ws: any = null;
    await until(() => { ws = (mgr as any).ws; return ws instanceof MockWS; });
    ws.readyState = 1;
    ws.onopen?.({});
    await until(() => frames(ws).some((m: any) => m.type === 'auth'));
    ws.onmessage?.({ data: JSON.stringify({ type: 'auth_ok' }) });
    await sleep(20);
    // The call's own server is the first; this participant is assigned the second.
    ws.onmessage?.({ data: JSON.stringify({
      type: 'space_call_joined', spaceId: 'space-1', participants: ['AC-A', 'AC-B', 'AC-C'], moderatorId: 'AC-B', startTime: 1,
      mode: 'mesh', sfuAvailable: true, sfuThreshold: 2, sfuUrl: 'wss://one.example/sfu',
    }) });
    await until(() => frames(ws).some((m: any) => m.type === 'space_call_sfu_token_request'));
    const req = frames(ws).find((m: any) => m.type === 'space_call_sfu_token_request');
    ws.onmessage?.({ data: JSON.stringify({ type: 'space_call_sfu_token', requestId: req.requestId, url: 'wss://two.example/sfu', token: 't' }) });
    const reachedSfu = await until(() => mgr.getMode() === 'sfu');
    const room = (window as any).__fakeRooms.at(-1);
    await sleep(200);

    // The forwarder's copy of AC-C (an author on the first server) publishes here.
    const canvas = document.createElement('canvas');
    const track = (canvas as any).captureStream(1).getVideoTracks()[0];
    room.emit('trackSubscribed', { mediaStreamTrack: track }, { source: 'camera' }, { identity: 'AC-C' });
    await sleep(100);
    const streamOf = (id: string) => mgr.getParticipants().find((p: any) => p.deviceId === id)?.stream ?? null;
    const cStream = streamOf('AC-C');
    const out = {
      reachedSfu,
      connectedTo: room.url,
      cHasStream: !!cStream && cStream.getTracks().includes(track),
      keysSet: [...new Set((window as any).__keysSet ?? [])].sort(),
      bStream: !!streamOf('AC-B'),
      cAfterLeave: true,
    };
    // AC-C leaves the first server: its copy leaves this one.
    room.emit('participantDisconnected', { identity: 'AC-C' });
    await sleep(100);
    out.cAfterLeave = !!streamOf('AC-C');
    mgr.destroy();
    return out;
  });
  expect(r.reachedSfu).toBe(true);
  // 1. the assigned server, not the call's own
  expect(r.connectedTo).toBe('wss://two.example/sfu');
  // 2. the forwarded author under its own id, its key under its own id
  expect(r.cHasStream).toBe(true);
  expect(r.keysSet).toEqual(['AC-A', 'AC-B', 'AC-C']);
  expect(r.bStream).toBe(false);
  // 3. it left the other server → its stream goes
  expect(r.cAfterLeave).toBe(false);
});
