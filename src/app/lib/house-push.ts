/**
 * 5526i — THE BROWSER'S WAKE FROM THE HOUSE'S NODE (card 6.73, plan 4724p/x piece 4, part 2b).
 *
 * The house's node wakes a member's browser itself with Web Push under its own
 * VAPID key (5526b, daemon/node-web-push.js) when its line misses an envelope
 * for that member. For that the browser must hold a push subscription made
 * with the NODE's key and hand it to the node — not to us.
 *
 * ONE SUBSCRIPTION PER REGISTRATION. A browser keeps one push subscription per
 * service-worker registration, bound to one `applicationServerKey`. The app's
 * own registration (`/sw.js`, scope `/`) is taken by our server's key
 * (`web-push.ts`). So each house with a line gets a registration of its own:
 * the same `/sw.js` under the scope `/house-push/<house>/` (inside the
 * script's own scope, no extra header). Nothing is ever served under that path;
 * the worker there only takes the house's pushes (`src/sw.ts`
 * `HOUSE_PUSH_WORKER`: no reminder pass, a keyless wake reads as `space`).
 *
 * THE FRAMES on the house line ({@link sendOnHouseLine}), each time the line
 * comes open:
 *   `{type:'push_key_ask', space_id}` → `{type:'push_key', space_id, key}`;
 *   then `{type:'push_subscribe', space_id, subscription}` → `push_subscribe_ok {kept}`.
 * A subscription made with another key (the node made a new one) is dropped
 * and made again. With push off, the permission not granted, or the house
 * left, the node is told `subscription: null` (while the line stands) and the
 * registration is removed (a house no longer held: {@link sweepHousePush}) —
 * the node also drops a device that left the house at its next wake.
 *
 * What it keeps: in memory, the node's last `kept` answer per house (5526f:
 * the scenario `house.node-wake` reads it). The browser holds the
 * registrations; the subscription goes to the house's node only, never to our
 * server.
 */

import { defaultPushEnabled } from '@/app/lib/notif-settings';
import { readLocal } from '@/app/lib/local-store';
import { isWebPushSupported } from '@/app/lib/web-push';
import { onHouseLineFrame, onHouseLineOpen, sendOnHouseLine } from '@/app/lib/house-line';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { SPACES_CHANGED_EVENT } from '@/app/lib/spaces-events';

/** The scope path every house's push registration lives under. */
export const HOUSE_PUSH_PATH = '/house-push/';

/** The scope of one house's push registration. */
export function housePushScope(spaceId: string): string {
  return `${HOUSE_PUSH_PATH}${encodeURIComponent(spaceId)}/`;
}

/** The house a push registration's scope names, or null for any other scope. */
export function houseOfPushScope(scope: string): string | null {
  let path: string;
  try { path = new URL(scope, 'https://x.invalid').pathname; } catch { return null; }
  if (!path.startsWith(HOUSE_PUSH_PATH)) return null;
  const rest = path.slice(HOUSE_PUSH_PATH.length).replace(/\/$/, '');
  if (!rest || rest.includes('/')) return null;
  try { return decodeURIComponent(rest); } catch { return null; }
}

/** house → the node's last `push_subscribe_ok` answer (5526f). */
const keptByHouse = new Map<string, boolean>();

/** 5526f: did the house's node keep this browser's subscription (null: no answer yet)? */
export function housePushKept(spaceId: string): boolean | null {
  return keptByHouse.get(spaceId) ?? null;
}

/** May this device be woken at all (the same three gates as our server's subscription)? */
export function pushAllowed(): boolean {
  if (!isWebPushSupported()) return false;
  try {
    const s = JSON.parse(readLocal('aregoland_notifications') ?? '{}') as { push?: boolean };
    if (!(s.push ?? defaultPushEnabled())) return false;
  } catch {
    if (!defaultPushEnabled()) return false;
  }
  return Notification.permission === 'granted';
}

function keyBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a);
  for (let i = 0; i < x.length; i++) if (x[i] !== b[i]) return false;
  return true;
}

async function registrationOf(spaceId: string): Promise<ServiceWorkerRegistration | undefined> {
  try { return await navigator.serviceWorker.getRegistration(housePushScope(spaceId)); } catch { return undefined; }
}

/** Removes the house's registration (its subscription goes with it). */
async function dropRegistration(spaceId: string): Promise<void> {
  const reg = await registrationOf(spaceId);
  // getRegistration answers the closest scope — only the house's own is ours to drop.
  if (!reg || houseOfPushScope(reg.scope) !== spaceId) return;
  try { await reg.unregister(); } catch { /* next round */ }
}

