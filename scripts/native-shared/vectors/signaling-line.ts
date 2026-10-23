/**
 * Signaling-line vectors (3642l): the frames the ONE shared signaling line
 * sends, written by the web app's real `SignalingMux`
 * (`src/app/lib/signaling-mux.ts`) over a stand-in WebSocket, with its proofs
 * from `src/app/auth/ownership-proof.ts` (`getLineProof`, auth_v 3).
 *
 * The core's line machine (`core/src/transport/line/`) is driven through the
 * same steps with signers that check the exact text they are asked to sign
 * and hand back the signature written here — so the vector proves the signed
 * strings AND the frame bytes are the web's. The ECDSA signatures come from
 * the writer's deterministic nonce (`env.ts`): verify them, do not expect to
 * reproduce them.
 *
 * One build per process: the session key is module state of
 * ownership-proof.ts (one per app run), made under the first environment.
 *
 * Steps captured, in the order the mux sends them:
 *   1. `joinRoom(pair room)` on an open line → `auth_challenge_request`
 *   2. the server's `auth_challenge` → the proving `join` (`mux: true`, purpose join)
 *   3. `sendToRoom(room, {type:'offer', sdp})` → the frame tagged with `room`
 *   4. `leaveRoom(room)` → `leave`
 * plus `getLineProof(ws, identity, 'auth', frameKey)` for the `auth` purpose,
 * and the login frame around that proof (`auth.frame`, `auth.desktopFrame`).
 *
 * The login frame: `handleOpen` in `src/app/hooks/use-inbox-listener.ts` is a
 * React hook's closure and cannot be driven headless, so its object literal is
 * written here in the same order — `type, deviceId, displayName, publicKeyJwk,
 * fsk_stufe, ...presenceWatchList(), hideOnlineStatus, ...proof, sealCert?,
 * frame_key, client_type?` — around the REAL proof object. What it pins is the
 * spread rule the core must follow: the proof's `deviceId`/`publicKeyJwk`
 * keep the places they already have, the rest of the proof follows
 * `hideOnlineStatus`. Keep it in step with `handleOpen` when that changes.
 */
import { deriveDeviceIdFromJwk } from '../../../src/app/auth/crypto';
import { installEnv, p256FromScalar, pattern, unb64 } from './env';

const NONCE = 'bGluZS1ub25jZS0zNjQybC0x';
const NONCE_AUTH = 'bGluZS1ub25jZS0zNjQybC0y';

class FakeWS {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  static all: FakeWS[] = [];
  readyState = 0;
  sent: string[] = [];
  private listeners = new Map<string, Set<(e: unknown) => void>>();
  onopen: ((e?: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e?: unknown) => void) | null = null;
  onerror: ((e?: unknown) => void) | null = null;
  OPEN = 1;
  constructor(public url: string) { FakeWS.all.push(this); }
  send(d: string) { this.sent.push(d); }
  close() { this.readyState = 3; }
  addEventListener(t: string, f: (e: unknown) => void) { (this.listeners.get(t) ?? this.listeners.set(t, new Set()).get(t)!).add(f); }
  removeEventListener(t: string, f: (e: unknown) => void) { this.listeners.get(t)?.delete(f); }
  /** A frame from the server: listeners first (ownership-proof), then onmessage. */
  deliver(data: string) {
    for (const f of [...(this.listeners.get('message') ?? [])]) f({ data });
    this.onmessage?.({ data });
  }
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function ecdsaVerify(jwk: JsonWebKey, sigB64: string, data: string): Promise<boolean> {
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64(sigB64), new TextEncoder().encode(data));
}

