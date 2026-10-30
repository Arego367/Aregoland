/**
 * Guardian lock vectors (N2, 3642o, card 2 guardian side part 1, 3900a): the
 * records a child device keeps about what its guardian set, as the web app
 * runs them — written by the web app's own code before it ran on the core:
 *
 *   * `child-lock.ts`: the guardian's switches as the gates read them (room
 *     likes, call votes, world mode, strangers, house search, calls), the
 *     call switch and call limit in `aregoland_child_settings` (read-modify-
 *     write beside the calendar's field), the approved contacts
 *     `aregoland_guardian_approved`;
 *   * `guardian-locks.ts`: the lock memo `aregoland_guardian_locks` (who set
 *     which category, when), the lock question every settings screen asks,
 *     the setter, the categories decided by the child from 12 on, the hint
 *     boxes;
 *   * `guardian-setting-unreadable.ts`: the packages kept because this app
 *     could not apply them `aregoland_guardian_setting_unreadable` (one per
 *     category and guardian, a newer one wins, 30 days from the last arrival,
 *     the strict-end mark, replay, the category keys).
 *
 * The account state (child flag, age level and its method, the server's last
 * answer) is set through the app's own stores; what the web reads from other
 * cards for the lock question (child account, self-determined, locked, the
 * guardian's quiet hours, hidden houses, a parent-set level) is recorded per
 * step as `facts`, so the core can be asked with exactly those. After every
 * step: the answer, whether it threw, the stored strings of the owned keys and
 * the count of the part's own notices. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch, which the core must keep (`core/tests/vectors_account_guardian_locks.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const KEYS = [
  'aregoland_child_settings', 'aregoland_guardian_approved', 'aregoland_child_room_likes', 'aregoland_child_call_votes',
  'aregoland_child_world_mode', 'aregoland_child_space_search', 'aregoland_child_strangers', 'aregoland_child_allow_links',
  'aregoland_guardian_locks', 'aregoland_guardian_setting_unreadable',
];
const T0 = Date.UTC(2026, 9, 30, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

let now = T0;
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

/** The parts' own notices (the store's change notice is the store door's). */
const OWN_EVENTS = new Set([
  'aregoland-child-settings-changed', 'aregoland-guardian-locks-changed', 'aregoland-guardian-setting-unreadable-changed',
]);
const events: string[] = [];
function installEvents(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.dispatchEvent;
  const w = g.window as Record<string, unknown> | undefined;
  const hadW = w?.dispatchEvent;
  const spy = (e: Event) => { if (OWN_EVENTS.has(e.type)) events.push(e.type); return true; };
  g.dispatchEvent = spy;
  if (w) w.dispatchEvent = spy;
  return () => { g.dispatchEvent = had; if (w) w.dispatchEvent = hadW; };
}

const ME = '0123456789abcdef01234567';
const G1 = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const G2 = 'bbbbbbbbbbbbbbbbbbbbbbbb';

const CATS = ['language', 'start_screen', 'notifications', 'quiet_hours', 'visible_spaces', 'fsk', 'room_likes', 'call_votes',
  'world', 'calls', 'allow_links', 'space_search', 'strangers', 'rewards', 'nope', '', '__proto__', 'constructor'];

const SETTINGS_SHAPES: Array<string | null> = [
  null, '', 'kaputt', 'null', '5', '"s"', '[]', '[1]', '{}', '{"calls_enabled":true}', '{"calls_enabled":false,"visibleSpaceIds":["h1"]}',
  '{"calls_enabled":"false"}', '{"max_call_participants":4}', '{"max_call_participants":null}', '{"max_call_participants":"3"}',
  '{"max_call_participants":0,"calls_enabled":true}',
];
const SWITCH_SHAPES: Array<string | null> = [null, '', 'true', 'false', 'FALSE', ' false', 'off', 'limited', 'on', '1'];
const APPROVED_SHAPES: Array<string | null> = [null, '', 'kaputt', '{}', '"x"', `["${G1}",5,null,"${G2}",""]`];
const LOCK_SHAPES: Array<string | null> = [
  null, 'kaputt', '[]', '5', 'null', `{"language":{"guardianId":"${G1}","at":"x"},"fsk":{"guardianId":""},"world":null,"nope":{"guardianId":"${G2}"}}`,
];

const frame = (k: string, g: string, ts: string, extra: Record<string, unknown> = {}) =>
  ({ type: 'child_settings_update', kategorie: k, guardian_id: g, timestamp: ts, payload_encrypted: 'p', ...extra });

