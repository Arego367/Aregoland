/**
 * People vectors, part 6 (N2, 3882z; card 4): the guardian relations card 4
 * owns, as the web app keeps them, written by the web app's own functions —
 *
 *   * `people-family-guardians.json` — the witnessed guardian anchors
 *     `aregoland_guardian_anchors` (`guardian-anchors.ts`, 834/1409z/2943 D14),
 *     the replay ledger of guardian grants `aregoland_guardian_grant_ledger`
 *     (`guardian-grant-ledger.ts`, 835) with its subject names, and the notify
 *     tier over a child's level (`guardian-notify-tier.ts`, 873s/3023/2943 D8);
 *   * `people-family-children.json` — the guardian's children cache
 *     `aregoland_linked_children` and child profiles `aregoland_child_profiles`
 *     (`guardian-children.ts`, 1158f/368i/448bd/1042a/1101a/1347a/941/3023/
 *     3329as): the server list merged with names kept, profiles written and
 *     merged last-write-wins, names re-applied, one entry per child person,
 *     the names a guardian gave.
 *
 * Each step records what the adapter hands the core from other cards (`in`):
 * card 11's alias lists per child, the shared profiles, the two levels. Same
 * harness as `people.ts`. Since 3882z these functions are adapters over the
 * core, so writing this file runs the core — the committed file is the web
 * app's behaviour from before the switch.
 */
import {
  C1, C2, C4, DAY, ME, T0, type Scenario, type Step,
  commonOps, give, j, play, problemsOf, text, withRig,
} from './people';

const G1 = 'f6f6f6f6f6f6f6f6f6f6f6f6';
const G2 = 'a7a7a7a7a7a7';
const K1 = 'c8c8c8c8c8c8c8c8c8c8c8c8';
const K2 = 'b9b9b9b9b9b9b9b9b9b9b9b9';

// ── people-family-guardians.json ────────────────────────────────────────────

const GUARD_KEYS = ['aregoland_guardian_anchors', 'aregoland_guardian_grant_ledger'] as const;

const GUARD: Scenario[] = [
  {
    name: 'anchors',
    steps: [
      { op: 'aLoad' },
      { op: 'aAdd', id: G1 },
      { op: 'aAdd', id: G1 },
      { op: 'aAdd', id: '' },
      { op: 'aAdd', id: G2 },
      { op: 'aHas', id: G1 },
      { op: 'aHas', id: K1 },
      { op: 'aHas', id: '' },
      { op: 'aIds' },
      { op: 'aRevoke', id: G2, guardian: true },
      { op: 'aRevoke', id: G2, guardian: false },
      { op: 'aRevoke', id: G2, guardian: false },
      { op: 'full', on: true },
      { op: 'aAdd', id: K1 },
      { op: 'aHas', id: K1 },
      { op: 'aRevoke', id: G1, guardian: false },
      { op: 'aHas', id: G1 },
    ],
  },
  {
    name: 'anchor shapes',
    steps: [
      ...['kaputt', '', '5', 'null', '{}', j([null, 5, { id: 7 }, { id: G1 }, { id: G2, updatedAt: 'x' }, 'G'])].flatMap((value) => [
        { op: 'raw', key: 'aregoland_guardian_anchors', value },
        { op: 'aLoad' },
        { op: 'aHas', id: G1 },
        { op: 'aAdd', id: K2 },
      ]),
    ],
  },
  {
    name: 'ledger',
    steps: [
      { op: 'admit', subject: 'contact:c1', ts: '2026-10-20T12:00:00.000Z' },
      { op: 'admit', subject: 'contact:c1', ts: '2026-10-20T12:00:00.000Z' },
      { op: 'admit', subject: 'contact:c1', ts: '2026-10-19T12:00:00.000Z' },
      { op: 'admit', subject: 'contact:c1', ts: '2026-10-21T12:00:00.000Z' },
      { op: 'admit', subject: 'setting:links', ts: 'nonsense' },
      { op: 'admit', subject: 'setting:links', ts: '2026-10-21' },
      { op: 'admit', subject: 'setting:calls', ts: '' },
      { op: 'raw', key: 'aregoland_guardian_grant_ledger', value: j({ 'contact:c2': 5, 'contact:c3': 'x', 'contact:c4': null, toString: 1 }) },
      { op: 'admit', subject: 'contact:c2', ts: '1970-01-01T00:00:00.004Z' },
      { op: 'admit', subject: 'contact:c3', ts: '1970-01-01T00:00:00.004Z' },
      { op: 'admit', subject: 'toString', ts: '1970-01-01T00:00:00.000Z' },
      ...['kaputt', '[1]', 'null', '7'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_guardian_grant_ledger', value },
        { op: 'admit', subject: 'groupjoin:g', ts: '2026-10-20T12:00:00.000Z' },
      ]),
      { op: 'full', on: true },
      { op: 'admit', subject: 'groupjoin:g', ts: '2026-10-22T12:00:00.000Z' },
      { op: 'admit', subject: 'groupjoin:g', ts: '2026-10-20T12:00:00.000Z' },
    ],
  },
];