export async function build() {
  const env = installEnv('signaling-line');
  const g = globalThis as Record<string, unknown>;
  const savedWs = g.WebSocket;
  const target = new EventTarget();
  const savedAdd = g.addEventListener;
  const savedRemove = g.removeEventListener;
  const savedDispatch = g.dispatchEvent;
  const savedLocation = Object.getOwnPropertyDescriptor(g, 'location');
  try {
    Object.defineProperty(g, 'location', { value: new URL('https://app.aregoland.eu/'), configurable: true, writable: true });
    g.WebSocket = FakeWS;
    g.addEventListener = target.addEventListener.bind(target);
    g.removeEventListener = target.removeEventListener.bind(target);
    g.dispatchEvent = target.dispatchEvent.bind(target);
    const me = p256FromScalar(pattern(32, 60));
    const other = p256FromScalar(pattern(32, 61));
    const deviceId = await deriveDeviceIdFromJwk(me.publicJwk);
    const otherId = await deriveDeviceIdFromJwk(other.publicJwk);
    env.storage.setItem('aregoland_identity', JSON.stringify({
      deviceId, displayName: 'Vektor', privateKeyJwk: me.privateJwk, publicKeyJwk: me.publicJwk, createdAt: '2026-10-21T12:00:00.000Z',
    }));
    const { openListening } = await import('../../../src/app/lib/listen-latch');
    openListening();
    const { SignalingMux } = await import('../../../src/app/lib/signaling-mux');
    const { getLineProof, resetOwnershipProof } = await import('../../../src/app/auth/ownership-proof');
    const { createFrameKey } = await import('../../../src/app/lib/server-frame-proof');
    const { loadIdentity } = await import('../../../src/app/auth/identity');
    resetOwnershipProof();

    const room = [deviceId, otherId].sort().join(':');
    FakeWS.all = [];
    const mux = new SignalingMux({ lineLock: null });
    mux.joinRoom(room, { onSignal() {} });
    await tick(5);
    const ws = FakeWS.all.at(-1)!;
    ws.readyState = 1;
    ws.onopen?.();
    await tick(5);
    const challengeRequest = ws.sent[0];
    ws.deliver(JSON.stringify({ type: 'auth_challenge', nonce: NONCE }));
    for (let i = 0; i < 50 && ws.sent.length < 2; i++) await tick(5);
    const join = ws.sent[1];
    const offer = { type: 'offer', sdp: 'v=0 vector' };
    mux.sendToRoom(room, offer);
    const roomFrame = ws.sent[2];
    mux.leaveRoom(room);
    const leave = ws.sent[3];
    mux.destroy();

    // The session key the run made (`sessionKeyOfThisRun`) — the first ECDSA key generated.
    const session = env.generated.find((k) => k.algorithm === 'ECDSA');

    // The auth purpose on a second line, bound to a frame key.
    FakeWS.all = [];
    const authWs = new FakeWS('wss://vector/ws-signal');
    authWs.readyState = 1;
    const frameKey = createFrameKey();
    const authProofP = getLineProof(authWs as unknown as WebSocket, loadIdentity(), 'auth', frameKey);
    await tick(1);
    const authChallengeRequest = authWs.sent[0];
    authWs.deliver(JSON.stringify({ type: 'auth_challenge', nonce: NONCE_AUTH }));
    const authProof = await authProofP;

    const id = loadIdentity()!;
    const loginFields = {
      displayName: id.displayName,
      fsk_stufe: 0,
      watchIds: [otherId],
      watchSpaces: {},
      hideOnlineStatus: true,
      sealCert: 'vector-seal-cert',
    };
    const loginFrame = (desktop: boolean, seal: boolean) => JSON.stringify({
      type: 'auth',
      deviceId: id.deviceId,
      displayName: loginFields.displayName,
      publicKeyJwk: id.publicKeyJwk,
      fsk_stufe: loginFields.fsk_stufe,
      ...{ watchIds: loginFields.watchIds, watchSpaces: loginFields.watchSpaces },
      hideOnlineStatus: loginFields.hideOnlineStatus,
      ...(authProof ?? {}),
      ...(seal ? { sealCert: loginFields.sealCert } : {}),
      frame_key: frameKey,
      ...(desktop ? { client_type: 'aregoland-desktop' } : {}),
    });

    const sessionLine = (x: string, y: string, ts: string) => `aregoland/ws-session/v1|${deviceId}|${x}|${y}|${ts}`;
    const joinMsg = JSON.parse(join);
    return {
      format: 'signaling-line',
      sources: ['src/app/lib/signaling-mux.ts', 'src/app/auth/ownership-proof.ts', 'src/app/lib/server-frame-proof.ts'],
      note: 'Frames as the shared line sends them, captured from the real SignalingMux over a stand-in WebSocket. Strings are the exact bytes on the wire. Signatures: ECDSA P-256/SHA-256 r||s base64, deterministic writer nonce — verify, do not reproduce. Clock fixed at nowMs.',
      nowMs: Date.now(),
      identity: { deviceId, privateJwk: me.privateJwk, publicJwk: me.publicJwk, publicKeyJwkText: JSON.stringify(me.publicJwk) },
      sessionKey: { privateJwk: session?.privateJwk ?? null, publicJwk: session?.publicJwk ?? null },
      room,
      selfId: joinMsg.selfId,
      mux: {
        nonce: NONCE,
        challengeRequest,
        join,
        sessionSigned: sessionLine(joinMsg.session_jwk.x, joinMsg.session_jwk.y, joinMsg.timestamp),
        bindingSigned: `aregoland/ws-bind/v1|${deviceId}|${NONCE}|join|`,
        offer,
        roomFrame,
        leave,
      },
      auth: {
        nonce: NONCE_AUTH,
        frameKey,
        challengeRequest: authChallengeRequest,
        proof: authProof,
        proofJson: JSON.stringify(authProof),
        bindingSigned: `aregoland/ws-bind/v1|${deviceId}|${NONCE_AUTH}|auth|${frameKey}`,
        loginFields,
        frame: loginFrame(false, false),
        desktopFrame: loginFrame(true, true),
        inboxJoin: JSON.stringify({ type: 'join', roomId: `inbox:${id.deviceId}` }),
      },
    };
  } finally {
    g.WebSocket = savedWs;
    if (savedAdd === undefined) delete g.addEventListener; else g.addEventListener = savedAdd;
    if (savedRemove === undefined) delete g.removeEventListener; else g.removeEventListener = savedRemove;
    if (savedDispatch === undefined) delete g.dispatchEvent; else g.dispatchEvent = savedDispatch;
    if (savedLocation) Object.defineProperty(g, 'location', savedLocation); else delete g.location;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const join = JSON.parse(doc.mux.join);
  if (join.type !== 'join' || join.roomId !== doc.room || join.mux !== true || join.auth_v !== 3) bad.push('signaling-line: join frame shape');
  if (!await ecdsaVerify(doc.identity.publicJwk, join.signature, doc.mux.sessionSigned)) bad.push('signaling-line: join session signature does not verify');
  if (!await ecdsaVerify(join.session_jwk, join.binding, doc.mux.bindingSigned)) bad.push('signaling-line: join binding does not verify');
  const p = doc.auth.proof as { signature: string; binding: string; session_jwk: JsonWebKey } | null;
  if (!p) bad.push('signaling-line: no auth proof');
  else if (!await ecdsaVerify(p.session_jwk, p.binding, doc.auth.bindingSigned)) bad.push('signaling-line: auth binding does not verify');
  if (doc.mux.challengeRequest !== '{"type":"auth_challenge_request"}') bad.push('signaling-line: challenge request bytes');
  const login = JSON.parse(doc.auth.frame);
  if (login.type !== 'auth' || login.frame_key !== doc.auth.frameKey || login.binding !== p?.binding) bad.push('signaling-line: login frame shape');
  if (Object.keys(login).indexOf('publicKeyJwk') !== 3) bad.push('signaling-line: login frame keeps publicKeyJwk in its place');
  return bad;
}
