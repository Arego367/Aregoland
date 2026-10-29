/**
 * Circle area switch vectors (N2, card 11 11.17, 757/2950c/3329at/3382ap,
 * 4005): which areas a Kreis group offers, written by the web app's own
 * functions —
 *
 *   * the shared switch record `aregoland_group_area_config` (`group-areas.ts`):
 *     one switch, the whole set, a received state (LWW over `updatedAt` read
 *     as milliseconds, the stamp rule of 2950c, `setBy` = the bound sender),
 *     the clean-up of a group and its move to a new id;
 *   * the owner gate (`group-area-gate.ts`): only the group's owner in my
 *     member mirror, or a device proven to be the owner's account, switches;
 *     the state riding on a group packet's meta;
 *   * the personal records: hiding (`aregoland_group_area_hidden`) and the
 *     own order (`aregoland_group_area_order`), the resolver of what a group
 *     card shows;
 *   * the pending outbox per line (`aregoland_group_areas_pending_<room>`);
 *   * stored texts JavaScript reads in its own way, ids named like members of
 *     `Object.prototype`, a store that refuses (shelf and nowhere), stamps in
 *     forms other than `toISOString`, over-long input.
 *
 * The clock moves one minute per step unless a step sets `now`. Every answer
 * is recorded as JSON TEXT. The device sync's broadcasts of the pot
 * `group_areas` are recorded per step (`sync`: op and id).
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_circle_switches.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;
const R1 = 'me1:a1';
const R2 = 'me1:b1';

const KEYS = [
  'aregoland_group_area_config',
  'aregoland_group_area_hidden',
  'aregoland_group_area_order',
  `aregoland_group_areas_pending_${R1}`,
  `aregoland_group_areas_pending_${R2}`,
] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const MEMBERS = j({
  g1: [{ deviceId: 'a1', role: 'owner' }, { deviceId: 'b1', role: 'member' }, { deviceId: 'me1', role: 'member' }],
  g2: [{ deviceId: 'me1', role: 'owner' }, { deviceId: 'b1', role: 'admin' }],
  g3: [{ deviceId: 'a1', role: 'member' }, { deviceId: 'b1' }],
});
const SETUP: Step[] = [
  { op: 'identity', deviceId: 'me1', linked: ['me2'] },
  { op: 'raw', key: 'aregoland_group_members', value: MEMBERS },
];

const cfg = (groupId: string, enabled: unknown, updatedAt: unknown, setBy: unknown = 'a1') => ({ groupId, enabled, updatedAt, setBy });

const SCENARIOS: Scenario[] = [
  {
    name: 'switch-own',
    steps: [
      { op: 'config', id: 'g1' },
      { op: 'enabled', id: 'g1' },
      { op: 'set', id: 'g1', area: 'polls', on: true, setBy: 'me1' },
      { op: 'set', id: 'g1', area: 'polls', on: true, setBy: 'me1' },
      { op: 'set', id: 'g1', area: 'events', on: true, setBy: 'me1' },
      { op: 'set', id: 'g1', area: 'timetable', on: true, setBy: 'me2' },
      { op: 'set', id: 'g1', area: 'polls', on: false, setBy: 'me1' },
      { op: 'set', id: 'g1', area: 'moments', on: false, setBy: 'me1' },
      { op: 'set', id: 'g1', area: 'nope', on: true, setBy: 'me1' },
      { op: 'config', id: 'g1' },
      { op: 'enabled', id: 'g1' },
      { op: 'isEnabled', id: 'g1', area: 'events' },
      { op: 'isEnabled', id: 'g1', area: 'polls' },
      { op: 'setAll', id: 'g2', areas: ['bring', 'events', 'bring', 'x', 'food'], setBy: 'me1' },
      { op: 'setAll', id: 'g2', areas: [], setBy: 'me1' },
      { op: 'setAll', id: 'g3', areas: ['tasks', 'lists'], setBy: '' },
      { op: 'enabled', id: 'g3' },
      { op: 'config', id: 'g9' },
      { op: 'enabled', id: 'g9' },
    ],
  },
  {
    name: 'switch-received',
    steps: [
      ...SETUP,
      { op: 'apply', incoming: j(cfg('g1', ['events', 'polls'], iso(T0 - 10 * MIN))) },
      { op: 'apply', incoming: j(cfg('g1', ['events'], iso(T0 - 10 * MIN))) },
      { op: 'apply', incoming: j(cfg('g1', ['tasks'], iso(T0 - 11 * MIN))) },
      { op: 'apply', incoming: j(cfg('g1', ['tasks', 'tasks', 'zz', 5, 'moments'], iso(T0 - 9 * MIN), 'x9')), sender: 'a1' },
      { op: 'config', id: 'g1' },
      { op: 'apply', incoming: j(cfg('g1', ['bring'], iso(T0 - 8 * MIN), 7)) },
      { op: 'config', id: 'g1' },
      { op: 'apply', incoming: j(cfg('g1', 'events', iso(T0 - 7 * MIN), 'a1')) },
      { op: 'enabled', id: 'g1' },
      // Stamps: too far ahead, garbage, other forms.
      { op: 'apply', incoming: j(cfg('g1', ['events'], iso(T0 + 5 * MIN + 1))) },
      { op: 'apply', incoming: j(cfg('g1', ['events'], iso(T0 + 5 * MIN))) },
      { op: 'apply', incoming: j(cfg('g2', ['events'], 'z')) },
      { op: 'apply', incoming: j(cfg('g2', ['events'], 12345)) },
      { op: 'apply', incoming: j(cfg('g2', ['events'], '')) },
      { op: 'apply', incoming: j(cfg('g2', ['events'], '9999-12-31T23:59:59.999Z')) },
      { op: 'apply', incoming: j(cfg('g2', ['events'], 'Wed, 21 Oct 2026 11:30:00 GMT')) },
      { op: 'apply', incoming: j(cfg('g2', ['tasks'], '2026-10-21T11:31:00.000+00:00')) },
      { op: 'apply', incoming: j(cfg('g2', ['lists'], '2026-10-21T11:30:30.000Z')) },
      { op: 'apply', incoming: j(cfg('g2', ['lists'], '2026-10-21')) },
      { op: 'apply', incoming: j(cfg('g2', ['moments'], '2026-10-21T11:40:00Z')) },
      { op: 'apply', incoming: j(cfg('g2', ['food'], '2026-10-21T11:00:00.000z')) },
      { op: 'config', id: 'g2' },
      // Garbled records.
      { op: 'apply', incoming: 'null' },
      { op: 'apply', incoming: '"text"' },
      { op: 'apply', incoming: '[]' },
      { op: 'apply', incoming: j({ groupId: 5, enabled: [], updatedAt: iso(T0) }) },
      { op: 'apply', incoming: j({ enabled: ['events'], updatedAt: iso(T0) }) },
      { op: 'apply', incoming: j(cfg('', ['events'], iso(T0 - 20 * MIN))) },
      { op: 'apply', incoming: j(cfg('x'.repeat(129), ['events'], iso(T0 - 20 * MIN))) },
      { op: 'apply', incoming: j({ ...cfg('g4', ['events'], iso(T0 - 20 * MIN)), extra: 1, enabled: null }) },
      { op: 'apply', incoming: j(cfg('g5', { 0: 'events', length: 1 }, iso(T0 - 20 * MIN))) },
      { op: 'apply', incoming: j(cfg('g6', ['events'], iso(T0 - 20 * MIN), 'S'.repeat(300))) },
      // Ids named like Object.prototype's members.
      { op: 'apply', incoming: j(cfg('constructor', ['events'], iso(T0 - 20 * MIN))) },
      { op: 'apply', incoming: j(cfg('toString', ['events'], iso(T0 - 20 * MIN))) },
      { op: 'apply', incoming: j(cfg('__proto__', ['events'], iso(T0 - 20 * MIN))) },
      { op: 'config', id: 'constructor' },
      { op: 'enabled', id: 'constructor' },
      { op: 'enabled', id: '__proto__' },
      { op: 'enabled', id: 'hasOwnProperty' },
    ],
  },
  {
    name: 'switch-gate',
    steps: [
      ...SETUP,
      { op: 'may', id: 'g1', sender: 'a1' },
      { op: 'may', id: 'g1', sender: 'b1' },
      { op: 'may', id: 'g1', sender: 'me1' },
      { op: 'may', id: 'g1', sender: '' },
      { op: 'may', id: '', sender: 'a1' },
      { op: 'may', id: 'g2', sender: 'me1' },
      { op: 'may', id: 'g2', sender: 'me2' },
      { op: 'may', id: 'g2', sender: 'b1' },
      { op: 'may', id: 'g3', sender: 'a1' },
      { op: 'may', id: 'g9', sender: 'a1' },
      { op: 'may', id: 'constructor', sender: 'a1' },
      { op: 'wire', id: 'g1', wire: j({ enabled: ['events', 7, 'polls'], updatedAt: iso(T0 - 10 * MIN) }), sender: 'a1' },
      { op: 'config', id: 'g1' },
      { op: 'wire', id: 'g1', wire: j({ enabled: ['tasks'], updatedAt: iso(T0 - 5 * MIN) }), sender: 'b1' },
      { op: 'wire', id: 'g1', wire: j({ enabled: ['tasks'], updatedAt: iso(T0 - 5 * MIN) }), sender: null },
      { op: 'wire', id: 'g1', wire: j({ enabled: ['tasks'], updatedAt: iso(T0 - 11 * MIN) }), sender: 'a1' },
      { op: 'wire', id: 'g1', wire: j({ enabled: 'tasks', updatedAt: iso(T0 - 4 * MIN) }), sender: 'a1' },
      { op: 'wire', id: 'g1', wire: j({ enabled: ['tasks'], updatedAt: 5 }), sender: 'a1' },
      { op: 'wire', id: 'g1', wire: j({ enabled: ['tasks'], updatedAt: 'z' }), sender: 'a1' },
      { op: 'wire', id: 'g1', wire: 'null', sender: 'a1' },
      { op: 'wire', id: 'g1', wire: '"x"', sender: 'a1' },
      { op: 'wire', id: 'g1', wire: '[]', sender: 'a1' },
      { op: 'wire', id: 'g1', wire: j({ enabled: ['tasks'], updatedAt: iso(T0 - 3 * MIN), setBy: 'b1', groupId: 'g2' }), sender: 'a1' },
      { op: 'config', id: 'g1' },
      { op: 'config', id: 'g2' },
      { op: 'wire', id: 'g2', wire: j({ enabled: ['bring'], updatedAt: iso(T0 - 3 * MIN) }), sender: 'me2' },
      { op: 'wire', id: 'g3', wire: j({ enabled: ['bring'], updatedAt: iso(T0 - 3 * MIN) }), sender: 'a1' },
      { op: 'config', id: 'g2' },
      // A member list the code throws on.
      { op: 'raw', key: 'aregoland_group_members', value: j({ g1: 5, g2: [null, { deviceId: 'me1', role: 'owner' }] }) },
      { op: 'may', id: 'g1', sender: 'a1' },
      { op: 'may', id: 'g2', sender: 'me1' },
      { op: 'raw', key: 'aregoland_group_members', value: 'kaputt' },
      { op: 'may', id: 'g1', sender: 'a1' },
    ],
  },
  {
    name: 'switch-personal',
    steps: [
      { op: 'hidden', id: 'g1' },
      { op: 'hide', id: 'g1', area: 'events', hidden: true },
      { op: 'hide', id: 'g1', area: 'events', hidden: true },
      { op: 'hide', id: 'g1', area: 'polls', hidden: true },
      { op: 'hide', id: 'g1', area: 'tasks', hidden: true },
      { op: 'hidden', id: 'g1' },
      { op: 'hide', id: 'g1', area: 'polls', hidden: false },
      { op: 'hide', id: 'g1', area: 'nope', hidden: true },
      { op: 'hide', id: 'g1', area: 'events', hidden: false },
      { op: 'hide', id: 'g1', area: 'tasks', hidden: false },
      { op: 'hidden', id: 'g1' },
      { op: 'order', id: 'g1' },
      { op: 'isDefault', id: 'g1' },
      { op: 'setOrder', id: 'g1', order: ['polls', 'events', 'polls', 'x'] },
      { op: 'order', id: 'g1' },
      { op: 'isDefault', id: 'g1' },
      { op: 'setOrder', id: 'g1', order: ['events'] },
      { op: 'isDefault', id: 'g1' },
      { op: 'setOrder', id: 'g1', order: ['events'] },
      { op: 'setOrder', id: '', order: ['polls'] },
      { op: 'setOrder', id: 'g2', order: ['timetable'] },
      { op: 'resetOrder', id: 'g2' },
      { op: 'resetOrder', id: 'g2' },
      { op: 'setOrder', id: 'g2', order: ['bring', 'food'] },
      { op: 'setAll', id: 'g2', areas: ['events', 'polls'], setBy: 'me1' },
      { op: 'hide', id: 'g2', area: 'polls', hidden: true },
      { op: 'visible', id: 'g2', activity: j({}) },
      { op: 'visible', id: 'g2', activity: j({ food: true, bring: 1, tasks: true, polls: true }) },
      { op: 'visible', id: 'g9', activity: j({ moments: true, costs: false }) },
      // Stored texts.
      ...[null, '', 'kaputt', 'null', '[]', '5', '{"g1":"events"}', '{"g1":["events",5,"events","zz","tasks"]}', '{"g1":{"0":"events","length":1}}'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_group_area_hidden', value },
        { op: 'raw', key: 'aregoland_group_area_order', value },
        { op: 'raw', key: 'aregoland_group_area_config', value: value?.startsWith('{"g1":') ? `{"g1":{"enabled":${value.slice(6, -1)}}}` : value },
        { op: 'hidden', id: 'g1' },
        { op: 'order', id: 'g1' },
        { op: 'enabled', id: 'g1' },
        { op: 'visible', id: 'g1', activity: j({ costs: true }) },
        { op: 'hide', id: 'g1', area: 'costs', hidden: true },
        { op: 'setOrder', id: 'g1', order: ['costs'] },
      ]),
      { op: 'raw', key: 'aregoland_group_area_hidden', value: null },
      { op: 'hide', id: 'constructor', area: 'events', hidden: true },
      { op: 'hidden', id: 'constructor' },
      { op: 'hide', id: '__proto__', area: 'events', hidden: true },
      { op: 'hidden', id: '__proto__' },
      { op: 'setOrder', id: 'toString', order: ['polls'] },
      { op: 'order', id: 'toString' },
      { op: 'resetOrder', id: 'valueOf' },
    ],
  },
  {
    name: 'switch-pending',
    steps: [
      { op: 'rooms' },
      { op: 'pending', room: R1 },
      { op: 'addPending', room: R1, config: j(cfg('g1', ['events'], iso(T0 - 5 * MIN), 'me1')) },
      { op: 'addPending', room: R1, config: j(cfg('g2', ['tasks'], iso(T0 - 4 * MIN), 'me1')) },
      { op: 'addPending', room: R1, config: j(cfg('g1', ['polls'], iso(T0 - 3 * MIN), 'me1')) },
      { op: 'addPending', room: R2, config: j(cfg('g1', ['polls'], iso(T0 - 3 * MIN), 'me1')) },
      { op: 'pending', room: R1 },
      { op: 'rooms' },
      { op: 'removePending', room: R1, id: 'g1', updatedAt: iso(T0 - 5 * MIN) },
      { op: 'removePending', room: R1, id: 'g1', updatedAt: iso(T0 - 3 * MIN) },
      { op: 'pending', room: R1 },
      { op: 'removePending', room: R2, id: 'g9', updatedAt: iso(T0) },
      { op: 'raw', key: `aregoland_group_areas_pending_${R1}`, value: j([null, 5, cfg('g3', [], iso(T0))]) },
      { op: 'pending', room: R1 },
      { op: 'addPending', room: R1, config: j(cfg('g4', [], iso(T0))) },
      { op: 'raw', key: `aregoland_group_areas_pending_${R1}`, value: '{"a":1}' },
      { op: 'pending', room: R1 },
      { op: 'addPending', room: R1, config: j(cfg('g4', [], iso(T0))) },
      { op: 'removePending', room: R1, id: 'g4', updatedAt: iso(T0) },
      { op: 'pending', room: R1 },
    ],
  },
  {
    name: 'switch-remove-and-move',
    steps: [
      { op: 'setAll', id: 'g1', areas: ['events', 'polls'], setBy: 'me1' },
      { op: 'setAll', id: 'g2', areas: ['tasks'], setBy: 'me1' },
      { op: 'hide', id: 'g1', area: 'polls', hidden: true },
      { op: 'setOrder', id: 'g1', order: ['polls'] },
      { op: 'addPending', room: R1, config: j(cfg('g1', ['events'], iso(T0), 'me1')) },
      { op: 'addPending', room: R1, config: j(cfg('g2', ['tasks'], iso(T0), 'me1')) },
      { op: 'addPending', room: R2, config: j(cfg('g1', ['events'], iso(T0), 'me1')) },
      { op: 'move', from: 'g1', to: 'g7' },
      { op: 'config', id: 'g7' },
      { op: 'hidden', id: 'g7' },
      { op: 'order', id: 'g7' },
      { op: 'pending', room: R1 },
      { op: 'move', from: 'g1', to: 'g8' },
      { op: 'move', from: 'g7', to: 'g7' },
      { op: 'move', from: '', to: 'g8' },
      { op: 'move', from: 'g9', to: 'g8' },
      { op: 'remove', id: 'g1' },
      { op: 'remove', id: 'g7' },
      { op: 'remove', id: 'g7' },
      { op: 'remove', id: '' },
      { op: 'pending', room: R1 },
      { op: 'pending', room: R2 },
      { op: 'hide', id: 'g2', area: 'events', hidden: true },
      { op: 'remove', id: 'g2' },
      { op: 'remove', id: 'constructor' },
      { op: 'move', from: 'constructor', to: 'g8' },
      { op: 'config', id: 'g8' },
      // A stored config that is no object.
      { op: 'raw', key: 'aregoland_group_area_config', value: j({ g1: 5, g2: 'ab', g3: null }) },
      { op: 'move', from: 'g1', to: 'h1' },
      { op: 'move', from: 'g2', to: 'h2' },
      { op: 'move', from: 'g3', to: 'h3' },
      { op: 'raw', key: 'aregoland_group_area_config', value: j({ g1: { groupId: 'g1', enabled: ['events'], updatedAt: iso(T0), setBy: 'a1', extra: [1] } }) },
      { op: 'move', from: 'g1', to: 'h1' },
      { op: 'config', id: 'h1' },
    ],
  },
  {
    name: 'switch-full',
    steps: [
      ...SETUP,
      { op: 'setAll', id: 'g1', areas: ['events'], setBy: 'me1' },
      { op: 'full', on: true },
      { op: 'set', id: 'g1', area: 'polls', on: true, setBy: 'me1' },
      { op: 'enabled', id: 'g1' },
      { op: 'setAll', id: 'g2', areas: ['events'], setBy: 'me1' },
      { op: 'apply', incoming: j(cfg('g1', ['tasks'], iso(T0 + MIN))) },
      { op: 'hide', id: 'g1', area: 'tasks', hidden: true },
      { op: 'hidden', id: 'g1' },
      { op: 'setOrder', id: 'g1', order: ['tasks'] },
      { op: 'addPending', room: R1, config: j(cfg('g1', ['tasks'], iso(T0), 'me1')) },
      { op: 'pending', room: R1 },
      { op: 'move', from: 'g1', to: 'g7' },
      { op: 'remove', id: 'g1' },
      { op: 'big', bytes: 600 * 1024 },
      { op: 'set', id: 'g2', area: 'polls', on: true, setBy: 'me1' },
      { op: 'remove', id: 'g1' },
      { op: 'full', on: false },
      { op: 'set', id: 'g1', area: 'bring', on: true, setBy: 'me1' },
      { op: 'config', id: 'g1' },
    ],
  },
];

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

export async function build() {
  const env = installEnv('circle-switches-vectors');
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const areas = await import('../../../src/app/lib/group-areas');
    const gate = await import('../../../src/app/lib/group-area-gate');
    const store = await import('../../../src/app/lib/local-store');
    const sync = await import('../../../src/app/lib/sync-engine');
    const deviceSync = (await import('../../../src/app/lib/device-sync')).getDeviceSync();
    areas.initGroupAreasSync();
    // The device sync's broadcasts of this pot, per step.
    const sent: string[] = [];
    (deviceSync as unknown as { broadcast: (e: { pot?: string; op?: string; id?: string }) => Promise<void> }).broadcast = async (e) => {
      if (e.pot === 'group_areas') sent.push(`${e.op}:${e.id}`);
    };

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const rec = (v: string | null) => (v !== null && v.length > 10_000 ? { length: v.length, sha256: sha256hex(utf8(v)) } : v);
    const committed = () => Object.fromEntries(KEYS.map((k) => [k, rec(localStorage.getItem(k))]));
    const shelved = () => Object.fromEntries(KEYS.filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    const text = (v: unknown) => (v === undefined ? null : rec(JSON.stringify(v)));

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      const out = [];
      let i = 0;
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? T0 + i * MIN;
        i += 1;
        events.length = 0;
        sent.length = 0;
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            // A refused write of this size lies on no shelf: the shelf is full.
            case 'big': store.writeLocal('aregoland_group_area_order', 'x'.repeat(step.bytes as number)); ret = undefined; break;
            case 'identity':
              localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: step.deviceId, displayName: 'Ich' }));
              localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(step.linked));
              ret = undefined;
              break;
            case 'config': ret = areas.loadGroupAreaConfig(step.id as string); break;
            case 'enabled': ret = areas.enabledGroupAreas(step.id as string); break;
            case 'isEnabled': ret = areas.isGroupAreaEnabled(step.id as string, step.area as never); break;
            case 'set': ret = areas.setGroupAreaEnabled(step.id as string, step.area as never, step.on as boolean, step.setBy as string); break;
            case 'setAll': ret = areas.setGroupAreasEnabled(step.id as string, step.areas as never[], step.setBy as string); break;
            case 'apply':
              ret = step.sender === undefined
                ? areas.applyIncomingGroupAreaConfig(JSON.parse(step.incoming as string))
                : areas.applyIncomingGroupAreaConfig(JSON.parse(step.incoming as string), step.sender as string);
              break;
            case 'may': ret = gate.mayChangeGroupAreas(step.id as string, step.sender as string); break;
            case 'wire': ret = gate.applyGroupAreasFromWire(step.id as string, JSON.parse(step.wire as string), (step.sender as string | null) ?? undefined); break;
            case 'hidden': ret = areas.hiddenGroupAreas(step.id as string); break;
            case 'hide': ret = areas.setGroupAreaHidden(step.id as string, step.area as never, step.hidden as boolean); break;
            case 'order': ret = areas.groupAreaOrder(step.id as string); break;
            case 'isDefault': ret = areas.isDefaultGroupAreaOrder(step.id as string); break;
            case 'setOrder': ret = areas.setGroupAreaOrder(step.id as string, step.order as never[]); break;
            case 'resetOrder': ret = areas.resetGroupAreaOrder(step.id as string); break;
            case 'visible': ret = areas.visibleGroupAreas(step.id as string, JSON.parse(step.activity as string)); break;
            case 'remove': ret = areas.removeGroupAreaState(step.id as string); break;
            case 'move': ret = areas.moveGroupAreaState(step.from as string, step.to as string); break;
            case 'addPending': ret = areas.addGroupAreasPending(step.room as string, JSON.parse(step.config as string)); break;
            case 'removePending': ret = areas.removeGroupAreasPending(step.room as string, step.id as string, step.updatedAt as string); break;
            case 'pending': ret = areas.loadGroupAreasPending(step.room as string); break;
            case 'rooms': ret = areas.listGroupAreasPendingRooms().sort(); break;
            default: throw new Error(`circle-switches vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-switches vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        const state = sync.snapshotPots().get('group_areas');
        const mine = events.filter((t) => t === areas.GROUP_AREAS_EVENT);
        out.push({
          ...step, now: clock, ret, events: mine, sync: [...sent],
          after: { store: committed(), shelf: shelved(), pot: state ? [...state.keys()].sort() : [] },
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'Kreis area switches: aregoland_group_area_config / _hidden / _order, the owner gate, the pending outbox per line (card 11 11.17, 757/2950c/3329at/3382ap)',
      scenarios,
    };
  } finally {
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-switches: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown; sync: string[] }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('circle-switches: no step makes the code throw');
  if (!steps.some((s) => s.op === 'apply' && s.ret === 'true')) problems.push('circle-switches: no received state was taken');
  if (!steps.some((s) => s.op === 'wire' && s.ret === 'false')) problems.push('circle-switches: no wire state was refused');
  if (!steps.some((s) => s.sync.some((x) => x.startsWith('remove:')))) problems.push('circle-switches: no removal reached the device sync');
  return problems;
}
