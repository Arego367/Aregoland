/**
 * House rollback and access notice vectors (N2, 4012h; card 6 part 5, slice
 * h): written by the web app's own functions in `group-to-space-rollback.ts`
 * (the one-time removal of the stub houses an old migration made: only an
 * implicit house with at most one member goes, the marker set once, a broken
 * store leaving everything — marker included — as it was) and
 * `space-access-notify.ts` (which notices a full sync of a house leaves for
 * this device: a room that became visible or hidden for me, a role I gained
 * or lost, `guest` never on its own, a role already named by a room not
 * twice, nothing on a first sync).
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, every step records its answer (`ret`, JSON text, or the
 * error's name), the events fired and the stored texts after. The notices
 * are written with a translator that spells its key and values
 * (`key|{"…":…}`), so the vectors hold what is translated, with what.
 *
 * Since 4012h these functions are adapters over the core
 * (`core/src/cards/house/rollback_notices.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_rollback_notices.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig } from './people';

const SPACES = 'aregoland_spaces';
const MARK = 'aregoland_group_to_space_rollback_v1_done';
export const KEYS = [SPACES, MARK] as const;

const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const rollback: Step = { op: 'rollback' };

const house = (id: string, o: Record<string, unknown> = {}) => ({ id, name: `Haus ${id}`, ...o });

const ROLLBACK: Scenario = {
  name: 'the stub-house rollback',
  steps: [
    rollback, rollback,
    raw(MARK, null), raw(SPACES, ''), rollback,
    raw(MARK, null), raw(SPACES, '[]'), rollback,
    raw(MARK, null), raw(SPACES, j([house('a'), house('b', { isImplicit: true }), house('c', { isImplicit: true, members: [{ deviceId: 'x' }] }),
      house('d', { isImplicit: true, members: [{ deviceId: 'x' }, { deviceId: 'y' }] }), house('e', { isImplicit: 'true' }), house('f', { isImplicit: 1, members: [] }),
      house('g', { isImplicit: true, members: 'xy' }), house('h', { isImplicit: false, members: [] })])), rollback,
    // Done once: a second run changes nothing, even over new stubs.
    raw(SPACES, j([house('z', { isImplicit: true })])), rollback,
    raw(MARK, null), raw(SPACES, j([house('a'), house('d', { isImplicit: true, members: [{ deviceId: 'x' }, { deviceId: 'y' }] })])), rollback,
    // A broken store: nothing is written, the marker neither (the next start tries again).
    raw(MARK, null), raw(SPACES, 'kaputt'), rollback,
    raw(MARK, null), raw(SPACES, j([house('a'), null, house('b', { isImplicit: true })])), rollback,
    raw(MARK, null), raw(SPACES, '{"a":1}'), rollback,
    raw(MARK, null), raw(SPACES, '"x"'), rollback,
    raw(MARK, null), raw(SPACES, 'null'), rollback,
    raw(MARK, null), raw(SPACES, j([5, 'x', house('b', { isImplicit: true })])), rollback,
    raw(MARK, ''), raw(SPACES, j([house('b', { isImplicit: true })])), rollback,
    raw(MARK, '0'), raw(SPACES, j([house('b', { isImplicit: true })])), rollback,
    // A full device: the writes wait on the shelf.
    raw(MARK, null), raw(SPACES, j([house('b', { isImplicit: true }), house('c')])), { op: 'full', on: true }, rollback, { op: 'full', on: false }, rollback,
  ],
};

// ── which notices ────────────────────────────────────────────────────────────
const ME = 'me1';
const m = (deviceId: string, roles: unknown, o: Record<string, unknown> = {}) => ({ deviceId, ...(Array.isArray(roles) ? { roles } : { role: roles }), ...o });
const room = (id: string, o: Record<string, unknown> = {}) => ({ id, name: `Raum ${id}`, ...o });
const sp = (members: unknown[], rooms: unknown[] = [], o: Record<string, unknown> = {}) => ({ members, rooms, ...o });
const notices = (oldSpace: unknown, newSpace: unknown, myId: unknown = ME): Step => ({ op: 'notices', oldSpace: oldSpace === undefined ? undefined : j(oldSpace), newSpace: j(newSpace), myId: j(myId) });

const PRIV = (o: Record<string, unknown> = {}) => room('r1', { privacy: 'private', visibleRoles: ['Helfer'], ...o });

const NOTICES: Scenario = {
  name: 'the access notices',
  steps: [
    notices(undefined, sp([m(ME, ['Helfer'])])),
    notices(sp([m(ME, ['guest'])]), sp([m(ME, ['guest'])]), ''),
    notices(sp([m(ME, ['guest'])]), sp([m(ME, ['guest', 'Helfer'])])),
    notices(sp([m(ME, ['guest', 'Helfer'])]), sp([m(ME, ['guest'])])),
    notices(sp([m(ME, ['admin'])]), sp([m(ME, ['founder'])])),
    notices(sp([m(ME, 'guest')]), sp([m(ME, 'admin')])),
    notices(sp([m(ME, ['Helfer'])]), sp([m(ME, ['guest'])])),
    notices(sp([m('x', ['guest'])]), sp([m(ME, ['Helfer'])])),
    // A second device of mine counts as me.
    notices(sp([m('main', ['guest'], { memberDevices: { devices: [{ deviceId: ME }] } })]), sp([m('main', ['guest', 'Helfer'], { memberDevices: { devices: [{ deviceId: ME }] } })])),
    // Rooms: visible / hidden through a role, by name, without a name.
    notices(sp([m(ME, ['guest'])], [PRIV()]), sp([m(ME, ['guest', 'Helfer'])], [PRIV()])),
    notices(sp([m(ME, ['guest', 'Helfer'])], [PRIV()]), sp([m(ME, ['guest'])], [PRIV()])),
    notices(sp([m(ME, ['guest'])], [PRIV({ name: undefined })]), sp([m(ME, ['guest', 'Helfer'])], [PRIV({ name: undefined })])),
    notices(sp([m(ME, ['guest'])], [PRIV({ visibleRoles: undefined, memberIds: [] })]), sp([m(ME, ['guest'])], [PRIV({ visibleRoles: undefined, memberIds: [ME] })])),
    notices(sp([m(ME, ['guest'])], [PRIV()]), sp([m(ME, ['guest'])], [PRIV(), room('new', { privacy: 'private', visibleRoles: ['guest'] })])),
    notices(sp([m(ME, ['guest'])], [PRIV({ creatorId: ME })]), sp([m(ME, ['guest'])], [PRIV({ creatorId: 'x' })])),
    notices(sp([m(ME, ['Helfer', 'Chor'])], [PRIV({ visibleRoles: ['Chor'] })]), sp([m(ME, ['guest'])], [PRIV({ visibleRoles: ['Chor'] })])),
    notices({ members: [m(ME, ['guest'])], subrooms: [PRIV()] }, { members: [m(ME, ['guest', 'Helfer'])], subrooms: [PRIV()] }),
    notices({}, {}),
    notices(sp([m(ME, ['guest'])], [PRIV({ name: 7 })]), sp([m(ME, ['guest', 'Helfer'])], [PRIV({ name: 7 })])),
    notices(sp([m(ME, ['guest'])]), sp([m(ME, ['guest', 'R'.repeat(5000)])])),
    notices(sp([m(ME, [])]), sp([m(ME, [], { role: 'admin' })])),
  ],
};

export const SCENARIOS = [ROLLBACK, NOTICES];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));
const spell = (key: string, values?: Record<string, unknown>) => `${key}|${JSON.stringify(values ?? {})}`;

async function rigOps() {
  const R = await import('../../../src/app/lib/group-to-space-rollback');
  const N = await import('../../../src/app/lib/space-access-notify');
  const { canAccessRoom } = await import('../../../src/app/lib/room-membership');
  return async (s: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = s as Record<string, unknown>;
    switch (s.op) {
      case 'rollback': {
        // Its log lines stay on the web (and would mix into this file's stdout).
        const [log, warn] = [console.log, console.warn];
        console.log = () => {}; console.warn = () => {};
        try { R.runGroupToSpaceRollbackOnce(); } finally { console.log = log; console.warn = warn; }
        return { ret: null };
      }
      case 'notices': {
        // The room module's answers, recorded once per question (the core asks them).
        const asked: Array<{ args: Array<string | null>; answer: boolean }> = [];
        const seen = new Set<string>();
        const can = (...q: unknown[]) => {
          const ans = canAccessRoom(...(q as Parameters<typeof canAccessRoom>));
          const args = q.map((x) => (x === undefined ? null : JSON.stringify(x)));
          const k = JSON.stringify(args);
          if (!seen.has(k)) { seen.add(k); asked.push({ args, answer: ans }); }
          return ans;
        };
        return { ret: text(N.computeAccessChangeNotices(val(a.oldSpace) as never, val(a.newSpace) as never, val(a.myId) as string, spell, can as never)), extra: { asked } } as never;
      }
      default: throw new Error(`rollback/notices vectors: no op ${s.op}`);
    }
  };
}

export async function build() {
  const scenarios = await withRig('house-rollback-notices-4012h', KEYS, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, () => ({}));
    return play(rig, SCENARIOS, common, op);
  });
  return {
    note: 'Card 6 stub-house rollback and access notices (4012h, card 6 part 5h). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), the events and the stored texts after (store = committed, shelf = waiting writes). Notices are written with a translator that spells key|values.',
    sources: ['src/app/lib/group-to-space-rollback.ts', 'src/app/lib/space-access-notify.ts'],
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc as never, 'house-rollback-notices', [
    ['a stub removed', (s) => s.op === 'rollback' && Array.isArray((s as never as { events: unknown[] }).events) && (s as never as { events: unknown[] }).events.length > 0],
    ['a room made visible through a role', (s) => s.op === 'notices' && typeof s.ret === 'string' && s.ret.includes('roomVisibleViaRole')],
    ['a role lost', (s) => s.op === 'notices' && typeof s.ret === 'string' && s.ret.includes('roleLost')],
    ['a room hidden', (s) => s.op === 'notices' && typeof s.ret === 'string' && s.ret.includes('roomHidden')],
  ]);
}