/** Waits until the registration has a worker that can take a subscription. */
async function activeRegistration(spaceId: string): Promise<ServiceWorkerRegistration | null> {
  const scope = housePushScope(spaceId);
  let reg = await registrationOf(spaceId);
  if (!reg || houseOfPushScope(reg.scope) !== spaceId) {
    try { reg = await navigator.serviceWorker.register('/sw.js', { scope }); } catch { return null; }
  }
  if (reg.active) return reg;
  const worker = reg.installing ?? reg.waiting;
  if (!worker) return null;
  await new Promise<void>((done) => {
    const t = setTimeout(done, 15_000);
    worker.addEventListener('statechange', () => { if (worker.state === 'activated') { clearTimeout(t); done(); } });
  });
  return reg.active ? reg : null;
}

/** Subscribes the house's registration with the node's key and hands it to the node. */
async function subscribeWith(spaceId: string, key: string): Promise<void> {
  if (!pushAllowed()) return;
  const reg = await activeRegistration(spaceId);
  if (!reg) return;
  const want = keyBytes(key);
  let sub = await reg.pushManager.getSubscription().catch(() => null);
  if (sub && !sameKey(sub.options?.applicationServerKey, want)) {
    await sub.unsubscribe().catch(() => false);
    sub = null;
  }
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
    } catch {
      return;
    }
  }
  sendOnHouseLine(spaceId, { type: 'push_subscribe', space_id: spaceId, subscription: sub.toJSON() });
}

/** The line came open: subscribe (asking the node's key first), or withdraw when push is not allowed. */
async function onOpen(spaceId: string): Promise<void> {
  if (pushAllowed()) {
    sendOnHouseLine(spaceId, { type: 'push_key_ask', space_id: spaceId });
    return;
  }
  if (!isWebPushSupported()) return;
  const reg = await registrationOf(spaceId);
  if (!reg || houseOfPushScope(reg.scope) !== spaceId) return;
  sendOnHouseLine(spaceId, { type: 'push_subscribe', space_id: spaceId, subscription: null });
  await dropRegistration(spaceId);
}

/**
 * Drops the registration of every house this device no longer holds. (Not by
 * the line: at start no line is dialled yet, and a line that is only down
 * must keep its house woken.)
 */
export async function sweepHousePush(): Promise<void> {
  if (!isWebPushSupported()) return;
  let regs: readonly ServiceWorkerRegistration[];
  try { regs = await navigator.serviceWorker.getRegistrations(); } catch { return; }
  const held = new Set(loadSpaces().map((s) => s.id));
  for (const reg of regs) {
    const spaceId = houseOfPushScope(reg.scope);
    if (spaceId && !held.has(spaceId)) {
      try { await reg.unregister(); } catch { /* next round */ }
    }
  }
}

/**
 * 5526p: push was switched off (or the account reset) — every house's node is
 * told `subscription: null` where its line is open, and every house push
 * registration is removed at once, so its push address dies with it (a node
 * that could not be told gets „gone" from the push service at its next wake
 * and drops it then).
 */
export async function withdrawAllHousePush(): Promise<void> {
  if (!isWebPushSupported()) return;
  let regs: readonly ServiceWorkerRegistration[];
  try { regs = await navigator.serviceWorker.getRegistrations(); } catch { return; }
  for (const reg of regs) {
    const spaceId = houseOfPushScope(reg.scope);
    if (!spaceId) continue;
    sendOnHouseLine(spaceId, { type: 'push_subscribe', space_id: spaceId, subscription: null });
    try { await reg.unregister(); } catch { /* next round */ }
  }
}

let started = false;

/** Starts the houses' push subscriptions once; they follow the house lines. */
export function startHousePush(): void {
  if (started || typeof window === 'undefined' || !isWebPushSupported()) return;
  started = true;
  onHouseLineOpen((spaceId) => { void onOpen(spaceId); });
  onHouseLineFrame((spaceId, frame) => {
    if (frame.type === 'push_key' && frame.space_id === spaceId && typeof frame.key === 'string' && frame.key) {
      void subscribeWith(spaceId, frame.key);
    }
    if (frame.type === 'push_subscribe_ok' && frame.space_id === spaceId) keptByHouse.set(spaceId, frame.kept === true);
  });
  // A house left takes its registration along.
  window.addEventListener(SPACES_CHANGED_EVENT, () => { void sweepHousePush(); });
  void sweepHousePush();
}
