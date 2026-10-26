/**
 * People vectors, part 4 (N2, 3882d; card 4): the person identity and the
 * person purge as the web app keeps them, written by the web app's own
 * functions —
 *
 *   * `people-person-index.json` — the person index (`person-identity.ts`,
 *     538/691/693/726/1477/1500/1843): which device ids are ONE person, its
 *     canonical id and main devices, in the full and in the proven mode, over
 *     the gathered inputs (the shared device lists with their attested part,
 *     the server's family groups, the proven same-account pairs) and the
 *     contacts' bound account keys with the heads of their succession;
 *   * `people-person-purge.json` — what a purge takes (`person-purge.ts`,
 *     1589/3641): the target ids, the two child pots cleared per id, the
 *     traces the removal note's pot holds.
 *
 * Each step records what the adapter hands the core from other cards (`in`):
 * the gathered index inputs, the account-key heads the fold asked for, the
 * call log. Same harness as `people.ts`. Since 3882d these functions are
 * adapters over the core, so writing this file runs the core — the committed
 * file is the web app's behaviour from before the switch.
 */
import {
  C1, C2, C4, DAY, ME, T0, type Scenario, type Step,
  commonOps, give, j, play, problemsOf, text, throws, withRig,
} from './people';

const SIS = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const D1 = 'f6f6f6f6f6f6f6f6f6f6f6f6';
const D2 = 'a7a7a7a7a7a7';
const X1 = 'c8c8c8c8c8c8c8c8c8c8c8c8';

type Roster = { knownDeviceId: string; devices: unknown[]; attestedIds: string[] };
const dev = (deviceId: string, isMain?: boolean) => (isMain === undefined ? { deviceId } : { deviceId, isMain });
const roster = (known: string, devices: unknown[], attested: string[] = []): Roster => ({ knownDeviceId: known, devices, attestedIds: attested });

const KEY_A = { kty: 'EC', crv: 'P-256', x: 'ax', y: 'ay' };
const KEY_B = { kty: 'EC', crv: 'P-256', x: 'bx', y: 'by' };
const KEY_A2 = { kty: 'EC', crv: 'P-256', x: 'a2x', y: 'a2y', ext: true };
const contactWith = (deviceId: string, over: Record<string, unknown>) => ({ deviceId, displayName: `K ${deviceId.slice(0, 4)}`, publicKeyJwk: { kty: 'EC' }, addedAt: new Date(T0 - DAY).toISOString(), ...over });

// ── people-person-index.json ────────────────────────────────────────────────

const INDEX_KEYS = ['aregoland_contacts'] as const;
const ALL = [ME, SIS, C1, C2, C4, D1, D2, X1, 'nobody'];

