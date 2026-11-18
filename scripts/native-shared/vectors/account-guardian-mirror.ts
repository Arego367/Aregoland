/**
 * Guardian mirror vectors (N2, 3642o, card 2 guardian side part 2c, 3900s):
 * the guardian's mirror of what he set at a child and which houses his layer
 * choice reaches — written by the web app's own code in
 * `src/app/lib/guardian-mirror.ts` and `src/app/lib/guardian-calendar-scope.ts`
 * before they ran on the core:
 *
 *   * the two stores `aregoland_child_guardian_settings` (values with their
 *     per-category stamps `_at`) and `aregoland_child_visible_spaces` read from
 *     every shape; a child with several devices under ONE entry (the existing
 *     id wins, else its group);
 *   * an own action written and handed to the own devices; a value from
 *     outside taken by the later stamp per category, a stamp in the future
 *     refused, an old future stamp not counted; the layers set, taken back
 *     under every id, taken from outside;
 *   * the child's report read back for every category (good and broken
 *     payloads, the FSK level of the catalogue only, the reward read strictly);
 *   * the family tab's selection merged with another guardian's;
 *   * what the two pots carry (`readState`, a taken-back selection included);
 *   * what belongs to no linked child dropped, and the guard against an empty
 *     read;
 *   * the calendar scope: the filter, the hidden houses, the houses shared
 *     with the child, the stored house list.
 *
 * After every step: the answer, both stores, what the pots carry and what
 * went to the own devices. Built in a process of its own (`isolated.ts`). The
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_account_guardian_mirror.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 1, 12, 0, 0);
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

const iso = (ms: number) => new Date(ms).toISOString();

export async function build() {
  const env = installEnv('account-guardian-mirror-vectors-3900s');
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const M = await import('../../../src/app/lib/guardian-mirror');
    const S = await import('../../../src/app/lib/guardian-calendar-scope');
    const E = await import('../../../src/app/lib/sync-engine');
    const A = await import('../../../src/app/lib/child-device-aliases');
    const K = await import('../../../src/app/lib/guardian-children');
    const R = await import('../../../src/app/lib/task-rewards');
    const F = await import('../../../src/app/auth/fsk');
    await core.whenCards();
    localStorage.clear();
    const SET = 'aregoland_child_guardian_settings';
    const SPC = 'aregoland_child_visible_spaces';
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'GUARDIAN-1', displayName: 'Mama', publicKeyJwk: {}, privateKeyJwk: {}, createdAt: '2026-01-01T00:00:00.000Z' }));
    localStorage.setItem('aregoland_linked_children', JSON.stringify([
      { childId: 'KID-A', displayName: 'Emma', alId: 'AL-64', groupId: 'KID-A', fsk_stufe: 0 },
      { childId: 'KID-B', displayName: '', alId: 'AL-64', groupId: 'KID-A', fsk_stufe: 0 },
      { childId: 'KID-C', displayName: 'Paul', alId: 'AL-77', groupId: null, fsk_stufe: 6 },
    ]));
    M.initGuardianMirrorSync();

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const T = (min: number) => iso(now + min * 60_000);

    // The stores from every shape, read through the pots.
    for (const shape of [null, '', 'kaputt', '[1,2]', '5', 'null', '{"KID-A":5,"KID-C":[1],"X":null}', '{"KID-A":{"language":"de","_at":"x"}}']) {
      raw(SET, shape);
      raw(SPC, shape);
      st({ op: 'state', label: `shape ${String(shape).slice(0, 20)}` }, () => null);
    }
    raw(SET, null);
    raw(SPC, null);
    // Own actions.
    { const at = T(0); st({ op: 'write', child: 'KID-A', patch: JSON.stringify({ language: 'de', fsk: { level: 6, ts: T(0) }, bogus: 1, rewards: { enabled: true } }), at }, () => M.writeGuardianSettingsMirror('KID-A', { language: 'de', fsk: { level: 6, ts: T(0) }, bogus: 1, rewards: { enabled: true } } as never, at)); }
    { const at = T(1); st({ op: 'write', child: 'KID-B', patch: JSON.stringify({ world: 'limited', 7: 'x', strangers: false }), at }, () => M.writeGuardianSettingsMirror('KID-B', { world: 'limited', 7: 'x', strangers: false } as never, at)); }
    { const at = T(1); st({ op: 'write', child: '', patch: JSON.stringify({ language: 'en' }), at }, () => M.writeGuardianSettingsMirror('', { language: 'en' }, at)); }
    { const at = T(2); st({ op: 'write', child: 'KID-C', patch: JSON.stringify({ quiet_hours: { from: '20:00' }, notifications: null }), at }, () => M.writeGuardianSettingsMirror('KID-C', { quiet_hours: { from: '20:00' }, notifications: null } as never, at)); }
    // From outside, the later stamp per category.
    for (const [label, child, key, value, at] of [
      ['older loses', 'KID-B', 'language', 'en', T(-5)],
      ['same loses', 'KID-A', 'language', 'en', T(0)],
      ['newer wins', 'KID-B', 'language', 'fr', T(3)],
      ['future refused', 'KID-A', 'language', 'it', T(6)],
      ['near future taken', 'KID-A', 'world', 'off', T(4)],
      ['no stamp', 'KID-A', 'world', 'on', ''],
      ['unreadable stamp', 'KID-A', 'world', 'on', 'gestern'],
      ['not a mirror key', 'KID-A', 'calls', true, T(1)],
      ['no child', '', 'world', 'on', T(1)],
      ['a new child', 'KID-NEU', 'room_likes', true, T(1)],
      ['undefined value', 'KID-C', 'quiet_hours', undefined, T(5)],
    ] as Array<[string, string, string, unknown, string]>) {
      st({ op: 'adopt', label, child, key, ...(value === undefined ? {} : { value: JSON.stringify(value) }), at }, () => M.adoptGuardianSetting(child, key, value, at));
    }
    // An old stamp in the future no longer blocks (2949).
    raw(SET, JSON.stringify({ 'KID-C': { start_screen: 'home', _at: { start_screen: iso(now + 3_600_000) } } }));
    { const at = T(1); st({ op: 'adopt', label: 'stuck future stamp', child: 'KID-C', key: 'start_screen', value: '"calendar"', at }, () => M.adoptGuardianSetting('KID-C', 'start_screen', 'calendar', at)); }
    raw(SET, JSON.stringify({ 'KID-C': ['a'], 'KID-A': { _at: 'kaputt', language: 'de' } }));
    { const at = T(1); st({ op: 'adopt', label: 'array entry', child: 'KID-C', key: 'language', value: '"de"', at }, () => M.adoptGuardianSetting('KID-C', 'language', 'de', at)); }
    { const at = T(1); st({ op: 'adopt', label: 'stamps not an object', child: 'KID-A', key: 'language', value: '"en"', at }, () => M.adoptGuardianSetting('KID-A', 'language', 'en', at)); }
    // The layers.
    clock(600_000);
    { const at = T(0); st({ op: 'writeSpaces', child: 'KID-B', ids: ['S1', 'S2'], at }, () => M.writeVisibleSpacesMirror('KID-B', ['S1', 'S2'], at)); }
    { const at = T(0); st({ op: 'writeSpaces', child: 'KID-A', ids: 'x', at }, () => M.writeVisibleSpacesMirror('KID-A', 'x' as never, at)); }
    { const at = T(-1); st({ op: 'adoptSpaces', label: 'older', child: 'KID-A', ids: ['S9'], at }, () => M.adoptVisibleSpaces('KID-A', ['S9'], at)); }
    { const at = T(1); st({ op: 'adoptSpaces', label: 'newer with junk', child: 'KID-A', ids: ['S3', 4, null, 'S4'], at }, () => M.adoptVisibleSpaces('KID-A', ['S3', 4, null, 'S4'] as never, at)); }
    { const at = T(2); st({ op: 'adoptSpaces', label: 'taken back', child: 'KID-B', ids: null, at }, () => M.adoptVisibleSpaces('KID-B', null, at)); }
    { const at = T(3); st({ op: 'writeSpaces', child: 'KID-C', ids: ['S5'], at }, () => M.writeVisibleSpacesMirror('KID-C', ['S5'], at)); }
    { const at = T(4); st({ op: 'writeSpaces', child: 'KID-C', ids: null, at }, () => M.writeVisibleSpacesMirror('KID-C', null, at)); }
    { const at = T(20); st({ op: 'adoptSpaces', label: 'future', child: 'KID-C', ids: ['S6'], at }, () => M.adoptVisibleSpaces('KID-C', ['S6'], at)); }
    { const at = T(5); st({ op: 'adoptSpaces', label: 'not a list', child: 'KID-C', ids: { a: 1 }, at }, () => M.adoptVisibleSpaces('KID-C', { a: 1 } as never, at)); }
    // The child's report.
    clock(600_000);
    const reports: Array<[string, string, unknown]> = [
      ['language', 'en', 0], ['language', '', 0], ['start_screen', 'calendar', 0],
      ['world', 'limited', 0], ['world', 'maybe', 0],
      ['room_likes', 'true', 0], ['call_votes', 'false', 0], ['allow_links', 'TRUE', 0], ['space_search', 'true', 0], ['strangers', '1', 0],
      ['notifications', '{"push":true}', 0], ['notifications', '[1]', 0], ['quiet_hours', 'kaputt', 0], ['quiet_hours', 'null', 0],
      ['fsk', '{"level":12,"ts":"2026-11-01T12:00:00.000Z"}', 0], ['fsk', '{"level":13,"ts":"2026-11-01T12:00:00.000Z"}', 0], ['fsk', '{"level":"12","ts":"2026-11-01T12:00:00.000Z"}', 0], ['fsk', '{"level":16,"ts":"bald"}', 0], ['fsk', '{"level":16,"ts":"2026-11-01","extra":1}', 0],
      ['rewards', '{"enabled":true,"preset":"gentle"}', 0], ['rewards', '{"enabled":true,"preset":"custom","scheme":{"weeklyBonus":3,"weeklyGoalDays":5}}', 0], ['rewards', '{"enabled":"yes","preset":"gentle"}', 0], ['rewards', 'kaputt', 0],
      ['visible_spaces', '["S7",3,"S8"]', 0], ['visible_spaces', 'null', 0], ['visible_spaces', '{"a":1}', 0], ['visible_spaces', 'kaputt', 0],
      ['calls', 'true', 0], ['bogus', 'x', 0],
    ];
    let n = 0;
    for (const [kind, payload] of reports) {
      const at = T(n++);
      // The web's strict reading of a reward (card 5), as the adapter hands it in.
      const reward = kind === 'rewards' ? R.parseGuardianRewardSetting(payload) : null;
      st({ op: 'reported', child: 'KID-C', kind, payload, at, ...(reward ? { reward: JSON.stringify(reward) } : {}) }, () => M.adoptReportedSetting('KID-C', kind, payload, at));
    }
    st({ op: 'reported', label: 'not text', child: 'KID-C', kind: 'language', payload: 5, at: T(40) }, () => M.adoptReportedSetting('KID-C', 'language', 5 as never, T(40)));
    // The key a child is held under.
    for (const [label, map, child] of [
      ['empty', {}, 'KID-B'], ['existing alias', { 'KID-B': {} }, 'KID-A'], ['null under alias', { 'KID-B': null }, 'KID-B'],
      ['no group', {}, 'KID-C'], ['unknown child', {}, 'KID-Z'],
    ] as Array<[string, Record<string, unknown>, string]>) {
      st({ op: 'keyFor', label, map: JSON.stringify(map), child }, () => M.mirrorKeyFor(map, child));
    }
    // The family tab's selection.
    for (const [own, offered, held, next] of [
      [['H1', 'H2', 'H3'], ['H1', 'H2'], null, ['H1', 'H2']],
      [['H1', 'H2', 'H3'], ['H1', 'H2'], null, ['H1']],
      [['H1', 'H2'], ['H1', 'H2'], ['F1', 'H1'], ['H1', 'H2']],
      [['H1'], ['H1'], ['F1', 'F1', 'H1'], ['H9', 'H1']],
      [[], [], [], []],
      [['H1'], [], null, ['H1']],
    ] as Array<[string[], string[], string[] | null, string[]]>) {
      st({ op: 'merge', own, offered, held, next }, () => M.mergeVisibleSpacesSelection(own, offered, held, next));
    }
    // Dropped: what belongs to no linked child.
    raw(SET, JSON.stringify({ 'KID-A': { language: 'de' }, 'OLD-KID': { language: 'de' }, 'AL-64': { world: 'on' }, 'KID-C': { fsk: 1 } }));
    raw(SPC, JSON.stringify({ 'OLD-KID': ['S1'], 'KID-C': ['S2'] }));
    st({ op: 'drop', count: 2 }, () => M.dropMirrorsOfUnlinkedChildren(2));
    st({ op: 'drop', count: 2, label: 'nothing left to drop' }, () => M.dropMirrorsOfUnlinkedChildren(2));
    st({ op: 'unlinkAll' }, () => localStorage.setItem('aregoland_linked_children', '[]'));
    st({ op: 'drop', count: 1, label: 'server says children, cache empty' }, () => M.dropMirrorsOfUnlinkedChildren(1));
    st({ op: 'drop', count: 0, label: 'no children any more' }, () => M.dropMirrorsOfUnlinkedChildren(0));

    // The calendar scope.
    const houses = [
      { id: 'H1', name: 'Familie', members: [{ deviceId: 'GUARDIAN-1' }, { deviceId: 'KID-A' }] },
      { id: 'H2', name: 'Schule', members: [{ deviceId: 'KID-A' }, { deviceId: 'X', memberDevices: { devices: [{ deviceId: 'GUARDIAN-2' }] } }] },
      { id: 'H3', name: 'Verein', members: [{ deviceId: 'KID-B' }] },
      { id: 'H4', members: [{}, null, { memberDevices: {} }, { memberDevices: { devices: [null, { deviceId: '' }] } }] },
      { id: '', name: 'Ohne', members: [{ deviceId: 'GUARDIAN-1' }] },
      { id: 'H5', name: 7, members: [{ deviceId: 'GUARDIAN-1' }] },
    ];
    const guardians = new Set(['GUARDIAN-1', 'GUARDIAN-2']);
    for (const [label, list, ids] of [
      ['no list', null, guardians], ['empty list', [], guardians], ['a list', ['H1', 'H1', 'Z'], guardians], ['no guardian known', ['H1'], new Set<string>()],
    ] as Array<[string, string[] | null, Set<string>]>) {
      st({ op: 'scope', label, list, guardians: [...ids] }, () => S.scopeGuardianSpaceFilter(list, houses, ids));
      st({ op: 'hidden', label, list, guardians: [...ids] }, () => S.hiddenGuardianSpaces(list, houses, ids));
    }
    for (const kids of [['KID-A'], ['KID-B', ''], [], ['GUARDIAN-2']]) {
      st({ op: 'shared', children: kids }, () => S.spacesSharedWithChild(houses, kids).map((h) => h.id));
    }
    st({ op: 'stored houses' }, () => { localStorage.setItem('aregoland_spaces', JSON.stringify([...houses, 5, { id: 3 }])); return S.loadScopedGuardianSpaceFilter(['H2']); });

    // What went to the own devices: the sync history's changes since the step before.
    let seq = E.exportChangesSince(null).maxSeq;
    const out: unknown[] = [];
    /** The child's ids and group, as the web hands them to the core. */
    const whoOf = (child: string) => {
      const row = K.loadLinkedChildren().find((c) => c.childId === child);
      const hint = { groupId: row?.groupId ?? null, alId: row?.alId ?? null };
      return { child, aliases: A.childDeviceAliases(child, hint), group: hint.groupId };
    };
    const ids = (key: string) => { try { const m = JSON.parse(localStorage.getItem(key) ?? '{}'); return m && typeof m === 'object' && !Array.isArray(m) ? Object.keys(m) : []; } catch { return []; } };
    for (const { step, run } of steps) {
      if (step.op === 'drop') {
        const keep = new Set<string>();
        for (const row of K.loadLinkedChildren()) {
          if (row.groupId) keep.add(row.groupId);
          for (const a of A.childDeviceAliases(row.childId, { groupId: row.groupId ?? null, alId: row.alId ?? null })) keep.add(a);
        }
        step.keep = [...keep];
        step.rows = K.loadLinkedChildren().length;
      }
      const children = [...new Set([...(typeof step.child === 'string' ? [step.child] : []), ...ids(SPC), ...ids(SET)])];
      step.who = children.map(whoOf);
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      const snap = E.snapshotPots();
      const pots = {
        setting: [...(snap.get('child_guardian_setting')?.values() ?? [])],
        spaces: [...(snap.get('child_visible_spaces')?.values() ?? [])],
      };
      const changes = E.exportChangesSince(seq);
      const upserts = changes.changes.filter((c) => c.pot === 'child_guardian_setting' || c.pot === 'child_visible_spaces').map((c) => ({ pot: c.pot, id: c.id, op: c.op }));
      seq = changes.maxSeq;
      const after = [...new Set([...ids(SPC), ...ids(SET)])];
      step.whoAfter = after.map(whoOf);
      out.push({ ...step, now, ret, error, settings: localStorage.getItem(SET), spaces: localStorage.getItem(SPC), pots, upserts });
    }
    localStorage.clear();
    return { about: 'the guardian mirror of what he set at a child and the calendar scope (card 2 guardian side part 2c, 3900s)', houses, levels: [...F.ACCOUNT_FSK_LEVELS], steps: out };
  } finally {
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: unknown; upserts: unknown[] }>;
  if (steps.some((s) => s.error)) problems.push('account-guardian-mirror: a step threw');
  if (!steps.some((s) => s.op === 'reported' && s.ret === true)) problems.push('account-guardian-mirror: no report was taken');
  if (!steps.some((s) => s.upserts.length > 0)) problems.push('account-guardian-mirror: nothing went to the own devices');
  return problems;
}
