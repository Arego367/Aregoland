/**
 * The moments' feed store (N2, card 11 11.8, 4000b): the record
 * `aregoland_moments` with its recipient table
 * `aregoland_moments_recipients`, the cap and the fair warm choice for the
 * cold archive, the tombstones `aregoland_moments_removed`, the queues
 * `aregoland_moments_pending_<room>`, the readers and moderation rules and
 * the own writers of `moments.ts` — written by the web app's own functions,
 * step by step: the writers, what the readers make of stored texts other
 * versions or broken stores left (foreign members, wrong types, broken
 * JSON), callers' values that make the code throw, a store that refuses.
 *
 * The clock moves one minute per step unless a step sets `now`. Callers'
 * values stand in the step's `args` as JSON TEXT (`undefined` = left out),
 * the moment or id a `@` reference named in `resolved`; every answer is
 * recorded as JSON TEXT, and a text longer than 10,000 characters
 * as its length and SHA-256. `proven` holds what `isSenderAccountProven`
 * answers for every pair of devices the steps name (no contact book, no
 * proofs: a device is its own account only); the groups are raw records the
 * core's groups part reads.
 *
 * In a process of its own (`isolated.ts`): `moments.ts` pulls in the
 * distributor, the receipts and the moments database.
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_circle_moment_feed.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';
import { makeIndexedDB } from '../../../tests/harness/fake-indexeddb.mjs';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;

const KEYS = ['aregoland_moments', 'aregoland_moments_recipients', 'aregoland_moments_removed'] as const;
const PENDING = 'aregoland_moments_pending_';
const DEVICES = ['dev-me', 'dev-ben', 'dev-cara', 'dev-dora', 'dev-emil', 'dev-fritz', ''] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const ME = { deviceId: 'dev-me', name: 'Ich' };
const R3 = [{ deviceId: 'dev-ben', name: 'Ben' }, { deviceId: 'dev-cara', name: 'Cara' }, { deviceId: 'dev-dora', name: 'Dora' }];
const R3b = [{ deviceId: 'dev-ben', name: 'Ben' }, { deviceId: 'dev-emil', name: 'Emil' }, { deviceId: 'dev-fritz', name: 'Fritz' }];
const R2 = [{ deviceId: 'dev-ben', name: 'Ben' }, { deviceId: 'dev-cara', name: 'Cara' }];

/** A stored moment. */
function mk(id: string, at: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, authorDeviceId: 'dev-ben', authorName: 'Ben', text: `Text ${id}`, createdAt: iso(at), updatedAt: iso(at), recipients: R2, ...extra };
}

const GROUPS = j({
  'grp-a': [
    { deviceId: 'dev-me', displayName: 'Ich', role: 'owner' },
    { deviceId: 'dev-ben', displayName: 'Ben', role: 'member' },
    { deviceId: 'dev-cara', displayName: 'Cara' },
  ],
  'grp-b': [
    { deviceId: 'dev-ben', displayName: 'Ben', role: 'owner' },
    { deviceId: 'dev-dora', displayName: 'Dora', role: 'member' },
  ],
});

const post = (id: string, moment: Record<string, unknown>) => ({ kind: 'post', momentId: id, moment });
const react = (id: string, at: number, on: boolean) => ({ kind: 'react', momentId: id, msg: { _t: 'moment_react', momentId: id, deviceId: 'dev-me', name: 'Ich', on, at: iso(at) } });
const comment = (id: string, cid: string) => ({ kind: 'comment', momentId: id, msg: { _t: 'moment_comment', momentId: id, comment: { id: cid, authorDeviceId: 'dev-me', authorName: 'Ich', text: 'Hi', createdAt: iso(T0) } } });
const revoke = (id: string, groupId?: string) => ({ kind: 'revoke', momentId: id, msg: { _t: 'moment_revoke', momentId: id, authorDeviceId: 'dev-me' }, ...(groupId ? { groupId } : {}) });

const many = (n: number, group: (i: number) => string | undefined, extra: (i: number) => Record<string, unknown> = () => ({})) =>
  Array.from({ length: n }, (_, i) => mk(`c${String(i).padStart(3, '0')}`, T0 - i * MIN, { ...(group(i) ? { groupId: group(i) } : {}), ...extra(i) }));

