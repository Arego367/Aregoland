/**
 * 3301 (H2): the Signal and MLS keys of every further identity on this device.
 *
 * Each identity has its own Signal store (3277), and a Haus that knows the
 * person under a further identity runs everything on that store (`haus-identity.ts`
 * `hausSignalScope`). What the page's identity gets at app start — a key manager
 * with a signed bundle, an MLS key-package pool — each further identity gets
 * here too, signed with ITS key and naming ITS device id. Without it the
 * identity could be named in a Haus but nobody could open a session to it, and
 * nothing it offers would carry its own name.
 *
 * 3301 (H2b): and its account key with this device's cert of it, agreed with
 * the identity's other devices (`identity-account-key.ts`).
 *
 * Runs at app start and whenever an identity arrives on this device (created,
 * joined from another own device, restored from the Nest vault); once per
 * identity and session — the key manager rotates by itself on the next start.
 */

import { getSigningKey } from '@/app/auth/identity';
import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { IDENTITIES_CHANGED_EVENT } from './registry';
import { listIdentityKeyIds, readIdentityKeys } from './keys';
import { ownIdentityForDevice } from './haus-identity';

const done = new Set<string>();
const running = new Map<string, Promise<boolean>>();

/** Bring one further identity's keys up; `true` once its bundle is mirrored. */
export function prepareIdentitySignal(identityId: string): Promise<boolean> {
  const before = running.get(identityId);
  if (before) return before;
  const run = (async () => {
    const keys = readIdentityKeys(identityId);
    if (!keys || identityId === activeSignalIdentityId()) return false;
    const identity = ownIdentityForDevice(keys.deviceId);
    if (!identity) return false;
    const { initializeKeyManager } = await import('@/app/lib/signal/key-manager');
    const result = await initializeKeyManager(keys.deviceId, getSigningKey(identity), identityId);
    const { saveIdentitySignalBundle } = await import('@/app/lib/signal/local-bundle-mirror');
    saveIdentitySignalBundle(identityId, result.bundle);
    const { replenishHandshakeKeyPackages } = await import('@/app/lib/mls/key-package');
    await replenishHandshakeKeyPackages(keys.deviceId);
    // 3301 (H2b): its account key and this device's cert of it, and a hello to
    // the identity's other devices so they agree on one key and learn the cert.
    const { ensureIdentityAccountKeyCert, ensureIdentityDeviceBinding, announceIdentityAccount } = await import('./identity-account-key');
    await ensureIdentityAccountKeyCert(identityId);
    await ensureIdentityDeviceBinding(identityId); // 3301 (H4d): the anchor its contacts bind
    await announceIdentityAccount(identityId);
    done.add(identityId);
    return result.bundle !== null;
  })().catch((err) => {
    console.warn('[identities] Signal keys of a further identity not ready', err);
    return false;
  }).finally(() => running.delete(identityId));
  running.set(identityId, run);
  return run;
}

/** Every further identity on this device not prepared yet in this session. */
export async function prepareFurtherIdentities(): Promise<number> {
  const active = activeSignalIdentityId();
  const ids = listIdentityKeyIds().filter((id) => id !== active && !done.has(id));
  let ready = 0;
  for (const id of ids) {
    if (await prepareIdentitySignal(id)) ready++;
  }
  return ready;
}

let wired = false;

/** App start (BackgroundPiece): prepare now, and again when an identity arrives. */
export function initIdentitySignal(): void {
  if (!wired) {
    wired = true;
    // 3301 (H2b): the identities' devices agree on their account keys over the
    // main identity's device sync (`identity-account-key.ts`).
    void Promise.all([import('@/app/lib/device-sync'), import('./identity-account-key')]).then(([ds, ak]) => {
      const sync = ds.getDeviceSync();
      ak.setIdentityAccountChannel({
        broadcast: (payload) => { void sync.broadcast({ type: 'identity_account', payload, ts: new Date().toISOString() }); },
        sendTo: (peer, payload) => sync.sendEventTo(peer, { type: 'identity_account', payload, ts: new Date().toISOString() }),
      });
      sync.onEvent((event, fromDeviceId) => {
        if (event.type === 'identity_account') ak.takeIdentityAccountEvent(event.payload, fromDeviceId);
      });
    }).catch((err) => console.warn('[identities] account-key channel not ready', err))
      .finally(() => { void prepareFurtherIdentities(); });
    if (typeof window !== 'undefined') {
      window.addEventListener(IDENTITIES_CHANGED_EVENT, () => { void prepareFurtherIdentities(); });
    }
    return;
  }
  void prepareFurtherIdentities();
}
