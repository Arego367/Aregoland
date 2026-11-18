/**
 * Share consent vectors (cover 4458, piece 4458e; card 4, 864, 2943, 2950d,
 * 3212j, 3329, 3356c, 4175, 2076bf): the receive gate of
 * `src/app/lib/share-consent.ts`, written by the web app's own code before it
 * ran on the core —
 *
 *   * the gate's answer (`apply` / `held` / `dropped`) in its order: a known
 *     object from a proven sender, the own account, the own guardian, a
 *     decline note, the child lock, a group area from a member, a series
 *     piece, the parked question (same sender only, accumulated), the caps
 *     (10 per sender, 100 in all), the record parked with its name and time;
 *   * the decline notes (500 kept, a hit refreshes an old one, the newest 50
 *     are not rewritten), accept and decline, the reconcile, a withdrawal by
 *     the sharer's proven account, the held shares of one person in order;
 *   * the guardian doors (`isSenderMyGuardian`, `isMyGuardianDevice`,
 *     `isClaimedGuardianDevice`), a child's invitation to its guardian, the
 *     group-member answer.
 *
 * Feature handlers are registered by the writer; every call they get and
 * every event the gate sends is logged (`log`), the two stores recorded after
 * each step. A step also records what the adapter answers the core from other
 * cards as it stood before the step (`facts`: the sender's proof, the own
 * account, the guardians with their anchors and proofs, the child lock, the
 * group members with their proofs, the sender's name, the objects the
 * writer's handlers know). The proven index is fed through a stubbed
 * `/call/guardian-targets` answer (726). Built in a process of its own
 * (`isolated.ts`); the committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_people_consent.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 18, 9, 0, 0);

export async function build() {
  const env = installEnv('people-consent-vectors-4458e');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const g = globalThis as unknown as { fetch: unknown };
  const realFetch = g.fetch;
  let targets: unknown = null;
  g.fetch = async () => ({ ok: true, status: 200, json: async () => targets });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const SC = await import('../../../src/app/lib/share-consent');
    const GT = await import('../../../src/app/lib/signal/guardian-targets');
    const AN = await import('../../../src/app/lib/guardian-anchors');
    const TI = await import('../../../src/app/lib/task-invitations');
    const ID = await import('../../../src/app/auth/identity');
    const LK = await import('../../../src/app/lib/child-lock');
    const GM = await import('../../../src/app/lib/menschen-group-members');
    const AH = await import('../../../src/app/lib/app-helpers');
    const RO = await import('../../../src/app/lib/contact-device-rosters');
    localStorage.clear();
    const log: unknown[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = (e: { type: string; detail?: unknown }) => { log.push({ event: e.type, detail: e.detail ?? null }); return true; };
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') {
      (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; detail: unknown; constructor(t: string, o?: { detail?: unknown }) { this.type = t; this.detail = o?.detail; } };
    }

    // ── Feature handlers: deterministic, every call logged ──
    const known = new Set<string>();
    const HANDLED = ['shopping_list', 'bring_list', 'poll', 'calendar', 'timetable', 'food_offer', 'pinboard', 'cost'];
    const keyOf = (p: unknown) => String((p as { key?: unknown } | null)?.key ?? '');
    for (const kind of ['shopping_list', 'bring_list', 'poll', 'calendar', 'timetable', 'food_offer'] as const) {
      SC.registerShareHandler(kind, {
        apply: (p, s) => { log.push({ apply: kind, key: keyOf(p), share: s.id }); if ((p as { boom?: unknown } | null)?.boom) throw new Error('boom'); known.add(`${kind}:${keyOf(p)}`); },
        isKnown: (p) => { log.push({ isKnown: kind, key: keyOf(p) }); return known.has(`${kind}:${keyOf(p)}`); },
        ...(kind === 'calendar' ? { onAccept: (p: unknown) => { log.push({ onAccept: kind, key: keyOf(p) }); }, onDecline: (p: unknown) => { log.push({ onDecline: kind, key: keyOf(p) }); } } : {}),
      });
    }
    for (const kind of ['pinboard', 'cost'] as const) {
      SC.registerShareHandler(kind, {
        apply: (p, s) => { log.push({ apply: kind, share: s.id }); known.add(`${kind}:${keyOf(p)}`); },
        isKnown: (p) => { log.push({ isKnown: kind, key: keyOf(p) }); return known.has(`${kind}:${keyOf(p)}`); },
        accumulate: (prev, inc) => {
          log.push({ accumulate: kind });
          const items = (x: unknown) => ((x as { items?: unknown[] } | null)?.items ?? []);
          return { key: keyOf(inc), items: [...items(prev), ...items(inc)] };
        },
      });
    }

    const KEYS = { pending: 'aregoland_pending_shares', declined: 'aregoland_declined_shares' } as const;
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: unknown) => st({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : JSON.stringify(value) }, () => {
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const family = (contact: string, ids: string[]) => st({ op: 'family', contact, targets: ids }, async () => {
      targets = { targets: ids };
      return GT.resolveGuardianTargets('ME', null as never, contact, {});
    });
    const ident = (rec: Record<string, unknown>) => raw('aregoland_identity', { deviceId: 'ME', displayName: 'Ich', publicKeyJwk: {}, privateKeyJwk: {}, ...rec });
    const gate = (label: string, input: Record<string, unknown>) => st({ op: 'gate', label, input }, () => SC.gateIncomingShare(input as never));
    const share = (kind: string, objectId: string, from: string, peer: string | null, payload: unknown, extra: Record<string, unknown> = {}) => ({ kind, objectId, fromDeviceId: from, peerId: peer, title: `T ${objectId}`, payload, ...extra });

    ident({ is_child: false, guardians: [] });
    raw('aregoland_contacts', [['B1', 'Bernd'], ['B2', 'Bernd Laptop'], ['C1', 'Carla'], ['D1', 'Dora']].map(([d, n]) => ({ deviceId: d, displayName: n, publicKeyJwk: { kty: 'EC' }, addedAt: '2026-11-01T08:00:00.000Z' })));
    st({ op: 'shareId', kind: 'poll', objectId: 'p:1' }, () => SC.shareIdOf('poll', 'p:1'));
    for (const kind of ['pinboard', 'poll', 'bring_list', 'food_offer', 'timetable', 'cost', 'budget', 'task', 'task_list', 'shopping_list', 'calendar']) {
      st({ op: 'memberAnswer', kind, member: true }, () => SC.groupMemberShareAnswer(kind as never, true));
    }
    st({ op: 'memberAnswer', kind: 'poll', member: false }, () => SC.groupMemberShareAnswer('poll', false));

    // ── An adult's gate ──
    gate('a stranger-free contact shares a list', share('shopping_list', 'L1', 'B1', 'B1', { key: 'L1', v: 1 }));
    clock(1000);
    gate('the same list again (content fresh, first identity kept)', share('shopping_list', 'L1', 'B1', 'B1', { key: 'L1', v: 2 }, { title: 'anders' }));
    gate('the same id from someone else', share('shopping_list', 'L1', 'C1', 'C1', { key: 'L1', v: 3 }));
    gate('a pinboard item', share('pinboard', 'G7', 'B1', 'B1', { key: 'G7', items: [{ entry: { groupId: 'G7' }, n: 1 }] }));
    gate('the next pinboard item accumulates', share('pinboard', 'G7', 'B1', 'B1', { key: 'G7', items: [{ entry: { groupId: 'G7' }, n: 2 }] }));
    gate('an unknown kind is parked too', share('task', 'T1', 'B1', 'B1', { key: 'T1' }));
    gate('no peer: not proven', share('poll', 'P1', 'B1', null, { key: 'P1' }));
    gate('a claimed sender on another line', share('poll', 'P2', 'B1', 'C1', { key: 'P2' }));
    st({ op: 'accept', id: 'shopping_list:L1' }, () => SC.acceptPendingShare('shopping_list:L1'));
    gate('now known, from the proven sender', share('shopping_list', 'L1', 'B1', 'B1', { key: 'L1', v: 4 }));
    gate('now known, but claimed on another line', share('shopping_list', 'L1', 'B1', 'C1', { key: 'L1', v: 5 }));
    gate('from my own device', share('poll', 'P3', 'B1', 'ME', { key: 'P3' }));
    family('B1', ['B2']);
    gate('B2 is proven B1 — a known list', share('shopping_list', 'L1', 'B2', 'B1', { key: 'L1', v: 6 }));
    st({ op: 'accept', label: 'no handler', id: 'task:T1' }, () => SC.acceptPendingShare('task:T1'));
    gate('a poll whose apply throws', share('poll', 'PB', 'C1', 'C1', { key: 'PB', boom: true }));
    st({ op: 'accept', label: 'apply throws, the question stays', id: 'poll:PB' }, () => SC.acceptPendingShare('poll:PB'));
    st({ op: 'accept', label: 'unknown id', id: 'poll:none' }, () => SC.acceptPendingShare('poll:none'));

    // ── Group areas from members ──
    raw('aregoland_group_members', { G7: [{ deviceId: 'B1' }, { deviceId: 'D1' }], G8: [{ deviceId: 'C1' }] });
    gate('a bring list of G7 from member D1', share('bring_list', 'BL1', 'D1', 'D1', { key: 'BL1', list: { groupId: 'G7' } }));
    gate('a food offer of G7 from B2 (proven B1)', share('food_offer', 'F1', 'B2', 'B2', { key: 'F1', offer: { groupId: 'G7' } }));
    gate('a poll of G8 from D1, no member', share('poll', 'P8', 'D1', 'D1', { key: 'P8', poll: { groupId: 'G8' } }));
    gate('a timetable of G7 from C1, no member', share('timetable', 'TT', 'C1', 'C1', { key: 'TT', plan: { groupId: 'G7' } }));
    gate('a cost of G8 from C1', share('cost', 'K8', 'C1', 'C1', { key: 'K8', items: [{ item: { groupId: 'G8' } }] }));
    gate('a group area without a group id', share('poll', 'P9', 'D1', 'D1', { key: 'P9', poll: { groupId: '' } }));
    gate('a group area claimed on another line', share('poll', 'PX', 'D1', 'C1', { key: 'PX', poll: { groupId: 'G7' } }));
    gate('a calendar invitation from a member asks', share('calendar', 'E1', 'D1', 'D1', { key: 'E1' }));
    gate('a series piece goes in', share('calendar', 'E2', 'D1', 'D1', { key: 'E2' }, { seriesPiece: true }));
    gate('a series piece claimed elsewhere', share('calendar', 'E3', 'D1', 'C1', { key: 'E3' }, { seriesPiece: true }));
    gate('a payload that is null', share('pinboard', 'GN', 'D1', 'D1', null));

    // ── Decline, reconcile, withdraw, a person's shares ──
    st({ op: 'decline', id: 'calendar:E1' }, () => SC.declinePendingShare('calendar:E1'));
    gate('a declined one again', share('calendar', 'E1', 'D1', 'D1', { key: 'E1' }));
    st({ op: 'decline', label: 'an id never held', id: 'poll:ghost' }, () => SC.declinePendingShare('poll:ghost'));
    st({ op: 'fromPerson', person: 'B1' }, () => SC.pendingSharesFromPerson('B1').map((s) => s.id));
    st({ op: 'fromPerson', person: 'D1' }, () => SC.pendingSharesFromPerson('D1').map((s) => s.id));
    st({ op: 'withdraw', kind: 'poll', objectId: 'P1', peer: 'C1' }, () => SC.withdrawHeldShare('poll', 'P1', 'C1'));
    st({ op: 'withdraw', kind: 'poll', objectId: 'P1', peer: null }, () => SC.withdrawHeldShare('poll', 'P1', null));
    st({ op: 'withdraw', kind: 'poll', objectId: 'P1', peer: 'B2' }, () => SC.withdrawHeldShare('poll', 'P1', 'B2'));
    st({ op: 'withdraw', kind: 'poll', objectId: 'nope', peer: 'B1' }, () => SC.withdrawHeldShare('poll', 'nope', 'B1'));
    raw('aregoland_group_members', { G7: [{ deviceId: 'B1' }, { deviceId: 'D1' }, { deviceId: 'C1' }], G8: [{ deviceId: 'C1' }] });
    st({ op: 'reconcile', label: 'C1 is a G7 member now; G8 cost from C1' }, () => SC.reconcilePendingShares());
    st({ op: 'remove', id: 'poll:P2' }, () => SC.removePendingShare('poll:P2'));
    st({ op: 'remove', label: 'nothing to remove', id: 'poll:P2' }, () => SC.removePendingShare('poll:P2'));

    // ── The caps ──
    for (let i = 0; i < 11; i++) gate(`Dora's share ${i}`, share('poll', `Q${i}`, 'D1', 'D1', { key: `Q${i}` }));
    for (let i = 0; i < 95; i++) gate(`100 in all, share ${i}`, share('poll', `M${i}`, `S${i % 20}`, `S${i % 20}`, { key: `M${i}` }));

    // ── The decline notes' cap and refresh ──
    raw(KEYS.pending, null);
    raw(KEYS.declined, JSON.stringify(Array.from({ length: 520 }, (_, i) => `poll:d${i}`)));
    gate('an old note (kept) is hit', share('poll', 'd30', 'D1', 'D1', { key: 'd30' }));
    gate('a note that fell off the cap', share('poll', 'd5', 'D1', 'D1', { key: 'd5' }));
    gate('a recent note is not rewritten', share('poll', 'd510', 'D1', 'D1', { key: 'd510' }));
    raw(KEYS.declined, 'kaputt');
    gate('a broken note store', share('poll', 'd1', 'D1', 'D1', { key: 'd1' }));
    raw(KEYS.declined, null);
    raw(KEYS.pending, '{"not":"a list"}');
    gate('a broken pending store', share('poll', 'Z1', 'D1', 'D1', { key: 'Z1' }));
    raw(KEYS.pending, null);

    // ── A child and its guardian ──
    ident({ is_child: true, guardians: ['GV1', 'GV2'] });
    raw('aregoland_fsk', { level: 0 });
    st({ op: 'anchor', id: 'GV1' }, () => AN.addGuardianAnchor('GV1'));
    family('GV1', ['GV1b']);
    const guardianQ = (who: string, peer: string | null) => st({ op: 'guardian', who, peer }, () => ({
      sender: SC.isSenderMyGuardian(who, peer), device: SC.isMyGuardianDevice(who), claimed: SC.isClaimedGuardianDevice(who),
    }));
    for (const [who, peer] of [['GV1', 'GV1'], ['GV1', 'GV1b'], ['GV1b', 'GV1b'], ['GV2', 'GV2'], ['B1', 'B1'], ['GV1', null], ['', '']] as const) guardianQ(who, peer);
    raw('aregoland_contact_device_rosters', 'x');
    gate('the child: from its guardian', share('poll', 'C1x', 'GV1', 'GV1', { key: 'C1x' }));
    gate('the child: from its guardian second device', share('poll', 'C2x', 'GV1', 'GV1b', { key: 'C2x' }));
    gate('the child: from an unanchored guardian', share('poll', 'C3x', 'GV2', 'GV2', { key: 'C3x' }));
    gate('the child: from a contact (locked)', share('poll', 'C4x', 'B1', 'B1', { key: 'C4x' }));
    gate('the child: a group area from a member (locked first)', share('bring_list', 'C5x', 'D1', 'D1', { key: 'C5x', list: { groupId: 'G7' } }));
    st({ op: 'toGuardian', kind: 'calendar', objectId: 'EV' }, () => SC.childInviteGoesToGuardian('calendar', 'EV'));
    st({ op: 'toGuardian', kind: 'poll', objectId: 'EV' }, () => SC.childInviteGoesToGuardian('poll', 'EV'));
    st({ op: 'decline', id: 'calendar:EV' }, () => SC.declinePendingShare('calendar:EV'));
    st({ op: 'toGuardian', label: 'after a decline', kind: 'calendar', objectId: 'EV' }, () => SC.childInviteGoesToGuardian('calendar', 'EV'));
    raw('aregoland_fsk', { level: 12 });
    st({ op: 'toGuardian', label: 'not locked at 12', kind: 'calendar', objectId: 'EW' }, () => SC.childInviteGoesToGuardian('calendar', 'EW'));
    gate('the child at 12: from a contact', share('poll', 'C6x', 'B1', 'B1', { key: 'C6x' }));
    raw('aregoland_fsk', { level: 0 });
    st({ op: 'reconcile', label: 'locked: a group area stays' }, () => SC.reconcilePendingShares());
    ident({ is_child: true, guardians: [] });
    st({ op: 'toGuardian', label: 'no guardian', kind: 'calendar', objectId: 'EZ' }, () => SC.childInviteGoesToGuardian('calendar', 'EZ'));

    // What the adapter answers the core from other cards, as it stood before the step.
    const proven = (a: unknown, b: unknown) => TI.isSenderAccountProven(a as string, b as string);
    const membersFor = (from: string) => {
      const out: Record<string, unknown[]> = {};
      let all: Record<string, unknown> = {};
      try { all = JSON.parse(localStorage.getItem('aregoland_group_members') ?? '{}') ?? {}; } catch { all = {}; }
      for (const gid of Object.keys(all)) out[gid] = GM.loadGroupMembers(gid).map((m) => ({ deviceId: m.deviceId, proven: proven(m.deviceId, from) }));
      return out;
    };
    const guardianFacts = (other: string | null) => ID.getVerwalter().map((gid) => ({ id: gid, anchored: AN.isGuardianAnchored(gid), proven: proven(gid, other) }));
    const factsOf = (step: Step): Record<string, unknown> | null => {
      const base = { known: [...known].sort(), handled: HANDLED, locked: LK.isChildLocked(), child: LK.isChildAccount() };
      if (step.op === 'gate') {
        const i = step.input as { fromDeviceId: string; peerId: string | null };
        const myId = ID.loadIdentity()?.deviceId;
        return {
          ...base,
          proven: !!i.peerId && proven(i.fromDeviceId, i.peerId),
          own: !!(myId && i.peerId && proven(myId, i.peerId)),
          guardians: guardianFacts(i.peerId),
          members: membersFor(i.fromDeviceId),
          name: AH.resolveKnownShareableName(i.fromDeviceId) ?? '',
        };
      }
      if (step.op === 'fromPerson') return { ...base, bound: SC.loadPendingShares().map((x) => x.fromDeviceId === step.person || TI.isSenderAccountBound(x.fromDeviceId, step.person as string)) };
      if (step.op === 'withdraw') {
        const held = SC.getPendingShare(SC.shareIdOf(step.kind as never, step.objectId as string));
        return { ...base, proven: held && step.peer ? proven(held.fromDeviceId, step.peer) : null };
      }
      if (step.op === 'guardian') return { ...base, guardiansPeer: guardianFacts(step.peer as string | null), guardiansSelf: guardianFacts(step.who as string), rosters: ID.getVerwalter().map((gid) => [gid, RO.getContactDevices(gid).map((d) => d?.deviceId ?? null)]) };
      if (step.op === 'toGuardian') return { ...base, guardianCount: ID.getVerwalter().length };
      if (step.op === 'reconcile') return { ...base, members: Object.fromEntries(SC.loadPendingShares().map((x) => [x.fromDeviceId, membersFor(x.fromDeviceId)])) };
      return null;
    };

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      const facts = factsOf(step);
      if (facts) step.facts = facts;
      log.length = 0;
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String((e as Error)?.message ?? e).slice(0, 80)}`; }
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret, log: [...log], stores });
    }
    localStorage.clear();
    GT.clearServerVerbuende();
    return { about: 'share consent: the receive gate, decline notes, accept/decline/reconcile/withdraw, the guardian doors (cover 4458, 4458e)', steps: out };
  } finally {
    g.fetch = realFetch;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error)) problems.push(`people-consent: a step threw (${steps.find((s) => s.error)?.label ?? steps.find((s) => s.error)?.op})`);
  for (const want of ['apply', 'held', 'dropped']) if (!steps.some((s) => s.op === 'gate' && s.ret === want)) problems.push(`people-consent: no gate answered ${want}`);
  return problems;
}