const SCENARIOS: Scenario[] = [
  {
    name: 'own-writers',
    steps: [
      { op: 'load' },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'Erster', recipients: R3, groupId: 'grp-a', moderators: ['dev-me', 5, '', '  ', 'dev-me', 'dev-ben'] } },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'Familie', recipients: R2, family: true, place: { lat: 50.827349, lon: 6.900123 }, tags: [' Ostsee ', 'ostsee', 5, 'Strand \n Tag', '', 'ÄRGER', 'ärger'] } },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'Ohne Gruppe', recipients: R3, moderators: ['dev-me'], place: { lat: 91, lon: 1 }, tags: Array.from({ length: 25 }, (_, i) => `w${i}${'x'.repeat(i === 3 ? 70 : 0)}`) } },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'Andere Runde', recipients: R3b, groupId: 'grp-b', moderators: [], place: { lat: '50', lon: 6 }, tags: 'nein' } },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'Gleiche Runde', recipients: R3, groupId: 'grp-a', keepSmall: true, place: { lat: -33.8688197, lon: 151.2092955 } } },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'Bild', recipients: R3, groupId: 'grp-a', photo: 'data:image/jpeg;base64,AAAA' } },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'Klein', recipients: R3, photo: 'data:image/jpeg;base64,BBBB', keepSmall: true } },
      { op: 'load' },
      { op: 'heart', id: '@0', me: ME, on: true },
      { op: 'heart', id: '@0', me: ME, on: false },
      { op: 'heart', id: '@0', me: { deviceId: 'dev-ben', name: 'Ben' }, on: true },
      { op: 'heart', id: 'niemand', me: ME, on: true },
      { op: 'comment', id: '@0', me: ME, text: '  Hallo  ' },
      { op: 'comment', id: '@0', me: ME, text: ' \n ' },
      { op: 'comment', id: '@1', me: { deviceId: 'dev-cara', name: 'Cara' }, text: 'Schön' },
      { op: 'comment', id: 'niemand', me: ME, text: 'x' },
      { op: 'load' },
      { op: 'sendingGroup', id: '@0' },
      { op: 'sendingGroup', id: '@1' },
      { op: 'sendingGroup', id: 'niemand' },
      { op: 'sendingGroup', id: '' },
      { op: 'remove', id: '@1' },
      { op: 'remove', id: 'niemand' },
      { op: 'load' },
      // A full store: nothing lies, nothing is told.
      { op: 'full', on: true },
      { op: 'heart', id: '@0', me: ME, on: true },
      { op: 'comment', id: '@0', me: ME, text: 'voll' },
      { op: 'add', input: { authorDeviceId: 'dev-me', authorName: 'Ich', text: 'Voll', recipients: R3b } },
      { op: 'remove', id: '@0' },
      { op: 'full', on: false },
      { op: 'load' },
      { op: 'remove', id: '@0' },
      { op: 'load' },
    ],
  },
  {
    name: 'stored-forms',
    steps: [
      { op: 'raw', key: 'aregoland_moments', value: '{kaputt' },
      { op: 'load' },
      { op: 'heart', id: 'a', me: ME, on: true },
      { op: 'raw', key: 'aregoland_moments', value: j({ id: 'a' }) },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_moments', value: '' },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_moments', value: j([5, 'x', { id: 'a', createdAt: iso(T0) }, [1]]) },
      { op: 'load' },
      { op: 'heart', id: 'a', me: ME, on: true },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_moments', value: j([{ id: 'a', createdAt: iso(T0) }, null]) },
      { op: 'heart', id: 'a', me: ME, on: true },
      { op: 'remove', id: 'a' },
      { op: 'raw', key: 'aregoland_moments', value: j([null, { id: 'a' }]) },
      { op: 'comment', id: 'a', me: ME, text: 'x' },
      { op: 'removeGroup', groupId: 'grp-a' },
      // createdAt that is no string: the sort throws where it is the receiver.
      { op: 'raw', key: 'aregoland_moments', value: j([{ id: 'a', createdAt: 5 }, { id: 'b', createdAt: iso(T0) }]) },
      { op: 'heart', id: 'b', me: ME, on: true },
      { op: 'raw', key: 'aregoland_moments', value: j([{ id: 'a', createdAt: iso(T0) }, { id: 'b', createdAt: 5 }, { id: 'c' }, { id: 'd', createdAt: null }]) },
      { op: 'heart', id: 'a', me: ME, on: true },
      { op: 'raw', key: 'aregoland_moments', value: j([{ id: 'a', createdAt: iso(T0) }, { id: 'b', createdAt: ['x'] }]) },
      { op: 'heart', id: 'a', me: ME, on: true },
      { op: 'raw', key: 'aregoland_moments', value: j([{ id: 'b', createdAt: { t: 1 } }, { id: 'a', createdAt: 'Z' }, { id: 'c', createdAt: 'a' }, { id: 'd', createdAt: '2026-10-21' }, { id: 'e', createdAt: '2026-10-21T12:00:00.000Z' }, { id: 'f', createdAt: '' }]) },
      { op: 'heart', id: 'e', me: ME, on: true },
      { op: 'load' },
      // The recipient table: missing lists, foreign values, a name of Object.prototype.
      { op: 'raw', key: 'aregoland_moments_recipients', value: j({ 'rl-1': R3, 'rl-2': 'x', 'rl-3': { 0: 'a' }, __proto__x: R2, constructor: R3b, 7: R2 }) },
      { op: 'raw', key: 'aregoland_moments', value: j([mk('r1', T0, { recipients: undefined, recipientsRef: 'rl-1' }), mk('r2', T0 - MIN, { recipients: undefined, recipientsRef: 'rl-2' }), mk('r3', T0 - 2 * MIN, { recipients: undefined, recipientsRef: 'rl-9' }), mk('r4', T0 - 3 * MIN, { recipients: undefined, recipientsRef: 'constructor' }), mk('r5', T0 - 4 * MIN, { recipients: undefined, recipientsRef: 'toString' }), mk('r6', T0 - 5 * MIN, { recipients: undefined, recipientsRef: 7 }), mk('r7', T0 - 6 * MIN, { recipients: undefined, recipientsRef: '7' }), mk('r8', T0 - 7 * MIN, { recipientsRef: 'rl-1' })]) },
      { op: 'load' },
      { op: 'heart', id: 'r2', me: ME, on: true },
      { op: 'raw', key: 'aregoland_moments_recipients', value: '[1,2]' },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_moments_recipients', value: '{kaputt' },
      { op: 'load' },
      { op: 'heart', id: 'r1', me: ME, on: true },
      { op: 'raw', key: 'aregoland_moments_recipients', value: null },
      { op: 'raw', key: 'aregoland_moments', value: j([mk('s1', T0, { recipients: 'abc' }), mk('s2', T0 - MIN, { recipients: [1, 2, 3] }), mk('s3', T0 - 2 * MIN, { recipients: [null, null, null, null] }), mk('s4', T0 - 3 * MIN, { recipients: [{ name: 'x', deviceId: 'y' }, 2, 3] }), mk('s5', T0 - 4 * MIN, { recipients: [{ deviceId: 'y', name: 'x' }, 2, 3] })]) },
      { op: 'heart', id: 's1', me: ME, on: true },
      { op: 'load' },
      // A recipient table whose hash key is taken by another list (`-1`).
      { op: 'raw', key: 'aregoland_moments_recipients', value: '@COLLIDE@' },
      { op: 'raw', key: 'aregoland_moments', value: j([mk('t1', T0, { recipients: R3 }), mk('t2', T0 - MIN, { recipients: R3b })]) },
      { op: 'heart', id: 't1', me: ME, on: true },
      { op: 'load' },
      // Hearts and comments in other forms.
      { op: 'raw', key: 'aregoland_moments', value: j([mk('h1', T0, { hearts: 'xy' }), mk('h2', T0 - MIN, { hearts: {} }), mk('h3', T0 - 2 * MIN, { hearts: [null] }), mk('h4', T0 - 3 * MIN, { hearts: [{ deviceId: 'dev-me', at: 5, on: true }, { deviceId: 'dev-ben', at: 'zz' }, { at: '1' }, 7, { deviceId: 'dev-me', at: '9' }] }), mk('h5', T0 - 4 * MIN, { hearts: { length: 2 } }), mk('h6', T0 - 5 * MIN, { hearts: [], removedBy: { name: 'Ich', at: iso(T0) } }), mk('h7', T0 - 6 * MIN, { hearts: [{ deviceId: 'dev-me', name: 'Ich', at: '2099-01-01T00:00:00.000Z', on: true }] }), mk('h8', T0 - 7 * MIN, { hearts: 0 }), mk('h9', T0 - 8 * MIN, { hearts: '' })]) },
      ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8', 'h9'].map((id) => ({ op: 'heart', id, me: ME, on: true })),
      { op: 'load' },
      { op: 'raw', key: 'aregoland_moments', value: j([mk('k1', T0, { comments: [{ id: 'z', createdAt: 5 }, { id: 'y' }, { id: 'x', createdAt: 'b' }, { id: 'z', createdAt: 'a' }, { createdAt: { a: 1 } }, 'str'] }), mk('k2', T0 - MIN, { comments: [null] }), mk('k3', T0 - 2 * MIN, { comments: 'ab' }), mk('k4', T0 - 3 * MIN, { comments: {} }), mk('k5', T0 - 4 * MIN, { comments: [{ id: 'q', createdAt: '2099-01-01T00:00:00.000Z' }, { id: 'p', createdAt: '2099-01-01T00:00:00.000Z' }] })]) },
      ...['k1', 'k2', 'k3', 'k4', 'k5'].map((id) => ({ op: 'comment', id, me: ME, text: 'Neu' })),
      { op: 'load' },
      { op: 'comment', id: 'k1', me: ME, text: 5 },
      { op: 'heart', id: 5, me: ME, on: true },
      { op: 'raw', key: 'aregoland_moments', value: j([{ id: 5, createdAt: iso(T0) }, { id: '5', createdAt: iso(T0) }]) },
      { op: 'heart', id: 5, me: ME, on: true },
      { op: 'remove', id: '5' },
      { op: 'load' },
      // Readers on a caller's moment.
      ...[null, {}, { removedBy: 0 }, { removedBy: { name: 'x' } }, { mediaId: 'mm' }, { photo: 'p' }, { video: '' }, { mediaKind: 'video', photo: 'p' }, { video: 'v', photo: 'p' }, { groupId: 'grp-a' }, { groupId: 'grp-a', groupIdVetted: true }, { groupId: 5, groupIdVetted: true }, { groupId: '', groupIdVetted: 1 }, { hearts: [{ on: false }, { on: true }, {}, { on: 0 }] }].map((moment) => ({ op: 'readers', moment })),
    ],
  },
  {
    name: 'groups',
    steps: [
      { op: 'raw', key: 'aregoland_group_members', value: GROUPS },
      { op: 'raw', key: 'aregoland_moments', value: j([
        mk('g1', T0, { groupId: 'grp-a', groupIdVetted: true, moderators: ['dev-me'] }),
        mk('g2', T0 - MIN, { groupId: 'grp-a', moderators: ['dev-me'] }),
        mk('g3', T0 - 2 * MIN, { groupIdClaimed: 'grp-a' }),
        mk('g4', T0 - 3 * MIN, { groupIdClaimed: 'grp-x', authorDeviceId: 'dev-emil' }),
        mk('g5', T0 - 4 * MIN, { groupId: 'grp-b', groupIdVetted: true, groupIdClaimed: 'grp-a' }),
        mk('g6', T0 - 5 * MIN, { family: true, recipients: [{ deviceId: 'dev-ben', name: 'Ben' }, { deviceId: 'dev-cara', name: 'Cara' }] }),
        mk('g7', T0 - 6 * MIN, { authorDeviceId: 'dev-me', recipients: [{ deviceId: 'dev-ben', name: 'Ben' }, { deviceId: 'dev-cara', name: 'Cara' }] }),
        mk('g8', T0 - 7 * MIN, { authorDeviceId: 'dev-me', recipients: [{ deviceId: 'dev-ben', name: 'Ben' }] }),
        mk('g9', T0 - 8 * MIN, { authorDeviceId: 'dev-me', recipients: [{ deviceId: 'dev-dora', name: 'Dora' }, { deviceId: 'dev-ben', name: 'Ben' }] }),
        mk('g10', T0 - 9 * MIN, { authorDeviceId: 'dev-emil', recipients: [{ deviceId: 'dev-ben', name: 'Ben' }] }),
        mk('g11', T0 - 10 * MIN, { recipients: [] }),
        mk('g12', T0 - 11 * MIN, { authorDeviceId: 'dev-me', recipients: [{ deviceId: 'dev-cara', name: 'Cara' }, null, { name: 'x' }] }),
        mk('g13', T0 - 12 * MIN, { groupIdClaimed: 'grp-b', groupIdVetted: true }),
        mk('g14', T0 - 13 * MIN, { groupIdClaimed: 'grp-b', authorDeviceId: 'dev-dora' }),
      ]) },
      ...['dev-me', 'dev-ben', '', null].flatMap((deviceId) => [
        { op: 'mayMod', moment: '@g1', deviceId },
        { op: 'mayModGroup', groupId: 'grp-a', deviceId },
        { op: 'mayModGroup', groupId: 'grp-b', deviceId },
      ]),
      { op: 'mayMod', moment: '@g2', deviceId: 'dev-me' },
      { op: 'mayMod', moment: { groupId: 'grp-a', groupIdVetted: true }, deviceId: 'dev-me' },
      { op: 'mayMod', moment: { groupId: 'grp-a', groupIdVetted: true, moderators: 'dev-me' }, deviceId: 'dev-me' },
      { op: 'mayMod', moment: { groupId: 'grp-a', groupIdVetted: true, moderators: [5, 'dev-ben', 'dev-me'] }, deviceId: 'dev-me' },
      { op: 'mayMod', moment: { groupId: 'grp-b', groupIdVetted: true, moderators: ['dev-ben'] }, deviceId: 'dev-ben' },
      { op: 'mayMod', moment: { groupId: 'grp-b', groupIdVetted: true, moderators: ['dev-ben'] }, deviceId: 'dev-dora' },
      { op: 'mayMod', moment: { groupId: 'grp-z', groupIdVetted: true, moderators: ['dev-me'] }, deviceId: 'dev-me' },
      { op: 'mayMod', moment: null, deviceId: 'dev-me' },
      { op: 'mayModGroup', groupId: 'grp-z', deviceId: 'dev-me' },
      { op: 'mayModGroup', groupId: null, deviceId: 'dev-me' },
      { op: 'revet' },
      { op: 'load' },
      { op: 'revet' },
      { op: 'assign', candidates: [] },
      { op: 'assign', candidates: [
        { groupId: 'grp-a', roundDeviceIds: ['dev-me', 'dev-ben', 'dev-cara'], memberDeviceIds: [['dev-ben'], ['dev-cara']] },
        { groupId: 'grp-b', roundDeviceIds: ['dev-me', 'dev-ben', 'dev-dora'], memberDeviceIds: [['dev-ben', 'dev-ben2'], ['dev-dora']] },
        { groupId: '', roundDeviceIds: ['dev-me', 'dev-ben'], memberDeviceIds: [['dev-ben']] },
        { groupId: 'grp-e', roundDeviceIds: ['dev-me'], memberDeviceIds: [] },
        null,
      ] },
      { op: 'load' },
      { op: 'assign', candidates: [
        { groupId: 'grp-c', roundDeviceIds: ['dev-me', 'dev-cara', 'dev-ben'], memberDeviceIds: [['dev-cara'], ['dev-x']] },
        { groupId: 'grp-d', roundDeviceIds: ['dev-me', 'dev-cara', 'dev-ben'], memberDeviceIds: [['dev-cara']] },
        { groupId: 'grp-f', roundDeviceIds: ['dev-emil', 'dev-ben'], memberDeviceIds: [['dev-ben']] },
      ] },
      { op: 'load' },
      { op: 'assign', candidates: [{ groupId: 'grp-c', roundDeviceIds: ['dev-me', 'dev-cara'], memberDeviceIds: [['dev-cara']] }] },
      { op: 'assign', candidates: 'x' },
      // The move takes the claim along; the queues stay.
      { op: 'pAdd', room: 'r1', item: post('g1', mk('g1', T0, { groupId: 'grp-a', recipients: R3 })) },
      { op: 'pAdd', room: 'r1', item: react('g7', T0, true) },
      { op: 'pAdd', room: 'r2', item: react('g2', T0, true) },
      { op: 'pAdd', room: 'r2', item: revoke('gx', 'grp-a') },
      { op: 'pAdd', room: 'r3', item: revoke('gy', 'grp-b') },
      { op: 'pAdd', room: 'r3', item: post('gz', mk('gz', T0, { groupId: 'grp-b' })) },
      { op: 'move', from: 'grp-a', to: 'grp-c' },
      { op: 'move', from: 'grp-a', to: 'grp-c' },
      { op: 'move', from: 'grp-c', to: 'grp-c' },
      { op: 'move', from: '', to: 'grp-c' },
      { op: 'load' },
      { op: 'sendingGroup', id: 'g1' },
      { op: 'removeGroup', groupId: 'grp-c' },
      { op: 'load' },
      { op: 'pRooms' },
      { op: 'removeGroup', groupId: 'grp-c' },
      { op: 'removeGroup', groupId: '' },
      { op: 'removeGroupPending', groupId: 'grp-b' },
      { op: 'removeGroupPending', groupId: 'grp-a' },
      { op: 'removeGroupPending', groupId: '' },
      { op: 'pRooms' },
      { op: 'full', on: true },
      { op: 'move', from: 'grp-b', to: 'grp-q' },
      { op: 'removeGroup', groupId: 'grp-b' },
      { op: 'revet' },
      { op: 'full', on: false },
      { op: 'load' },
      // A group record that makes the members' reader throw.
      { op: 'raw', key: 'aregoland_group_members', value: j({ 'grp-a': 'kaputt', 'grp-b': [null] }) },
      { op: 'raw', key: 'aregoland_moments', value: j([mk('v1', T0, { groupIdClaimed: 'grp-a' })]) },
      { op: 'revet' },
      { op: 'mayModGroup', groupId: 'grp-b', deviceId: 'dev-me' },
      { op: 'raw', key: 'aregoland_moments', value: j([mk('v1', T0, { groupIdClaimed: 'grp-q' }), null]) },
      { op: 'revet' },
      { op: 'assign', candidates: [{ groupId: 'grp-a', roundDeviceIds: ['dev-ben'], memberDeviceIds: [['dev-cara']] }] },
      { op: 'move', from: 'grp-q', to: 'grp-r' },
      { op: 'removeGroup', groupId: 'grp-q' },
    ],
  },
  {
    name: 'queues',
    steps: [
      { op: 'pRooms' },
      { op: 'pLoad', room: 'r1' },
      { op: 'pAdd', room: 'r1', item: post('m1', mk('m1', T0, { recipients: R3 })), ack: 'ack-1' },
      { op: 'pAdd', room: 'r1', item: post('m1', mk('m1', T0 + MIN, { recipients: R3 })) },
      { op: 'pAdd', room: 'r1', item: react('m1', T0, true) },
      { op: 'pAdd', room: 'r1', item: react('m1', T0 + MIN, false), ack: 'ack-2' },
      { op: 'pAdd', room: 'r1', item: comment('m1', 'c1') },
      { op: 'pAdd', room: 'r1', item: comment('m1', 'c2') },
      { op: 'pAdd', room: 'r1', item: comment('m1', 'c1'), ack: '' },
      { op: 'pAdd', room: 'r1', item: post('m2', mk('m2', T0, { recipients: R3b })) },
      { op: 'pLoad', room: 'r1' },
      { op: 'pRemove', room: 'r1', item: react('m1', T0, false) },
      { op: 'pRemove', room: 'r1', item: react('m1', T0 + MIN, false) },
      { op: 'pRemove', room: 'r1', item: post('m1', mk('m1', T0, { recipients: R3 })) },
      { op: 'pEnd', room: 'r1', item: post('m2', mk('m2', T0, {})), nowAt: T0 + 5 * MIN },
      { op: 'pEnd', room: 'r1', item: post('m1', mk('m1', T0 + MIN, {})) },
      { op: 'pEnd', room: 'r1', item: comment('m9', 'c9') },
      { op: 'pLoad', room: 'r1' },
      { op: 'pAdd', room: 'r1', item: revoke('m1') },
      { op: 'pLoad', room: 'r1' },
      { op: 'pRemove', room: 'r1', item: revoke('m1') },
      { op: 'pAdd', room: 'r2', item: post('m3', mk('m3', T0, { recipients: R3 })) },
      { op: 'pRooms' },
      { op: 'pDrop', id: 'm3' },
      { op: 'pDrop', id: '' },
      { op: 'pDrop', id: 'm2' },
      { op: 'pRooms' },
      { op: 'pWrite', room: 'r4', items: [react('m4', T0, true), post('m4', mk('m4', T0, { recipients: R3b }))] },
      { op: 'pLoad', room: 'r4' },
      { op: 'pWrite', room: 'r4', items: [] },
      { op: 'pWrite', room: 'r5', items: [] },
      { op: 'pRooms' },
      // The cap: the new entry is refused, a revoke always waits.
      { op: 'raw', key: `${PENDING}r6`, value: j(Array.from({ length: 200 }, (_, i) => comment('m5', `x${i}`))) },
      { op: 'pAdd', room: 'r6', item: comment('m5', 'neu') },
      { op: 'pAdd', room: 'r6', item: comment('m5', 'x7') },
      { op: 'pAdd', room: 'r6', item: revoke('m6') },
      { op: 'pAdd', room: 'r6', item: comment('m5', 'neu') },
      { op: 'raw', key: `${PENDING}r6`, value: null },
      // Stored forms of other versions.
      { op: 'raw', key: `${PENDING}r7`, value: '{kaputt' },
      { op: 'pLoad', room: 'r7' },
      { op: 'pAdd', room: 'r7', item: react('m7', T0, true) },
      { op: 'raw', key: `${PENDING}r7`, value: j({ a: 1 }) },
      { op: 'pLoad', room: 'r7' },
      { op: 'raw', key: `${PENDING}r7`, value: j([null, 5]) },
      { op: 'pLoad', room: 'r7' },
      { op: 'pAdd', room: 'r7', item: react('m7', T0, true) },
      { op: 'pAdd', room: 'r7', item: revoke('m7') },
      { op: 'pRemove', room: 'r7', item: revoke('m7') },
      { op: 'pDrop', id: 'm7' },
      { op: 'removeGroupPending', groupId: 'grp-a' },
      { op: 'raw', key: `${PENDING}r7`, value: j([{ kind: 'comment', momentId: 'm7' }, { kind: 'post', momentId: 'm8', moment: 'text' }, { kind: 'post', momentId: 'm9', moment: { recipientsRef: 'rl-x' } }, { kind: 'react', momentId: 'm7', msg: null }, { kind: 'post', momentId: 'm8' }]) },
      { op: 'pLoad', room: 'r7' },
      { op: 'pAdd', room: 'r7', item: react('m7', T0, true) },
      { op: 'raw', key: `${PENDING}r7`, value: j([{ kind: 'react', momentId: 'm7', msg: null, _receipt: [1] }, { kind: 'react', momentId: 'm7', _receipt: 'x' }, { kind: 'post', momentId: 'm8', moment: { updatedAt: 5 } }, { kind: 'post', momentId: 'm8' }]) },
      { op: 'pRemove', room: 'r7', item: react('m7', T0, true) },
      { op: 'pLoad', room: 'r7' },
      { op: 'pEnd', room: 'r7', item: { kind: 'react', momentId: 'm7' }, nowAt: T0 },
      { op: 'pEnd', room: 'r7', item: { kind: 'post', momentId: 'm8' }, nowAt: T0 },
      { op: 'pLoad', room: 'r7' },
      { op: 'pAdd', room: 'r7', item: { kind: 'comment', momentId: 'm7', msg: {} } },
      { op: 'pAdd', room: 'r7', item: { kind: 'comment', momentId: 'm7', msg: { comment: { id: 5 } } } },
      { op: 'pAdd', room: 'r7', item: { kind: 'odd', momentId: { a: 1 } } },
      { op: 'pAdd', room: 'r7', item: { kind: 'odd', momentId: '[object Object]' } },
      { op: 'pLoad', room: 'r7' },
      // A full store: the queue lies on the shelf, the reader reads the store.
      { op: 'full', on: true },
      { op: 'pAdd', room: 'r8', item: react('m8', T0, true) },
      { op: 'pLoad', room: 'r8' },
      { op: 'pRooms' },
      { op: 'pAdd', room: 'r8', item: revoke('m8') },
      { op: 'pWrite', room: 'r7', items: [] },
      { op: 'full', on: false },
      { op: 'pRooms' },
      { op: 'pLoad', room: 'r8' },
    ],
  },
  {
    name: 'tombstones',
    steps: [
      { op: 'tomb', id: 'm1' },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'm1', authorDeviceId: 'dev-ben' }, peer: 'dev-ben' },
      { op: 'tomb', id: 'm1' },
      { op: 'tomb', id: 'm1', author: 'dev-ben' },
      { op: 'tomb', id: 'm1', author: 'dev-cara' },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'm2', authorDeviceId: 'dev-ben' }, peer: 'dev-cara' },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'm3', authorDeviceId: 'dev-ben', removedBy: { name: 'x' } }, peer: 'dev-ben' },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'm4', authorDeviceId: 5 }, peer: 'dev-ben' },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'm1', authorDeviceId: 'dev-dora' }, peer: 'dev-dora' },
      { op: 'tomb', id: 'm1', author: 'dev-ben' },
      { op: 'tomb', id: 'm1', author: 'dev-dora' },
      { op: 'tomb', id: '' },
      { op: 'tomb', id: 'm2' },
      { op: 'raw', key: 'aregoland_moments_removed', value: j({
        a: T0 - DAY, b: { at: T0 - 61 * DAY }, c: { at: 'x' }, d: { at: T0, author: 5 }, e: { at: T0 - 60 * DAY + 2 * MIN }, f: null, g: 'str',
        h: { at: T0, author: 'dev-me', more: 1 }, 7: T0, __proto__x: { at: T0 }, constructor: { at: T0, author: 'dev-ben' },
      }).replace('"__proto__x"', '"__proto__"') },
      ...['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', '7', '__proto__', 'constructor', 'toString', 'at', 'author', 'hasOwnProperty', 'valueOf', 'length'].map((id) => ({ op: 'tomb', id, author: 'dev-me' })),
      { op: 'tomb', id: 'constructor' },
      { op: 'tomb', id: 'constructor', author: 'dev-ben' },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'n1', authorDeviceId: 'dev-me' }, peer: 'dev-me' },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: '__proto__', authorDeviceId: 'dev-me' }, peer: 'dev-me' },
      { op: 'tomb', id: '__proto__', author: 'dev-ben' },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'constructor', authorDeviceId: 'dev-me' }, peer: 'dev-me' },
      { op: 'raw', key: 'aregoland_moments_removed', value: '[1]' },
      { op: 'tomb', id: '0' },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'n2', authorDeviceId: 'dev-me' }, peer: 'dev-me' },
      { op: 'raw', key: 'aregoland_moments_removed', value: '{kaputt' },
      { op: 'tomb', id: 'n2' },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'n3', authorDeviceId: 'dev-me' }, peer: 'dev-me' },
      // The cap: the oldest fall first.
      { op: 'raw', key: 'aregoland_moments_removed', value: j(Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`o${i}`, T0 - (i % 7) * MIN - i]))) },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'n4', authorDeviceId: 'dev-me' }, peer: 'dev-me' },
      { op: 'tomb', id: 'o499' },
      { op: 'tomb', id: 'o0' },
      { op: 'full', on: true },
      { op: 'revokeUnknown', msg: { _t: 'moment_revoke', momentId: 'n5', authorDeviceId: 'dev-me' }, peer: 'dev-me' },
      { op: 'tomb', id: 'n5' },
      { op: 'full', on: false },
      { op: 'tomb', id: 'n5' },
    ],
  },
  {
    name: 'cap',
    steps: [
      { op: 'fair', all: [], cap: 5 },
      { op: 'fair', all: [mk('a1', T0, { groupId: 'A' }), mk('a2', T0 - MIN, { groupId: 'A' }), mk('b1', T0 - 2 * MIN, { groupId: 'B' }), mk('n1', T0 - 3 * MIN)], cap: 10 },
      { op: 'fair', all: [
        ...Array.from({ length: 6 }, (_, i) => mk(`a${i}`, T0 - i * 3 * MIN, { groupId: 'A' })),
        ...Array.from({ length: 3 }, (_, i) => mk(`b${i}`, T0 - (i * 3 + 1) * MIN, { groupId: 'B' })),
        mk('c0', T0 - 2 * MIN, { groupId: 'C' }),
        mk('n0', T0 - 40 * MIN),
        null, { createdAt: iso(T0) }, mk('', T0),
      ], cap: 7 },
      { op: 'fair', all: [mk('x1', T0, { groupId: 'A' }), mk('x2', T0, { groupId: 'A' }), mk('x3', T0, { groupId: 'B' }), mk('x1', T0 - MIN, { groupId: 'B' }), mk('y', T0, { groupId: 5 }), mk('z', T0, { groupId: '5' })], cap: 3 },
      { op: 'fair', all: [mk('u1', T0, { createdAt: undefined }), mk('u2', T0, { groupId: 'A' }), mk('u3', T0, { groupId: 'A', createdAt: undefined })], cap: 2 },
      { op: 'fair', all: [mk('w1', T0, { createdAt: 5 }), mk('w2', T0)], cap: 1 },
      { op: 'fair', all: [mk('q1', T0), mk('q2', T0)], cap: 0 },
      // Over the cap: the drain moves the overflow, fair by group, into the archive.
      { op: 'raw', key: 'aregoland_moments', value: j([
        ...many(150, (i) => (i % 3 === 0 ? 'grp-q' : 'grp-l')),
        ...many(55, (i) => (i < 20 ? undefined : 'grp-s'), (i) => (i === 30 ? { photo: 'data:image/jpeg;base64,AA' } : {})).map((m) => ({ ...m, id: `d${m.id}`, createdAt: iso(T0 - DAY - Date.parse(m.createdAt as string) + T0) })),
      ]) },
      { op: 'load' },
      { op: 'drainPick' },
      { op: 'heart', id: 'c000', me: ME, on: true },
      { op: 'settle' },
      { op: 'load' },
      { op: 'drain' },
      { op: 'archiveWarm', ids: ['c001', 'c002', 'niemand', '', 'dc030'] },
      { op: 'load' },
      { op: 'archiveWarm', ids: [] },
      { op: 'remove', id: 'c003' },
      { op: 'settle' },
      { op: 'removeGroup', groupId: 'grp-l' },
      { op: 'settle' },
      { op: 'move', from: 'grp-q', to: 'grp-w' },
      { op: 'settle' },
      { op: 'load' },
      { op: 'drain' },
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

const tick = () => new Promise((r) => setTimeout(r, 0));

export async function build() {
  const env = installEnv('circle-moment-feed-vectors');
  const hadIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { value: makeIndexedDB().indexedDB, configurable: true, writable: true });
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  // The ids the web drew in a step (`newMomentId`: 12 random bytes) — the core
  // asks the web for them (`freshId`), the rig answers from here.
  const draws: string[] = [];
  const realRandom = crypto.getRandomValues.bind(crypto);
  Object.defineProperty(crypto, 'getRandomValues', {
    value: <T extends ArrayBufferView | null>(arr: T): T => {
      const out = realRandom(arr);
      if (arr && arr.byteLength === 12) draws.push(Buffer.from(arr.buffer, arr.byteOffset, 12).toString('hex'));
      return out;
    },
    configurable: true, writable: true,
  });
  try {
    const moments = await import('../../../src/app/lib/moments');
    const archive = await import('../../../src/app/lib/moment-archive');
    const receipts = await import('../../../src/app/lib/circle-receipts');
    const store = await import('../../../src/app/lib/local-store');
    const { isSenderAccountProven } = await import('../../../src/app/lib/task-invitations');
    const MINE = new Set([moments.MOMENTS_EVENT, receipts.CIRCLE_PENDING_CHANGED]);

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const rec = (v: string | null) => (v !== null && v.length > 10_000 ? { length: v.length, sha256: sha256hex(utf8(v)) } : v);
    const keysNow = () => {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith(PENDING) || (KEYS as readonly string[]).includes(k))) out.push(k);
      }
      return out.sort();
    };
    const committed = () => Object.fromEntries(keysNow().map((k) => [k, rec(localStorage.getItem(k))]));
    const shelved = () => {
      const names = new Set([...KEYS, ...store.listLocalKeys(PENDING)]);
      return Object.fromEntries([...names].sort().filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    };
    const text = (v: unknown) => (v === undefined ? null : rec(JSON.stringify(v)));
    const archived = async () => (await archive.readAllArchivedMoments()).map((m) => m.id).sort();
    // `@<n>`: the id of the feed's n-th moment now; `@<id>`: the stored moment of that id.
    const ref = (v: unknown): unknown => {
      if (typeof v !== 'string' || !v.startsWith('@')) return v;
      const feed = moments.loadMoments();
      if (/^@\d+$/.test(v)) return feed[Number(v.slice(1))]?.id;
      return feed.find((m) => m?.id === v.slice(1));
    };

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      await archive.deleteArchivedMoments((await archive.readAllArchivedMoments()).map((m) => m.id));
      const out = [];
      let i = 0;
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? T0 + i * MIN;
        i += 1;
        events.length = 0;
        draws.length = 0;
        let ret: unknown;
        const resolved: Record<string, unknown> = {};
        for (const k of ['id', 'moment']) if (k in step) resolved[k] = ref(step[k]);
        try {
          switch (step.op) {
            case 'raw': {
              let value = step.value as string | null;
              if (value === '@COLLIDE@') {
                // The table already holds another list under the key R3's list hashes to.
                localStorage.removeItem('aregoland_moments_recipients');
                const feedBefore = localStorage.getItem('aregoland_moments');
                const probe = [mk('p', T0, { recipients: R3 })];
                localStorage.setItem('aregoland_moments', JSON.stringify(probe));
                moments.setOwnMomentHeart('p', ME, true);
                const table = JSON.parse(localStorage.getItem('aregoland_moments_recipients') ?? '{}') as Record<string, unknown>;
                const key = Object.keys(table)[0];
                value = JSON.stringify({ [key]: R2 });
                if (feedBefore === null) localStorage.removeItem('aregoland_moments');
                else localStorage.setItem('aregoland_moments', feedBefore);
                step.value = value;
                events.length = 0;
              }
              if (value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, value);
              ret = undefined;
              break;
            }
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'load': ret = moments.loadMoments(); break;
            case 'add': ret = await moments.addOwnMoment(step.input as Parameters<typeof moments.addOwnMoment>[0]); break;
            case 'heart': ret = moments.setOwnMomentHeart(resolved.id as string, step.me as typeof ME, step.on as boolean); break;
            case 'comment': ret = moments.addOwnMomentComment(resolved.id as string, step.me as typeof ME, step.text as string); break;
            case 'remove': ret = moments.removeMomentLocal(resolved.id as string); await tick(); break;
            case 'removeGroup': ret = moments.removeGroupMomentsLocal(step.groupId as string); await tick(); break;
            case 'removeGroupPending': ret = moments.removeGroupMomentPendingLocal(step.groupId as string); break;
            case 'move': ret = moments.moveGroupMomentsLocal(step.from as string, step.to as string); await tick(); break;
            case 'assign': ret = moments.assignMissingMomentGroupIds(step.candidates as never); break;
            case 'revet': ret = moments.revetClaimedMomentGroups(); break;
            case 'sendingGroup': ret = moments.sendingGroupIdOfMoment(resolved.id as string); break;
            case 'readers': {
              const m = resolved.moment as never;
              ret = {
                removed: moments.isMomentRemoved(m), hasMedia: moments.momentHasMedia(m), kind: moments.momentMediaKind(m),
                modGroup: moments.moderationGroupIdOf(m), ...(m ? { active: moments.activeHearts(m) } : {}),
              };
              break;
            }
            case 'mayMod': ret = moments.mayModerateMoment(resolved.moment as never, step.deviceId as string); break;
            case 'mayModGroup': ret = moments.mayModerateGroup(step.groupId as string, step.deviceId as string); break;
            case 'tomb': ret = moments.isMomentTombstoned(step.id as string, step.author as string | undefined); break;
            case 'revokeUnknown': ret = moments.applyRemoteMomentRevoke(step.msg as never, step.peer as string); await tick(); break;
            case 'fair': ret = [...moments.fairWarmMomentIds(step.all as never, step.cap as number)]; break;
            case 'drainPick': ret = moments.loadMoments().length; break;
            case 'settle': for (let t = 0; t < 5; t++) await tick(); await moments.drainMomentOverflow(); ret = undefined; break;
            case 'drain': await moments.drainMomentOverflow(); ret = undefined; break;
            case 'archiveWarm': await moments.archiveWarmMoments(step.ids as string[]); ret = undefined; break;
            case 'pRooms': ret = moments.listMomentPendingRooms().sort(); break;
            case 'pLoad': ret = moments.loadMomentPending(step.room as string); break;
            case 'pAdd': ret = moments.addMomentPending(step.room as string, step.item as never, (step.ack as string | undefined) ?? null); break;
            case 'pWrite': ret = moments.writeMomentPending(step.room as string, step.items as never); break;
            case 'pRemove': ret = moments.removeMomentPending(step.room as string, step.item as never); break;
            case 'pEnd': ret = moments.endMomentPostTrying(step.room as string, step.item as never, (step.nowAt as number | undefined) ?? clock); break;
            case 'pDrop': ret = moments.dropMomentFromPending(step.id as string); break;
            default: throw new Error(`circle-moment-feed vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-moment-feed vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        const mine = events.filter((t) => MINE.has(t));
        const after: Record<string, unknown> = { store: committed(), shelf: shelved() };
        if (sc.name === 'cap' || sc.name === 'own-writers') after.archive = await archived();
        // Every caller's value as JSON text: the file sorts object members, the core keeps the caller's order.
        const args = Object.fromEntries(Object.entries(step).filter(([k, v]) => k !== 'op' && v !== undefined).map(([k, v]) => [k, j(v)]));
        const res = Object.fromEntries(Object.entries(resolved).map(([k, v]) => [k, v === undefined ? null : j(v)]));
        out.push({ op: step.op, args, ...(Object.keys(res).length ? { resolved: res } : {}), ...(draws.length ? { drawn: [...draws] } : {}), now: clock, ret, events: mine, after });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    const proven = DEVICES.flatMap((a) => DEVICES.map((b) => [a, b, isSenderAccountProven(a, b)]));
    return {
      about: 'The moments\' feed store (card 11 11.8, 4000b): the feed with its recipient table, cap and fair warm choice, tombstones, the queues per line, readers, moderation rules and own writers',
      proven,
      scenarios,
    };
  } finally {
    Object.defineProperty(crypto, 'getRandomValues', { value: realRandom, configurable: true, writable: true });
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    if (hadIdb) Object.defineProperty(globalThis, 'indexedDB', hadIdb);
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-moment-feed: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown; after: { shelf: Record<string, unknown>; store: Record<string, unknown>; archive?: string[] } }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('circle-moment-feed: no step makes the code throw');
  if (!steps.some((s) => Object.keys(s.after.shelf).length > 0)) problems.push('circle-moment-feed: no write lies on the shelf');
  if (!steps.some((s) => typeof s.after.store.aregoland_moments_recipients === 'string')) problems.push('circle-moment-feed: no recipient list is ever stored once');
  if (!steps.some((s) => (s.after.archive?.length ?? 0) > 0)) problems.push('circle-moment-feed: nothing ever moves into the archive');
  if (!steps.some((s) => s.op === 'mayMod' && s.ret === 'true')) problems.push('circle-moment-feed: nobody may ever moderate');
  if (!steps.some((s) => s.op === 'tomb' && s.ret === 'true')) problems.push('circle-moment-feed: no tombstone ever holds');
  return problems;
}
