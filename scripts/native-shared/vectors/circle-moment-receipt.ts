/**
 * What other members send to the moments (N2, card 11 11.8/11.27, 4000c):
 * `momentFromWire` with its limits and positive list, `applyReceivedMoment`
 * (sender binding, the door's shape and size caps, addressed to me, the
 * tombstone, known senders, the vetted or claimed group, the author's
 * moderators, only the sender's own hearts and comments, a held medium, the
 * small version and the original filling it, LWW with the hearts' and
 * comments' union, the removal line surviving), reactions and comments from
 * peers (warm and archived; who may react on a moment), removals from peers
 * (the author's own and the moderation's, marked at the author, the remover's
 * name from my mirror, the archived variant, the tombstone), and the covered /
 * asked questions — written by the web app's own functions, step by step,
 * with stored texts of other versions and callers' values that make the code
 * throw, and a store that refuses.
 *
 * The clock moves one minute per step unless a step sets `now`. Callers'
 * values stand in the step's `args` as JSON TEXT (`undefined` = left out);
 * every answer is recorded as JSON TEXT, a text longer than 10,000 characters
 * as its length and SHA-256. `proven` holds what `isSenderAccountProven`
 * answers for every pair of devices the steps name; `drawn` the random bytes
 * the web drew in a step (a medium's fresh id); `after.archive` the cold
 * archive and `after.media` the ids of the media records.
 *
 * In a process of its own (`isolated.ts`). Since 4000c these functions are
 * adapters over the core, so writing this file runs the core — the committed
 * file is the web app's behaviour from before the switch, which the core must
 * keep (`core/tests/vectors_circle_moment_receipt.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';
import { makeIndexedDB } from '../../../tests/harness/fake-indexeddb.mjs';

const MIN = 60_000;
const T0 = FIXED_NOW;

const KEYS = ['aregoland_moments', 'aregoland_moments_recipients', 'aregoland_moments_removed'] as const;
const DEVICES = ['dev-me', 'dev-me2', 'dev-ben', 'dev-cara', 'dev-dora', 'dev-emil', ''] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const ME = { deviceId: 'dev-me', name: 'Ich' };
const TO_ME = [ME, { deviceId: 'dev-cara', name: 'Cara' }];
const IDENTITY = j({ deviceId: 'dev-me', displayName: 'Ich' });
const CONTACTS = j([{ deviceId: 'dev-ben', name: 'Ben' }, { deviceId: 'dev-cara', name: 'Cara' }, { deviceId: 'dev-dora', name: 'Dora' }]);
const GROUPS = j({
  'group-alpha': [
    { deviceId: 'dev-me', displayName: 'Ich', role: 'owner' },
    { deviceId: 'dev-ben', displayName: 'Ben', role: 'member' },
    { deviceId: 'dev-cara', displayName: 'Cara' },
  ],
  'group-beta': [
    { deviceId: 'dev-dora', displayName: 'Dora Mirror', role: 'owner' },
    { deviceId: 'dev-me', displayName: 'Ich' },
    { deviceId: 'dev-ben', displayName: 'Ben' },
  ],
});
const SETUP: Step[] = [
  { op: 'raw', key: 'aregoland_identity', value: IDENTITY },
  { op: 'raw', key: 'aregoland_contacts', value: CONTACTS },
  { op: 'raw', key: 'aregoland_group_members', value: GROUPS },
];

/** A moment as an author's app sends it. */
function wire(id: string, at: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, authorDeviceId: 'dev-ben', authorName: 'Ben', text: `Text ${id}`, createdAt: iso(at), updatedAt: iso(at), recipients: TO_ME, ...extra };
}
const heart = (deviceId: string, at: number, on?: boolean) => ({ deviceId, name: deviceId.slice(4), at: iso(at), ...(on === undefined ? {} : { on }) });
const comment = (id: string, author: string, at: number, text = 'Hallo') => ({ id, authorDeviceId: author, authorName: author.slice(4), text, createdAt: iso(at) });
const react = (momentId: string, deviceId: string, at: number, on: unknown = true) => ({ _t: 'moment_react', momentId, deviceId, name: deviceId.slice(4), on, at: iso(at) });
const said = (momentId: string, c: unknown) => ({ _t: 'moment_comment', momentId, comment: c });
const revoke = (momentId: string, author: string, removedBy?: unknown) => ({ _t: 'moment_revoke', momentId, authorDeviceId: author, ...(removedBy === undefined ? {} : { removedBy }) });