/** The account states the gates are asked under. */
const ACCOUNTS: Step[] = [
  { op: 'account', isChild: false, level: null },
  { op: 'account', isChild: true, level: 0, method: 'parent' },
  { op: 'account', isChild: true, level: 6, method: 'parent' },
  { op: 'account', isChild: true, level: 12, method: 'eudi' },
  { op: 'account', isChild: false, level: 18, method: 'eudi' },
];

const GATES: Step[] = [
  { op: 'roomLikes' }, { op: 'callVotes' }, { op: 'worldMode' }, { op: 'strangers' }, { op: 'spaceSearch' }, { op: 'callsBlocked' },
  { op: 'callsEnabled' }, { op: 'maxCall' },
];

const STEPS: Step[] = [
  // The switches as the gates read them, under every account state.
  ...ACCOUNTS.flatMap((acc) => [
    acc,
    ...SWITCH_SHAPES.flatMap((value) => [
      { op: 'raw', key: 'aregoland_child_room_likes', value }, { op: 'raw', key: 'aregoland_child_call_votes', value },
      { op: 'raw', key: 'aregoland_child_world_mode', value }, { op: 'raw', key: 'aregoland_child_strangers', value },
      { op: 'raw', key: 'aregoland_child_space_search', value },
      ...GATES.slice(0, 5),
    ]),
    ...SETTINGS_SHAPES.flatMap((value) => [{ op: 'raw', key: 'aregoland_child_settings', value }, ...GATES.slice(5)]),
  ]),
  // The server's last answer tightens: a stored adult that the server calls a child.
  { op: 'account', isChild: false, level: 18, method: 'eudi' }, { op: 'server', isChild: true, level: 6 },
  { op: 'raw', key: 'aregoland_child_world_mode', value: 'off' }, { op: 'raw', key: 'aregoland_child_settings', value: '{"calls_enabled":false}' },
  ...GATES, { op: 'resetServer' }, ...GATES,
  // The call switch, read-modify-write.
  ...SETTINGS_SHAPES.flatMap((value) => [
    { op: 'raw', key: 'aregoland_child_settings', value }, { op: 'saveCalls', enabled: false }, { op: 'callsEnabled' },
    { op: 'saveCalls', enabled: true }, { op: 'callsEnabled' },
  ]),
  // The approved contacts.
  ...APPROVED_SHAPES.flatMap((value) => [
    { op: 'raw', key: 'aregoland_guardian_approved', value }, { op: 'approved' }, { op: 'isApproved', id: G1 }, { op: 'isApproved', id: '5' },
  ]),
  { op: 'raw', key: 'aregoland_guardian_approved', value: null },
  { op: 'approve', id: G1 }, { op: 'approve', id: G1 }, { op: 'approve', id: '' }, { op: 'approve', id: G2 }, { op: 'approved' },
  { op: 'unapprove', id: G1 }, { op: 'unapprove', id: '' }, { op: 'unapprove', id: 'nobody' }, { op: 'approved' },
  { op: 'raw', key: 'aregoland_guardian_approved', value: 'kaputt' }, { op: 'approve', id: G1 }, { op: 'approved' },
  { op: 'raw', key: 'aregoland_guardian_approved', value: 'kaputt' }, { op: 'unapprove', id: G1 }, { op: 'approved' },
  // The lock memo: written, read in every shape, cleared.
  { op: 'account', isChild: true, level: 6, method: 'parent' },
  ...LOCK_SHAPES.flatMap((value) => [
    { op: 'raw', key: 'aregoland_guardian_locks', value },
    ...['language', 'fsk', 'world', 'nope', 'quiet_hours'].map((k) => ({ op: 'setter', kategorie: k, guardians: [G1] })),
    { op: 'record', kategorie: 'start_screen', guardianId: G2 },
  ]),
  { op: 'raw', key: 'aregoland_guardian_locks', value: null },
  ...CATS.map((k) => ({ op: 'record', kategorie: k, guardianId: G1 })),
  { op: 'record', kategorie: 'language' }, { op: 'clock', now: T0 + 1000 }, { op: 'record', kategorie: 'world', guardianId: G2 },
  { op: 'clearLocks' }, { op: 'clearLocks' },
  // The lock question, every category, under every account and value state.
  ...[
    ...ACCOUNTS,
    { op: 'server', isChild: true, level: 0 },
  ].flatMap((acc) => [
    acc,
    { op: 'raw', key: 'aregoland_guardian_locks', value: null },
    { op: 'raw', key: 'aregoland_child_world_mode', value: null }, { op: 'raw', key: 'aregoland_child_settings', value: null },
    { op: 'raw', key: 'aregoland_child_space_search', value: null }, { op: 'raw', key: 'aregoland_child_strangers', value: null },
    { op: 'raw', key: 'aregoland_child_call_votes', value: null },
    ...CATS.flatMap((k) => [{ op: 'locked', kategorie: k }, { op: 'setter', kategorie: k, guardians: [G1] }, { op: 'self', kategorie: k }]),
    { op: 'raw', key: 'aregoland_child_world_mode', value: 'on' }, { op: 'raw', key: 'aregoland_child_settings', value: '{"calls_enabled":true}' },
    { op: 'raw', key: 'aregoland_child_space_search', value: 'true' }, { op: 'raw', key: 'aregoland_child_strangers', value: 'false' },
    { op: 'raw', key: 'aregoland_child_call_votes', value: 'false' },
    ...CATS.map((k) => ({ op: 'locked', kategorie: k })),
    ...CATS.slice(0, 14).map((k) => ({ op: 'record', kategorie: k, guardianId: G2 })),
    ...CATS.flatMap((k) => [{ op: 'locked', kategorie: k }, { op: 'setter', kategorie: k, guardians: [G1, G2] }, { op: 'setter', kategorie: k, guardians: [] }]),
    { op: 'raw', key: 'aregoland_child_space_search', value: 'false' }, { op: 'locked', kategorie: 'space_search' },
    // The guardian's quiet hours (card 0's record, read on the web).
    { op: 'raw', key: 'aregoland_quiet_hours_guardian', value: '{"enabled":true,"windows":[]}' },
    { op: 'locked', kategorie: 'quiet_hours' }, { op: 'setter', kategorie: 'quiet_hours', guardians: [G1] },
    { op: 'raw', key: 'aregoland_quiet_hours_guardian', value: null },
    { op: 'resetServer' },
  ]),
  // A memo without a name: the one guardian set it.
  { op: 'account', isChild: true, level: 0, method: 'parent' },
  { op: 'raw', key: 'aregoland_guardian_locks', value: '{"language":{"guardianId":"","at":"x"}}' },
  { op: 'setter', kategorie: 'language', guardians: [G1] }, { op: 'setter', kategorie: 'language', guardians: [G1, G2] },
  { op: 'setter', kategorie: 'world', guardians: [G1] },
  // The hint boxes.
  ...CATS.map((k) => ({ op: 'notice', kategorie: k })),
  // The kept packages.
  { op: 'raw', key: 'aregoland_guardian_setting_unreadable', value: null }, { op: 'categories' }, { op: 'safeKey' },
  { op: 'keep', kategorie: 'world', guardianId: G1, timestamp: '2026-10-30T11:00:00.000Z', frame: frame('world', G1, '2026-10-30T11:00:00.000Z') },
  { op: 'keep', kategorie: 'world', guardianId: G1, timestamp: '2026-10-30T10:00:00.000Z', frame: frame('world', G1, '2026-10-30T10:00:00.000Z') },
  { op: 'clock', now: T0 + 1000 },
  { op: 'keep', kategorie: 'world', guardianId: G1, timestamp: '2026-10-30T11:00:00.000Z', frame: frame('world', G1, '2026-10-30T11:00:00.000Z', { format: 2 }) },
  { op: 'keep', kategorie: 'world', guardianId: G2, timestamp: 'kaputt', frame: frame('world', G2, 'kaputt') },
  { op: 'keep', kategorie: 'world', guardianId: G2, timestamp: '2026-10-30T09:00:00.000Z', frame: frame('world', G2, '2026-10-30T09:00:00.000Z') },
  { op: 'keep', kategorie: 'allow_links', guardianId: G1, timestamp: '2026-10-30T11:30:00.000Z', frame: frame('allow_links', G1, '2026-10-30T11:30:00.000Z', { nested: { a: [1, 2, { b: null }] }, n: 1.5 }) },
  { op: 'keep', kategorie: '', guardianId: G1, timestamp: 'x', frame: {} },
  { op: 'keep', kategorie: 'fsk', guardianId: '', timestamp: 'x', frame: {} },
  { op: 'categories' }, { op: 'safeKey' }, { op: 'replay' },
  { op: 'markSafe', kategorie: 'world' }, { op: 'markSafe', kategorie: 'world' }, { op: 'markSafe', kategorie: 'nope' }, { op: 'safeKey' },
  { op: 'keep', kategorie: 'world', guardianId: G1, timestamp: '2026-10-30T11:45:00.000Z', frame: frame('world', G1, '2026-10-30T11:45:00.000Z') },
  { op: 'safeKey' },
  { op: 'drop', kategorie: 'allow_links' }, { op: 'drop', kategorie: 'allow_links' }, { op: 'categories' },
  { op: 'keep', kategorie: 'rewards', guardianId: G1, timestamp: '2026-10-30T11:50:00.000Z', frame: frame('rewards', G1, '2026-10-30T11:50:00.000Z') },
  // From 12 nothing is kept — except `rewards`.
  { op: 'account', isChild: true, level: 12, method: 'eudi' },
  { op: 'keep', kategorie: 'language', guardianId: G1, timestamp: '2026-10-30T11:55:00.000Z', frame: frame('language', G1, '2026-10-30T11:55:00.000Z') },
  { op: 'keep', kategorie: 'rewards', guardianId: G2, timestamp: '2026-10-30T11:55:00.000Z', frame: frame('rewards', G2, '2026-10-30T11:55:00.000Z') },
  { op: 'categories' },
  { op: 'account', isChild: true, level: 6, method: 'parent' },
  // The deadline: 30 days after the last arrival.
  { op: 'clock', now: T0 + 30 * DAY }, { op: 'categories' },
  { op: 'clock', now: T0 + 30 * DAY + 1000 }, { op: 'categories' }, { op: 'replay' },
  { op: 'clearUnreadable' }, { op: 'clearUnreadable' }, { op: 'categories' },
  // Every stored shape.
  ...[
    'kaputt', '{}', '[]', '[1,null,"x"]',
    `[{"kategorie":"world","guardianId":"${G1}","timestamp":"t","receivedAt":${T0 + 30 * DAY},"frame":{"a":1}},`
      + `{"kategorie":"fsk","guardianId":"${G1}","timestamp":"t","receivedAt":"${T0}","frame":{}},`
      + `{"kategorie":"calls","guardianId":"${G1}","timestamp":"t","receivedAt":${T0 + 30 * DAY},"frame":null},`
      + `{"kategorie":"calls","guardianId":"${G1}","timestamp":"t","receivedAt":${T0 + 30 * DAY},"frame":[1],"safeStateApplied":true},`
      + `{"kategorie":"room_likes","guardianId":"${G2}","timestamp":"t","receivedAt":${T0},"frame":{}},`
      + `{"kategorie":"strangers","guardianId":5,"timestamp":"t","receivedAt":${T0 + 30 * DAY},"frame":{}}]`,
  ].flatMap((value) => [
    { op: 'raw', key: 'aregoland_guardian_setting_unreadable', value }, { op: 'categories' }, { op: 'safeKey' }, { op: 'replay' },
  ]),
  { op: 'markSafe', kategorie: 'calls' }, { op: 'safeKey' },
];

