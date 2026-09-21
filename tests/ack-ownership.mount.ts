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
  flushGuardianDeliveries,
  settingDeliveryKey,
  calendarDeliveryKey,
  spaceJoinDeliveryKey,
  groupJoinDeliveryKey,
  groupCreateDeliveryKey,
} from '@/app/lib/guardian-delivery-outbox';
import { auditNoteDeliveryKey } from '@/app/lib/guardian-audit-notify';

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
 * Waits until the stub has caught a frame of this type — up to `maxMs`.
 *
 * NOT a wait for a healthy state: what is waited for is that the ack LEFT at
 * all, which is the precondition of the measurement, never its result. A fixed
 * 50 ms was too short for the FIRST relay of a fresh page (measured: `frameSeen`
 * false on the first call, true on every one after it in the same page) — that
 * is warm-up, and a rig that trips over it measures its own start, not the app.
 */
async function warteAufRahmen(
  frames: Record<string, unknown>[],
  typ: string,
  maxMs = 3000,
): Promise<Record<string, unknown> | undefined> {
  const bis = Date.now() + maxMs;
  for (;;) {
    const treffer = frames.find((m) => m.type === typ);
    if (treffer || Date.now() > bis) return treffer;
    await new Promise((r) => setTimeout(r, 20));
  }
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
  // 1949: the five kinds WITHOUT a second clearing path (measured in 1949c).
  // The signed child report (1707ac) carries only profile, settings and
  // contacts — for these the ack is the only routine way out.
  auditnote: auditNoteDeliveryKey('verknuepft', '2026-01-01T00:00:00.000Z'),
};

export const KIND_NAMES = Object.keys(KINDS);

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
    const ack = await warteAufRahmen(frames, 'guardian_delivery_ack');
    restore();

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

/**
 * The BACKLOG question (cover sheet 1949, step D point 2): an entry that has been
 * held all along BECAUSE its ack was discarded — does it drain by itself after
 * the repair, or does it stay stuck forever because no new ack ever comes for it?
 *
 * The run starts IN THE BROKEN STATE, it does not converge into a healthy one
 * first: the entry is enqueued and then acked three times through the arithmetic
 * of the finding (`derived !== childId`, replicated here byte for byte), which
 * leaves it standing every time. Only then does the repaired handler get the very
 * next ack — nothing else is done in between, no extra nudge, no re-enqueue.
 *
 * Measured in between: whether a NEW ack occasion recurs at all
 * (`flushGuardianDeliveries` relays the held entry again → the child acks again).
 * If it did not, the entry would hang even with a correct check.
 *
 * Asserted at the end is the WHOLE state, not just that something arrived: the
 * entry under test is gone, and the second child's entry, which nobody acked, is
 * untouched — a repair that clears too much would look like a success otherwise.
 */
export interface BacklogMeasurement {
  /** The old arithmetic really does discard this pair (the finding itself). */
  oldCheckDiscards: boolean;
  /** After three discarded acks: still held. */
  heldAfterOldChecks: number;
  /** Does a new ack occasion recur? The flush relays the held entry again. */
  reRelayed: boolean;
  /** After the repaired handler saw the next ack. */
  heldAfterRepairedAck: number;
  /** The keys still held at the end — the whole end state. */
  remainingKeys: string[];
  warnings: string[];
}

export async function measureBacklog(kind: keyof typeof KINDS = 'calendar'): Promise<BacklogMeasurement> {
  localStorage.clear();
  const warnings: string[] = [];
  const realWarn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); };

  const guardianId = 'a'.repeat(24);
  const key = KINDS[kind];
  try {
    const identity = await handmadeIdentity(true);
    const otherChild = await handmadeIdentity(true);

    enqueueGuardianDelivery(identity.deviceId, key, { type: 'child_settings_update', from: guardianId });
    enqueueGuardianDelivery(otherChild.deviceId, KINDS.groupjoin, { type: 'child_settings_update', from: guardianId });

    // ── The broken state: three acks, each thrown away by the old arithmetic ──
    const derived = await deriveDeviceIdFromJwk(identity.publicKeyJwk as JsonWebKey);
    const oldCheckDiscards = derived !== identity.deviceId;
    for (let i = 0; i < 3; i++) {
      const { frames, restore } = websocketStub();
      await sendGuardianDeliveryAck(identity, guardianId, key);
      const ack = await warteAufRahmen(frames, 'guardian_delivery_ack');
      restore();
      // The check of the finding, replicated: the ack is seen and dropped.
      if (ack && (await deriveDeviceIdFromJwk(ack.child_public_key_jwk as JsonWebKey)) !== ack.child_id) continue;
      await handleGuardianDeliveryAck(ack as Record<string, unknown>);
    }
    const heldAfterOldChecks = loadGuardianDeliveries().length;

    // ── Does a new ack occasion recur at all? ────────────────────────────────
    const flushStub = websocketStub();
    await flushGuardianDeliveries(identity.deviceId);
    const erneut = await warteAufRahmen(flushStub.frames, 'child_settings_update');
    flushStub.restore();
    const reRelayed = !!erneut;

    // ── The repaired handler, on the very next ack ───────────────────────────
    const { frames, restore } = websocketStub();
    await sendGuardianDeliveryAck(identity, guardianId, key);
    const ack = await warteAufRahmen(frames, 'guardian_delivery_ack');
    restore();
    if (ack) await handleGuardianDeliveryAck(ack);

    const rest = loadGuardianDeliveries();
    return {
      oldCheckDiscards,
      heldAfterOldChecks,
      reRelayed,
      heldAfterRepairedAck: rest.filter((i) => i.childId === identity.deviceId).length,
      remainingKeys: rest.map((i) => `${i.childId}|${i.key}`),
      warnings,
    };
  } finally {
    console.warn = realWarn;
  }
}