const TIERS: [number | null, number | null][] = [[null, null], [6, null], [null, 6], [12, null], [16, 6], [6, 18], [18, 12], [11.5, 13], [0, 0], [Number.NaN, 12]];
const SUBJECTS: [string, string][] = [['contact', C1], ['spacejoin', 'h1'], ['groupjoin', 'group-x'], ['groupcreate', 'r1'], ['calinvite', 'ev-1'], ['setting', 'links'], ['contact', '']];

// ── people-family-children.json ─────────────────────────────────────────────

const CHILD_KEYS = ['aregoland_linked_children', 'aregoland_child_profiles', 'aregoland_child_alias_memory', 'aregoland_contacts'] as const;
const row = (childId: string, over: Record<string, unknown> = {}) => ({ childId, displayName: `Kind ${childId.slice(0, 4)}`, ...over });
const raw = (child_id: string, over: Record<string, unknown> = {}) => ({ child_id, ...over });
const contact = (id: string, over: Record<string, unknown> = {}) => ({ deviceId: id, displayName: `K ${id.slice(0, 4)}`, publicKeyJwk: { kty: 'EC' }, addedAt: new Date(T0 - DAY).toISOString(), ...over });

const CHILDREN: Scenario[] = [
  {
    name: 'server list',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'list' },
      { op: 'save', raw: j([raw(K1, { al_id: 'AL-11', fsk_stufe: 6, group_id: K1 }), raw(K2, { firstName: 'Mia', lastName: 'M', group_id: K2 }), null, raw(''), { child_id: 5 }]) },
      { op: 'list' },
      // A3: no name from the server — the profile, the child's own name, the old name, the AL-ID.
      { op: 'pWrite', id: K1, patch: j({ firstName: 'Emma', nickname: '  ' }) },
      { op: 'save', raw: j([raw(K1, { group_id: K1 }), raw(K2, { al_id: 'AL-22', group_id: K2 }), raw(C4, { group_id: K1, al_id: 'AL-11' })]) },
      { op: 'list' },
      { op: 'raw', key: 'aregoland_contacts', value: j([contact(C1, { displayName: 'Selbst' }), contact(C2, { displayName: C2 })]) },
      { op: 'raw', key: 'aregoland_shared_contact_profiles', value: j({ [C2]: { displayName: '  Geteilt  ' }, [C1]: { nickname: 'Nick' } }) },
      { op: 'save', raw: j([raw(C1, { al_id: 'AL-C1' }), raw(C2, { al_id: 'AL-C2', nickname: 'Srv' }), raw(K2, { group_id: K2 })]) },
      { op: 'list' },
      { op: 'save', raw: '{"not":"a list"}' },
      { op: 'list' },
      { op: 'save', raw: j([]) },
    ],
  },
  {
    name: 'profiles',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'profiles' },
      { op: 'pWrite', id: K1, patch: j({ firstName: 'Emma', avatar: 'a' }) },
      { op: 'pWrite', id: K1, patch: j({ lastName: 'E', updatedAt: '2026-10-01T00:00:00.000Z' }) },
      { op: 'pWrite', id: '', patch: j({ firstName: 'x' }) },
      { op: 'pMerge', id: K1, entry: j({ firstName: 'Alt', updatedAt: '2026-09-01T00:00:00.000Z' }) },
      { op: 'pMerge', id: K1, entry: j({ firstName: 'Neu', updatedAt: '2026-11-01T00:00:00.000Z' }) },
      { op: 'pMerge', id: K2, entry: j({ firstName: 'Zwei' }) },
      { op: 'pMerge', id: K2, entry: j({ firstName: 'Zwei', updatedAt: '' }) },
      { op: 'pMerge', id: '', entry: j({ firstName: 'x' }) },
      { op: 'pMerge', id: K2, entry: 'null' },
      { op: 'pGet', id: K1 },
      { op: 'pGet', id: K2, hint: j({ groupId: K1 }) },
      { op: 'pRemove', id: K2 },
      { op: 'pRemove', id: K2 },
      { op: 'pRemove', id: 'toString' },
      ...['kaputt', 'null', '[1]', '5'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_child_profiles', value },
        { op: 'profiles' },
        { op: 'pWrite', id: K1, patch: j({ firstName: 'F' }) },
      ]),
      { op: 'full', on: true },
      { op: 'pWrite', id: K2, patch: j({ firstName: 'Voll' }) },
      { op: 'pMerge', id: K2, entry: j({ firstName: 'Voll2', updatedAt: '2027-01-01T00:00:00.000Z' }) },
      { op: 'profiles' },
    ],
  },
  {
    name: 'names and persons',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_linked_children', value: j([
        row(K1, { displayName: K1, groupId: K1, alId: 'AL-11', fsk_stufe: 6 }),
        row(C4, { displayName: 'AL-11', groupId: K1, alId: 'AL-11', fsk_stufe: 14 }),
        row(K2, { displayName: 'Mia', groupId: K2, firstName: 'Mia' }),
        row(C2, { displayName: C2, groupId: null }),
        { childId: 7, displayName: 'x' }, null,
      ]) },
      { op: 'list' },
      { op: 'persons' },
      { op: 'isMy', id: K1 }, { op: 'isMy', id: 'nobody' }, { op: 'isMy', id: '' },
      { op: 'selfDetermined', id: K1 }, { op: 'selfDetermined', id: K2 }, { op: 'selfDetermined', id: 'nobody' },
      { op: 'ownGiven', id: K2 }, { op: 'ownGiven', id: K1 }, { op: 'ownGiven', id: C4 }, { op: 'ownGiven', id: '' }, { op: 'ownGiven', id: 'nobody' },
      { op: 'displayName', id: K2 }, { op: 'displayName', id: K1 }, { op: 'displayName', id: 'nobody' },
      { op: 'pWrite', id: K1, patch: j({ firstName: 'Emma', lastName: 'K' }) },
      { op: 'reapplyProfiles' },
      { op: 'reapplyProfiles' },
      { op: 'list' },
      { op: 'raw', key: 'aregoland_shared_contact_profiles', value: j({ [C2]: { displayName: 'Selber' } }) },
      { op: 'reapplyOwn' },
      { op: 'reapplyOwn' },
      { op: 'ownName', id: C2 },
      { op: 'ownName', id: K2, hint: j({ alId: 'Selber' }) },
      { op: 'removeFromCache', id: K1 },
      { op: 'removeFromCache', id: '' },
      { op: 'list' },
    ],
  },
];

