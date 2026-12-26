/**
 * 5643a — THE HOUSE SYNC ALSO OVER THE HOUSE'S NODE (card 6.73, plan 4724p/x piece 2c).
 *
 * A house's state leaves this device as sealed one-to-one envelopes
 * (`sendSpaceSync` in `spaces-api.ts`: the house state, folder keys, room
 * rights, the cloud index, grants, notices, reports, leaves — one envelope per
 * recipient device, Olm-sealed to it). They went over `POST /space-sync` at our
 * server only. Since 5524a the app holds a line to the house's own node
 * (`house-line.ts`); the node hands an envelope to the lines of the device it
 * is sealed for (`daemon/house-sync-line.js`). Here:
 *
 *  - {@link copySyncToHouseLine} takes each `/space-sync` request the core
 *    writes (the addressed device's and each further device's) and sends the
 *    same envelope on the house line as well, when it stands.
 *  - The node's `space_sync_enc` frame goes to the inbox of the identity this
 *    house knows us as ({@link registerHouseSyncReceiver}), the very branch the
 *    server's copy runs through — with no further trust: the envelope's sender
 *    is proven by its Olm session there, as before (1536).
 *  - DUPLICATES: the same envelope usually comes twice, once per way. The copy
 *    that arrives second over the OTHER way is dropped before it is opened
 *    ({@link houseSyncPasses}, a fingerprint of the envelope kept two minutes,
 *    as for the rooms) — opening an Olm message twice fails the second time.
 *
 * 5644a: the same for a channel's sender key ({@link copyKeyShareToHouseLine},
 * from sender-key-distribution.ts) and a member's ask for the house state
 * (`/space-sync-request` through {@link withHouseLineCopy}); both arrive over
 * the node as the server's frames do and are deduplicated alike
 * (`houseSyncPasses` with the key envelope, or the asker and house).
 *
 * THE OLD WAY STAYS until the cut: nothing here replaces `/space-sync`; it is
 * sent first and its answer is the one the caller reads. A house without a
 * node line simply has the server way alone.
 *
 * What it keeps: the receivers and the fingerprints of the last envelopes, in
 * memory.
 */
import { onHouseLineFrame, sendOnHouseLine, type HouseLineFrame } from '@/app/lib/house-line';
import { TwoWayDedupe } from '@/app/lib/house-rooms';
import { hausIdentity } from '@/app/lib/identities/haus-identity';

/** The request as the core hands it to the web's `fetch` rule. */
interface CoreRequest {
  path?: unknown;
  body?: unknown;
}

/** The body of a `/space-sync` request (`traffic.rs` `sync_call`). */
interface SyncBody {
  target_user_id?: unknown;
  space_id?: unknown;
  enc?: unknown;
  notice?: unknown;
  report?: unknown;
  still?: unknown;
}

/**
 * Sends the envelope of a core request on the house line too, when the
 * request is a `/space-sync` and the house's line is open. True when it went.
 */
export function copySyncToHouseLine(requestText: string): boolean {
  let req: CoreRequest;
  let body: SyncBody;
  let path: string;
  try {
    req = JSON.parse(requestText) as CoreRequest;
    if (typeof req.path !== 'string' || typeof req.body !== 'string') return false;
    path = req.path.split('?')[0];
    if (path !== '/space-sync' && path !== '/space-sync-request') return false;
    body = JSON.parse(req.body) as SyncBody;
  } catch {
    return false;
  }
  // 5644a: the ask for the house state goes to the founder's lines over the
  // node (daemon/house-keys-line.js) — the asker is the line itself, the
  // frame names only the house.
  if (path === '/space-sync-request') {
    const askSpace = body.space_id;
    if (typeof askSpace !== 'string' || !askSpace) return false;
    return sendOnHouseLine(askSpace, { type: 'space_sync_request', space_id: askSpace });
  }
  const { target_user_id: target, space_id: spaceId, enc } = body;
  if (typeof spaceId !== 'string' || !spaceId || typeof target !== 'string' || !target || !enc || typeof enc !== 'object') return false;
  const frame: HouseLineFrame = { type: 'space_sync', space_id: spaceId, target, enc };
  if (body.notice === true) frame.notice = true;
  if (body.report === true) frame.report = true;
  return sendOnHouseLine(spaceId, frame);
}

/**
 * 5644a: a channel's sender key, Olm-sealed to `target`, on the house line too
 * (after `POST /space-sender-key-share`; daemon/house-keys-line.js hands it to
 * the target's lines under the server's gates). True when it went.
 */
