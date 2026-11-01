/**
 * Guardian relay vectors (N2, 3642o, card 2 guardian side part 2b, 3900r):
 * what a child device holds for its guardians and how it seals it — written by
 * the web app's own code in `src/app/lib/guardian-relay-outbox.ts` and
 * `src/app/lib/guardian-relay-crypto.ts` before they ran on the core:
 *
 *   * the held packages `aregoland_pending_guardian_relays` read from every
 *     shape (an entry without its relay id gets one), one per key — a newer
 *     state of the same thing replaces the older —, sealed for every known
 *     guardian device or kept as a stub, a package too big refused, all dropped
 *     when the guardianship ends; the questions the child's screens ask
 *     (current, waiting, unsealed);
 *   * the key of each kind of package, what fits into one envelope, which
 *     packages have lost their object;
 *   * the envelope opened by the guardian's device (the padding read back),
 *     refused by another device, junk passed over.
 *
 * After every step: the answer, whether it threw and the stored packages.
 * Built in a process of its own (`isolated.ts`). The committed file is the web
 * app's behaviour from before the switch (`core/tests/vectors_account_guardian_relay.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 9, 31, 14, 0, 0);
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

export async function build() {
  const env = installEnv('account-guardian-relay-vectors-3900r');
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const C = await import('../../../src/app/auth/crypto');
    const RO = await import('../../../src/app/lib/guardian-relay-outbox');
    const RC = await import('../../../src/app/lib/guardian-relay-crypto');
    await core.whenCards();
    localStorage.clear();
    const make = async (name: string) => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await C.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const guardian = await make('Parent');
    const child = await make('Kid');
    const stranger = await make('Stranger');
    const KEY = 'aregoland_pending_guardian_relays';
    const asChild = (guardians: string[] = [guardian.deviceId]) => {
      localStorage.setItem('aregoland_identity', JSON.stringify({ ...child, is_child: true, guardians, guardian_confirmed: true }));
      localStorage.setItem('aregoland_contacts', JSON.stringify([{ id: guardian.deviceId, deviceId: guardian.deviceId, displayName: 'Parent', publicKeyJwk: guardian.publicKeyJwk, addedAt: '2026-01-01T00:00:00.000Z' }]));
    };
    const as = (who: typeof guardian) => localStorage.setItem('aregoland_identity', JSON.stringify(who));

    const steps: Array<{ step: Step; run: () => Promise<unknown> }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run: async () => run() });
    const raw = (value: string | null) => st({ op: 'raw', value }, () => { if (value === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, value); });
    const items = (label: string) => st({ op: 'items', label }, () => RO.loadGuardianRelays());

    asChild();
    // Every stored shape, the relay id given where it is missing.
    for (const shape of [null, '', 'kaputt', '{}',
      '[{"key":"fsk_request","payload":{"t":"fsk_request"},"createdAt":5}]',
      '[{"key":"a","payload":{"t":"a"},"createdAt":5,"relayId":"","deliveredTo":["x"]},{"key":"b","payload":{"t":"b"},"createdAt":6,"relayId":"r1","deliveredTo":[]}]']) {
      raw(shape);
      items(`shape ${String(shape).slice(0, 24)}`);
      items('read again');
    }
    raw(null);
    // The key of each kind.
    for (const p of [{ t: 'stranger_request', from_device_id: 'd1' }, { t: 'stranger_request' }, { t: 'space_join_request', space_id: 's1' }, { t: 'child_cloud_service_added', provider: 'nest' },
      { t: 'contact_scan_request', from_device_id: 'd2' }, { t: 'group_join_request', group_id: 'g1' }, { t: 'group_create_request', request_id: 'r1' }, { t: 'group_create_withdrawn', request_id: 'r1' }, { t: 'calendar_invite_request', event_id: 'e1' }, { t: 'calendar_invite_withdrawn', event_id: 'e1' },
      { t: 'fsk_request' }, { t: '' }, {}, { t: 5 }, { t: 'space_join_request', space_id: 7 }]) {
      st({ op: 'relayKey', payload: p }, () => RO.relayKey(p as never));
    }
    // What fits.
    for (const n of [0, 1900, 1931, 1932, 1933, 2100]) st({ op: 'fits', n }, () => RC.guardianRelayPayloadFits({ t: 'x', pad: 'a'.repeat(n) }));
    st({ op: 'fits', n: -1 }, () => RC.guardianRelayPayloadFits({ t: 'x', pad: 'ä'.repeat(966) }));
    st({ op: 'fits', n: -2 }, () => RC.guardianRelayPayloadFits(undefined));
    // Lost objects (the kinds that need no other store).
    for (const p of [{ t: 'fsk_request' }, { t: 'child_request_decision' }, { t: 'child_calendar_subscription' }, { t: 'calendar_subscription_request' }, { t: 'group_create_withdrawn' }, { t: 'stranger_request' }, { t: 'space_join_request' }]) {
      st({ op: 'gone', payload: p }, () => RO.relayObjectGone(p as never));
    }
    // Stubs held as they are.
    st({ op: 'queue', payload: { t: 'fsk_request', level: 12 } }, () => RO.queueGuardianRelay({ t: 'fsk_request', level: 12 }));
    st({ op: 'clock', ms: 1000 }, () => { now += 1000; });
    st({ op: 'queue', payload: { t: 'fsk_request', level: 16 } }, () => RO.queueGuardianRelay({ t: 'fsk_request', level: 16 }));
    st({ op: 'queue', payload: { t: 'stranger_request', from_device_id: 'd1' } }, () => RO.queueGuardianRelay({ t: 'stranger_request', from_device_id: 'd1' }));
    st({ op: 'queue', payload: {} }, () => RO.queueGuardianRelay({}));
    st({ op: 'queue', payload: { t: 'x', pad: 'a'.repeat(2100) } }, () => RO.queueGuardianRelay({ t: 'x', pad: 'a'.repeat(2100) }));
    st({ op: 'enqueue', payload: { t: 'group_join_request', group_id: 'g1' } }, () => RO.enqueueGuardianRelay({ t: 'group_join_request', group_id: 'g1' }));
    items('stubs');
    st({ op: 'current', payload: { t: 'fsk_request' } }, () => RO.currentGuardianRelay({ t: 'fsk_request' }));
    st({ op: 'current', payload: { t: 'nope' } }, () => RO.currentGuardianRelay({ t: 'nope' }));
    // Sealed for every known guardian device.
    st({ op: 'clock', ms: 1000 }, () => { now += 1000; });
    st({ op: 'sealed', stub: { t: 'space_join_request', space_id: 's1' } }, () => RO.enqueueSealedGuardianRelay({ t: 'space_join_request', space_id: 's1' }, { t: 'space_join_request', space_id: 's1', space_name: 'Schule', note: 'bitte' }));
    st({ op: 'sealed', stub: { t: 'contact_scan_request', from_device_id: 'd3' } }, () => RO.enqueueSealedGuardianRelay({ t: 'contact_scan_request', from_device_id: 'd3' }, { t: 'contact_scan_request', from_device_id: 'd3', name: 'Ali', pad: 'x'.repeat(2100) }));
    st({ op: 'sealed', stub: { t: '' } }, () => RO.enqueueSealedGuardianRelay({ t: '' }, { t: '' }));
    items('sealed');
    // The guardian opens it; another device cannot.
    const sealedOf = () => (RO.loadGuardianRelays().find((i) => i.key === 'space_join_request:s1')?.sealed ?? null);
    st({ op: 'open', as: 'guardian' }, async () => { const s = sealedOf(); as(guardian); const r = await RC.openGuardianRelay(s); asChild(); return r; });
    st({ op: 'open', as: 'stranger' }, async () => { const s = sealedOf(); as(stranger); const r = await RC.openGuardianRelay(s); asChild(); return r; });
    st({ op: 'open', as: 'guardian', junk: true }, async () => { const s = sealedOf() ?? []; as(guardian); const r = await RC.openGuardianRelay([5, '', 'kaputt', 'UFd2MQAAAA==', ...s]); asChild(); return r; });
    st({ op: 'open', as: 'guardian', notList: true }, async () => { as(guardian); const r = await RC.openGuardianRelay('x'); asChild(); return r; });
    st({ op: 'waiting' }, () => { const it = RO.loadGuardianRelays().find((i) => i.key === 'space_join_request:s1'); return it ? RO.guardianRelayWaiting(it.relayId) : null; });
    st({ op: 'waiting', relayId: 'nope' }, () => RO.guardianRelayWaiting('nope'));
    // Without a guardian key: a stub.
    st({ op: 'noGuardians' }, () => { asChild([]); });
    st({ op: 'sealed', stub: { t: 'group_create_request', request_id: 'r9' } }, () => RO.enqueueSealedGuardianRelay({ t: 'group_create_request', request_id: 'r9' }, { t: 'group_create_request', request_id: 'r9', title: 'Fußball' }));
    items('stub without keys');
    // The guardianship ends.
    st({ op: 'drop' }, () => RO.dropGuardianRelaysGuardianshipEnded());
    items('dropped');
    st({ op: 'drop' }, () => RO.dropGuardianRelaysGuardianshipEnded());
    // Last: a list with primitive entries throws in the reader (the old reader
    // drew a fresh id before the throw, so it comes after every random draw).
    raw('[1,null,"x"]');
    items('shape [1,null,"x"]');
    items('read again');

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      out.push({ ...step, now, ret, error, store: localStorage.getItem(KEY) });
    }
    localStorage.clear();
    return { about: 'what a child device holds for its guardians and how it seals it (card 2 guardian side part 2b, 3900r)', guardian: { id: guardian.deviceId, key: guardian.privateKeyJwk }, child: { id: child.deviceId }, stranger: { id: stranger.deviceId, key: stranger.privateKeyJwk }, steps: out };
  } finally {
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: unknown; as?: string }>;
  // A stored list with a `null` entry throws in the reader, as it always did.
  if (steps.some((s) => s.error && s.op !== 'items')) problems.push('account-guardian-relay: a step threw');
  if (!steps.some((s) => s.op === 'open' && s.as === 'guardian' && s.ret)) problems.push('account-guardian-relay: the guardian opened nothing');
  return problems;
}
