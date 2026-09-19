/**
 * Test helper for `ack-ownership.spec.ts` (cover sheet 1949).
 *
 * WHAT THIS IS ABOUT: the guardian's console carried 17 identical lines
 * `[483h] guardian_delivery_ack: Schlüssel passt nicht zum Kind — verworfen`
 * (measured in 1707ai). The check compares the key FROM THE ACK MESSAGE against
 * the child id the same message claims. The question is whether a child device
 * whose identity the app itself created can send such an ack at all.
 *
 * Both sides run with the real modules, and the ack frame is not rebuilt but
 * CAPTURED: `relayToInbox` sends over a WebSocket, which is swapped for a stub
 * here. What `handleGuardianDeliveryAck` gets to see is therefore byte for byte
 * what the real child device sends.
 */
import { createIdentity, type UserIdentity } from '@/app/auth/identity';
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import { isKeySelfCertifying } from '@/app/lib/learned-identity-keys';
import {
  enqueueGuardianDelivery,
  loadGuardianDeliveries,
  sendGuardianDeliveryAck,
  handleGuardianDeliveryAck,
  settingDeliveryKey,
  calendarDeliveryKey,
  spaceJoinDeliveryKey,
  groupJoinDeliveryKey,
  groupCreateDeliveryKey,
} from '@/app/lib/guardian-delivery-outbox';

export type Variant = 'real' | 'handmade' | 'legacy-ac';

export interface Measurement {
  deviceId: string;
  derived: string;
  matches: boolean;
  selfCertifying: boolean;
  before: number;
  after: number;
  warnings: string[];
  frameSeen: boolean;
}

/** Catches every `relayToInbox` send and hands back the frames that went out. */
function websocketStub(): { frames: Record<string, unknown>[]; restore: () => void } {
  const frames: Record<string, unknown>[] = [];
  const real = window.WebSocket;
  class Stub {
    static OPEN = 1;
    readyState = 1;
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(_url: string) {
      setTimeout(() => this.onopen?.(), 0);
    }
    send(text: string): void {
      try {
        const m = JSON.parse(text) as Record<string, unknown>;
        if (m.type !== 'join') frames.push(m);
      } catch { /* not ours */ }
    }
    close(): void { /* noop */ }
  }
  (window as unknown as { WebSocket: unknown }).WebSocket = Stub;
  return { frames, restore: () => { (window as unknown as { WebSocket: unknown }).WebSocket = real; } };
}

/**
 * An identity whose id does not fall CHARACTER-FOR-CHARACTER out of its key.
 *
 *  - `legacy-ac`: the stock format from before task 376 — the same 12 hash bytes,
 *    only in `AC-` pairs and upper case. The key does belong to the id;
 *    `isKeySelfCertifying` and the server (`deviceIdSelfCertifies`) both say yes,
 *    because they normalise through `deviceIdHex`.
 *  - `handmade`: a freely rolled id, the way a hand-built rig lays one
 *    (`tests/accounts/factory.ts`). There the key really does not belong to it.
 */
async function handmadeIdentity(legacy: boolean): Promise<UserIdentity> {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const realId = await deriveDeviceIdFromJwk(publicKeyJwk);
  const groups = (realId.match(/.{4}/g) ?? []).map((g) => g.toUpperCase());
  const deviceId = legacy
    ? `AC-${groups.join('-')}`
    : `AC-TEST-${realId.slice(0, 8).toUpperCase()}`;
  return {
    deviceId,
    displayName: 'Kind',
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
    keyMaterial: 'software',
    keyType: 'jwk',
  } as UserIdentity;
}

const KINDS: Record<string, string> = {
  setting: settingDeliveryKey('sprache'),
  calendar: calendarDeliveryKey('haus-1'),
  spacejoin: spaceJoinDeliveryKey('haus-1'),
  groupjoin: groupJoinDeliveryKey('gruppe-1'),
  groupcreate: groupCreateDeliveryKey('wunsch-1'),
};

/**
 * Drives one kind through: the guardian holds a delivery, the child acks with the
 * REAL frame, the guardian checks it. Measured is whether the entry falls.
 */
export async function measure(variant: Variant, kind: keyof typeof KINDS = 'setting'): Promise<Measurement> {
  localStorage.clear();
  const warnings: string[] = [];
  const realWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); };

  const guardianId = 'a'.repeat(24);
  const key = KINDS[kind];
  try {
    const identity = variant === 'real'
      ? await createIdentity('Kind')
      : await handmadeIdentity(variant === 'legacy-ac');

    enqueueGuardianDelivery(identity.deviceId, key, { type: 'child_settings_update', from: guardianId });
    const before = loadGuardianDeliveries().length;

    const { frames, restore } = websocketStub();
    await sendGuardianDeliveryAck(identity, guardianId, key);
    await new Promise((r) => setTimeout(r, 50));
    restore();

    const ack = frames.find((m) => m.type === 'guardian_delivery_ack');
    if (ack) await handleGuardianDeliveryAck(ack);

    const derived = await deriveDeviceIdFromJwk(identity.publicKeyJwk as JsonWebKey);
    return {
      deviceId: identity.deviceId,
      derived,
      matches: derived === identity.deviceId,
      selfCertifying: await isKeySelfCertifying(identity.deviceId, identity.publicKeyJwk as JsonWebKey),
      before,
      after: loadGuardianDeliveries().length,
      warnings,
      frameSeen: !!ack,
    };
  } finally {
    console.warn = realWarn;
  }
}