export function copyKeyShareToHouseLine(spaceId: string, target: string, payload: object): boolean {
  if (!spaceId || !target || !payload) return false;
  return sendOnHouseLine(spaceId, { type: 'space_sender_key_share', space_id: spaceId, target, payload });
}

/** A request as the web's `fetch` rule answers it (`serverRules` in spaces-api.ts). */
type ServerFetch = (text: string) => Promise<{ status: number; text: string } | null>;

function isStill(requestText: string): boolean {
  try {
    const body = (JSON.parse(requestText) as CoreRequest).body;
    return typeof body === 'string' && (JSON.parse(body) as SyncBody).still === true;
  } catch {
    return false;
  }
}

/**
 * The server `fetch` rule with the house line beside it: the request goes to
 * our server first; unless the server refused it (an answer of 400 or more —
 * its ban, block and pause hold for both ways while it stands), its envelope
 * also goes on the house line. No answer at all (our server unreachable): the
 * node's way alone carries it. The caller reads the server's answer as before.
 */
export function withHouseLineCopy(serverFetch: ServerFetch): ServerFetch {
  return async (text: string) => {
    const answer = await serverFetch(text);
    // 6575: the node wakes a missed target itself, so a repeat that wakes
    // nobody (`still`) takes its line only when our server gave no answer.
    if (!answer || (answer.status < 400 && !isStill(text))) copySyncToHouseLine(text);
    return answer;
  };
}

// Made at first use: spaces-api.ts reaches this module inside an import cycle
// that house-rooms.ts sits in too, so its class may not stand yet at load.
let dedupe: TwoWayDedupe | null = null;

/** True when this copy of an envelope is to be opened (`way`: which way it came). */
export function houseSyncPasses(way: 'server' | 'house', enc: unknown): boolean {
  let key: string;
  try { key = JSON.stringify(enc); } catch { return true; }
  dedupe ??= new TwoWayDedupe();
  return typeof key !== 'string' || dedupe.pass(way, key);
}

type Receiver = (frameText: string) => void;
const receivers = new Map<string, Receiver>();
const fromLine = new WeakSet<object>();
let wired = false;

/** Did this inbox event come from a house line (not from our server)? */
export function isFromHouseLine(event: object): boolean {
  return fromLine.has(event);
}

/** Marks an event built for {@link Receiver} as the house line's. */
export function markFromHouseLine<T extends object>(event: T): T {
  fromLine.add(event);
  return event;
}

function wire(): void {
  if (wired) return;
  wired = true;
  onHouseLineFrame((spaceId, frame) => {
    // 5644a: a channel key and a member's ask for the house reach the same inbox
    // branch as the server's frames — with no more trust than those (the key
    // opens only with its Olm session, the answer to an ask goes sealed to the
    // asker through the one outgoing filter).
    if (frame.type === 'space_sender_key_share' || frame.type === 'space_sync_request') {
      const me = hausIdentity(spaceId)?.deviceId;
      const receive = me ? receivers.get(me) : undefined;
      if (!receive) return;
      if (frame.type === 'space_sender_key_share') {
        const payload = frame.payload as { space_id?: unknown } | null | undefined;
        if (!payload || typeof payload !== 'object' || payload.space_id !== spaceId) return;
        receive(JSON.stringify({ type: 'space_sender_key_share', payload }));
      } else {
        if (frame.space_id !== spaceId || typeof frame.requester_id !== 'string' || !frame.requester_id) return;
        receive(JSON.stringify({ type: 'space_sync_request', requester_id: frame.requester_id, space_id: spaceId }));
      }
      return;
    }
    if (frame.type !== 'space_sync_enc' || frame.space_id !== spaceId || !frame.enc || typeof frame.enc !== 'object') return;
    const me = hausIdentity(spaceId)?.deviceId;
    const receive = me ? receivers.get(me) : undefined;
    if (!receive) return;
    const out: Record<string, unknown> = { type: 'space_sync_enc', space_id: spaceId, enc: frame.enc };
    if (frame.notice === true) out.notice = true;
    if (frame.report === true) out.report = true;
    receive(JSON.stringify(out));
  });
}

/**
 * The inbox of identity `deviceId` takes the house syncs that reach it over a
 * house line (as the text of a server frame). Returns the unregister.
 */
export function registerHouseSyncReceiver(deviceId: string, receive: Receiver): () => void {
  wire();
  receivers.set(deviceId, receive);
  return () => { if (receivers.get(deviceId) === receive) receivers.delete(deviceId); };
}
