import { test, expect, type Page } from '@playwright/test';

/**
 * 3278 — The SFU dies mid-call: the running call falls back to mesh.
 *
 * LiveKit's `Disconnected` used to clear the streams only; the call stayed in
 * SFU mode and everyone sat without picture and sound until they rejoined.
 * Now a lost SFU switches the call back to mesh when the participant count
 * fits the mesh (≤ 8). Above that the call tells its people plainly and offers
 * a rejoin; once enough have left, the mesh is built after all. The same
 * holds when the SFU cannot be reached as the call crosses the threshold:
 * before, nobody built the mesh to the newcomers then.
 *
 * No real SFU: `livekit-client` is served as a stand-in (a Room that connects
 * at once and lets the test fire `Disconnected`) — the real `LiveKitManager`
 * and `SpaceCallManager` run on top of it. The signaling socket is a mock as in
 * `space-call-reconnect.spec.ts`. Outgoing mesh offers are the measure: an
 * offer to a peer is the mesh being built.
 *
 * 3510ex: before the mesh, the call asks once for a token of the house's next
 * server (the server pins one when the call's server went, 3510ew). With none
 * the server answers `sfu_unavailable` and the fallback runs as before; with
 * one the call moves over and stays on the SFU — also when the server says so
 * first (`space_call_sfu_moved`).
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
  /** The test's lever: the SFU goes away under the room. */
  dropFromServer() { this.state = ConnectionState.Disconnected; this.emit(RoomEvent.Disconnected, DisconnectReason.SERVER_SHUTDOWN); }
}
export { Room, RoomEvent, Track, VideoPresets, ConnectionState, BaseKeyProvider, DisconnectReason };
`;

async function serveFakeLivekit(page: Page) {
  await page.route(/\/node_modules\/\.vite\/deps\/livekit-client\.js/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: FAKE_LIVEKIT }),
  );
}

/**
 * Runs one call in the page: `me` joins with `participants`, the call crosses
 * the SFU threshold (2) and connects to the stand-in room; then `scenario`
 * runs. Returns what the scenario recorded.
 */
async function runCall(page: Page, participants: string[], scenario: 'drop' | 'drop-then-shrink' | 'leave' | 'refused' | 'drop-then-ninth' | 'move' | 'moved-frame') {
  await page.goto('/');
  return page.evaluate(async ({ participants, scenario }) => {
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
    const stranded: boolean[] = [];
    // 3397: how often the participant was told the call now runs on the node.
    let sfuJoined = 0;
    const mgr = new SpaceCallManager({
      onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
      onError: () => {}, onModeratorsChange: () => {}, onKicked: () => {},
      onMutedByModerator: () => {}, onScreenShareChange: () => {},
      onSfuStrandedChange: (s: boolean) => stranded.push(s),
      onSfuJoined: () => { sfuJoined++; },
    } as any);

    // 3887: no house call without E2EE hooks — keys that seal, nothing more.
    const e2ee = {
      loadOwnKey: async () => new Uint8Array(32).fill(1),
      loadPeerKey: async () => new Uint8Array(32).fill(1),
      distribute: async () => {}, rotateAndDistribute: async () => {},
      subscribeKeyChanges: () => () => {},
    };
    const me = participants[0];
    void mgr.join('space-1', me, 'audio', e2ee as any);
    let ws: any = null;
    await until(() => { ws = (mgr as any).ws; return ws instanceof MockWS; });
    ws.readyState = 1;
    ws.onopen?.({});
    await until(() => frames(ws).some((m: any) => m.type === 'auth'));
    ws.onmessage?.({ data: JSON.stringify({ type: 'auth_ok' }) });
    await sleep(20);
    ws.onmessage?.({ data: JSON.stringify({
      type: 'space_call_joined', spaceId: 'space-1', participants, moderatorId: me, startTime: 1,
      mode: 'mesh', sfuAvailable: true, sfuThreshold: 2, sfuUrl: 'wss://node.example/sfu',
    }) });

    // The switch asks the node for a token; answer it.
    await until(() => frames(ws).some((m: any) => m.type === 'space_call_sfu_token_request'));
    const req = frames(ws).find((m: any) => m.type === 'space_call_sfu_token_request');
    const offersTo = () => frames(ws).filter((m: any) => m.type === 'space_call_sdp' && m.sdpType === 'offer').map((m: any) => m.targetId);
    if (scenario === 'refused') {
      // The node answers, but its SFU is not there (container down).
      ws.onmessage?.({ data: JSON.stringify({ type: 'space_call_sfu_token', requestId: req.requestId, error: 'sfu_unavailable' }) });
      await until(() => offersTo().length > 0, 2000);
      await sleep(200);
      const out = { mode: mgr.getMode(), offers: offersTo().sort(), stranded: [...stranded], sfuJoined };
      mgr.destroy();
      return out;
    }
    ws.onmessage?.({ data: JSON.stringify({ type: 'space_call_sfu_token', requestId: req.requestId, url: 'wss://node.example/sfu', token: 't' }) });
    const reachedSfu = await until(() => mgr.getMode() === 'sfu');

    const tokenRequests = () => frames(ws).filter((m: any) => m.type === 'space_call_sfu_token_request').length;
    const offersInSfu = offersTo().length;
    const room = (window as any).__fakeRooms.at(-1);

    const out: any = { reachedSfu, offersInSfu, sfuJoinedAtSwitch: sfuJoined };
    if (scenario === 'leave') {
      await mgr.leave();
      await sleep(200);
      out.stateAfter = mgr.getState();
      out.offersAfter = offersTo();
      out.stranded = stranded;
      return out;
    }

    // 3510ex: the server's answer to the token request a move asks for.
    const answerNextToken = async (answer: Record<string, unknown>) => {
      const n = tokenRequests();
      await until(() => tokenRequests() > n, 2000);
      const next = frames(ws).filter((m: any) => m.type === 'space_call_sfu_token_request').at(-1);
      ws.onmessage?.({ data: JSON.stringify({ type: 'space_call_sfu_token', requestId: next.requestId, ...answer }) });
    };
    if (scenario === 'move' || scenario === 'moved-frame') {
      const roomsBefore = (window as any).__fakeRooms.length;
      const asked = answerNextToken({ url: 'wss://traffic.example/sfu', token: 't2' });
      if (scenario === 'move') room.dropFromServer();
      else ws.onmessage?.({ data: JSON.stringify({ type: 'space_call_sfu_moved', spaceId: 'space-1', sfuUrl: 'wss://traffic.example/sfu' }) });
      await asked;
      await until(() => (window as any).__fakeRooms.length > roomsBefore && (window as any).__fakeRooms.at(-1).state === 'connected', 2000);
      await sleep(200);
      out.modeAfterMove = mgr.getMode();
      out.newRoom = (window as any).__fakeRooms.length > roomsBefore;
      out.oldRoomState = room.state;
      out.offersAfterMove = offersTo();
      out.tokenRequestsAfterMove = tokenRequests();
      out.strandedAfterMove = [...stranded];
      mgr.destroy();
      return out;
    }
    const noOther = answerNextToken({ error: 'sfu_unavailable' });
    room.dropFromServer();
    await noOther;
    await until(() => offersTo().length > 0, 2000);
    await sleep(200);
    out.modeAfterDrop = mgr.getMode();
    out.stateAfterDrop = mgr.getState();
    out.offersAfterDrop = offersTo().sort();
    out.participantsAfterDrop = mgr.getParticipants().map((p: any) => p.deviceId).sort();
    out.tokenRequestsAfterDrop = tokenRequests();
    out.strandedAfterDrop = [...stranded];
    out.sfuJoinedAfterDrop = sfuJoined;

    if (scenario === 'drop-then-ninth') {
      // A ninth joins the mesh of eight (the node still counts as online, so the
      // server lets them in): nobody pulls them into a mesh of nine.
      const before = offersTo().length;
      ws.onmessage?.({ data: JSON.stringify({ type: 'space_call_participant_joined', spaceId: 'space-1', deviceId: 'AC-Z', participantCount: 9 }) });
      await sleep(400);
      out.offersAfterNinth = offersTo().slice(before);
      out.strandedAfterNinth = [...stranded];
      // One of the eight leaves: now the ninth gets their link.
      ws.onmessage?.({ data: JSON.stringify({ type: 'space_call_participant_left', spaceId: 'space-1', deviceId: 'AC-H' }) });
      await until(() => offersTo().length > before, 2000);
      await sleep(200);
      out.offersAfterLeave = offersTo().slice(before);
    }
    if (scenario === 'drop-then-shrink') {
      // Two leave: ten become eight — now the mesh fits.
      for (const gone of participants.slice(-2)) {
        ws.onmessage?.({ data: JSON.stringify({ type: 'space_call_participant_left', spaceId: 'space-1', deviceId: gone }) });
      }
      // The offers go out one after another (ICE servers, offer, seal each):
      // wait for all of them under load, then a moment more for a stray extra.
      await until(() => offersTo().length >= participants.length - 3, 4000);
      await sleep(200);
      out.offersAfterShrink = offersTo().sort();
      out.strandedAfterShrink = [...stranded];
      out.modeAfterShrink = mgr.getMode();
    }
    mgr.destroy();
    return out;
  }, { participants, scenario });
}

test('SFU dies mid-call with 3 participants: the call goes back to mesh', async ({ page }) => {
  await serveFakeLivekit(page);
  const r = await runCall(page, ['AC-A', 'AC-B', 'AC-C'], 'drop');
  expect(r.reachedSfu).toBe(true);
  expect(r.offersInSfu).toBe(0);
  expect(r.stateAfterDrop).toBe('active');
  expect(r.modeAfterDrop).toBe('mesh');
  // AC-A has the smaller id towards both — it offers to both (shouldInitiateTo).
  expect(r.offersAfterDrop).toEqual(['AC-B', 'AC-C']);
  expect(r.participantsAfterDrop).toEqual(['AC-B', 'AC-C']);
  // 3510ex: one ask for the house's next server (none here), no more.
  expect(r.tokenRequestsAfterDrop).toBe(2);
  expect(r.strandedAfterDrop).toEqual([]);
  // 3397: told once, at the switch; going back to the mesh says nothing more.
  expect(r.sfuJoinedAtSwitch).toBe(1);
  expect(r.sfuJoinedAfterDrop).toBe(1);
});

test('SFU dies mid-call with 10 participants: told plainly, mesh once it fits', async ({ page }) => {
  await serveFakeLivekit(page);
  const ten = ['AC-A', 'AC-B', 'AC-C', 'AC-D', 'AC-E', 'AC-F', 'AC-G', 'AC-H', 'AC-I', 'AC-J'];
  const r = await runCall(page, ten, 'drop-then-shrink');
  expect(r.reachedSfu).toBe(true);
  expect(r.stateAfterDrop).toBe('active');
  expect(r.modeAfterDrop).toBe('mesh');
  // Ten do not fit the mesh of eight: no offers, the notice instead.
  expect(r.offersAfterDrop).toEqual([]);
  expect(r.strandedAfterDrop).toEqual([true]);
  expect(r.tokenRequestsAfterDrop).toBe(2);
  // Two left → eight → the mesh is built and the notice goes.
  expect(r.offersAfterShrink).toEqual(['AC-B', 'AC-C', 'AC-D', 'AC-E', 'AC-F', 'AC-G', 'AC-H']);
  expect(r.strandedAfterShrink).toEqual([true, false]);
  expect(r.modeAfterShrink).toBe('mesh');
});

test('leaving an SFU call on purpose is no loss: no mesh, no notice', async ({ page }) => {
  await serveFakeLivekit(page);
  const r = await runCall(page, ['AC-A', 'AC-B', 'AC-C'], 'leave');
  expect(r.reachedSfu).toBe(true);
  expect(r.stateAfter).toBe('idle');
  expect(r.offersAfter).toEqual([]);
  expect(r.stranded).toEqual([]);
});

test('SFU not reachable when the call crosses the threshold: the mesh is built', async ({ page }) => {
  await serveFakeLivekit(page);
  const r: any = await runCall(page, ['AC-A', 'AC-B', 'AC-C'], 'refused');
  expect(r.mode).toBe('mesh');
  expect(r.offers).toEqual(['AC-B', 'AC-C']);
  expect(r.stranded).toEqual([]);
  // 3397: the call never reached the node — nobody is told it did.
  expect(r.sfuJoined).toBe(0);
});

test('the overlay says it plainly and offers the rejoin', async ({ page }) => {
  await page.goto('/');
  const mount = (stranded: boolean) => page.evaluate(async (s) => {
    const m = await import('/tests/space-call-sfu-stranded.mount.ts');
    await m.mountStranded(s);
  }, stranded);

  await mount(false);
  await expect(page.getByText('Bild und Ton sind abgebrochen')).toHaveCount(0);

  await mount(true);
  await expect(page.getByText('Bild und Ton sind abgebrochen')).toBeVisible();
  await expect(page.getByText('Der Knoten des Hauses trägt den Anruf nicht mehr. Direkt verbunden geht es mit höchstens 8 Personen – ihr seid 9. Sobald weniger da sind, geht es von selbst weiter.')).toBeVisible();
  // The card stands in the live region, so a screen reader hears it arrive.
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: 'Bild und Ton sind abgebrochen' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Neu beitreten' }).click();
  const rejoins = await page.evaluate(async () => (await import('/tests/space-call-sfu-stranded.mount.ts')).rejoins);
  expect(rejoins).toBe(1);
});

test('after the fallback a ninth gets no mesh of nine, but their link once one leaves', async ({ page }) => {
  await serveFakeLivekit(page);
  const eight = ['AC-A', 'AC-B', 'AC-C', 'AC-D', 'AC-E', 'AC-F', 'AC-G', 'AC-H'];
  const r: any = await runCall(page, eight, 'drop-then-ninth');
  expect(r.modeAfterDrop).toBe('mesh');
  expect(r.offersAfterDrop).toEqual(['AC-B', 'AC-C', 'AC-D', 'AC-E', 'AC-F', 'AC-G', 'AC-H']);
  expect(r.offersAfterNinth).toEqual([]);
  // The eight keep their mesh and get no card; only the ninth's own device would.
  expect(r.strandedAfterNinth).toEqual([]);
  expect(r.offersAfterLeave).toEqual(['AC-Z']);
});

test('3510ex: the server dies, the house has another — the call moves over and stays on the SFU', async ({ page }) => {
  await serveFakeLivekit(page);
  const r: any = await runCall(page, ['AC-A', 'AC-B', 'AC-C'], 'move');
  expect(r.reachedSfu).toBe(true);
  expect(r.modeAfterMove).toBe('sfu');
  expect(r.newRoom).toBe(true);
  expect(r.offersAfterMove).toEqual([]);
  expect(r.tokenRequestsAfterMove).toBe(2);
  expect(r.strandedAfterMove).toEqual([]);
});

test('3510ex: the server says the call moved — the call goes to the new server, the old line is closed', async ({ page }) => {
  await serveFakeLivekit(page);
  const r: any = await runCall(page, ['AC-A', 'AC-B', 'AC-C'], 'moved-frame');
  expect(r.modeAfterMove).toBe('sfu');
  expect(r.newRoom).toBe(true);
  expect(r.oldRoomState).toBe('disconnected');
  expect(r.offersAfterMove).toEqual([]);
});