const INDEX: Scenario[] = [
  {
    name: 'device lists',
    steps: [
      { op: 'fold', proven: false, ask: ALL },
      { op: 'fold', proven: false, rosters: [roster(C1, [dev(C1, true), dev(D1), dev(D2)])], ask: ALL },
      // A second list joins transitively; the main mark moves the canonical id.
      { op: 'fold', proven: false, rosters: [roster(C1, [dev(C1), dev(D1)]), roster(D2, [dev(D2, true), dev(D1)])], ask: ALL },
      // 691: a device that spoke itself vetoes a foreign list claiming it.
      { op: 'fold', proven: false, rosters: [roster(C1, [dev(C1), dev(C2)]), roster(C2, [dev(C2), dev(X1)])], ask: ALL },
      { op: 'fold', proven: false, rosters: [roster(C1, [dev(C1), dev(C2)]), roster(C2, [dev(C2), dev(C1)])], ask: ALL },
      // Odd entries: a null device, an empty id, a main mark that is not `true`.
      { op: 'fold', proven: false, rosters: [roster(C1, [null, dev(''), { deviceId: D1, isMain: 'yes' }, dev(C1, true)]), roster('', [dev(D2)])], ask: ALL },
    ],
  },
  {
    name: 'proven mode',
    steps: [
      { op: 'fold', proven: true, rosters: [roster(C1, [dev(C1), dev(D1), dev(D2)])], ask: ALL },
      { op: 'fold', proven: true, rosters: [roster(C1, [dev(C1), dev(D1, true), dev(D2)], [C1, D1])], ask: ALL },
      // No veto in the proven mode.
      { op: 'fold', proven: true, rosters: [roster(C1, [dev(C1), dev(C2)], [C1, C2]), roster(C2, [dev(C2), dev(X1)], [C2])], ask: ALL },
      // A null device throws where the attested part is filtered.
      { op: 'fold', proven: true, rosters: [roster(C1, [null, dev(C1)], [C1])], ask: ALL },
      { op: 'fold', proven: false, rosters: [roster(C1, [null, dev(C1)], [C1])], ask: ALL },
    ],
  },
  {
    name: 'server groups and proven pairs',
    steps: [
      { op: 'fold', proven: true, verbund: [[C1, D1], [D2, X1, C4]], ask: ALL },
      { op: 'fold', proven: false, pairs: [[C2, X1], [D1, D2]], ask: ALL },
      { op: 'fold', proven: true, verbund: [[C1, D1]], pairs: [[D1, D2]], rosters: [roster(D2, [dev(D2), dev(X1, true)], [D2, X1])], ask: ALL },
      { op: 'fold', proven: false, verbund: [[C1]], pairs: [[C2, C2]], ask: ALL },
    ],
  },
  {
    name: 'account keys',
    steps: [
      { op: 'raw', key: 'aregoland_contacts', value: j([
        contactWith(C1, { accountKeyJwk: KEY_A, accountKeyCert: 'cert' }),
        contactWith(C2, { accountKeyJwk: KEY_A, accountKeyCert: 'cert' }),
        contactWith(C4, { accountKeyJwk: KEY_B, accountKeyCert: 'cert' }),
        contactWith(D1, { accountKeyJwk: KEY_B }),
        contactWith(D2, { accountKeyJwk: KEY_B, accountKeyCert: '' }),
        contactWith(X1, { accountKeyJwk: KEY_A2, accountKeyCert: 'cert' }),
      ]) },
      { op: 'fold', proven: false, ask: ALL },
      // The proven mode never reads the keys.
      { op: 'fold', proven: true, ask: ALL },
      // 1843: a succeeded key folds with its head.
      { op: 'fold', proven: false, heads: { [j(KEY_A2)]: 'HEAD-A' , [j(KEY_A)]: 'HEAD-A' }, ask: ALL },
      // An empty head counts as no key.
      { op: 'fold', proven: false, heads: { [j(KEY_A)]: '' }, ask: ALL },
      { op: 'raw', key: 'aregoland_contacts', value: j([
        contactWith(C1, { accountKeyJwk: { kty: 'EC', x: 'only-x' }, accountKeyCert: 'cert' }),
        contactWith(C2, { accountKeyJwk: { kty: 'EC', x: 'only-x' }, accountKeyCert: 'cert' }),
        null, 7, { deviceId: 5, accountKeyJwk: KEY_A, accountKeyCert: 'c' },
        contactWith(C4, { accountKeyJwk: 'text', accountKeyCert: 'cert' }),
        contactWith(D1, { accountKeyJwk: 'text', accountKeyCert: 'cert' }),
      ]) },
      { op: 'fold', proven: false, ask: ALL },
      { op: 'raw', key: 'aregoland_contacts', value: '{"not":"a list"}' },
      { op: 'fold', proven: false, ask: ALL },
      { op: 'raw', key: 'aregoland_contacts', value: 'broken' },
      { op: 'fold', proven: false, ask: ALL },
    ],
  },
];

// ── people-person-purge.json ────────────────────────────────────────────────

const PURGE_KEYS = ['aregoland_child_guardian_settings', 'aregoland_child_visible_spaces', 'aregoland_chats', 'aregoland_call_log'] as const;

const call = (id: string, contactId: string, timestamp: number, over: Record<string, unknown> = {}) => ({ id, contactId, contactName: 'X', callType: 'audio', direction: 'incoming', timestamp, ...over });
const chatRow = (id: string, over: Record<string, unknown> = {}) => ({ id, name: 'N', avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 0, unreadCount: 0, roomId: `${ME}:${id}`, ...over });

