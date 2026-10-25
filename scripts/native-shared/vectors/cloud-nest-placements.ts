/**
 * Nest placements vectors (N2, 3835m, card 10): the placement map of every
 * device's area choice and the distribution rules, written by the web app's
 * own functions —
 *
 *   * `nest-placement-sync.ts`: the map as stored, the own choice, the known
 *     devices, setting the own choice (a no-op, a refused write), announcing
 *     the own entry, taking an incoming entry by last-write-wins (broken
 *     shapes, the own id, a broken or older or equal stamp, a refused write),
 *     pruning against the own cluster's answer, forgetting a replaced device —
 *     each step with its answer, the change events, what went to the sync
 *     engine and the stored map;
 *   * the send gate (`nestPotSuppressed`, `nestShouldSuppressEmit`): which
 *     pot's changes stay on the device, for stored maps that are readable and
 *     that are not;
 *   * `nest-distribution.ts`: placement, holders, push targets and routing
 *     plans over a fixed map.
 *
 * Since 3835m the gate is the core's start module (card 0, part `nestGate`)
 * and the rest the cards module (card 10, part `nestPlacements`); the
 * committed file is the web app's behaviour from before, except the gate's
 * answer for an unreadable stored map (CEO 3835g: fail closed), which changed
 * on purpose (`core/tests/vectors_cloud_nest_placements.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const KEY = 'aregoland_nest_placements';
const SELF = 'AC-SELF-0000-0000-0000-0000-0000';
const B = 'AC-BBBB-0000-0000-0000-0000-0000';
const C = 'AC-CCCC-0000-0000-0000-0000-0000';
const D = 'AC-DDDD-0000-0000-0000-0000-0000';
const iso = (ms: number) => new Date(ms).toISOString();
const T0 = FIXED_NOW;

const GATE_POTS = ['contact', 'blocked', 'chat_message', 'person_removed', 'cal_events', 'cal_', 'calendar', 'photos', 'contactx', ''];
const UNREADABLE = ['kaputt', '[1]', '5', '"x"', 'null', `{"${SELF}":5}`, `{"${SELF}":{"placements":{"people":"only-this"}}}`, `{"${SELF}":{"placements":null}}`, `{"${SELF}":{"placements":{"people":"only-this","day":"weird"}}}`, ''];

type Step = Record<string, unknown>;

const STEPS: Step[] = [
  { op: 'identity', id: null },
  { op: 'gate', pot: 'contact', type: 'sync_change' },
  { op: 'own', area: 'people' },
  { op: 'announce' },
  { op: 'set', area: 'people', placement: 'only-this' },
  { op: 'identity', id: SELF },
  { op: 'map' },
  ...GATE_POTS.map((pot) => ({ op: 'gate', pot, type: 'sync_change' })),
  { op: 'announce' },
  { op: 'set', area: 'people', placement: 'only-this' },
  ...GATE_POTS.map((pot) => ({ op: 'gate', pot, type: 'sync_change' })),
  { op: 'gate', pot: 'contact', type: 'sync_state' },
  { op: 'set', area: 'people', placement: 'only-this' },
  { op: 'set', area: 'day', placement: 'only-this' },
  { op: 'gate', pot: 'cal_events', type: 'sync_change' },
  { op: 'set', area: 'photos', placement: 'not-this' },
  { op: 'full', on: true },
  { op: 'set', area: 'day', placement: 'all' },
  { op: 'full', on: false },
  { op: 'own', area: 'day' },
  { op: 'own', area: 'photos' },
  { op: 'own', area: 'videos' },
  { op: 'merge', record: null },
  { op: 'merge', record: { placements: {}, updatedAt: iso(T0) } },
  { op: 'merge', record: { deviceId: B, placements: {}, updatedAt: '' } },
  { op: 'merge', record: { deviceId: B, placements: 'all', updatedAt: iso(T0) } },
  { op: 'merge', record: { deviceId: SELF, placements: { people: 'all' }, updatedAt: iso(T0 + 99_000) } },
  { op: 'merge', record: { deviceId: B, placements: { photos: 'all' }, updatedAt: 'gestern' } },
  { op: 'merge', record: { deviceId: B, placements: { photos: 'all' }, updatedAt: iso(T0 + 5_000), extra: 1 } },
  { op: 'merge', record: { deviceId: B, placements: { photos: 'not-this' }, updatedAt: iso(T0 + 4_000) } },
  { op: 'merge', record: { deviceId: B, placements: { photos: 'not-this' }, updatedAt: iso(T0 + 5_000) } },
  { op: 'merge', record: { deviceId: B, placements: { photos: 'only-this' }, updatedAt: '2026-10-21T12:00:06Z' } },
  { op: 'merge', record: { deviceId: C, placements: { day: 'only-this' }, updatedAt: '2026-10-21' } },
  { op: 'merge', record: { deviceId: C, placements: { day: 'all' }, updatedAt: iso(T0 + 1) } },
  { op: 'full', on: true },
  { op: 'merge', record: { deviceId: D, placements: {}, updatedAt: iso(T0) } },
  { op: 'full', on: false },
  { op: 'roster', map: { [D]: { deviceId: D }, [B]: { deviceId: B } } },
  { op: 'known' },
  { op: 'prune', snapshot: 'throw' },
  { op: 'prune', snapshot: { devices: [], self: 'unanswered' } },
  { op: 'prune', snapshot: { devices: [], self: 'missing' } },
  { op: 'prune', snapshot: { devices: [{ deviceId: B }], self: 'listed' } },
  { op: 'map' },
  { op: 'merge', record: { deviceId: C, placements: { day: 'all' }, updatedAt: iso(T0 + 2) } },
  { op: 'forget', id: '' },
  { op: 'forget', id: SELF },
  { op: 'forget', id: D },
  { op: 'full', on: true },
  { op: 'forget', id: C },
  { op: 'full', on: false },
  { op: 'forget', id: C },
  { op: 'known' },
  ...UNREADABLE.flatMap((raw) => [
    { op: 'store', raw },
    { op: 'gate', pot: 'contact', type: 'sync_change' },
    { op: 'gate', pot: 'cal_events', type: 'sync_change' },
    { op: 'gate', pot: 'photos', type: 'sync_change' },
    { op: 'own', area: 'people' },
    { op: 'map' },
  ]),
  { op: 'store', raw: null },
  { op: 'full', on: true },
  { op: 'announce' },
  { op: 'set', area: 'people', placement: 'not-this' },
  { op: 'full', on: false },
  { op: 'map' },
  { op: 'announce' },
];

const DIST_MAP = {
  [SELF]: { deviceId: SELF, placements: { photos: 'all', people: 'only-this' }, updatedAt: iso(T0) },
  [B]: { deviceId: B, placements: { photos: 'not-this', day: 'only-this' }, updatedAt: iso(T0) },
  [C]: { deviceId: C, placements: {}, updatedAt: iso(T0) },
  [D]: { deviceId: D, updatedAt: iso(T0) },
};
const AREAS = ['photos', 'videos', 'documents', 'people', 'day'];

export async function build() {
  const env = installEnv('cloud-nest-placements-vectors-3835');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  let clock = T0;
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) { if (args.length === 0) super(clock); else super(...(args as [number])); }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const engine = await import('../../../src/app/lib/sync-engine');
    const ds = await import('../../../src/app/lib/device-sync');
    const sent: string[] = [];
    (ds.getDeviceSync() as unknown as { broadcast: (e: unknown) => Promise<void> }).broadcast = async (e: unknown) => {
      const ev = e as Record<string, unknown>;
      sent.push(JSON.stringify({ op: ev.op, pot: ev.pot, id: ev.id, item: ev.item, updatedAt: ev.updatedAt }));
    };
    engine.initSyncEngine();
    const ps = await import('../../../src/app/lib/nest/nest-placement-sync');
    const dist = await import('../../../src/app/lib/nest/nest-distribution');
    ps.initNestPlacementSync();
    await new Promise((r) => setTimeout(r, 0));
    if (typeof (core as Record<string, unknown>).whenCards === 'function') await core.whenCards();
    await new Promise((r) => setTimeout(r, 0));
    localStorage.removeItem(KEY);
    localStorage.removeItem('aregoland_identity');
    sent.length = 0;
    events.length = 0;

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const steps = [];
    for (const [i, s] of STEPS.entries()) {
      clock = T0 + i * 1000;
      events.length = 0;
      sent.length = 0;
      let ret: unknown = null;
      switch (s.op) {
        case 'identity':
          if (s.id === null) localStorage.removeItem('aregoland_identity');
          else localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: s.id, displayName: 'Prüfgerät' }));
          break;
        case 'roster': localStorage.setItem('aregoland_account_devices', JSON.stringify(s.map)); break;
        case 'store':
          if (s.raw === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, s.raw as string);
          break;
        case 'full': setFull(s.on as boolean); break;
        case 'gate': ret = { suppressed: ps.nestPotSuppressed(s.pot as string), emit: ps.nestShouldSuppressEmit({ type: s.type, pot: s.pot } as never) }; break;
        case 'own': ret = ps.getOwnPlacement(s.area as never); break;
        case 'map': ret = JSON.stringify(ps.getNestPlacements()); break;
        case 'known': ret = JSON.stringify(ps.getNestKnownDeviceIds()); break;
        case 'set': ps.setOwnPlacement(s.area as never, s.placement as never); break;
        case 'announce': ps.announceSelf(); break;
        case 'merge': ret = ps.mergeRecord(s.record as never); break;
        case 'prune':
          await ps.pruneUnlinked((async () => { if (s.snapshot === 'throw') throw new Error('offline'); return s.snapshot; }) as never);
          break;
        case 'forget': ret = ps.forgetNestPlacement(s.id as string); break;
      }
      // The file sorts object members: the roster's order travels as a list.
      steps.push({ ...s, record: s.record === undefined ? undefined : JSON.stringify(s.record), rosterIds: s.op === 'roster' ? Object.keys(s.map as object) : undefined, at: iso(clock), ret, events: [...events], sent: [...sent], stored: localStorage.getItem(KEY) });
    }
    setFull(false);

    const distribution = [];
    const known = [SELF, B, C, D];
    for (const area of AREAS) {
      for (const own of [...known, '']) {
        distribution.push({
          area, own,
          placement: dist.placementFor(DIST_MAP as never, own, area as never),
          holders: JSON.stringify(dist.holderDeviceIds(DIST_MAP as never, area as never, known)),
          targets: JSON.stringify(dist.pushTargets(DIST_MAP as never, area as never, own, known)),
          plan: JSON.stringify(dist.routingPlan(DIST_MAP as never, area as never, own, known)),
        });
      }
    }
    const kinds = ['all', 'only-this', 'not-this', 'x'].map((p) => ({ placement: p, hold: dist.holdsLocally(p as never), emit: dist.emits(p as never), drop: dist.dropAfterPush(p as never) }));
    const potAreas = GATE_POTS.map((pot) => ({ pot, area: dist.nestGateAreaForPot(pot) }));
    return {
      about: "the Nest placements and distribution (3835m, card 10): the placement map's steps, the send gate, routing plans",
      self: SELF,
      steps,
      distribution: { map: JSON.stringify(DIST_MAP), known, rows: distribution, kinds, potAreas },
    };
  } finally {
    Storage.prototype.setItem = realSet;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch); else delete g.dispatchEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const gate = doc.steps.filter((s) => s.op === 'gate');
  if (!gate.some((s) => (s.ret as { suppressed: boolean }).suppressed)) problems.push('cloud-nest-placements: the gate never held a change back');
  return problems;
}
