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
  void prepareFurtherIdentities();
  if (wired || typeof window === 'undefined') return;
  wired = true;
  window.addEventListener(IDENTITIES_CHANGED_EVENT, () => { void prepareFurtherIdentities(); });
}
