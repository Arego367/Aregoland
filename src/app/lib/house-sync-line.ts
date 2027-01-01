/**
 * 5643a, 5530ac — THE HOUSE SYNC GOES OVER THE HOUSE'S NODE (card 6.73).
 *
 * A house's state leaves this device as sealed one-to-one envelopes
 * (`sendSpaceSync` in `spaces-api.ts`: the house state, folder keys, room
 * rights, the cloud index, grants, notices, reports, leaves — one envelope per
 * recipient device, Olm-sealed to it). They go on the line to the house's own
 * node (`house-line.ts`) and nowhere else; the node hands each to the lines of
 * the device it is sealed for (`daemon/house-sync-line.js`). The same for a
 * channel's sender key ({@link sendKeyShareOnHouseLine}) and a member's ask for
 * the house state (`daemon/house-keys-line.js`). Our server sees none of it
 * (5530ac); a house whose line is not open sends nothing, and the caller hears
 * that as „no network" — what waits is repeated by its own outbox.
 *
 *  - {@link houseLineFetch} takes the requests the core still writes for
 *    `/space-sync` and `/space-sync-request` and carries them on the line.
 *  - The node's frames go to the inbox of the identity this house knows us as
 *    ({@link registerHouseSyncReceiver}), marked as the line's
 *    ({@link isFromHouseLine}) — the inbox takes house frames from nowhere else.
 *    With no further trust: the envelope's sender is proven by its Olm session
 *    there, as before (1536).
 *
 * „Taken" means: the line took it. Whether the target was there nobody says
 * (1377f); the node wakes one that was not (5526a) and keeps notices and
 * reports for it (5530v).
 *
 * What it keeps: the receivers, and the times of the last minute's frames, in
 * memory.
 */
import { houseLineDevice, onHouseLineFrame, sendPacedOnHouseLine, type HouseLineFrame } from '@/app/lib/house-line';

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

/** The node drops a larger envelope without a word (`SYNC_MAX_BYTES`), a larger key too (`KEY_MAX_BYTES`). */
const SYNC_MAX = 1_048_576;
const KEY_MAX = 8192;
/** The node drops what goes over its 600 frames a minute without a word; here the caller hears it. */
const PER_MIN = 580;

const sentAt: Record<'sync' | 'key', Map<string, number[]>> = { sync: new Map(), key: new Map() };

function withinRate(kind: 'sync' | 'key', spaceId: string, now = Date.now()): boolean {
  const times = (sentAt[kind].get(spaceId) ?? []).filter((t) => t > now - 60_000);
  const ok = times.length < PER_MIN;
  if (ok) times.push(now);
  sentAt[kind].set(spaceId, times);
  return ok;
}

/** What became of one frame, in the words of a server's answer: 200 taken, 413 too large, 429 too many, null no line. */
type Carried = 200 | 413 | 429 | null;

/** One sealed envelope for `target` on the house's line. */
export async function sendSyncOnHouseLine(
  spaceId: string, target: string, enc: object, marks: { notice?: boolean; report?: boolean; still?: boolean } = {},
): Promise<Carried> {
  const frame: HouseLineFrame = { type: 'space_sync', space_id: spaceId, target, enc };
  if (marks.notice) frame.notice = true;
  if (marks.report) frame.report = true;
  // 6575: a repeat of something still waiting — the node wakes nobody for it.
  if (marks.still) frame.still = true;
  const text = JSON.stringify(frame);
  if (text.length > SYNC_MAX) return 413;
  if (!withinRate('sync', spaceId)) return 429;
  return (await sendPacedOnHouseLine(spaceId, text)) ? 200 : null;
}

/**
 * 5644a: a channel's sender key, Olm-sealed to `target`, on the house's line
 * (daemon/house-keys-line.js hands it to the target's lines, when it may read
 * the channel). True when it went.
 */
export async function sendKeyShareOnHouseLine(spaceId: string, target: string, payload: object): Promise<boolean> {
  const text = JSON.stringify({ type: 'space_sender_key_share', space_id: spaceId, target, payload });
  if (text.length > KEY_MAX || !withinRate('key', spaceId)) return false;
  return sendPacedOnHouseLine(spaceId, text);
}

/**
 * The `fetch` rule of the core's house sends (`serverRules` in spaces-api.ts):
 * the request never leaves as one — its content goes on the house's line, and
 * the core reads the answer a server would give. `null` = no line.
 */
export async function houseLineFetch(requestText: string): Promise<{ status: number; text: string } | null> {
  let path: string;
  let body: SyncBody;
  try {
    const req = JSON.parse(requestText) as CoreRequest;
    path = String(req.path).split('?')[0];
    body = JSON.parse(String(req.body)) as SyncBody;
  } catch {
    return null;
  }
  const { target_user_id: target, space_id: spaceId, enc } = body;
  if (typeof spaceId !== 'string' || !spaceId) return null;
  let status: Carried = null;
  if (path === '/space-sync-request') {
    // The asker is the line itself; the frame names only the house.
    status = (await sendPacedOnHouseLine(spaceId, JSON.stringify({ type: 'space_sync_request', space_id: spaceId }))) ? 200 : null;
  } else if (path === '/space-sync' && typeof target === 'string' && target && enc && typeof enc === 'object') {
    status = await sendSyncOnHouseLine(spaceId, target, enc, { notice: body.notice === true, report: body.report === true, still: body.still === true });
  }
  return status === null ? null : { status, text: status === 200 ? '{"ok":true}' : '{"ok":false}' };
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
    // 5644a: a channel key and a member's ask for the house (the key
    // opens only with its Olm session, the answer to an ask goes sealed to the
    // asker through the one outgoing filter).
    if (frame.type === 'space_sender_key_share' || frame.type === 'space_sync_request') {
      const me = houseLineDevice(spaceId);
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
    const me = houseLineDevice(spaceId);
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
