/**
 * Day sync vectors (N2, card 5 part 6, cover 4023; card 5 5.32, 5.38, 1079,
 * 370, 901c, 2944 e9, 2944c #21, 3300n, 3005): what card 5 decides when its
 * records travel between the person's own devices and when shared
 * appointments come back after a device loss, written by the web app's own
 * functions —
 *
 *   * `calendar-sync.ts` — the calendar pots (`cal_event`, `cal_block`,
 *     `cal_block_type`, `cal_birthday`, `cal_layer`, `cal_label`,
 *     `cal_invitation`): a received record merged into its store
 *     (last-writer-wins over `updatedAt`, a missing or unreadable stamp loses,
 *     a deletion note at least as young keeps it out, a newer one clears the
 *     note), a received removal, the layer's visibility and colour override
 *     (stamped, handed to the own devices), an invitation's new answer as the
 *     record that travels, the stamp itself;
 *   * `calendar-resync.ts` — the shared appointments given back (901c): what
 *     a resync packet holds for one contact (my appointments they are invited
 *     to, theirs I hold an invitation of — from today, at most 200 each, no
 *     blocked or withdrawn one), how it is cut (25 per packet), what an
 *     incoming one may change (only new ids, no deleted one revived, only
 *     invitations the contact organises), the order record's lifetime and
 *     its delivery;
 *   * `tasks-sync.ts` — the task pots (`task`, `task_list`): the task store
 *     read with an unreadable text put aside, a received task merged by its
 *     parts (2944 e9: per date, per member entry, per cancel mark), a list by
 *     last-writer-wins, the removals.
 *
 * Each scenario starts on an empty store with its `seed` (my identity, a
 * second own device); each step is the adapter's call — part `sync`, act or
 * question `k`, name `q`, the argument text `a` (`day-core.ts` marks; `tomb`
 * = the deletion note the adapter reads, `all` = the invitations the
 * adapter loads, `items`/`invites` = the entries the wire guard let through,
 * `tombs` = their deletion notes) — with the platform's answers the core may
 * ask for (`in`: `Date.parse` of the texts in sight, whether a device belongs
 * to a person's account), the web answer (`ret`), the change events (`ev`),
 * the hand-overs to the own devices in order (`sync`: op, pot, id and the
 * record), and the stored texts and deletion notes after (`same` when the
 * step changed neither).
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_sync.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = [
  'aregoland_calendar_events', 'aregoland_calendar_time_blocks', 'aregoland_calendar_block_types', 'aregoland_calendar_birthdays',
  'aregoland_calendar_layers', 'aregoland_calendar_labels', 'aregoland_calendar_invitations', 'aregoland_tasks', 'aregoland_task_lists',
  'aregoland_tasks_corrupt', 'aregoland_task_lists_corrupt', 'aregoland_calendar_resync_grant_room1', 'aregoland_calendar_resync_grant_room2',
] as const;

interface In { parses?: Array<[string, number | null]>; provens?: Array<[string, string, boolean]> }
interface Step { k: 'q' | 'a'; q: string; a: string; ret: string; in?: In; ev: string[]; sync: string[]; after: { store: Record<string, string | null>; tombs: unknown } | 'same' }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);

function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now(): number { return FIXED_NOW; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const ME = 'a2a2a2a2a2a2a2a2a2a2a2a2';
const ME2 = 'a3a3a3a3a3a3a3a3a3a3a3a3';
const PEER = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const OTHER = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const T0 = '2026-10-10T08:00:00.000Z';
const LATER = '2026-10-20T08:00:00.000Z';
const NOW = '2026-10-21T12:00:00.000Z';
const FUTURE = '2026-11-01T08:00:00.000Z';
const JWK = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' };

const EV = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `E ${id}`, date: '2026-10-25', startTime: '10:00', duration: '1h', reminder: 'none', color: 'blue', updatedAt: T0, ...over });
const INV = (eventId: string, over: Record<string, unknown> = {}) => ({ eventId, title: `I ${eventId}`, date: '2026-10-25', startTime: '09:00', duration: '1h', organizerDeviceId: PEER, organizerName: 'Paul', myStatus: 'pending', receivedAt: T0, updatedAt: T0, ...over });
const T = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `T ${id}`, status: 'open', createdAt: T0, updatedAt: T0, ...over });
const M = (deviceId: string, over: Record<string, unknown> = {}) => ({ deviceId, name: `N ${deviceId.slice(0, 2)}`, status: 'open', updatedAt: T0, ...over });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-sync-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  const sync: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => { events.push(e.type); return true; },
    configurable: true, writable: true,
  });
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  const quiet = [console.error, console.warn, console.info, console.log] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  console.log = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const CS = await import('../../../src/app/lib/calendar-sync');
    const CR = await import('../../../src/app/lib/calendar-resync');
    const TSY = await import('../../../src/app/lib/tasks-sync');
    const CI = await import('../../../src/app/lib/calendar-invitations');
    const WG = await import('../../../src/app/lib/day-wire-guard');
    const TB = await import('../../../src/app/lib/device-sync-tombstones');
    // The restore window: a single constant before 4457ai, `RESTORE_LIMITS.ttlMs` (the core's) since.
    const HR = await import('../../../src/app/lib/history-restore') as unknown as { RESTORE_LIMITS?: { ttlMs: number }; RESTORE_TTL_MS?: number };
    const RESTORE_TTL_MS = (HR.RESTORE_LIMITS?.ttlMs ?? HR.RESTORE_TTL_MS) as number;
    const { isSenderAccountProven } = await import('../../../src/app/lib/task-invitations');
    CS.initCalendarSync();
    TSY.initTasksSync();
    const ds = (await import('../../../src/app/lib/device-sync')).getDeviceSync() as unknown as { broadcast: (e: { op: string; pot: string; id: string; item?: unknown }) => Promise<void> };
    ds.broadcast = async (e) => { sync.push(e.op === 'upsert' ? `upsert ${e.pot} ${e.id} ${j(e.item)}` : `${e.op} ${e.pot} ${e.id}`); };

    const tombsNow = () => { try { return JSON.parse(localStorage.getItem('aregoland_sync_tombstones') ?? '{}'); } catch { return null; } };
    const after = () => ({ store: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])), tombs: tombsNow() });
    const own = () => events.filter((e) => !e.startsWith('aregoland-local-'));

    /** `Date.parse(String(v))` of every value in sight (the store's and the call's). */
    const parsesOf = (keys: readonly string[], extra: unknown[]): Array<[string, number | null]> => {
      const texts = new Set<string>();
      const walk = (v: unknown) => {
        if (v && typeof v === 'object') { texts.add(String(v)); for (const x of Object.values(v)) walk(x); return; }
        texts.add(String(v));
      };
      for (const k of keys) { try { walk(JSON.parse(store.readLocal(k) ?? '[]')); } catch { /* none */ } }
      for (const x of extra) walk(x);
      return [...texts].sort().map((t) => { const ms = Date.parse(t); return [t, Number.isNaN(ms) ? null : ms]; });
    };
    /** Whether each device in sight belongs to the account of each of `of`. */
    const provensOf = (of: string[], extra: unknown[]): Array<[string, string, boolean]> => {
      const ids = new Set<string>();
      const walk = (v: unknown) => {
        if (typeof v === 'string') { ids.add(v); return; }
        if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
      };
      try { walk(JSON.parse(localStorage.getItem('aregoland_calendar_events') ?? '[]')); } catch { /* none */ }
      for (const x of extra) walk(x);
      const out: Array<[string, string, boolean]> = [];
      for (const o of of) for (const id of [...ids].sort()) if (id && o && id !== o) out.push([id, o, isSenderAccountProven(id, o)]);
      return out;
    };

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, seed: Record<string, unknown> = {}) => {
      localStorage.clear();
      store.resetLocalWriteState();
      localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Anna', publicKeyJwk: JWK, privateKeyJwk: { ...JWK, d: 'jpsQnnGQmL-YBIffH1136cspYG6-0iY7X1fCE9-E9LI' }, keyType: 'jwk', createdAt: T0 }));
      localStorage.setItem('aregoland_device_sync_known_devices', j([ME2]));
      const s: Record<string, string> = {};
      for (const [k, v] of Object.entries(seed)) { s[k] = typeof v === 'string' ? v : j(v); localStorage.setItem(k, s[k]); }
      cur = { name, seed: s, steps: [] };
      scenarios.push(cur);
    };
    const step = (k: 'q' | 'a', q: string, args: Record<string, unknown>, call: () => unknown, inn?: In) => {
      events.length = 0; sync.length = 0;
      const before = j(after());
      let ret: string;
      try { ret = dayText({ v: call() }); } catch (e) { if (!(e instanceof TypeError)) throw e; ret = j({ throws: 'TypeError' }); }
      cur.steps.push({ k, q, a: dayText(args), ret, ...(inn ? { in: inn } : {}), ev: own(), sync: [...sync], after: j(after()) === before ? 'same' : after() });
    };

    // ── the stamp ───────────────────────────────────────────────────────────
    scenario('stamp');
    for (const obj of [{}, { id: 'x' }, { id: 'x', updatedAt: T0, title: 't' }, { updatedAt: undefined, a: 1 }]) {
      step('q', 'stamp', { obj }, () => CS.stampUpdatedAt(obj as never));
    }

    // ── the calendar pots: a received record ────────────────────────────────
    const POTS: Array<{ pot: string; key: string; idKey: string; save: (r: never) => boolean; remove: (id: string) => boolean; mk: (id: string, o?: Record<string, unknown>) => Record<string, unknown> }> = [
      { pot: 'cal_event', key: 'aregoland_calendar_events', idKey: 'id', save: CS.internalSaveEvent, remove: (id) => CS.internalRemoveEvent(id, Date.parse(NOW)), mk: EV },
      { pot: 'cal_block', key: 'aregoland_calendar_time_blocks', idKey: 'id', save: CS.internalSaveTimeBlock, remove: (id) => CS.internalRemoveTimeBlock(id, Date.parse(NOW)), mk: (id, o) => ({ id, label: `B ${id}`, type: 'work', days: [1, 2], startTime: '08:00', endTime: '12:00', updatedAt: T0, ...o }) },
      { pot: 'cal_block_type', key: 'aregoland_calendar_block_types', idKey: 'id', save: CS.internalSaveBlockType, remove: () => false, mk: (id, o) => ({ id, label: `BT ${id}`, color: 'red', updatedAt: T0, ...o }) },
      { pot: 'cal_birthday', key: 'aregoland_calendar_birthdays', idKey: 'id', save: CS.internalSaveBirthday, remove: (id) => CS.internalRemoveBirthday(id, Date.parse(NOW)), mk: (id, o) => ({ id, name: `G ${id}`, date: '1990-02-29', updatedAt: T0, ...o }) },
      { pot: 'cal_layer', key: 'aregoland_calendar_layers', idKey: 'spaceId', save: CS.internalSaveLayer, remove: (id) => CS.internalRemoveLayer(id, Date.parse(NOW)), mk: (id, o) => ({ spaceId: id, spaceName: `H ${id}`, visible: true, updatedAt: T0, ...o }) },
      { pot: 'cal_label', key: 'aregoland_calendar_labels', idKey: 'id', save: CS.internalSaveLabel, remove: (id) => CS.internalRemoveLabel(id, Date.parse(NOW)), mk: (id, o) => ({ id, name: `L ${id}`, color: 'green', updatedAt: T0, ...o }) },
    ];
    const TOMBS = (pot: string) => ({ [pot]: { gone: Date.parse(LATER), tie: Date.parse(T0), old: Date.parse('2026-10-01T00:00:00.000Z') } });
    for (const P of POTS) {
      const seedList = [P.mk('a'), P.mk('b', { updatedAt: LATER }), P.mk('c', { updatedAt: undefined }), P.mk('d', { updatedAt: 'kaputt' })];
      scenario(`${P.pot} save`, { [P.key]: seedList, aregoland_sync_tombstones: TOMBS(P.pot) });
      const save = (rec: Record<string, unknown>) => {
        const id = rec[P.idKey];
        // The adapter hands every pot's note in; the core's pot table drops it for block types (4460dg).
        const tomb = TB.tombstonedAt(P.pot, id as string);
        step('a', 'save', { pot: P.pot, rec, tomb }, () => P.save(rec as never), { parses: parsesOf([P.key], [rec]) });
      };
      save(P.mk('a', { updatedAt: LATER, title: 'neu' }));
      save(P.mk('a', { updatedAt: LATER, title: 'gleich alt' }));
      save(P.mk('b', { updatedAt: T0, title: 'älter' }));
      save(P.mk('c', { title: 'ohne Stempel' }));
      save(P.mk('c', { updatedAt: T0, title: 'jetzt mit' }));
      save(P.mk('d', { updatedAt: '2026-10-01', title: 'nur Tag' }));
      save(P.mk('e', { updatedAt: undefined }));
      save(P.mk('f', { updatedAt: 'Tue, 20 Oct 2026 10:00:00 GMT', note: undefined, extra: [1, { x: null }] }));
      save(P.mk('gone', { updatedAt: T0 }));
      save(P.mk('gone', { updatedAt: LATER }));
      save(P.mk('gone', { updatedAt: FUTURE }));
      save(P.mk('tie', { updatedAt: T0 }));
      save(P.mk('old', { updatedAt: T0 }));
      save(P.mk('__proto__', { updatedAt: T0 }));
      save(P.mk('n', { updatedAt: 12345 }));
      save({ ...P.mk('x'), [P.idKey]: 7 });
      if (P.pot !== 'cal_block_type') {
        for (const id of ['a', 'zz', 'a', '__proto__']) {
          step('a', 'remove', { pot: P.pot, id }, () => P.remove(id));
        }
      }
      for (const [name, raw] of [['broken', '{'], ['object', '{"a":1}'], ['null', 'null'], ['null element', '[null]'], ['text', '"x"'], ['numbers', '[{"id":"q","spaceId":"q","updatedAt":"2026-10-10T08:00:00.000Z","n":1.50,"m":1e21}]']] as Array<[string, string]>) {
        scenario(`${P.pot} store ${name}`, { [P.key]: raw });
        save(P.mk('q', { updatedAt: LATER }));
        if (P.pot !== 'cal_block_type') step('a', 'remove', { pot: P.pot, id: 'q' }, () => P.remove('q'));
      }
    }

    // ── the invitations pot ─────────────────────────────────────────────────
    const invSeed = [INV('i1'), INV('i2', { updatedAt: LATER, myStatus: 'accepted' }), INV('i3', { updatedAt: undefined }), { eventId: 'broken' }];
    scenario('cal_invitation save', { aregoland_calendar_invitations: invSeed, aregoland_sync_tombstones: TOMBS('cal_invitation') });
    const invSave = (rec: Record<string, unknown>) => {
      const all = CI.loadInvitations();
      const tomb = TB.tombstonedAt('cal_invitation', rec.eventId as string);
      step('a', 'save', { pot: 'cal_invitation', rec, tomb, all }, () => CS.internalSaveInvitation(rec as never), { parses: parsesOf(['aregoland_calendar_invitations'], [rec]) });
    };
    invSave(INV('i1', { updatedAt: LATER, myStatus: 'declined' }));
    invSave(INV('i2', { updatedAt: T0 }));
    invSave(INV('i3', { updatedAt: T0 }));
    invSave(INV('i4', { updatedAt: undefined }));
    invSave(INV('gone', { updatedAt: T0 }));
    invSave(INV('gone', { updatedAt: FUTURE }));
    invSave(INV('broken', { updatedAt: FUTURE }));
    for (const id of ['i1', 'nope', 'broken']) {
      step('a', 'remove', { pot: 'cal_invitation', id, all: CI.loadInvitations() }, () => CS.internalRemoveInvitation(id, Date.parse(NOW)));
    }
    scenario('cal_invitation status', { aregoland_calendar_invitations: [INV('i1'), INV('i2', { myStatus: 'accepted', note: 'n' })] });
    for (const [eventId, status] of [['i1', 'accepted'], ['i2', 'declined'], ['nope', 'maybe']]) {
      step('q', 'invStatus', { all: CI.loadInvitations(), eventId, status, updatedAt: LATER }, () => { CS.broadcastInvitationStatus(eventId, status as never, LATER); return undefined; });
    }

    // ── the layers: visibility and colour ───────────────────────────────────
    const layers = [{ spaceId: 's1', spaceName: 'Haus', visible: true, updatedAt: T0 }, { spaceId: 's2', visible: false, colorOverride: 'red' }, { spaceId: 's3' }];
    scenario('layers', { aregoland_calendar_layers: layers });
    for (const id of ['s1', 's1', 's2', 's3', 'nope']) step('a', 'layerVisible', { spaceId: id }, () => CS.toggleLayerVisibility(id));
    for (const [id, c] of [['s1', 'blue'], ['s2', undefined], ['s3', undefined], ['s3', null], ['nope', 'x']] as Array<[string, string | undefined]>) {
      step('a', 'layerColor', { spaceId: id, override: c }, () => CS.setLayerColorOverride(id, c));
    }
    for (const [name, raw] of [['broken', '{'], ['null element', '[null,{"spaceId":"s1"}]'], ['object', '{}']] as Array<[string, string]>) {
      scenario(`layers ${name}`, { aregoland_calendar_layers: raw });
      step('a', 'layerVisible', { spaceId: 's1' }, () => CS.toggleLayerVisibility('s1'));
      step('a', 'layerColor', { spaceId: 's1', override: 'x' }, () => CS.setLayerColorOverride('s1', 'x'));
    }

    // ── the resync: what goes out ───────────────────────────────────────────
    const myName = 'Anna';
    const today = '2026-10-21';
    const resyncEvents = [
      EV('r1', { organizerDeviceId: ME, invitees: [{ deviceId: PEER, displayName: 'Paul', status: 'accepted' }, { deviceId: OTHER, displayName: 'O', status: 'pending' }] }),
      EV('r2', { invitees: [{ deviceId: PEER, displayName: 'Paul', status: 'pending' }], rrule: 'FREQ=WEEKLY', exdates: ['2026-11-01'], endDate: '2026-10-26', skipDays: ['2026-10-26'], spanMode: 'daily' }),
      EV('r3', { date: '2026-10-20', invitees: [{ deviceId: PEER, displayName: 'Paul', status: 'pending' }] }),
      EV('r4', { organizerDeviceId: PEER, invitees: [{ deviceId: ME, displayName: 'Anna', status: 'pending' }] }),
      EV('r5', { organizerDeviceId: ME2, invitees: [{ deviceId: PEER, displayName: 'Paul', status: 'pending' }] }),
      EV('r6', { invitees: [{ deviceId: OTHER, displayName: 'O', status: 'pending' }] }),
      EV('r7', { date: '2026-10-21', invitees: [{ deviceId: PEER, displayName: 'Paul', status: 'declined' }], privacyShield: true, privacyWhitelist: [] }),
      EV('r8', { date: undefined, invitees: [{ deviceId: PEER }] }),
      EV('', { invitees: [{ deviceId: PEER }] }),
      EV('r9', { invitees: undefined }),
      EV('r10', { reminder: '15min', customReminderMinutes: 5, invitees: [{ deviceId: PEER, displayName: 'Paul', status: 'maybe' }] }),
    ];
    const resyncInvs = [
      INV('o1', { organizerDeviceId: PEER, myStatus: 'accepted', note: 'n', address: 'a', rrule: 'FREQ=DAILY', exdates: ['2026-10-30'], skipDays: [], endDate: '2026-10-27', spanMode: 'continuous', duration: 'custom', customDurationMinutes: 90 }),
      INV('o2', { organizerDeviceId: PEER, date: '2026-10-20' }),
      INV('o3', { organizerDeviceId: OTHER }),
      INV('o4', { organizerDeviceId: PEER, blocked: true }),
      INV('o5', { organizerDeviceId: PEER, revoked: true }),
      INV('o6', { organizerDeviceId: PEER, note: '', exdates: [] }),
    ];
    const build = (name: string, evs: unknown, invs: unknown, peerId: string, myDeviceId = ME) => {
      scenario(`resync build ${name}`, { aregoland_calendar_events: evs, aregoland_calendar_invitations: invs });
      const invitations = CI.loadInvitations();
      step('q', 'resyncBuild', { peerId, myDeviceId, invitations, today },
        () => CR.buildCalendarResync({ peerId, myDeviceId, myName: myName as never }),
        { provens: provensOf([myDeviceId, peerId], [invitations]) });
    };
    build('peer', resyncEvents, resyncInvs, PEER);
    build('other', resyncEvents, resyncInvs, OTHER);
    build('my second device asks', resyncEvents, resyncInvs, ME2);
    build('no peer', resyncEvents, resyncInvs, '');
    build('no me', resyncEvents, resyncInvs, PEER, '');
    build('broken invitees', [EV('x1', { invitees: 'x' })], [], PEER);
    build('null invitee', [EV('x1', { invitees: [null] })], [], PEER);
    build('unreadable events', [null, EV('x1', { invitees: [{ deviceId: PEER }] })], [], PEER);
    build('array event', [[1], EV('x1', { invitees: [{ deviceId: PEER }] })], [], PEER);
    const many = Array.from({ length: 205 }, (_, i) => EV(`m${String(i).padStart(3, '0')}`, { invitees: [{ deviceId: PEER, displayName: 'P', status: 'pending' }] }));
    const manyInv = Array.from({ length: 205 }, (_, i) => INV(`n${String(i).padStart(3, '0')}`));
    build('capped', many, manyInv, PEER);

    scenario('resync chunk');
    const msg = (i: number) => ({ _t: 'calendar_invite', eventId: `c${i}` });
    const ownE = (i: number) => ({ eventId: `d${i}`, title: '', date: today, startTime: '10:00', duration: '1h', myStatus: 'pending' });
    for (const [ni, no] of [[0, 0], [1, 0], [25, 0], [26, 3], [0, 51], [60, 60]]) {
      const packet = { invites: Array.from({ length: ni }, (_, i) => msg(i)), own: Array.from({ length: no }, (_, i) => ownE(i)) };
      step('q', 'resyncChunk', { packet }, () => CR.chunkCalendarResync(packet as never));
    }

    // ── the resync: what comes in ───────────────────────────────────────────
    const rawOwn = [
      { eventId: 'n1', title: 'Neu', date: '2026-10-25', startTime: '10:00', duration: '1h', myStatus: 'accepted', note: 'n', address: 'a' },
      { eventId: 'n2', title: 'Serie', date: '2026-10-25', startTime: '10:00', duration: 'custom', customDurationMinutes: 45, rrule: 'FREQ=WEEKLY', exdates: ['2026-11-01'], myStatus: 'weird' },
      { eventId: 'n3', title: 'Spanne', date: '2026-10-25', startTime: '10:00', duration: '1h', endDate: '2026-10-27', spanMode: 'daily', skipDays: ['2026-10-26'], myStatus: 'maybe' },
      { eventId: 'have', title: 'Schon da', date: '2026-10-25', startTime: '10:00', duration: '1h' },
      { eventId: 'dead', title: 'Gelöscht', date: '2026-10-25', startTime: '10:00', duration: '1h' },
      { eventId: 'deadinv', title: 'Als Einladung gelöscht', date: '2026-10-25', startTime: '10:00', duration: '1h' },
      { eventId: 'n1', title: 'Doppelt', date: '2026-10-25', startTime: '10:00', duration: '1h' },
      { eventId: 'bad', date: 'gestern', startTime: '10:00', duration: '1h' },
      null, 'text', { eventId: '__proto__', title: 'P', date: '2026-10-25', startTime: '10:00', duration: '1h', myStatus: 'declined' },
    ];
    const own2 = (name: string, events: unknown, seedEvents: unknown[] = [EV('have')]) => {
      scenario(`resync own ${name}`, { aregoland_calendar_events: seedEvents, aregoland_sync_tombstones: { cal_event: { dead: Date.parse(T0) }, cal_invitation: { deadinv: Date.parse(T0) } } });
      const list = Array.isArray(events) ? events.slice(0, 200) : [];
      const items = list.map((raw) => WG.parseResyncOwnEvent(raw));
      const tombs = items.map((it) => (it ? [TB.tombstonedAt('cal_event', it.eventId), TB.tombstonedAt('cal_invitation', it.eventId)] : null));
      step('a', 'resyncOwn', { items, tombs, peerId: PEER, peerName: 'Paul', myDeviceId: ME },
        () => CR.applyResyncOwnEvents({ events, peerId: PEER, peerName: 'Paul' as never, myDeviceId: ME }));
    };
    own2('mixed', rawOwn);
    own2('none', []);
    own2('not a list', { eventId: 'n1' });
    own2('only known', [rawOwn[3]]);
    own2('capped', Array.from({ length: 210 }, (_, i) => ({ eventId: `k${i}`, title: '', date: '2026-10-25', startTime: '10:00', duration: '1h' })), []);
    own2('old reminder lifted', [rawOwn[0]], [EV('have', { reminder: '15min' })]);

    const rawInv = [
      { _t: 'calendar_invite', eventId: 'v1', title: 'Sein Termin', date: '2026-10-25', startTime: '10:00', duration: '1h', organizerDeviceId: PEER, organizerName: 'Paul', note: 'n', address: 'a' },
      { _t: 'calendar_invite', eventId: 'v2', title: '', date: '2026-10-25', startTime: '10:00', duration: '1h', organizerDeviceId: PEER, organizerName: 'Paul', blocked: true },
      { _t: 'calendar_invite', eventId: 'v3', title: 'Fremd', date: '2026-10-25', startTime: '10:00', duration: '1h', organizerDeviceId: OTHER, organizerName: 'O' },
      { _t: 'calendar_invite', eventId: 'v4', title: 'Serie', date: '2026-10-25', startTime: '10:00', duration: 'custom', customDurationMinutes: 30, organizerDeviceId: PEER, rrule: 'FREQ=DAILY', exdates: ['2026-10-27'], endDate: '2026-10-26', spanMode: 'continuous', skipDays: ['2026-10-26'], splitFrom: 'x' },
      { _t: 'calendar_invite', eventId: 'have', title: 'Schon da', date: '2026-10-25', startTime: '10:00', duration: '1h', organizerDeviceId: PEER },
      { _t: 'calendar_invite', eventId: 'v1', title: 'Doppelt', date: '2026-10-25', startTime: '10:00', duration: '1h', organizerDeviceId: PEER },
      { _t: 'calendar_invite', eventId: 'v5', date: 'kaputt', startTime: '10:00', duration: '1h', organizerDeviceId: PEER },
      { _t: 'calendar_invite', eventId: 'v6', title: 'Zweitgerät', date: '2026-10-25', startTime: '10:00', duration: '1h', organizerDeviceId: ME2 },
      null,
    ];
    const invs2 = (name: string, invites: unknown, peerId: string) => {
      scenario(`resync invites ${name}`, { aregoland_calendar_invitations: [INV('have')] });
      const list = Array.isArray(invites) ? invites.slice(0, 200) : [];
      const parsed = list.map((raw) => WG.parseCalendarInvite(raw));
      const known = CI.loadInvitations().map((i) => i.eventId);
      step('q', 'resyncInvites', { invites: parsed, peerId, known },
        () => CR.applyResyncInvites({ invites, peerId }),
        { provens: provensOf([peerId], [parsed]) });
    };
    invs2('mixed', rawInv, PEER);
    invs2('my own device', rawInv, ME);
    invs2('no peer', rawInv, '');
    invs2('not a list', 'x', PEER);
    invs2('capped', Array.from({ length: 205 }, (_, i) => ({ eventId: `w${i}`, date: '2026-10-25', startTime: '10:00', duration: '1h', organizerDeviceId: PEER })), PEER);

    // ── the resync order ────────────────────────────────────────────────────
    // 4349c: the web's order lies in the travelling pot now; the core's order
    // ops stay for the one-time move of old orders. Driven here as the web's
    // functions drove them before (`calendar-resync.ts` up to 4349b).
    const { calendarSyncCall } = await import('../../../src/app/lib/calendar-sync');
    const ORDER = {
      noteCalendarResync: (roomId: string, requestId: string) => {
        if (!roomId || !requestId) return;
        calendarSyncCall<void>(true, 'orderNote', { roomId, requestId });
      },
      loadCalendarResync: (roomId: string) => calendarSyncCall<unknown>(true, 'orderLoad', { roomId, ttl: RESTORE_TTL_MS }),
      pruneCalendarResync: () => { calendarSyncCall<void>(true, 'orderPrune', { ttl: RESTORE_TTL_MS }); },
      clearCalendarResync: (roomId: string) => { calendarSyncCall<void>(true, 'orderClear', { roomId }); },
    };
    const ttl = RESTORE_TTL_MS;
    scenario('order', {
      aregoland_calendar_resync_grant_room2: { requestId: 'old', createdAt: FIXED_NOW - ttl - 1 },
    });
    step('a', 'orderNote', { roomId: 'room1', requestId: 'q1' }, () => ORDER.noteCalendarResync('room1', 'q1'));
    step('a', 'orderNote', { roomId: '', requestId: 'q1' }, () => ORDER.noteCalendarResync('', 'q1'));
    step('a', 'orderNote', { roomId: 'room1', requestId: '' }, () => ORDER.noteCalendarResync('room1', ''));
    step('a', 'orderLoad', { roomId: 'room1', ttl }, () => ORDER.loadCalendarResync('room1'));
    step('a', 'orderLoad', { roomId: 'room9', ttl }, () => ORDER.loadCalendarResync('room9'));
    step('a', 'orderPrune', { ttl }, () => ORDER.pruneCalendarResync());
    step('a', 'orderClear', { roomId: 'room1' }, () => ORDER.clearCalendarResync('room1'));
    step('a', 'orderLoad', { roomId: 'room1', ttl }, () => ORDER.loadCalendarResync('room1'));
    for (const [name, rec] of [
      ['edge', { requestId: 'e', createdAt: FIXED_NOW - ttl }], ['past edge', { requestId: 'e', createdAt: FIXED_NOW - ttl - 1 }],
      ['text stamp', { requestId: 'e', createdAt: String(FIXED_NOW) }], ['no stamp', { requestId: 'e' }], ['no id', { createdAt: FIXED_NOW }],
      ['number id', { requestId: 5, createdAt: FIXED_NOW }], ['extra', { requestId: 'e', createdAt: FIXED_NOW, more: [1] }],
      ['broken', '{'], ['null', 'null'], ['list', '[1]'], ['number', '5'],
    ] as Array<[string, unknown]>) {
      scenario(`order ${name}`, { aregoland_calendar_resync_grant_room1: rec });
      step('a', 'orderLoad', { roomId: 'room1', ttl }, () => ORDER.loadCalendarResync('room1'));
    }

    // ── the task pots ───────────────────────────────────────────────────────
    const tparses = (extra: unknown[]) => ({ parses: parsesOf(['aregoland_tasks', 'aregoland_task_lists'], extra) });
    for (const [name, raw] of [['none', null], ['list', j([T('a')])], ['broken', '{'], ['object', '{"a":1}'], ['empty', '']] as Array<[string, string | null]>) {
      scenario(`task store ${name}`, raw === null ? {} : { aregoland_tasks: raw, aregoland_task_lists: raw });
      for (const key of ['aregoland_tasks', 'aregoland_task_lists', 'aregoland_tasks', 'aregoland_calendar_events']) {
        step('q', 'taskStore', { key }, () => TSY.readTaskStore(key));
      }
    }
    scenario('task corrupt aside');
    step('a', 'keepCorrupt', { key: 'aregoland_tasks', raw: 'x' }, () => TSY.keepCorruptTaskStore('aregoland_tasks', 'x'));
    step('a', 'keepCorrupt', { key: 'aregoland_tasks', raw: 'x' }, () => TSY.keepCorruptTaskStore('aregoland_tasks', 'x'));
    step('a', 'keepCorrupt', { key: 'aregoland_task_lists', raw: 'y' }, () => TSY.keepCorruptTaskStore('aregoland_task_lists', 'y'));
    step('a', 'keepCorrupt', { key: 'aregoland_other', raw: 'y' }, () => TSY.keepCorruptTaskStore('aregoland_other', 'y'));

    // The merge of two replicas of one task.
    scenario('task merge');
    const D1 = '2026-10-19'; const D2 = '2026-10-20'; const D3 = '2026-10-21';
    const mergeCases: Array<[unknown, unknown]> = [
      [T('m', { title: 'alt' }), T('m', { title: 'neu', updatedAt: LATER })],
      [T('m', { title: 'neu', updatedAt: LATER }), T('m', { title: 'alt' })],
      [T('m', { recurrence: 'FREQ=DAILY', completedDates: { [D1]: 1 }, occStamps: { [D1]: T0 } }), T('m', { recurrence: 'FREQ=DAILY', updatedAt: LATER, completedDates: { [D2]: 2 }, snoozedDates: { [D1]: D3 }, occStamps: { [D2]: LATER, [D1]: '2026-10-09T00:00:00.000Z' } })],
      [T('m', { completedDates: [D1, D1, D2, 5] }), T('m', { updatedAt: LATER, title: 'x' })],
      [T('m', { completedDates: { [D1]: 1 }, snoozedDates: { [D2]: D3 }, updatedAt: LATER }), T('m', { title: 'ohne Marken' })],
      [T('m', { cancelledDates: { [D1]: T0 }, occStamps: { [D1]: LATER } }), T('m', { updatedAt: LATER, cancelledDates: { [D1]: 5, [D2]: LATER } })],
      [T('m', { invitedMembers: [M(PEER), M(OTHER, { updatedAt: FUTURE }), M(ME2)] }), T('m', { updatedAt: LATER, invitedMembers: [M(PEER, { status: 'done', updatedAt: LATER })] })],
      [T('m', { updatedAt: LATER, invitedMembers: [M(PEER, { pendingApprovals: { [D1]: { reportedAt: T0 }, [D2]: { reportedAt: FUTURE } }, approvedDates: { [D3]: LATER } })] }), T('m', { invitedMembers: [M(PEER, { updatedAt: '2026-10-21T00:00:00.000Z', pendingApprovals: { [D1]: { reportedAt: LATER }, [D3]: { reportedAt: T0 } }, approvedDates: { [D1]: FUTURE }, occurrences: { [D1]: { status: 'done', updatedAt: LATER }, [D2]: null } })] })],
      [T('m', { invitedMembers: [] }), T('m', { updatedAt: LATER })],
      [T('m', { updatedAt: LATER, invitedMembers: [] }), T('m', { invitedMembers: [M(PEER, { updatedAt: FUTURE })] })],
      [T('m', { cancelMarks: { '*': { at: T0, by: PEER } }, cancelledAt: T0 }), T('m', { updatedAt: LATER, cancelMarks: { '*': { at: LATER, by: PEER, lifted: true } } })],
      [T('m', { cancelMarks: { [D1]: { at: LATER, by: PEER }, [D2]: { at: 'kaputt' }, x: null } }), T('m', { updatedAt: LATER, cancelMarks: { [D1]: { at: T0, by: PEER, lifted: true }, [D3]: { at: T0, by: OTHER } } })],
      [T('m', { updatedAt: undefined }), T('m', { updatedAt: 'kaputt', title: 'kaputt' })],
      [T('m', { occStamps: { [D1]: T0 } }), T('m', { occStamps: { [D1]: T0 }, completedDates: { [D1]: 3 } })],
    ];
    for (const [local, incoming] of mergeCases) step('q', 'taskMerge', { local, incoming }, () => TSY.mergeTaskReplicas(local as never, incoming as never), tparses([local, incoming]));
    for (const [a, b] of [[undefined, undefined], [{ [D1]: { status: 'done', updatedAt: T0 } }, undefined], [undefined, { [D1]: null, [D2]: 'x', [D3]: { status: 'done', updatedAt: LATER } }], [{ [D1]: { status: 'open', updatedAt: LATER } }, { [D1]: { status: 'done', updatedAt: T0 } }], [{ [D1]: { status: 'open' } }, { [D1]: { status: 'done', updatedAt: T0 } }], [{ [D1]: 'x' }, { [D1]: { status: 'done' } }]] as Array<[unknown, unknown]>) {
      step('q', 'marksMerge', { a, b }, () => TSY.mergeOccurrenceMarks(a as never, b as never), tparses([a, b]));
    }
    for (const [x, y] of [[M(PEER), M(PEER, { status: 'done', updatedAt: LATER })], [M(PEER, { updatedAt: LATER, pendingApproval: { reportedAt: T0 } }), M(PEER, { pendingApprovals: { [D1]: { reportedAt: FUTURE } } })], [M(PEER, { approvedDates: { [D1]: T0 }, pendingApprovals: { [D1]: { reportedAt: T0 } } }), M(PEER, { approvedDates: { [D1]: LATER } })]] as Array<[unknown, unknown]>) {
      step('q', 'memberMerge', { x, y }, () => TSY.mergeMemberReplicas(x as never, y as never), tparses([x, y]));
    }

    // A received task and list.
    scenario('task save', {
      aregoland_tasks: [T('a', { recurrence: 'FREQ=DAILY', completedDates: { [D1]: 1 }, occStamps: { [D1]: T0 } }), T('b', { updatedAt: LATER }), T('same')],
      aregoland_task_lists: [{ id: 'L1', title: 'Liste', updatedAt: T0 }, { id: 'L2', title: 'Neuer', updatedAt: LATER }],
      aregoland_sync_tombstones: { task: { gone: Date.parse(LATER) }, task_list: { goneL: Date.parse(LATER) } },
    });
    const tsave = (rec: Record<string, unknown>) => step('a', 'taskSave', { rec, tomb: TB.tombstonedAt('task', rec.id as string) }, () => TSY.internalSaveTask(rec as never), tparses([rec]));
    const lsave = (rec: Record<string, unknown>) => step('a', 'listSave', { rec, tomb: TB.tombstonedAt('task_list', rec.id as string) }, () => TSY.internalSaveTaskList(rec as never), tparses([rec]));
    tsave(T('a', { recurrence: 'FREQ=DAILY', completedDates: { [D2]: 1 }, occStamps: { [D2]: LATER } }));
    tsave(T('b', { title: 'älter, ohne Neues' }));
    tsave(T('same'));
    tsave(T('new', { updatedAt: LATER }));
    tsave(T('gone', { updatedAt: T0 }));
    tsave(T('gone', { updatedAt: FUTURE }));
    for (const id of ['b', 'nope']) step('a', 'taskRemove', { id }, () => TSY.internalRemoveTask(id));
    lsave({ id: 'L1', title: 'Liste neu', updatedAt: LATER });
    lsave({ id: 'L2', title: 'alt', updatedAt: T0 });
    lsave({ id: 'L3', title: 'neu' });
    lsave({ id: 'goneL', title: 'x', updatedAt: T0 });
    for (const id of ['L1', 'nope']) step('a', 'listRemove', { id }, () => TSY.internalRemoveTaskList(id));
    for (const [name, raw] of [['broken', '{'], ['null element', '[null]'], ['object', '{"a":1}']] as Array<[string, string]>) {
      scenario(`task save store ${name}`, { aregoland_tasks: raw, aregoland_task_lists: raw });
      tsave(T('q', { updatedAt: LATER }));
      step('a', 'taskRemove', { id: 'q' }, () => TSY.internalRemoveTask('q'));
      lsave({ id: 'q', updatedAt: LATER });
      step('a', 'listRemove', { id: 'q' }, () => TSY.internalRemoveTaskList('q'));
    }

    return {
      note: 'Card 5 sync (4023): each scenario starts on an empty store with seed (and my identity with a second own device); each step is the adapter call (part sync, k, q, argument text a with day-core.ts marks; tomb = the deletion note the adapter reads, all = the invitations it loads, items/invites = what the wire guard let through, tombs = their deletion notes, ttl = the restore window), the platform answers the core may ask for (in.parses: Date.parse of every text in sight; in.provens: [device, of, belongs to that account]), the web answer ret, the change events ev, the hand-overs to the own devices in order (sync: op pot id and the record) and the stored texts and deletion notes after.',
      sources: ['src/app/lib/calendar-sync.ts', 'src/app/lib/calendar-resync.ts', 'src/app/lib/tasks-sync.ts', 'src/app/lib/day-core.ts'],
      now: FIXED_NOW,
      keys: [...KEYS],
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info, console.log] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (!hadWindow) delete g.window;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 300) problems.push('day-sync: fewer steps than written');
  if (!steps.some((s) => s.q === 'save' && s.ret === '{"v":false}' && s.a.includes('"id":"gone"') && s.a.includes('"tomb":1792483200000'))) problems.push('day-sync: a deleted record is no longer kept out');
  if (!steps.some((s) => s.q === 'resyncInvites' && s.a.includes('"organizerDeviceId":"c1c1c1c1c1c1c1c1c1c1c1c1"') && s.ret === '{"v":3}')) problems.push('day-sync: a foreign organiser is no longer refused');
  return problems;
}
