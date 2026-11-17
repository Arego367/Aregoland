/**
 * Guardian relay queue vectors, the rules left on the web (cover 4456, piece
 * 4456ao; card 2 2.5 — 812, 873s, 1824i, 1874 G, 1885, 1989, 2025, 2941,
 * 3642af, 4351a), written by the web app's own code before they ran on the
 * core:
 *
 *   * which members of a held entry travel to the own devices (never whom it
 *     could not be sealed for), the pot's id and stamp of an entry;
 *   * whether an entry's object is gone, per kind, from the facts the web
 *     reads in other stores (a withdrawn house wish, a group the guardian
 *     admitted or the child decides itself, a held group wish, a withdrawn
 *     contact scan, a held appointment invitation);
 *   * whether a set of envelopes goes out (all or nothing, against the
 *     entry's own set) and what the probe names as the gap;
 *   * the wake: only on the wake tier, what a wake's answer means and the one
 *     catch-up;
 *   * the guardian's receipt with and without its account-size section;
 *   * the child's live profile edit never from FSK 12.
 *
 * After every step: the answer or the error and the facts handed in. Built in
 * a process of its own (`isolated.ts`). The committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_guardian_relay_rules.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const now = Date.UTC(2026, 10, 17, 9, 0, 0);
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
  const env = installEnv('guardian-relay-rules-vectors-4456ao');
  const restoreClock = installClock();
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    const C = await import('../../../src/app/auth/crypto');
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const O = await import('../../../src/app/lib/guardian-relay-outbox');
    const SJ = await import('../../../src/app/lib/space-join-guardian');
    const GA = await import('../../../src/app/lib/group-guardian-admission');
    const GB = await import('../../../src/app/lib/guardian-bitten');
    const CH = await import('../../../src/app/lib/calendar-guardian-hold');
    localStorage.clear();
    const STORE = 'aregoland_pending_guardian_relays';
    const make = async (name: string) => {
      const pair = await C.generateIdentityKeyPair();
      const deviceId = await C.deriveDeviceId(pair.publicKey);
      const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
      return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' };
    };
    const guardian = await make('Mama');

    const steps: Array<{ step: Step; run: () => Promise<unknown> }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run: async () => run() });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const child = (level: number, extra: Record<string, unknown> = {}) => {
      raw('aregoland_identity', JSON.stringify({ deviceId: 'KID-1', displayName: 'Mia', publicKeyJwk: {}, privateKeyJwk: {}, is_child: true, guardians: ['G1'], guardian_confirmed: true, ...extra }));
      raw('aregoland_fsk', JSON.stringify({ level, method: 'parent' }));
    };

    // ── What travels, the pot's id and stamp ──
    const entry = (extra: Record<string, unknown> = {}) => ({ relayId: 'r1', key: 'fsk_request', payload: { t: 'fsk_request', level: 6 }, createdAt: 1_794_500_000_000, deliveredTo: ['G1'], ...extra });
    for (const [label, list] of [
      ['one entry', [entry()]],
      ['the gap travels not', [entry({ unsealedFor: ['G2'], sealed: ['E1'], sealedFor: ['G1'] })]],
      ['two entries', [entry(), entry({ relayId: 'r2', key: 'k2', wokenFor: ['G1'] })]],
      ['an entry without its id', [entry(), entry({ relayId: undefined, key: 'k3' })]],
      ['an id that is no text', [entry({ relayId: 5 })]],
      ['an empty id', [entry({ relayId: '' })]],
      ['nothing', []],
    ] as const) {
      raw(STORE, JSON.stringify(list));
      st({ op: 'travelling', label }, () => O.guardianRelayTravellingState());
    }
    raw(STORE, null);
    for (const [label, i] of [
      ['an entry', entry()], ['no id', entry({ relayId: undefined })], ['an id that is a number', entry({ relayId: 7 })],
      ['a stamp as text', entry({ createdAt: '5' })], ['no stamp', entry({ createdAt: undefined })], ['stamp 0', entry({ createdAt: 0 })],
      ['a negative stamp', entry({ createdAt: -1000 })], ['a stamp with a fraction', entry({ createdAt: 1.75 })],
      ['a stamp too far', entry({ createdAt: 1e16 })], ['nothing', null],
    ] as const) {
      const item = i === null ? null : JSON.parse(JSON.stringify(i));
      st({ op: 'potId', label, item: JSON.stringify(item) }, () => O.relayPotId(item as never));
      st({ op: 'potStamp', label, item: JSON.stringify(item) }, () => O.relayPotStamp(item as never));
    }

    // ── Gone ──
    const facts = (p: Record<string, unknown>) => {
      const id = (k: string) => String(p[k] ?? '');
      switch (String(p.t ?? '')) {
        case 'space_join_request': return { wish: SJ.loadSpaceJoinWishes().find((w) => w.spaceId === id('space_id')) ?? null };
        case 'group_join_request': return { admitted: GA.isGroupAdmittedByGuardian(id('group_id')), admission: GA.groupAdmission() };
        case 'group_create_request': return { creation: GA.heldGroupCreation(id('request_id')) };
        case 'contact_scan_request': return { withdrawn: GB.withdrawnGuardianBitte(`contact:${id('from_device_id')}`) };
        case 'calendar_invite_request': return { invite: CH.heldCalendarInvite(id('event_id')) };
        default: return {};
      }
    };
    const gone = (label: string, p: Record<string, unknown>) =>
      st({ op: 'gone', label, payload: JSON.stringify(p) }, () => ({ facts: JSON.parse(JSON.stringify(facts(p))), gone: O.relayObjectGone(p) }));
    for (const t of ['fsk_request', 'child_request_decision', 'child_calendar_subscription', 'calendar_subscription_request', 'group_create_withdrawn', 'calendar_invite_withdrawn', 'stranger_request', 'child_cloud_service_added', 'nope', '']) gone(`kind ${t || 'none'}`, { t });
    gone('no kind at all', {});
    gone('a kind that is a number', { t: 5 });
    child(6);
    gone('a house, no wish', { t: 'space_join_request', space_id: 'S1' });
    gone('a house, no id', { t: 'space_join_request' });
    st({ op: 'wish', label: 'add S1' }, () => SJ.addSpaceJoinWish('S1'));
    gone('a house, the wish stands', { t: 'space_join_request', space_id: 'S1' });
    st({ op: 'wish', label: 'withdraw S1' }, () => SJ.withdrawSpaceJoinWish('S1'));
    gone('a house, the wish withdrawn', { t: 'space_join_request', space_id: 'S1' });
    gone('a house id as a number', { t: 'space_join_request', space_id: 5 });
    gone('a group, under 12', { t: 'group_join_request', group_id: 'G9' });
    gone('a group, no id', { t: 'group_join_request', group_id: '' });
    child(12);
    raw('aregoland_fsk', JSON.stringify({ level: 12, method: 'parent', verified: true }));
    gone('a group, the child decides', { t: 'group_join_request', group_id: 'G9' });
    child(16, { is_child: false, guardians: [] });
    gone('a group, no child account', { t: 'group_join_request', group_id: 'G9' });
    child(6);
    gone('a group wish, not held', { t: 'group_create_request', request_id: 'W1' });
    st({ op: 'hold', label: 'group wish W1' }, () => GA.holdGroupCreation({ requestId: 'W1', name: 'Fußball', members: [{ deviceId: 'D1', displayName: 'Ben' as never }], requestedAt: now }));
    gone('a group wish, held', { t: 'group_create_request', request_id: 'W1' });
    gone('a group wish, no id', { t: 'group_create_request' });
    gone('a contact scan, no record', { t: 'contact_scan_request', from_device_id: 'D7' });
    st({ op: 'bitte', label: 'add D7' }, () => GB.addGuardianBitte({ kind: 'contact', deviceId: 'D7', displayName: 'Ben', relayId: 'rb', askedAt: now }));
    gone('a contact scan, the record stands', { t: 'contact_scan_request', from_device_id: 'D7' });
    st({ op: 'bitte', label: 'withdraw D7' }, () => GB.withdrawGuardianBitte('contact:D7'));
    gone('a contact scan, withdrawn', { t: 'contact_scan_request', from_device_id: 'D7' });
    gone('a contact scan, no device', { t: 'contact_scan_request' });
    gone('an invitation, not held', { t: 'calendar_invite_request', event_id: 'E1' });
    st({ op: 'hold', label: 'invitation E1' }, () => CH.holdCalendarInviteForGuardian({ facts: { eventId: 'E1', title: 'Schwimmen', date: '2026-11-20', startTime: '10:00', duration: '1h', address: 'Bad', organizerDeviceId: 'ORG' } as never, organizerName: 'Ina', record: {} }, now));
    gone('an invitation, held', { t: 'calendar_invite_request', event_id: 'E1' });
    gone('an invitation, no id', { t: 'calendar_invite_request' });

    // ── A set of envelopes ──
    for (const [label, sealed, live, entrySealed, failed] of [
      ['all built', ['A', 'B'], 2, false, 0], ['one short', ['A'], 2, false, 0], ['none built', [], 2, false, 0], ['no devices', [], 0, false, 0],
      ['more than devices', ['A', 'B', 'C'], 2, false, 0], ['all built, one failed', ['A', 'B'], 2, false, 1],
      ['a sealed entry', ['A', 'B', 'C'], 1, true, 0], ['a sealed entry without envelopes', [], 3, true, 0], ['one built, one device', ['A'], 1, false, 0],
    ] as const) {
      st({ op: 'set', label, sealed: [...sealed], live, entrySealed, failed }, () => O.relaySendSet([...sealed], live, entrySealed, failed));
    }

    // ── The wake ──
    for (const tier of ['wake', 'silent', 'none', '', 'WAKE']) st({ op: 'tier', label: tier, tier }, () => O.wakesOnTier(tier));
    for (const result of ['200', '204', '299', '2000', '20', 'x200', 'pausiert', 'gedrosselt', '500', 'fehler', '']) {
      for (const catchUp of [true, false]) st({ op: 'wake', label: result, result, catchUp }, () => O.wakeVerdict(result, catchUp));
    }

    // ── The receipt ──
    const ack = (label: string, who: Record<string, unknown>, childId: string, relayId: string, size: number) =>
      st({ op: 'ack', label, device: String(who.deviceId ?? ''), child: childId, relayId, size }, () => O.relayAckFrame(who as never, childId, relayId, size));
    ack('with a size', guardian, 'KID-1', 'r1', 3);
    ack('one device', guardian, 'KID-1', 'r1', 1);
    ack('no size', guardian, 'KID-1', 'r1', 0);
    ack('a negative size', guardian, 'KID-1', 'r1', -2);
    ack('a size with a fraction', guardian, 'KID-1', 'r1', 2.5);
    ack('no child', guardian, '', 'r1', 3);
    ack('no relay id', guardian, 'KID-1', '', 3);
    ack('no device id', { ...guardian, deviceId: '' }, 'KID-1', 'r1', 3);
    ack('no private key', { ...guardian, privateKeyJwk: undefined }, 'KID-1', 'r1', 3);

    // ── The live profile edit ──
    for (const level of [12, 16, 18]) {
      child(level);
      st({ op: 'profileEdit', label: `FSK ${level}`, level }, () => O.sendChildProfileEditLive('Mia'));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: 'the guardian relay queue rules left on the web (cover 4456, 4456ao)', guardian: { deviceId: guardian.deviceId, publicKeyJwk: guardian.publicKeyJwk }, steps: out };
  } finally {
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown }>;
  const gone = steps.filter((s) => s.op === 'gone').map((s) => (s.ret as { gone?: boolean })?.gone);
  if (!gone.includes(true) || !gone.includes(false)) problems.push('guardian-relay-rules: the gone verdict never went both ways');
  if (!steps.some((s) => s.op === 'set' && (s.ret as { frame?: unknown })?.frame)) problems.push('guardian-relay-rules: no set of envelopes went out');
  if (!steps.some((s) => s.op === 'ack' && (s.ret as { devices?: unknown })?.devices)) problems.push('guardian-relay-rules: no receipt carried its account size');
  return problems;
}