export async function build() {
  const env = installEnv('account-guardian-locks-vectors-3900a');
  const restoreClock = installClock();
  const restoreEvents = installEvents();
  try {
    const CL = await import('../../../src/app/lib/child-lock');
    const GL = await import('../../../src/app/lib/guardian-locks');
    const UR = await import('../../../src/app/lib/guardian-setting-unreadable');
    const FSK = await import('../../../src/app/auth/fsk');
    const QH = await import('../../../src/app/lib/quiet-hours');
    const CP = await import('../../../src/app/lib/calendar-proposals');
    localStorage.clear();
    const identity = (isChild: boolean) => ({
      deviceId: ME, displayName: 'Kim', publicKeyJwk: { kty: 'EC' }, createdAt: '2026-01-01T00:00:00.000Z',
      ...(isChild ? { is_child: true, guardian_ids: [G1, G2] } : {}),
    });
    const facts = () => ({
      child: CL.isChildAccount(),
      self: CL.isChildSelfDetermined(),
      locked: CL.isChildLocked(),
      quietSet: (() => { const q = QH.loadGuardianQuietHours(); return q.enabled || q.windows.length > 0; })(),
      hidden: CP.loadHiddenGuardianSpaces().length > 0,
      fskParent: FSK.loadFsk()?.method === 'parent',
    });
    now = T0;
    const out: unknown[] = [];
    for (const step of STEPS) {
      let ret: unknown;
      let error: string | null = null;
      events.length = 0;
      try {
        switch (step.op) {
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            break;
          case 'clock': now = step.now as number; break;
          case 'account':
            localStorage.setItem('aregoland_identity', JSON.stringify(identity(step.isChild as boolean)));
            if (step.level === null) localStorage.removeItem('aregoland_fsk');
            else localStorage.setItem('aregoland_fsk', JSON.stringify({ level: step.level, verified: step.method === 'eudi', verifiedAt: null, method: step.method }));
            break;
          case 'server': CL.noteServerAccountState({ isChild: step.isChild as boolean, level: step.level as number }); break;
          case 'resetServer': CL.resetServerAccountState(); break;
          case 'roomLikes': ret = CL.areChildRoomLikesBlocked(); break;
          case 'callVotes': ret = CL.areChildCallVotesBlocked(); break;
          case 'worldMode': ret = CL.loadChildWorldMode(); break;
          case 'strangers': ret = CL.isChildStrangersOff(); break;
          case 'spaceSearch': ret = CL.isChildSpaceSearchOff(); break;
          case 'callsBlocked': ret = CL.areChildCallsBlocked(); break;
          case 'callsEnabled': ret = CL.loadChildCallsEnabled() ?? null; break;
          case 'maxCall': { const n = CL.childMaxCallParticipants(); ret = n === Infinity ? 'Infinity' : n; break; }
          case 'saveCalls': CL.saveChildCallsEnabled(step.enabled as boolean); break;
          case 'approved': ret = CL.loadVerwalterApproved(); break;
          case 'isApproved': ret = CL.isContactVerwalterApproved(step.id as string); break;
          case 'approve': CL.markVerwalterApproved(step.id as string); break;
          case 'unapprove': CL.unmarkVerwalterApproved(step.id as string); break;
          case 'record': GL.recordGuardianLock(step.kategorie as string, step.guardianId as string | undefined); break;
          case 'clearLocks': GL.clearGuardianLocks(); break;
          case 'locked': ret = GL.isGuardianLocked(step.kategorie as string); break;
          case 'setter': ret = GL.guardianLockSetterId(step.kategorie as string, step.guardians as string[]); break;
          case 'self': ret = GL.isGuardianCategorySelfDetermined(step.kategorie as string); break;
          case 'notice': ret = GL.hasGuardianLockNotice(step.kategorie as string); break;
          case 'keep': UR.keepUnreadableGuardianSetting(step.kategorie as string, step.guardianId as string, step.timestamp as string, step.frame as Record<string, unknown>); break;
          case 'markSafe': UR.markSafeStateApplied(step.kategorie as string); break;
          case 'drop': UR.dropUnreadableGuardianSetting(step.kategorie as string); break;
          case 'clearUnreadable': UR.clearUnreadableGuardianSettings(); break;
          case 'categories': ret = UR.unreadableCategories(); break;
          case 'safeKey': ret = UR.safeStateCategoryKey(); break;
          case 'replay': { const seen: unknown[] = []; const n = UR.replayUnreadableGuardianSettings((f) => { seen.push(f); }); ret = { n, frames: seen }; break; }
          default: throw new Error(`guardian lock vectors: no op ${step.op}`);
        }
      } catch {
        error = 'threw';
      }
      const store = Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
      out.push({ ...step, ...(step.frame ? { frameText: JSON.stringify(step.frame) } : {}), now, facts: facts(), ret: ret === undefined ? null : ret, error, events: events.length, store });
    }
    localStorage.clear();
    return { about: 'the guardian lock records on a child device (card 2 guardian side part 1, 3900a)', me: ME, steps: out };
  } finally {
    restoreEvents();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; events: number; error: string | null }>;
  if (steps.some((s) => s.error)) problems.push('account-guardian-locks: a step threw');
  if (!steps.some((s) => s.op === 'locked' && s.ret === true) || !steps.some((s) => s.op === 'locked' && s.ret === false)) problems.push('account-guardian-locks: lock answer one-sided');
  if (!steps.some((s) => s.op === 'categories' && Array.isArray(s.ret) && s.ret.length > 1)) problems.push('account-guardian-locks: nothing kept');
  if (!steps.some((s) => s.events > 0)) problems.push('account-guardian-locks: no notice');
  return problems;
}