type ZStep = Step & { hint?: string };

export const familyGuardians = {
  async build() {
    return withRig('people-family-guardians-3882z', GUARD_KEYS, async (rig) => {
      const anchors = await import('../../../src/app/lib/guardian-anchors');
      const read = await import('../../../src/app/lib/guardian-anchors-read');
      const ledger = await import('../../../src/app/lib/guardian-grant-ledger');
      const tier = await import('../../../src/app/lib/guardian-notify-tier');
      const scenarios = await play(rig, GUARD, commonOps(rig, () => ({})), async (step) => {
        switch (step.op) {
          case 'aLoad': return { ret: text(read.loadAnchors()) };
          case 'aIds': return { ret: text(anchors.getGuardianAnchorIds()) };
          case 'aHas': return { ret: text(anchors.isGuardianAnchored(step.id as string)) };
          case 'aAdd': return { ret: text(anchors.addGuardianAnchor(step.id as string)) };
          case 'aRevoke': return { ret: text(anchors.revokeUnusedGuardianAnchor(step.id as string, step.guardian as boolean)) };
          case 'admit': return { ret: text(ledger.admitGuardianGrant(step.subject as string, step.ts as string)) };
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      const subjectOf: Record<string, (id: string) => string> = {
        contact: ledger.contactGrantSubject, spacejoin: ledger.spaceJoinGrantSubject, groupjoin: ledger.groupJoinGrantSubject,
        groupcreate: ledger.groupCreateGrantSubject, calinvite: ledger.calendarInviteGrantSubject, setting: ledger.settingGrantSubject,
      };
      return {
        about: 'People: the guardian anchors, the grant ledger and the notify tier (3882z)',
        scenarios,
        subjects: SUBJECTS.map(([kind, id]) => ({ kind, id, subject: subjectOf[kind](id) })),
        tiers: TIERS.map(([local, server]) => ({ local: local === null ? null : String(local), server: server === null ? null : String(server), tier: tier.notifyTierOf(local, server) })),
      };
    });
  },
  async check(doc: Awaited<ReturnType<typeof familyGuardians.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-family-guardians', [['a replay was refused', (s) => s.op === 'admit' && s.ret === 'false']]);
  },
};

export const familyChildren = {
  async build() {
    return withRig('people-family-children-3882z', [...CHILD_KEYS, 'aregoland_shared_contact_profiles'], async (rig) => {
      const c = await import('../../../src/app/lib/guardian-children');
      const { childDeviceAliases } = await import('../../../src/app/lib/child-device-aliases');
      const { loadSharedContactProfiles } = await import('../../../src/app/lib/shared-contact-profiles');
      const hintOf = (s: ZStep) => (s.hint ? JSON.parse(s.hint) : undefined);
      const listRows = () => c.loadLinkedChildren();
      const scenarios = await play(rig, CHILDREN, commonOps(rig, () => ({})), async (raw) => {
        const step = raw as ZStep;
        const id = step.id as string;
        switch (step.op) {
          case 'list': return { ret: text(c.loadLinkedChildren()) };
          case 'profiles': return { ret: text(c.loadChildProfiles()) };
          case 'pGet': { const inn = give({ aliases: childDeviceAliases(id, hintOf(step)) }); return { in: inn, ret: text(c.getChildProfile(id, hintOf(step)) ?? null) }; }
          case 'pWrite': return { ret: text(c.writeChildProfileEntry(id, JSON.parse(step.patch as string))) };
          case 'pMerge': return { ret: text(c.mergeIncomingChildProfile(id, JSON.parse(step.entry as string))) };
          case 'pRemove': return { ret: text(c.removeChildProfileLocal(id)) };
          case 'reapplyProfiles': { const inn = give({ aliases: c.childAliasMap(listRows()) }); c.reapplyChildProfilesToCache(); return { in: inn, ret: null }; }
          case 'reapplyOwn': { const inn = give({ aliases: c.childAliasMap(listRows()), shared: j(loadSharedContactProfiles()) }); c.reapplyChildOwnNamesToCache(); return { in: inn, ret: null }; }
          case 'save': {
            const rawList = JSON.parse(step.raw as string);
            const inn = give({ aliases: c.childAliasMap(c.rawChildRows(rawList)), shared: j(loadSharedContactProfiles()) });
            c.saveLinkedChildrenFromServer(rawList);
            return { in: inn, ret: null };
          }
          case 'removeFromCache': c.removeLinkedChildFromCache(id); return { ret: null };
          case 'persons': return { ret: text(c.loadLinkedChildPersons()) };
          case 'isMy': return { ret: text(c.isMyChild(id)) };
          case 'selfDetermined': return { ret: text(c.isLinkedChildSelfDetermined(id)) };
          case 'ownGiven': { const inn = give({ aliases: c.childAliasMap(listRows(), true) }); return { in: inn, ret: text(c.ownChildGivenName(id)) }; }
          case 'displayName': return { ret: text(c.getChildDisplayName(id)) };
          case 'ownName': { const inn = give({ aliases: childDeviceAliases(id, hintOf(step)), shared: j(loadSharedContactProfiles()) }); return { in: inn, ret: text(c.childOwnName(id, hintOf(step))) }; }
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: "People: the guardian's children cache and child profiles (3882z)", scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof familyChildren.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-family-children', [['nothing was saved', (s) => s.op === 'save']]);
  },
};