const PURGE: Scenario[] = [
  {
    name: 'targets',
    steps: [
      { op: 'targets', id: C1, extra: [] },
      { op: 'targets', id: C1, extra: [D1, '', C1], rosters: [roster(C1, [dev(C1), dev(D2), dev(X1)], [C1, D2])] },
      // Claimed devices are not taken.
      { op: 'targets', id: C1, extra: [], rosters: [roster(C1, [dev(C1), dev(D2)])] },
      { op: 'targets', id: '', extra: [C2], verbund: [[C2, D1]] },
      { op: 'targets', id: C2, extra: [], verbund: [[C2, D1]], pairs: [[D1, X1]] },
    ],
  },
  {
    name: 'child pots',
    steps: [
      { op: 'kids', ids: [C1] },
      { op: 'raw', key: 'aregoland_child_guardian_settings', value: j({ [C1]: { fsk: 6 }, [C2]: { fsk: 12 } }) },
      { op: 'raw', key: 'aregoland_child_visible_spaces', value: j({ [C1]: ['h1'] }) },
      { op: 'kids', ids: [C1] },
      { op: 'kids', ids: [C4] },
      { op: 'kids', ids: [C2, C4] },
      // Prototype names answer `in` and write the pot back unchanged.
      { op: 'raw', key: 'aregoland_child_guardian_settings', value: j({ [C1]: 1 }) },
      { op: 'kids', ids: ['toString'] },
      { op: 'kids', ids: ['__proto__', 'constructor'] },
      { op: 'raw', key: 'aregoland_child_guardian_settings', value: '[1,2]' },
      { op: 'raw', key: 'aregoland_child_visible_spaces', value: 'null' },
      { op: 'kids', ids: ['0'] },
      { op: 'raw', key: 'aregoland_child_guardian_settings', value: 'broken' },
      { op: 'raw', key: 'aregoland_child_visible_spaces', value: '"text"' },
      { op: 'kids', ids: [C1] },
      { op: 'raw', key: 'aregoland_child_guardian_settings', value: j({ [C1]: 1, [C2]: 2 }) },
      { op: 'full', on: true },
      { op: 'kids', ids: [C1] },
      { op: 'kids', ids: [C2] },
    ],
  },
  {
    name: 'traces',
    steps: [
      { op: 'traces' },
      { op: 'raw', key: 'aregoland_chats', value: j([chatRow(C1, { sortKey: T0 - DAY }), chatRow('group-x', { isGroup: true, sortKey: T0 }), chatRow(C2, { identityId: 'id1', sortKey: T0 }), chatRow(C4)]) },
      { op: 'traces' },
      { op: 'raw', key: 'aregoland_call_log', value: j([call('k1', C1, T0), call('k2', C1, T0 - 2 * DAY), call('k3', D1, T0 - DAY, { direction: 'outgoing' }), call('k4', '', T0), { id: 'bad', contactId: X1 }]) },
      { op: 'traces' },
      { op: 'raw', key: 'aregoland_chats', value: j([chatRow('', { sortKey: T0 }), chatRow(C1, { sortKey: -5 }), chatRow(C1, { sortKey: T0 + DAY })]) },
      { op: 'raw', key: 'aregoland_call_log', value: j([call('k1', C4, -1), call('k2', C4, 0)]) },
      { op: 'traces' },
    ],
  },
];

type FoldStep = Step & { proven?: boolean; rosters?: Roster[]; verbund?: string[][]; pairs?: [string, string][]; heads?: Record<string, string> };

/** The gathered inputs of a step, as the adapter hands them in. */
function gathered(step: FoldStep) {
  return {
    rosters: step.rosters ?? [],
    verbund: step.verbund ?? [],
    pairs: step.pairs ?? [],
  };
}

export const personIndex = {
  async build() {
    return withRig('people-person-index-3882d', INDEX_KEYS, async (rig) => {
      const p = await import('../../../src/app/lib/person-identity');
      const scenarios = await play(rig, INDEX, commonOps(rig, () => ({})), async (raw) => {
        const step = raw as FoldStep;
        if (step.op !== 'fold') throw new Error(`people vectors: no op ${step.op}`);
        const g = gathered(step);
        const asked: [string, string][] = [];
        // Without a planned head the lineage knows nothing: the key itself (its canonical form).
        const headOf = (jwk: unknown) => {
          const k = j(jwk);
          const o = jwk as { kty?: string; crv?: string; x?: string; y?: string };
          const head = step.heads?.[k] ?? j({ kty: o.kty, crv: o.crv, x: o.x, y: o.y });
          asked.push([k, head]);
          return head;
        };
        const inn = give({ ...g, heads: asked });
        const index = p.foldPersons({ provenOnly: step.proven === true, ...g, headOf });
        const ret = (step.ask as string[]).map((id) => ({ id, person: index.personIdOf(id), devices: index.devicesOf(id), main: index.isMain(id) }));
        return { in: inn, ret: text(ret) };
      });
      return { about: 'People: the person index — one person over all its devices (3882d)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof personIndex.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-person-index', [
      ['no step threw', throws],
      ['no fold asked a head', (s) => s.op === 'fold' && Array.isArray((s as { in?: { heads?: unknown[] } }).in?.heads) && ((s as { in: { heads: unknown[] } }).in.heads.length > 0)],
    ]);
  },
};

export const personPurge = {
  async build() {
    return withRig('people-person-purge-3882d', PURGE_KEYS, async (rig) => {
      const purge = await import('../../../src/app/lib/person-purge');
      const calls = await import('../../../src/app/lib/calls');
      const scenarios = await play(rig, PURGE, commonOps(rig, () => ({})), async (raw) => {
        const step = raw as FoldStep;
        switch (step.op) {
          case 'targets': {
            const g = give(gathered(step));
            return { in: g, ret: text([...purge.purgeTargets(step.id as string, step.extra as string[], g)]) };
          }
          case 'kids': purge.toepfeRaeumen(step.ids as string[]); return { ret: null };
          case 'traces': {
            const inn = give({ calls: calls.loadCallLog().map((c) => ({ contactId: c.contactId, timestamp: c.timestamp })) });
            return { in: inn, ret: text(purge.personTraces()) };
          }
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: what a person purge takes — targets, child pots, traces (3882d)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof personPurge.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-person-purge', [['no pot was dropped', (s) => s.op === 'kids']]);
  },
};
