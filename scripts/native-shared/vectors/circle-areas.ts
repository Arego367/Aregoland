/**
 * Circle area vectors (N2, card 11 11.18/11.19, 2950c): the two area stores
 * of a Kreis group whose records travel from member to member, written by
 * the web app's own functions —
 *
 *   * the Pinnwand `aregoland_pinboard` (`pinboard.ts`): every writer step by
 *     step (own entries, removal marks, received entries with the author bound
 *     to the line and to the group, own-device entries, LWW over `updatedAt`
 *     read as milliseconds, the member rule of 2950c, the wire limits, the cap
 *     with its removal marks first), what the readers give back (JavaScript's
 *     sort order), `isPinboardEntryRefused` / `isPinboardEntryCovered`, the
 *     local clean-up and move of a group;
 *   * „Wer bringt was“ `aregoland_bring_lists` (`bring-list.ts`): the same,
 *     with the per-field and per-item merge and who may change which item;
 *   * stored texts JavaScript reads in its own way, records that make the
 *     code throw, a store that refuses (shelf and nowhere), stamps in forms
 *     other than `toISOString`.
 *
 * The clock moves one minute per step unless a step sets `now`. Records the
 * caller builds and every answer are recorded as JSON TEXT — the file sorts
 * object members, the store keeps the writer's order. The account rule
 * (`isSenderAccountProven`) runs on my identity and my linked devices
 * (`identity`), the group members lie in `aregoland_group_members`.
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_circle_areas.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;
const R1 = 'me1:a1';

const KEYS = [
  'aregoland_pinboard',
  'aregoland_bring_lists',
  `aregoland_pinboard_pending_${R1}`,
  `aregoland_bring_pending_${R1}`,
] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const MEMBERS = j({
  g1: [{ deviceId: 'a1', role: 'owner' }, { deviceId: 'b1', role: 'member' }, { deviceId: 'me1', role: 'member' }],
  g2: [{ deviceId: 'a1', role: 'owner' }, { deviceId: 'me1', role: 'member' }],
});
const SETUP: Step[] = [
  { op: 'identity', deviceId: 'me1', linked: ['me2'] },
  { op: 'raw', key: 'aregoland_group_members', value: MEMBERS },
];

const pin = (id: string, over: Record<string, unknown> = {}) => ({
  id, groupId: 'g1', authorDeviceId: 'a1', authorName: 'Anna', text: `Text ${id}`, order: 1,
  createdAt: iso(T0 - 10 * MIN), updatedAt: iso(T0 - 10 * MIN), ...over,
});
const item = (id: string, over: Record<string, unknown> = {}) => ({ id, label: `Posten ${id}`, updatedAt: iso(T0 - 10 * MIN), ...over });
const bring = (id: string, over: Record<string, unknown> = {}) => ({
  id, groupId: 'g1', title: `Liste ${id}`, titleUpdatedAt: iso(T0 - 10 * MIN),
  items: [item(`${id}-1`), item(`${id}-2`, { claimedByDeviceId: 'b1', claimedByName: 'Ben' })],
  createdBy: 'a1', createdAt: iso(T0 - 10 * MIN), ...over,
});

const ME = j({ deviceId: 'me1', name: 'Ich' });

// 4115t: audiences an item must refuse — `null`, empty, no list, no wire id,
// a doubled id, one too many. 500 ids is the cap and still taken.
const MANY = (n: number) => Array.from({ length: n }, (_, k) => `m${k}`);
const BAD_AUDIENCES: unknown[] = [null, [], 'b1', { b1: true }, ['b1', 7], [''], ['x'.repeat(201)], ['a\nb'], ['b1', 'b1'], MANY(501)];

const SCENARIOS: Scenario[] = [
  {
    name: 'pinboard-own',
    steps: [
      { op: 'pLoad', groupId: 'g1' },
      { op: 'pAdd', groupId: 'g1', input: j({ text: ' Hallo ', link: ' https://x.de ' }), me: ME },
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'Zweiter', photoId: 'ph1', photoMime: 'image/png' }), me: ME },
      { op: 'pAdd', groupId: 'g2', input: j({ text: 'Andere' }), me: j({ deviceId: 'me1', name: '' }) },
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'Böse', link: 'javascript:alert(1)' }), me: ME },
      { op: 'pAdd', groupId: 'g1', input: j({ link: 'ftp://x.de' }), me: ME },
      { op: 'pAdd', groupId: 'g1', input: j({ text: '   ', link: '   ' }), me: ME },
      { op: 'pAdd', groupId: 'g1', input: '{}', me: ME },
      { op: 'pLoad', groupId: 'g1' },
      { op: 'pCount', groupId: 'g1' },
      { op: 'pCount', groupId: 'g2' },
      { op: 'pRemove', at: 0 },
      { op: 'pRemove', at: 0 },
      { op: 'pRemove', id: 'gibtsnicht' },
      { op: 'pLoad', groupId: 'g1' },
      { op: 'pCount', groupId: 'g1' },
      { op: 'pLoad', groupId: 'g3' },
    ],
  },
  {
    name: 'pinboard-received',
    steps: [
      ...SETUP,
      { op: 'pReceive', entry: j(pin('pa')), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pa')), peer: 'a1' },
      { op: 'pCovered', entry: j(pin('pa')) },
      { op: 'pRefused', entry: j(pin('pa')) },
      // Newer from the author: taken, author and creation time stay.
      { op: 'pReceive', entry: j(pin('pa', { text: 'neu', createdAt: iso(T0), updatedAt: iso(T0 - 5 * MIN) })), peer: 'a1' },
      { op: 'pCovered', entry: j(pin('pa', { updatedAt: iso(T0 - 6 * MIN) })) },
      { op: 'pCovered', entry: j(pin('pa', { updatedAt: iso(T0 - 4 * MIN) })) },
      // Another member under the same id: refused, never placed.
      { op: 'pRefused', entry: j(pin('pa', { authorDeviceId: 'b1', updatedAt: iso(T0) })) },
      { op: 'pReceive', entry: j(pin('pa', { authorDeviceId: 'b1', text: 'gekapert', updatedAt: iso(T0) })), peer: 'b1' },
      // The author moving it to another group by id: refused.
      { op: 'pRefused', entry: j(pin('pa', { groupId: 'g2', updatedAt: iso(T0) })) },
      { op: 'pReceive', entry: j(pin('pa', { groupId: 'g2', updatedAt: iso(T0) })), peer: 'a1' },
      // Author not proven to the line, author no member, unknown group.
      { op: 'pReceive', entry: j(pin('pb', { authorDeviceId: 'a1' })), peer: 'b1' },
      { op: 'pReceive', entry: j(pin('pc', { authorDeviceId: 'x9' })), peer: 'x9' },
      { op: 'pReceive', entry: j(pin('pd', { groupId: 'g9' })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pe', { authorDeviceId: 'b1', authorName: 'Ben' })), peer: 'b1' },
      // My own linked device, proven to me: a member through my account.
      { op: 'pReceive', entry: j(pin('pf', { authorDeviceId: 'me2', authorName: 'Ich' })), peer: 'me2' },
      { op: 'pReceive', entry: j(pin('pf', { authorDeviceId: 'me1', updatedAt: iso(T0 - MIN) })), peer: 'me1' },
      { op: 'pRefused', entry: j(pin('pf', { authorDeviceId: 'me1' })) },
      // Garbled records from the wire.
      { op: 'pReceive', entry: 'null', peer: 'a1' },
      { op: 'pReceive', entry: '"text"', peer: 'a1' },
      { op: 'pReceive', entry: j({ id: 5, groupId: 'g1', authorDeviceId: 'a1' }), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('', {})), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('x'.repeat(129))), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pg', { updatedAt: iso(T0 + 5 * MIN + 1) })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('ph', { updatedAt: iso(T0 + 5 * MIN) })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pi', { updatedAt: 'z' })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pj', { updatedAt: 12345 })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pk', { updatedAt: '9999-12-31T23:59:59.999Z' })), peer: 'a1' },
      // Stamps in other forms Date.parse reads.
      { op: 'pReceive', entry: j(pin('pl', { updatedAt: '2026-10-21T11:00:00Z', createdAt: '2026-10-21' })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pm', { updatedAt: 'Wed, 21 Oct 2026 11:30:00 GMT', createdAt: 'kaputt' })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pm', { updatedAt: '2026-10-21T11:31:00.000+00:00' })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pm', { updatedAt: '2026-10-21T11:30:30.000Z' })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pn', { updatedAt: '2026-02-31T00:00:00.000Z', createdAt: '2026-10-21T24:00:00.000Z' })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('po', { updatedAt: '2026-10-21T11:00:00.000z' })), peer: 'a1' },
      // Fields cut and cleaned.
      {
        op: 'pReceive',
        entry: j({
          extra: 1, ...pin('pp', {
            text: `${'t'.repeat(1999)}\u{1F600}`, authorName: 'N'.repeat(250), link: 'javascript:alert(1)', photoId: 'p'.repeat(129),
            photoMime: 'text/html', order: '5', deleted: 'yes',
          }),
        }),
        peer: 'a1',
      },
      { op: 'pReceive', entry: j(pin('pq', { text: '', authorName: 7, link: ' https://ok.de/a ', photoId: 'ph', photoMime: 'image/jpeg', order: 1e308 })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pr', { text: 5, link: 'http://', order: -1e308, deleted: true })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('ps', { link: 'https://a b.de', order: null })), peer: 'a1' },
      // The author deletes: a mark, LWW.
      { op: 'pReceive', entry: j(pin('pa', { deleted: true, updatedAt: iso(T0 - MIN) })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pa', { text: 'zurück', updatedAt: iso(T0 - 2 * MIN) })), peer: 'a1' },
      { op: 'pLoad', groupId: 'g1' },
      { op: 'pCount', groupId: 'g1' },
      // From my own device: no member rule (a move rewrites the group).
      { op: 'pSynced', entry: j(pin('pe', { groupId: 'g2', authorDeviceId: 'zz', updatedAt: iso(T0) })) },
      { op: 'pSynced', entry: j(pin('pt', { authorDeviceId: 'zz' })) },
      { op: 'pSynced', entry: 'null' },
      { op: 'pSynced', entry: j(pin('pu', { groupId: '' })) },
      { op: 'pSynced', entry: j(pin('pv', { authorDeviceId: '' })) },
      { op: 'pRefused', entry: 'null' },
      { op: 'pRefused', entry: j({ id: 'pe' }) },
      { op: 'pRefused', entry: j({ id: 'pe', groupId: 'g2', authorDeviceId: 'zz' }) },
      { op: 'pCovered', entry: 'null' },
      { op: 'pCovered', entry: j({ id: 'pm', updatedAt: 'kaputt' }) },
      { op: 'pLoad', groupId: 'g2' },
    ],
  },
  {
    name: 'pinboard-cap',
    steps: [
      ...SETUP,
      {
        op: 'raw', key: 'aregoland_pinboard', value: j([
          pin('old1', { deleted: true, updatedAt: iso(T0 - 61 * DAY) }),
          ...Array.from({ length: 150 }, (_, i) => pin(`l${i}`, { order: i % 7, createdAt: iso(T0 - (i % 5) * MIN) })),
          pin('mark1', { deleted: true, updatedAt: iso(T0 - 2 * DAY) }),
          pin('old2', { deleted: true, updatedAt: 'kaputt' }),
          ...Array.from({ length: 149 }, (_, i) => pin(`m${i}`, { groupId: 'g2', order: 3 })),
          pin('mark2', { deleted: true, updatedAt: iso(T0 - 3 * DAY) }),
          pin('mark3', { deleted: true, updatedAt: iso(T0 - DAY) }),
          pin('mark4', { deleted: true, updatedAt: iso(T0 - 4 * DAY) }),
        ]),
      },
      { op: 'pCount', groupId: 'g1' },
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'Nummer 300' }), me: ME },
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'Nummer 301' }), me: ME },
      { op: 'pReceive', entry: j(pin('neu1')), peer: 'a1' },
      { op: 'pRemove', at: 5 },
      { op: 'pLoad', groupId: 'g1' },
    ],
  },
  {
    name: 'pinboard-order',
    steps: [
      {
        op: 'raw', key: 'aregoland_pinboard', value: j([
          pin('s1', { order: 2, createdAt: 'b' }), pin('s2', { order: 2, createdAt: 'b' }), pin('s3', { order: 1, createdAt: 'a' }),
          pin('s4', { order: 2, createdAt: 'c' }), pin('s5', { order: 2, createdAt: 'b' }), pin('s6', { order: '9', createdAt: 'z' }),
          pin('s7', { order: 1e308 }), pin('s8', { order: -1e308 }), pin('s9', { order: 2, createdAt: 5 }), pin('s10', { order: 2 }),
          pin('s11', { order: 2, createdAt: 'b', deleted: 1 }), pin('s12', { order: 2, createdAt: 'b', deleted: 0 }),
          { id: 's13', groupId: 'g1', order: 3 },
        ]),
      },
      { op: 'pLoad', groupId: 'g1' },
      { op: 'pCount', groupId: 'g1' },
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'oben' }), me: ME },
      { op: 'pLoad', groupId: 'g1' },
    ],
  },
  {
    name: 'pinboard-stored-text',
    steps: [
      ...[null, '', 'kaputt', 'null', '{}', '"x"', '[5,"x",[1],true]', '[{"id":"a","groupId":"g1","order":"3","createdAt":5}]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_pinboard', value },
        { op: 'pLoad', groupId: 'g1' },
        { op: 'pCount', groupId: 'g1' },
      ]),
      { op: 'raw', key: 'aregoland_pinboard', value: '[{"id":"a","groupId":"g1","updatedAt":"2026-10-21T11:00:00.000Z"},null]' },
      { op: 'pLoad', groupId: 'g1' },
      { op: 'pCount', groupId: 'g1' },
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'x' }), me: ME },
      { op: 'pRemove', id: 'a' },
      { op: 'pRemove', id: 'b' },
      { op: 'pSynced', entry: j(pin('a')) },
      { op: 'pCovered', entry: j(pin('a')) },
      { op: 'pRefused', entry: j(pin('a')) },
      { op: 'pGroupRemove', groupId: 'g1' },
      { op: 'pMove', from: 'g1', to: 'g2' },
      { op: 'raw', key: 'aregoland_pinboard', value: '[null,{"id":"a","groupId":"g1"}]' },
      { op: 'pRemove', id: 'a' },
      { op: 'pMove', from: 'g1', to: 'g2' },
      { op: 'pGroupRemove', groupId: 'g1' },
      { op: 'raw', key: 'aregoland_pinboard', value: '[{"id":"a","groupId":"g1","deleted":true,"updatedAt":"kaputt"},{"id":"b","groupId":"g1","deleted":true}]' },
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'x' }), me: ME },
    ],
  },
  {
    name: 'pinboard-group',
    steps: [
      ...SETUP,
      { op: 'pReceive', entry: j(pin('ga', { photoId: 'f1' })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('gb')), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('gc', { groupId: 'g2', photoId: 'f2' })), peer: 'a1' },
      { op: 'raw', key: `aregoland_pinboard_pending_${R1}`, value: j([pin('ga'), pin('gc', { groupId: 'g2' })]) },
      { op: 'pMove', from: 'g1', to: 'g3' },
      { op: 'pMove', from: 'g1', to: 'g3' },
      { op: 'pMove', from: '', to: 'g3' },
      { op: 'pMove', from: 'g3', to: 'g3' },
      { op: 'pLoad', groupId: 'g3' },
      { op: 'pGroupRemove', groupId: 'g3' },
      { op: 'pGroupRemove', groupId: 'g2' },
      { op: 'pGroupRemove', groupId: 'g2' },
      { op: 'pLoad', groupId: 'g2' },
    ],
  },
  {
    name: 'pinboard-full',
    steps: [
      ...SETUP,
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'liegt' }), me: ME },
      { op: 'full', on: true },
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'Brett' }), me: ME },
      { op: 'pLoad', groupId: 'g1' },
      { op: 'pReceive', entry: j(pin('fa')), peer: 'a1' },
      { op: 'pRemove', at: 0 },
      { op: 'full', on: false },
      { op: 'raw', key: 'aregoland_pinboard', value: j([pin('big', { text: '@BIG@' })]), big: 600_000 },
      { op: 'full', on: true },
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'nirgends' }), me: ME },
      { op: 'pRemove', id: 'big' },
      { op: 'pReceive', entry: j(pin('fb')), peer: 'a1' },
      { op: 'pMove', from: 'g1', to: 'g2' },
      { op: 'pGroupRemove', groupId: 'g1' },
      { op: 'full', on: false },
      { op: 'pCount', groupId: 'g1' },
    ],
  },
  {
    name: 'bring-own',
    steps: [
      { op: 'bLoad', groupId: 'g1' },
      { op: 'bCreate', groupId: 'g1', title: ' Grillfest ', labels: [' Salat ', '', '  ', 'Kohle'], me: ME },
      { op: 'bCreate', groupId: 'g1', title: '   ', labels: [], me: ME },
      { op: 'bCreate', groupId: 'g2', title: 'Andere', labels: ['A'], me: ME },
      { op: 'bLoad', groupId: 'g1' },
      { op: 'bCount', groupId: 'g1' },
      { op: 'bAddItem', at: 0, label: ' Brot ' },
      { op: 'bAddItem', at: 0, label: '   ' },
      { op: 'bAddItem', id: 'gibtsnicht', label: 'X' },
      { op: 'bClaim', at: 0, itemAt: 0, claimer: ME },
      { op: 'bClaim', at: 0, itemAt: 1, claimer: j({ deviceId: 'me1' }) },
      { op: 'bClaim', at: 0, itemAt: 0, claimer: null },
      { op: 'bClaim', at: 0, item: 'gibtsnicht', claimer: ME },
      { op: 'bRemoveItem', at: 0, itemAt: 1 },
      { op: 'bLoad', groupId: 'g1' },
      { op: 'bRemoveList', at: 1 },
      { op: 'bRemoveList', id: 'gibtsnicht' },
      { op: 'bLoad', groupId: 'g1' },
      { op: 'bCount', groupId: 'g1' },
      { op: 'bCount', groupId: 'g2' },
    ],
  },
  {
    name: 'bring-received',
    steps: [
      ...SETUP,
      { op: 'bWaits', list: j(bring('la')), sender: 'a1' },
      { op: 'bWaits', list: j(bring('la')), sender: 'b1' },
      // A new list only from its creator.
      { op: 'bReceive', list: j(bring('la')), sender: 'b1' },
      { op: 'bReceive', list: j(bring('la', { items: [item('i1'), item('i2', { claimedByDeviceId: 'b1' }), item('i3', { claimedByDeviceId: 'a1' }), item('i4', { removed: true })] })), sender: 'a1' },
      { op: 'bLoad', groupId: 'g1' },
      { op: 'bWaits', list: j(bring('la')), sender: 'b1' },
      { op: 'bRefused', list: j(bring('la')), sender: 'b1' },
      { op: 'bRefused', list: j(bring('la', { groupId: 'g2' })), sender: 'a1' },
      // A member claims for itself: taken. For another: not.
      { op: 'bReceive', list: j(bring('la', { items: [item('i1', { claimedByDeviceId: 'b1', claimedByName: 'Ben', updatedAt: iso(T0 - 9 * MIN) })] })), sender: 'b1' },
      { op: 'bReceive', list: j(bring('la', { items: [item('i2', { claimedByDeviceId: 'a1', updatedAt: iso(T0 - 9 * MIN) })] })), sender: 'b1' },
      // A member renames, removes, releases another's claim: not. The holder releases: taken.
      { op: 'bReceive', list: j(bring('la', { items: [item('i1', { label: 'anders', claimedByDeviceId: 'b1', updatedAt: iso(T0 - 8 * MIN) })] })), sender: 'b1' },
      { op: 'bReceive', list: j(bring('la', { items: [item('i2', { removed: true, claimedByDeviceId: 'b1', updatedAt: iso(T0 - 8 * MIN) })] })), sender: 'b1' },
      { op: 'bReceive', list: j(bring('la', { items: [item('i3', { updatedAt: iso(T0 - 8 * MIN) })] })), sender: 'b1' },
      { op: 'bReceive', list: j(bring('la', { items: [item('i2', { updatedAt: iso(T0 - 7 * MIN) })] })), sender: 'b1' },
      // A new item from a member: claimed only for itself, never removed.
      { op: 'bReceive', list: j(bring('la', { items: [item('n1', { claimedByDeviceId: 'b1' }), item('n2', { claimedByDeviceId: 'a1' }), item('n3', { removed: true }), item('n4')] })), sender: 'b1' },
      // Title and deletion only from the creator.
      { op: 'bReceive', list: j(bring('la', { title: 'Gekapert', titleUpdatedAt: iso(T0), deleted: true, deletedAt: iso(T0) })), sender: 'b1' },
      { op: 'bReceive', list: j(bring('la', { title: 'Gekapert', titleUpdatedAt: iso(T0), createdBy: 'b1' })), sender: 'b1' },
      { op: 'bReceive', list: j(bring('la', { title: 'Neu', titleUpdatedAt: iso(T0 - 5 * MIN), items: [item('i1', { label: 'Salat', claimedByDeviceId: 'a1', updatedAt: iso(T0 - 5 * MIN) })] })), sender: 'a1' },
      { op: 'bReceive', list: j(bring('la', { title: 'Älter', titleUpdatedAt: iso(T0 - 6 * MIN) })), sender: 'a1' },
      { op: 'bReceive', list: j(bring('la', { groupId: 'g2' })), sender: 'a1' },
      { op: 'bLoad', groupId: 'g1' },
      // My own linked device stands for me (account proven).
      { op: 'bReceive', list: j(bring('lb', { createdBy: 'me2', items: [item('k1', { claimedByDeviceId: 'me1' })] })), sender: 'me2' },
      { op: 'bReceive', list: j(bring('lb', { createdBy: 'me2', title: 'Meine', titleUpdatedAt: iso(T0) })), sender: 'me1' },
      // Garbled lists and items.
      { op: 'bReceive', list: 'null', sender: 'a1' },
      { op: 'bReceive', list: j({ id: 'lc' }), sender: 'a1' },
      { op: 'bReceive', list: j(bring('', {})), sender: 'a1' },
      { op: 'bReceive', list: j(bring('x'.repeat(129))), sender: 'a1' },
      { op: 'bReceive', list: j(bring('ld', { groupId: '' })), sender: 'a1' },
      { op: 'bReceive', list: j(bring('le')), sender: '' },
      {
        op: 'bReceive',
        list: j({
          ...bring('lf', {
            title: 'T'.repeat(250), titleUpdatedAt: 'z', createdAt: iso(T0 + 6 * MIN), deleted: true, deletedAt: 'kaputt', extra: 1,
            items: [
              item('d1'), item('d1', { label: 'doppelt' }), item(''), item(5), { id: 'q1', label: 7, updatedAt: iso(T0) },
              item('q2', { updatedAt: iso(T0 + 6 * MIN) }), item('q3', { label: `${'L'.repeat(199)}\u{1F600}`, claimedByDeviceId: '', claimedByName: 'X' }),
              item('q4', { claimedByDeviceId: 'a1', claimedByName: 5 }), item('q5', { claimedByDeviceId: 'a1', claimedByName: 'N'.repeat(201), removed: 'yes' }),
              null, 'x', item('x'.repeat(129)),
            ],
          }),
        }),
        sender: 'a1',
      },
      { op: 'bReceive', list: j(bring('lg', { title: 5, items: 'none', createdBy: 7 })), sender: 'a1' },
      { op: 'bReceive', list: j(bring('lh', { items: Array.from({ length: 205 }, (_, i) => item(`h${i}`)) })), sender: 'a1' },
      { op: 'bReceive', list: j(bring('li', { deleted: true, deletedAt: iso(T0 - MIN) })), sender: 'a1' },
      // Stamps in other forms.
      { op: 'bReceive', list: j(bring('lj', { titleUpdatedAt: '2026-10-21T11:00:00Z', createdAt: 'Wed, 21 Oct 2026 11:30:00 GMT', items: [item('j1', { updatedAt: '2026-10-21' })] })), sender: 'a1' },
      { op: 'bReceive', list: j(bring('lj', { title: 'neu', titleUpdatedAt: '2026-10-21T11:00:01Z', items: [item('j1', { label: 'x', updatedAt: '2026-10-21T00:00:00.001Z' })] })), sender: 'a1' },
      { op: 'bLoad', groupId: 'g1' },
      { op: 'bCount', groupId: 'g1' },
      // From my own device: everything merges, but per field and per item.
      { op: 'bSynced', list: j(bring('la', { title: 'Vom Handy', titleUpdatedAt: iso(T0), items: [item('i9', { claimedByDeviceId: 'zz' })] })) },
      { op: 'bSynced', list: j(bring('la', { groupId: 'g2', deleted: true, deletedAt: iso(T0) })) },
      { op: 'bSynced', list: j(bring('lk', { createdBy: 'zz' })) },
      { op: 'bSynced', list: 'null' },
      { op: 'bRefused', list: 'null', sender: 'a1' },
      { op: 'bWaits', list: 'null', sender: 'a1' },
      { op: 'bWaits', list: j({ id: 'neu', createdBy: 5 }), sender: 'a1' },
      { op: 'bWaits', list: j({ id: 'neu', createdBy: 'me2' }), sender: 'me1' },
      { op: 'bLoad', groupId: 'g2' },
    ],
  },
  {
    name: 'bring-cap',
    steps: [
      ...SETUP,
      {
        op: 'raw', key: 'aregoland_bring_lists', value: j([
          bring('old1', { deleted: true, deletedAt: iso(T0 - 61 * DAY), items: [] }),
          ...Array.from({ length: 199 }, (_, i) => bring(`c${i}`, { items: [], createdAt: iso(T0 - (i % 4) * MIN) })),
          bring('mark1', { deleted: true, deletedAt: iso(T0 - 2 * DAY), items: [] }),
          bring('mark2', { deleted: true, items: [] }),
          bring('mark3', { deleted: true, deletedAt: iso(T0 - 3 * DAY), items: [] }),
        ]),
      },
      { op: 'bCount', groupId: 'g1' },
      { op: 'bCreate', groupId: 'g1', title: 'Nummer 200', labels: ['a'], me: ME },
      { op: 'bCreate', groupId: 'g1', title: 'Nummer 201', labels: ['a'], me: ME },
      { op: 'bReceive', list: j(bring('neu1', { items: [] })), sender: 'a1' },
      { op: 'bLoad', groupId: 'g1' },
    ],
  },
  {
    name: 'bring-stored-text',
    steps: [
      ...[null, '', 'kaputt', 'null', '{}', '[5,"x",true]', '[{"id":"a","groupId":"g1","createdAt":5,"items":[]},{"id":"b","groupId":"g1","createdAt":"z","items":[]}]',
        '[{"id":"a","groupId":"g1","createdAt":"a"},{"id":"b","groupId":"g1","createdAt":"b","items":[]}]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_bring_lists', value },
        { op: 'bLoad', groupId: 'g1' },
        { op: 'bCount', groupId: 'g1' },
      ]),
      { op: 'raw', key: 'aregoland_bring_lists', value: '[{"id":"a","groupId":"g1","items":[null,{"id":"i","label":"x","removed":true}]}]' },
      { op: 'bLoad', groupId: 'g1' },
      { op: 'bAddItem', id: 'a', label: 'y' },
      { op: 'bClaim', id: 'a', item: 'i', claimer: ME },
      { op: 'bRemoveItem', id: 'a', item: 'i' },
      { op: 'bReceive', list: j(bring('a', { createdBy: 'a1' })), sender: 'a1' },
      { op: 'raw', key: 'aregoland_bring_lists', value: '[{"id":"a","groupId":"g1","items":[]},null]' },
      { op: 'bLoad', groupId: 'g1' },
      { op: 'bCount', groupId: 'g1' },
      { op: 'bAddItem', id: 'a', label: 'y' },
      { op: 'bAddItem', id: 'b', label: 'y' },
      { op: 'bCreate', groupId: 'g1', title: 'x', labels: ['y'], me: ME },
      { op: 'bReceive', list: j(bring('b')), sender: 'a1' },
      { op: 'bWaits', list: j(bring('b')), sender: 'a1' },
      { op: 'bRefused', list: j(bring('b')), sender: 'a1' },
      { op: 'bGroupRemove', groupId: 'g1' },
      { op: 'bMove', from: 'g1', to: 'g2' },
      { op: 'raw', key: 'aregoland_bring_lists', value: '[{"id":"a","groupId":"g1","createdBy":"a1","title":"t","titleUpdatedAt":"2026-10-21T11:00:00.000Z","items":[{"id":"i","label":"x","updatedAt":"kaputt"}],"x":1}]' },
      { op: 'bReceive', list: j(bring('a', { items: [item('i', { label: 'neu' })] })), sender: 'a1' },
      { op: 'bSynced', list: j(bring('a', { deletedAt: iso(T0), deleted: false })) },
    ],
  },
  {
    name: 'bring-group-and-full',
    steps: [
      ...SETUP,
      { op: 'bReceive', list: j(bring('ga')), sender: 'a1' },
      { op: 'bReceive', list: j(bring('gb', { groupId: 'g2' })), sender: 'a1' },
      { op: 'raw', key: `aregoland_bring_pending_${R1}`, value: j([bring('ga'), bring('gb', { groupId: 'g2' })]) },
      { op: 'bMove', from: 'g1', to: 'g3' },
      { op: 'bMove', from: 'g1', to: 'g3' },
      { op: 'bMove', from: 'g3', to: '' },
      { op: 'bLoad', groupId: 'g3' },
      { op: 'bGroupRemove', groupId: 'g2' },
      { op: 'bGroupRemove', groupId: 'g2' },
      { op: 'full', on: true },
      { op: 'bCreate', groupId: 'g1', title: 'Brett', labels: ['a'], me: ME },
      { op: 'bClaim', at: 1, itemAt: 0, claimer: ME },
      { op: 'full', on: false },
      { op: 'raw', key: 'aregoland_bring_lists', value: j([bring('big', { title: '@BIG@' })]), big: 600_000 },
      { op: 'full', on: true },
      { op: 'bCreate', groupId: 'g1', title: 'nirgends', labels: ['a'], me: ME },
      { op: 'bAddItem', id: 'big', label: 'x' },
      { op: 'bRemoveList', id: 'big' },
      { op: 'bReceive', list: j(bring('gc')), sender: 'a1' },
      { op: 'bMove', from: 'g1', to: 'g2' },
      { op: 'bGroupRemove', groupId: 'g1' },
      { op: 'full', on: false },
      { op: 'bCount', groupId: 'g1' },
    ],
  },
  {
    // 4115t: as on the Pinnwand.
    name: 'bring-audience',
    steps: [
      ...SETUP,
      { op: 'bCreate', groupId: 'g1', title: 'Nur Ben', labels: ['Salat'], me: ME, audience: ['b1', 'me1'] },
      { op: 'bCreate', groupId: 'g1', title: 'Viele', labels: ['A'], me: ME, audience: MANY(500) },
      ...BAD_AUDIENCES.map((audience) => ({ op: 'bCreate', groupId: 'g1', title: 'Falsch', labels: ['A'], me: ME, audience })),
      { op: 'bAddItem', at: 0, label: 'Brot' },
      { op: 'bClaim', at: 0, itemAt: 0, claimer: ME },
      { op: 'bRemoveList', at: 0 },
      { op: 'bReceive', list: j(bring('la', { audience: ['b1', 'me1'] })), sender: 'a1' },
      { op: 'bReceive', list: j(bring('la', { title: 'weiter', titleUpdatedAt: iso(T0 - 5 * MIN), audience: ['a1', 'b1', 'me1', 'x9'] })), sender: 'a1' },
      { op: 'bReceive', list: j(bring('la', { items: [item('la-1', { claimedByDeviceId: 'b1', updatedAt: iso(T0 - 5 * MIN) })] })), sender: 'b1' },
      { op: 'bReceive', list: j(bring('lb')), sender: 'a1' },
      { op: 'bReceive', list: j(bring('lb', { title: 'enger', titleUpdatedAt: iso(T0 - 5 * MIN), audience: ['b1'] })), sender: 'a1' },
      ...BAD_AUDIENCES.map((audience) => ({ op: 'bReceive', list: j(bring('lc', { audience })), sender: 'a1' })),
      { op: 'bReceive', list: j(bring('la', { title: 'falsch', titleUpdatedAt: iso(T0 - 3 * MIN), audience: [] })), sender: 'a1' },
      { op: 'bSynced', list: j(bring('la', { title: 'eigen', titleUpdatedAt: iso(T0 - 2 * MIN), audience: ['zz'] })) },
      { op: 'bSynced', list: j(bring('ld', { audience: ['me1'] })) },
      { op: 'bLoad', groupId: 'g1' },
    ],
  },
  {
    // 4115t: the members ticked in „… zuweisen" travel with the entry; the
    // one stored first stays — a later state cannot widen, narrow or add it.
    name: 'pinboard-audience',
    steps: [
      ...SETUP,
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'Nur Ben', audience: ['b1', 'me1'] }), me: ME },
      { op: 'pAdd', groupId: 'g1', input: j({ text: 'Viele', audience: MANY(500) }), me: ME },
      ...BAD_AUDIENCES.map((audience) => ({ op: 'pAdd', groupId: 'g1', input: j({ text: 'Falsch', audience }), me: ME })),
      { op: 'pRemove', at: 0 },
      { op: 'pReceive', entry: j(pin('pa', { audience: ['b1', 'me1'] })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pa', { text: 'weiter', audience: ['a1', 'b1', 'me1', 'x9'], updatedAt: iso(T0 - 5 * MIN) })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pa', { text: 'ohne', updatedAt: iso(T0 - 4 * MIN) })), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pb')), peer: 'a1' },
      { op: 'pReceive', entry: j(pin('pb', { text: 'enger', audience: ['b1'], updatedAt: iso(T0 - 5 * MIN) })), peer: 'a1' },
      ...BAD_AUDIENCES.map((audience) => ({ op: 'pReceive', entry: j(pin('pc', { audience })), peer: 'a1' })),
      { op: 'pReceive', entry: j(pin('pa', { text: 'falsch', audience: [], updatedAt: iso(T0 - 3 * MIN) })), peer: 'a1' },
      { op: 'pSynced', entry: j(pin('pa', { audience: ['zz'], updatedAt: iso(T0 - 2 * MIN) })) },
      { op: 'pSynced', entry: j(pin('pd', { audience: ['me1'] })) },
      { op: 'pSynced', entry: j(pin('pe', { audience: 'me1' })) },
      { op: 'pLoad', groupId: 'g1' },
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
  const env = installEnv('circle-areas-vectors');
  // Card 11 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const pinboard = await import('../../../src/app/lib/pinboard');
    const bringList = await import('../../../src/app/lib/bring-list');
    const store = await import('../../../src/app/lib/local-store');

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    // A text too long for the file stands as its length and SHA-256.
    const rec = (v: string | null) => (v !== null && v.length > 10_000 ? { length: v.length, sha256: sha256hex(utf8(v)) } : v);
    const committed = () => Object.fromEntries(KEYS.map((k) => [k, rec(localStorage.getItem(k))]));
    // What the app reads — a refused write lies on the shelf. Only where it differs.
    const shelved = () => Object.fromEntries(KEYS.filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    const text = (v: unknown) => (v === undefined ? null : rec(JSON.stringify(v)));
    const stored = (key: string) => store.readLocalList<{ id?: unknown; items?: { id?: unknown }[] }>(key);
    const pickId = (step: Step, key: string) => (step.at !== undefined ? stored(key)[step.at as number]?.id : step.id) as string;
    const pickItem = (step: Step) => (step.itemAt !== undefined
      ? stored('aregoland_bring_lists')[step.at as number]?.items?.[step.itemAt as number]?.id
      : step.item) as string;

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
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, (step.value as string).replace('@BIG@', 'z'.repeat((step.big as number | undefined) ?? 0)));
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'identity':
              localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: step.deviceId, displayName: 'Ich' }));
              localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(step.linked));
              ret = undefined;
              break;
            // ── Pinnwand ──
            case 'pLoad': ret = pinboard.loadPinboardEntries(step.groupId as string); break;
            case 'pCount': ret = pinboard.pinboardCount(step.groupId as string); break;
            case 'pAdd': ret = pinboard.addOwnPinboardEntry(step.groupId as string, JSON.parse(step.input as string), JSON.parse(step.me as string)); break;
            case 'pRemove': ret = pinboard.removeOwnPinboardEntry(pickId(step, 'aregoland_pinboard')); break;
            case 'pReceive': ret = pinboard.applyReceivedPinboardEntry(JSON.parse(step.entry as string), step.peer as string); break;
            case 'pSynced': ret = pinboard.applySyncedPinboardEntry(JSON.parse(step.entry as string)); break;
            case 'pRefused': ret = pinboard.isPinboardEntryRefused(JSON.parse(step.entry as string)); break;
            case 'pCovered': ret = pinboard.isPinboardEntryCovered(JSON.parse(step.entry as string)); break;
            case 'pGroupRemove': ret = pinboard.removeGroupPinboardLocal(step.groupId as string); break;
            case 'pMove': ret = pinboard.moveGroupPinboardLocal(step.from as string, step.to as string); break;
            // ── Wer bringt was ──
            case 'bLoad': ret = bringList.loadBringLists(step.groupId as string); break;
            case 'bCount': ret = bringList.bringListCount(step.groupId as string); break;
            case 'bCreate': ret = bringList.createBringList(step.groupId as string, step.title as string, step.labels as string[], JSON.parse(step.me as string), ...('audience' in step ? [step.audience as string[]] : [])); break;
            case 'bAddItem': ret = bringList.addBringItem(pickId(step, 'aregoland_bring_lists'), step.label as string); break;
            case 'bClaim': {
              const listId = pickId(step, 'aregoland_bring_lists');
              ret = bringList.setBringClaim(listId, pickItem(step), step.claimer === null ? null : JSON.parse(step.claimer as string));
              break;
            }
            case 'bRemoveItem': {
              const listId = pickId(step, 'aregoland_bring_lists');
              ret = bringList.removeBringItem(listId, pickItem(step));
              break;
            }
            case 'bRemoveList': ret = bringList.removeBringList(pickId(step, 'aregoland_bring_lists')); break;
            case 'bReceive': ret = bringList.applyReceivedBringList(JSON.parse(step.list as string), step.sender as string); break;
            case 'bSynced': ret = bringList.applySyncedBringList(JSON.parse(step.list as string)); break;
            case 'bRefused': ret = bringList.isBringListRefused(JSON.parse(step.list as string), step.sender as string); break;
            case 'bWaits': ret = bringList.bringListWaitsForCreator(JSON.parse(step.list as string), step.sender as string); break;
            case 'bGroupRemove': ret = bringList.removeGroupBringListsLocal(step.groupId as string); break;
            case 'bMove': ret = bringList.moveGroupBringListsLocal(step.from as string, step.to as string); break;
            default: throw new Error(`circle-areas vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-areas vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        // Only this card's events (the distributor's own are not its business).
        const mine = events.filter((t) => t === pinboard.PINBOARD_EVENT || t === bringList.BRING_EVENT || t === 'aregoland-circle-pending-changed');
        out.push({ ...step, now: clock, ret, events: mine, after: { store: committed(), shelf: shelved() } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'Kreis areas: Pinnwand aregoland_pinboard, Wer bringt was aregoland_bring_lists (card 11 11.18/11.19, 2950c)',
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
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-areas: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('circle-areas: no step makes the code throw');
  if (!steps.some((s) => s.op === 'pAdd' && s.ret === 'null')) problems.push('circle-areas: no add was refused');
  if (!steps.some((s) => s.op === 'pReceive' && s.ret === 'true')) problems.push('circle-areas: no received entry was taken');
  if (!steps.some((s) => s.op === 'pAdd' && typeof s.ret === 'string' && s.ret.includes('"audience"'))) problems.push('circle-areas: no entry kept its audience');
  if (!steps.some((s) => s.op === 'bCreate' && typeof s.ret === 'string' && s.ret.includes('"audience"'))) problems.push('circle-areas: no list kept its audience');
  return problems;
}