const SCENARIOS: Scenario[] = [
  {
    name: 'receive-door',
    steps: [
      ...SETUP,
      { op: 'raw', key: 'aregoland_moments_removed', value: j({ 'm-tomb': T0 - MIN }) },
      { op: 'recv', moment: null, peer: 'dev-ben' },
      { op: 'recv', moment: wire('', T0), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m1', T0, { authorDeviceId: 5 }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m1', T0, { text: 5 }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m1', T0, { recipients: 'dev-me' }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m1', T0, { text: 'x'.repeat(20_001) }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m1', T0, { text: 'x'.repeat(5_001) }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m1', T0, { text: 'x'.repeat(5_000) }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m1b', T0, { recipients: Array.from({ length: 501 }, (_, i) => (i ? { deviceId: `d${i}` } : ME)) }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m1c', T0, { recipients: Array.from({ length: 2001 }, () => ME) }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m1d', T0, { authorName: 'n'.repeat(201) }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m1e', T0, { authorName: 5 }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m2', T0), peer: 'dev-cara' },
      { op: 'recv', moment: wire('m2', T0), peer: null },
      { op: 'recv', moment: wire('i'.repeat(201), T0), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m3', T0, { createdAt: 'kaputt' }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m3', T0, { updatedAt: '2026-10-21T12:00:00.000Z'.padEnd(41, ' ') }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m3', T0, { updatedAt: 'Wed, 21 Oct 2026 11:30:00 GMT' }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m4', T0, { recipients: [ME, null] }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m4', T0, { recipients: [ME, { deviceId: '' }] }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m4', T0, { recipients: [ME, 'dev-cara'] }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m5', T0, { photo: 'data:video/mp4;base64,AA' }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m5', T0, { video: 'data:image/png;base64,AA' }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m5', T0, { photo: 5 }), peer: 'dev-ben' },
      // 5195: an audio is only an audio by its head.
      { op: 'recv', moment: wire('m5', T0, { audio: 'data:video/mp4;base64,AA' }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m5', T0, { video: 'data:audio/ogg;base64,AA' }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m5', T0, { audio: 7 }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m6', T0, { recipients: [{ deviceId: 'dev-cara', name: 'Cara' }] }), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m-tomb', T0), peer: 'dev-ben' },
      { op: 'recv', moment: wire('m7', T0, { authorDeviceId: 'dev-emil' }), peer: 'dev-emil' },
      { op: 'recv', moment: wire('m7', T0, { authorDeviceId: 'dev-emil', groupId: 'group-alpha' }), peer: 'dev-emil' },
      { op: 'load' },
      { op: 'covered', incoming: { id: 'm1', updatedAt: iso(T0) } },
      { op: 'covered', incoming: { id: 'm1', updatedAt: iso(T0 + MIN) } },
      { op: 'covered', incoming: { id: 'm1' } },
      { op: 'covered', incoming: { id: 'm1', updatedAt: 5 } },
      { op: 'covered', incoming: null },
      { op: 'covered', incoming: { id: 'nope', updatedAt: '' } },
    ],
  },
  {
    name: 'receive-merge',
    steps: [
      ...SETUP,
      // The positive list, the group, the moderators, only the sender's own reactions.
      { op: 'recv', peer: 'dev-ben', moment: wire('g1', T0, {
        groupId: 'group-alpha', moderators: ['dev-me', 5, ' ', 'dev-me', 'dev-dora'], family: true, keepsSmall: 'yes',
        place: { lat: 50.12345678, lon: 6.98765432 }, tags: ['Ostsee'],
        groupIdVetted: true, groupIdClaimed: 'group-zeta', removedBy: { name: 'X', at: iso(T0) }, mediaId: 'mm-foreign', mediaKind: 'video', mediaWaiting: { asked: true }, extra: 1,
        hearts: [heart('dev-ben', T0), heart('dev-cara', T0), { deviceId: 'dev-ben' }, heart('dev-ben', T0 + MIN, false), 'x', null],
        comments: [comment('c1', 'dev-ben', T0), comment('c2', 'dev-cara', T0), comment('c3', 'dev-ben', T0, 'x'.repeat(2001)), comment('c4', 'dev-ben', T0, '  '), { id: 'c5' }],
      }) },
      { op: 'load' },
      { op: 'recv', peer: 'dev-ben', moment: wire('g2', T0, { groupId: 'group-xeno' }) },
      { op: 'recv', peer: 'dev-ben', moment: wire('g3', T0, { groupId: 'not-a-group' }) },
      { op: 'recv', peer: 'dev-ben', moment: wire('g4', T0, { groupId: 'group-beta', moderators: 'dev-dora', keepsSmall: true, place: { lat: 91, lon: 0 } }) },
      { op: 'recv', peer: 'dev-ben', moment: wire('g5', T0, { groupId: 5, hearts: 'x', comments: {} }) },
      { op: 'load' },
      // LWW: the same and an older state are filed as nothing new; a newer one merges.
      { op: 'recv', peer: 'dev-ben', moment: wire('g1', T0, { text: 'gleich' }) },
      { op: 'recv', peer: 'dev-ben', moment: wire('g1', T0 - MIN, { text: 'älter' }) },
      { op: 'recv', peer: 'dev-ben', moment: wire('g1', T0 + 5 * MIN, { text: 'neuer', hearts: [heart('dev-ben', T0 + 4 * MIN)], comments: [comment('c9', 'dev-ben', T0 + 4 * MIN)] }) },
      { op: 'recv', peer: 'dev-ben', moment: wire('g2', T0 + 5 * MIN, { groupId: 'group-alpha' }) },
      { op: 'recv', peer: 'dev-ben', moment: wire('g4', T0 + 5 * MIN) },
      { op: 'load' },
      // A removal line survives every later state.
      { op: 'raw', key: 'aregoland_moments', value: j([wire('r1', T0, { text: '', removedBy: { name: 'Dora', at: iso(T0) } })]) },
      { op: 'recv', peer: 'dev-ben', moment: wire('r1', T0 + 9 * MIN, { text: 'wieder da', photo: 'data:image/jpeg;base64,AAAA', hearts: [heart('dev-ben', T0 + 8 * MIN)] }) },
      { op: 'load' },
      // „Von anderen annehmen": tags only then.
      { op: 'raw', key: 'aregoland_moments_tags_take', value: '1' },
      { op: 'recv', peer: 'dev-ben', moment: wire('t1', T0, { tags: [' Strand ', 'strand', 7, 'Meer'] }) },
      { op: 'load' },
      // A full store: nothing lies, the medium goes again.
      { op: 'full', on: true },
      { op: 'recv', peer: 'dev-ben', moment: wire('f1', T0, { photo: 'data:image/jpeg;base64,BBBB' }) },
      { op: 'full', on: false },
      { op: 'load' },
      // Stored forms that make the reader throw.
      { op: 'raw', key: 'aregoland_moments', value: j([null]) },
      { op: 'recv', peer: 'dev-ben', moment: wire('n1', T0) },
    ],
  },
  {
    name: 'receive-media',
    steps: [
      ...SETUP,
      // A medium held (above the value): the moment waits, the person asks, the bytes fill it.
      { op: 'recv', peer: 'dev-ben', moment: wire('h1', T0), held: { kind: 'video', bytes: 5_000_000, cause: 'size' } },
      { op: 'asked', id: 'h1' },
      { op: 'waiting', peer: 'dev-ben' },
      { op: 'waiting', peer: 'dev-cara' },
      { op: 'ask', id: 'h1' },
      { op: 'ask', id: 'h1' },
      { op: 'ask', id: 'nope' },
      { op: 'asked', id: 'h1' },
      { op: 'autoAsk', id: 'h1' },
      { op: 'recv', peer: 'dev-ben', moment: wire('h1', T0, { video: 'data:video/mp4;base64,VVVV' }) },
      { op: 'load' },
      { op: 'waiting', peer: 'dev-ben' },
      { op: 'recv', peer: 'dev-ben', moment: wire('h1', T0, { video: 'data:video/mp4;base64,WWWW' }) },
      // The small version, then the original after „Original immer holen".
      { op: 'recv', peer: 'dev-ben', moment: wire('s1', T0, { photo: 'data:image/jpeg;base64,SSSS' }), small: { kind: 'video', originalBytes: 9_000_000 } },
      { op: 'load' },
      { op: 'autoAsk', id: 's1' },
      { op: 'autoAsk', id: 's1' },
      { op: 'recv', peer: 'dev-ben', moment: wire('s1', T0), held: { kind: 'video', bytes: 9_000_000, cause: 'cellular' } },
      { op: 'load' },
      { op: 'recv', peer: 'dev-ben', moment: wire('s1', T0, { photo: 'data:image/jpeg;base64,TTTT' }), small: { kind: 'video', originalBytes: 9_000_000 } },
      { op: 'recv', peer: 'dev-ben', moment: wire('s1', T0, { video: 'data:video/mp4;base64,OOOO' }) },
      { op: 'load' },
      { op: 'waiting', peer: 'dev-ben' },
      // „Bleibt klein": no original anywhere, nothing waits.
      { op: 'recv', peer: 'dev-ben', moment: wire('k1', T0, { photo: 'data:image/jpeg;base64,KKKK', keepsSmall: true }), small: { kind: 'photo', originalBytes: 0 } },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_moments', value: j([wire('x1', T0, { mediaWaiting: { asked: 1 } }), null]) },
      { op: 'asked', id: 'x1' },
      { op: 'ask', id: 'x1' },
      { op: 'waiting', peer: 'dev-ben' },
    ],
  },
  {
    name: 'reactions',
    steps: [
      ...SETUP,
      { op: 'raw', key: 'aregoland_moments', value: j([
        wire('a1', T0),
        wire('a2', T0 - MIN, { recipients: [ME], groupId: 'group-alpha', groupIdVetted: true }),
        wire('a3', T0 - 2 * MIN, { text: '', removedBy: { name: 'Dora', at: iso(T0) } }),
        wire('a4', T0 - 3 * MIN, { recipients: [ME], groupId: 'group-alpha' }),
      ]) },
      { op: 'react', msg: react('a1', 'dev-cara', T0), peer: 'dev-cara' },
      { op: 'react', msg: react('a1', 'dev-cara', T0 - MIN, false), peer: 'dev-cara' },
      { op: 'react', msg: react('a1', 'dev-cara', T0 + MIN, false), peer: 'dev-cara' },
      { op: 'react', msg: react('a1', 'dev-ben', T0), peer: 'dev-ben' },
      { op: 'react', msg: react('a1', 'dev-dora', T0), peer: 'dev-dora' },
      { op: 'react', msg: react('a1', 'dev-cara', T0), peer: 'dev-ben' },
      { op: 'react', msg: react('a1', 'dev-me2', T0), peer: 'dev-me2' },
      { op: 'react', msg: react('a2', 'dev-cara', T0), peer: 'dev-cara' },
      { op: 'react', msg: react('a4', 'dev-cara', T0), peer: 'dev-cara' },
      { op: 'react', msg: react('a3', 'dev-ben', T0), peer: 'dev-ben' },
      { op: 'react', msg: react('nope', 'dev-cara', T0), peer: 'dev-cara' },
      { op: 'react', msg: react('a1', 'dev-cara', T0, 'ja'), peer: 'dev-cara' },
      { op: 'react', msg: { ...react('a1', 'dev-cara', T0), at: 'kaputt' }, peer: 'dev-cara' },
      { op: 'react', msg: { ...react('a1', 'dev-cara', T0), name: 'n'.repeat(500) }, peer: 'dev-cara' },
      { op: 'react', msg: { ...react('a1', '', T0) }, peer: 'dev-cara' },
      { op: 'react', msg: null, peer: 'dev-cara' },
      { op: 'react', msg: { momentId: 5, deviceId: 'dev-cara' }, peer: 'dev-cara' },
      { op: 'said', msg: said('a1', comment('k1', 'dev-cara', T0)), peer: 'dev-cara' },
      { op: 'said', msg: said('a1', comment('k1', 'dev-cara', T0, 'anders')), peer: 'dev-cara' },
      { op: 'said', msg: said('a1', comment('k2', 'dev-cara', T0)), peer: 'dev-ben' },
      { op: 'said', msg: said('a1', comment('k3', 'dev-dora', T0)), peer: 'dev-dora' },
      { op: 'said', msg: said('a2', comment('k4', 'dev-cara', T0)), peer: 'dev-cara' },
      { op: 'said', msg: said('a3', comment('k5', 'dev-ben', T0)), peer: 'dev-ben' },
      { op: 'said', msg: said('a1', comment('k6', 'dev-cara', T0, 'x'.repeat(2001))), peer: 'dev-cara' },
      { op: 'said', msg: said('a1', { id: 'k7', authorDeviceId: 'dev-cara', text: 'ok', createdAt: 'nie' }), peer: 'dev-cara' },
      { op: 'said', msg: said('a1', null), peer: 'dev-cara' },
      { op: 'said', msg: { momentId: 'a1' }, peer: 'dev-cara' },
      { op: 'load' },
      // The cold archive takes them the same way.
      { op: 'archivePut', moments: [wire('z1', T0 - 60 * MIN), wire('z2', T0 - 61 * MIN, { text: '', removedBy: { name: 'Dora', at: iso(T0) } })] },
      { op: 'reactCold', msg: react('z1', 'dev-cara', T0), peer: 'dev-cara' },
      { op: 'reactCold', msg: react('z1', 'dev-cara', T0), peer: 'dev-cara' },
      { op: 'reactCold', msg: react('z1', 'dev-dora', T0), peer: 'dev-dora' },
      { op: 'reactCold', msg: react('z1', 'dev-cara', T0), peer: 'dev-ben' },
      { op: 'reactCold', msg: react('z2', 'dev-ben', T0), peer: 'dev-ben' },
      { op: 'reactCold', msg: react('nope', 'dev-ben', T0), peer: 'dev-ben' },
      { op: 'saidCold', msg: said('z1', comment('q1', 'dev-cara', T0)), peer: 'dev-cara' },
      { op: 'saidCold', msg: said('z1', comment('q1', 'dev-cara', T0)), peer: 'dev-cara' },
      { op: 'saidCold', msg: said('z1', comment('q2', 'dev-dora', T0)), peer: 'dev-dora' },
      { op: 'saidCold', msg: said('z1', null), peer: 'dev-cara' },
      { op: 'full', on: true },
      { op: 'react', msg: react('a1', 'dev-cara', T0 + 9 * MIN), peer: 'dev-cara' },
      { op: 'full', on: false },
    ],
  },
  {
    name: 'removals',
    steps: [
      ...SETUP,
      { op: 'raw', key: 'aregoland_moments', value: j([
        wire('v1', T0),
        wire('v2', T0 - MIN),
        wire('v3', T0 - 2 * MIN, { authorDeviceId: 'dev-me', authorName: 'Ich', recipients: [ME, { deviceId: 'dev-dora' }], groupId: 'group-beta', groupIdVetted: true, moderators: ['dev-dora'], mediaId: 'mm-v3', mediaKind: 'photo', hearts: [heart('dev-dora', T0)] }),
        wire('v4', T0 - 3 * MIN, { groupId: 'group-beta', groupIdVetted: true, moderators: ['dev-dora'] }),
        wire('v5', T0 - 4 * MIN, { groupId: 'group-beta', moderators: ['dev-dora'] }),
        wire('v6', T0 - 5 * MIN, { groupId: 'group-beta', groupIdVetted: true, moderators: ['dev-ben'] }),
        wire('v7', T0 - 6 * MIN, { authorDeviceId: 'dev-me', groupId: 'group-beta', groupIdVetted: true, moderators: ['dev-dora'] }),
      ]) },
      { op: 'revoke', msg: revoke('v1', 'dev-ben'), peer: 'dev-cara' },
      { op: 'revoke', msg: revoke('v1', 'dev-cara'), peer: 'dev-cara' },
      { op: 'revoke', msg: revoke('v1', 'dev-ben'), peer: 'dev-ben' },
      { op: 'tomb', id: 'v1' },
      { op: 'revoke', msg: revoke('v1', 'dev-ben'), peer: 'dev-ben' },
      { op: 'revoke', msg: revoke('v3', 'dev-dora', { name: 'Behauptet' }), peer: 'dev-dora' },
      { op: 'revoke', msg: revoke('v3', 'dev-dora', { name: 'Noch einmal' }), peer: 'dev-dora' },
      { op: 'revoke', msg: revoke('v4', 'dev-dora', { name: 'Dora' }), peer: 'dev-dora' },
      { op: 'revoke', msg: revoke('v5', 'dev-dora', { name: 'Dora' }), peer: 'dev-dora' },
      { op: 'revoke', msg: revoke('v6', 'dev-dora', { name: 'Dora' }), peer: 'dev-dora' },
      { op: 'revoke', msg: revoke('v6', 'dev-ben', { name: 'Ben' }), peer: 'dev-ben' },
      { op: 'revoke', msg: revoke('v7', 'dev-dora', { name: 'Dora' }), peer: null },
      { op: 'revoke', msg: revoke('v2', 'dev-ben', 'nur Text'), peer: 'dev-ben' },
      { op: 'revoke', msg: revoke('', 'dev-ben'), peer: 'dev-ben' },
      { op: 'revoke', msg: null, peer: 'dev-ben' },
      { op: 'load' },
      // The remover's name: my mirror's, never a device id; else the claim, cut to its form.
      { op: 'raw', key: 'aregoland_group_members', value: j({ 'group-beta': [{ deviceId: 'dev-dora', displayName: 'dev-dora', role: 'owner' }, { deviceId: 'dev-me', displayName: 'Ich' }] }) },
      { op: 'revoke', msg: revoke('v7', 'dev-dora', { name: '  Dora Selbst  ' }), peer: 'dev-dora' },
      { op: 'load' },
      // Not in the warm feed: the author's revoke leaves a tombstone, the archive is asked.
      { op: 'archivePut', moments: [wire('w1', T0 - 90 * MIN), wire('w2', T0 - 91 * MIN, { authorDeviceId: 'dev-me', groupId: 'group-beta', groupIdVetted: true, moderators: ['dev-dora'] })] },
      { op: 'revoke', msg: revoke('w1', 'dev-ben'), peer: 'dev-ben' },
      { op: 'revoke', msg: revoke('w2', 'dev-dora', { name: 'Dora' }), peer: 'dev-dora' },
      { op: 'revoke', msg: revoke('w9', 'dev-ben'), peer: 'dev-ben' },
      { op: 'revoke', msg: revoke('w8', 'dev-ben'), peer: 'dev-cara' },
      { op: 'tomb', id: 'w9', author: 'dev-ben' },
      { op: 'tomb', id: 'w8', author: 'dev-ben' },
      { op: 'full', on: true },
      { op: 'revoke', msg: revoke('v2', 'dev-ben'), peer: 'dev-ben' },
      { op: 'full', on: false },
      { op: 'load' },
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
  const env = installEnv('circle-moment-receipt-vectors');
  const hadIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { value: makeIndexedDB().indexedDB, configurable: true, writable: true });
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  // The random bytes the web drew in a step (a medium's fresh id).
  const draws: string[] = [];
  const realRandom = crypto.getRandomValues.bind(crypto);
  Object.defineProperty(crypto, 'getRandomValues', {
    value: <T extends ArrayBufferView | null>(arr: T): T => {
      const out = realRandom(arr);
      if (arr) draws.push(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('hex'));
      return out;
    },
    configurable: true, writable: true,
  });
  try {
    const moments = await import('../../../src/app/lib/moments');
    const archive = await import('../../../src/app/lib/moment-archive');
    const receipts = await import('../../../src/app/lib/circle-receipts');
    const media = await import('../../../src/app/lib/moment-media');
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
        if (k && (KEYS as readonly string[]).includes(k)) out.push(k);
      }
      return out.sort();
    };
    const committed = () => Object.fromEntries(keysNow().map((k) => [k, rec(localStorage.getItem(k))]));
    const shelved = () => {
      const names = new Set<string>(KEYS);
      return Object.fromEntries([...names].sort().filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    };
    const text = (v: unknown) => (v === undefined ? null : rec(JSON.stringify(v)));
    const archived = async () => (await archive.readAllArchivedMoments()).map((m) => JSON.stringify(m)).sort();
    const mediaIds = async () => (await media.listMomentMediaMeta()).map((m) => m.id).sort();

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      await archive.deleteArchivedMoments((await archive.readAllArchivedMoments()).map((m) => m.id));
      await media.deleteMomentMedia((await media.listMomentMediaMeta()).map((m) => m.id));
      const out = [];
      let i = 0;
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? T0 + i * MIN;
        i += 1;
        events.length = 0;
        draws.length = 0;
        let ret: unknown;
        const resolved: Record<string, unknown> = {};

        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'load': ret = moments.loadMoments(); break;
            case 'recv': ret = await moments.applyReceivedMoment(step.moment as never, step.peer as string | null, step.held as never, step.small as never); await tick(); break;
            case 'covered': ret = moments.isMomentCovered(step.incoming as never); break;
            case 'ask': ret = moments.askMomentMedia(step.id as string); break;
            case 'autoAsk': ret = moments.autoAskMomentMedia(step.id as string); break;
            case 'asked': ret = moments.isMomentMediaAsked(step.id as string); break;
            case 'waiting': ret = moments.momentsWaitingOn(step.peer as string); break;
            case 'react': ret = moments.applyMomentReaction(step.msg as never, step.peer as string | null); break;
            case 'said': ret = moments.applyMomentComment(step.msg as never, step.peer as string | null); break;
            case 'reactCold': ret = await moments.applyArchivedMomentReaction(step.msg as never, step.peer as string | null); break;
            case 'saidCold': ret = await moments.applyArchivedMomentComment(step.msg as never, step.peer as string | null); break;
            case 'revoke': ret = moments.applyRemoteMomentRevoke(step.msg as never, step.peer as string | null); for (let k = 0; k < 5; k++) await tick(); break;
            case 'tomb': ret = moments.isMomentTombstoned(step.id as string, step.author as string | undefined); break;
            case 'archivePut': await archive.archiveMoments(step.moments as never); ret = undefined; break;
            default: throw new Error(`circle-moment-receipt vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-moment-receipt vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        const mine = events.filter((t) => MINE.has(t));
        const after: Record<string, unknown> = { store: committed(), shelf: shelved() };
        after.archive = await archived();
        after.media = await mediaIds();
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
      about: 'What other members send to the moments (card 11 11.8/11.27, 4000c): the receipt door with its limits and positive list, reactions, comments and removals from peers (warm and archived), the covered and asked questions',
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
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-moment-receipt: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown; after: { shelf: Record<string, unknown> } }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('circle-moment-receipt: no step makes the code throw');
  if (!steps.some((s) => Object.keys(s.after.shelf).length > 0)) problems.push('circle-moment-receipt: no write lies on the shelf');
  for (const op of ['recv', 'react', 'said', 'reactCold', 'saidCold', 'revoke']) {
    if (!steps.some((s) => s.op === op && s.ret === 'true')) problems.push(`circle-moment-receipt: no ${op} is ever taken`);
    if (!steps.some((s) => s.op === op && s.ret === 'false')) problems.push(`circle-moment-receipt: no ${op} is ever refused`);
  }
  return problems;
}
