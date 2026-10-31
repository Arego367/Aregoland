/**
 * Circle poll vectors (N2, card 11 11.21, 2950c/2950x): the polls of a Kreis
 * group `aregoland_polls` (`poll.ts`), written by the web app's own
 * functions — every writer step by step (own polls with their trimmed
 * options, votes in single and multiple choice, a closed poll, removal
 * marks), polls received from members with the creator rule (a new poll and
 * its question/options/deadline/removal only from the creator's account,
 * only the sender's own vote, no group change by id), polls from my own
 * devices, the per-voter merge (LWW over `updatedAt` read as milliseconds,
 * union by `voterDeviceId`), votes fitted to the poll (known options once
 * each, single choice at most one, none after the deadline), the wire
 * limits, the cap with its removal marks first, what the readers give back
 * (JavaScript's sort order), `isPollRefused` / `pollWaitsForCreator` /
 * `isPollClosed`, the local clean-up and move of a group, stored texts
 * JavaScript reads in its own way, records that make the code throw, a store
 * that refuses (shelf and nowhere), stamps in forms other than
 * `toISOString`.
 *
 * The clock moves one minute per step unless a step sets `now`. Records the
 * caller builds and every answer are recorded as JSON TEXT — the file sorts
 * object members, the store keeps the writer's order. The account rule
 * (`isSenderAccountProven`) runs on my identity and my linked devices
 * (`identity`).
 *
 * Deadlines the compose sheet writes are local times (`YYYY-MM-DDT23:59`);
 * what `Date.parse` makes of them depends on the device's zone, so the file
 * holds deadlines with a zone only — the core asks the web for any form that
 * is not `toISOString`'s (`ask.rs`), the local one included.
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_circle_poll.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;
const R1 = 'me1:a1';
const R2 = 'me1:b1';

const KEYS = ['aregoland_polls', `aregoland_poll_pending_${R1}`, `aregoland_poll_pending_${R2}`] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const SETUP: Step[] = [{ op: 'identity', deviceId: 'me1', linked: ['me2'] }];

const OPTS = [{ id: 'o1', label: 'Ja' }, { id: 'o2', label: 'Nein' }, { id: 'o3', label: 'Vielleicht' }];
const vote = (voter: string, optionIds: unknown, over: Record<string, unknown> = {}) => ({
  voterDeviceId: voter, voterName: `Name ${voter}`, optionIds, updatedAt: iso(T0 - 9 * MIN), ...over,
});
const poll = (id: string, over: Record<string, unknown> = {}) => ({
  id, groupId: 'g1', question: `Frage ${id}`, options: OPTS, multi: false, votes: [] as unknown[],
  createdBy: 'a1', createdAt: iso(T0 - 10 * MIN), updatedAt: iso(T0 - 10 * MIN), ...over,
});

const ME = j({ deviceId: 'me1', name: 'Ich' });

// 4115t: audiences an item must refuse — `null`, empty, no list, no wire id,
// a doubled id, one too many. 500 ids is the cap and still taken.
const MANY = (n: number) => Array.from({ length: n }, (_, k) => `m${k}`);
const BAD_AUDIENCES: unknown[] = [null, [], 'b1', { b1: true }, ['b1', 7], [''], ['x'.repeat(201)], ['a\nb'], ['b1', 'b1'], MANY(501)];

const SCENARIOS: Scenario[] = [
  {
    name: 'poll-own',
    steps: [
      { op: 'qLoad', groupId: 'g1' },
      { op: 'qCreate', groupId: 'g1', input: j({ question: ' Essen? ', options: [' Pizza ', '', '  ', 'Pasta'], multi: false }), me: ME },
      { op: 'qCreate', groupId: 'g1', input: j({ question: '   ', options: ['A', 'B', 'C'], multi: true, deadline: ` ${iso(T0 + DAY)} ` }), me: ME },
      { op: 'qCreate', groupId: 'g1', input: j({ question: 'Leer', options: [], multi: 1, deadline: '   ' }), me: ME },
      { op: 'qCreate', groupId: 'g2', input: j({ question: 'Andere', options: ['x'], multi: false, deadline: iso(T0 + 3 * MIN) }), me: j({ deviceId: 'me1' }) },
      { op: 'qLoad', groupId: 'g1' },
      { op: 'qCount', groupId: 'g1' },
      { op: 'qCount', groupId: 'g2' },
      // Single choice: at most one, the first known.
      { op: 'qVote', at: 0, optionAt: [1, 0], me: ME },
      { op: 'qVote', at: 0, optionIds: ['gibts', 'nicht'], me: ME },
      { op: 'qVote', at: 0, optionAt: [0], me: j({ deviceId: 'me2' }) },
      // Multiple choice: every known one, a repeated one twice (own vote).
      { op: 'qVote', at: 1, optionAt: [2, 0, 2], optionIds: ['fremd'], me: ME },
      { op: 'qVote', at: 1, optionIds: [], me: ME },
      { op: 'qVote', id: 'gibtsnicht', optionIds: [], me: ME },
      // The deadline of g2's poll passes (3 minutes): no vote any more, yet written.
      { op: 'qVote', at: 3, optionAt: [0], me: ME, now: T0 + 10 * MIN },
      { op: 'qClosed', at: 3, now: T0 + 10 * MIN },
      { op: 'qClosed', at: 1 },
      { op: 'qClosed', at: 0 },
      { op: 'qClosed', poll: j(poll('x', { deadline: iso(T0 + 16 * MIN) })) },
      { op: 'qClosed', poll: j(poll('x', { deadline: iso(T0 + 17 * MIN) })) },
      { op: 'qClosed', poll: j(poll('x', { deadline: 'kaputt' })) },
      { op: 'qClosed', poll: j(poll('x', { deadline: '' })) },
      { op: 'qClosed', poll: j(poll('x', { deadline: 5 })) },
      { op: 'qClosed', poll: j(poll('x', { deadline: true })) },
      { op: 'qClosed', poll: j(poll('x', { deadline: '2026-10-21T11:00:00Z' })) },
      { op: 'qClosed', poll: j(poll('x', { deadline: 'Wed, 21 Oct 2026 11:30:00 GMT' })) },
      { op: 'qClosed', poll: 'null' },
      { op: 'qRemove', at: 0 },
      { op: 'qRemove', at: 0 },
      { op: 'qRemove', id: 'gibtsnicht' },
      { op: 'qLoad', groupId: 'g1' },
      { op: 'qCount', groupId: 'g1' },
      { op: 'qLoad', groupId: 'g3' },
    ],
  },
  {
    name: 'poll-received',
    steps: [
      ...SETUP,
      { op: 'qWaits', poll: j(poll('pa')), sender: 'a1' },
      { op: 'qWaits', poll: j(poll('pa')), sender: 'b1' },
      // A new poll only from its creator; only the sender's own vote travels in.
      { op: 'qReceive', poll: j(poll('pa', { votes: [vote('a1', ['o1'])] })), sender: 'b1' },
      { op: 'qReceive', poll: j(poll('pa', { votes: [vote('a1', ['o1', 'o2']), vote('b1', ['o2'])] })), sender: 'a1' },
      { op: 'qLoad', groupId: 'g1' },
      { op: 'qWaits', poll: j(poll('pa')), sender: 'b1' },
      { op: 'qRefused', poll: j(poll('pa')), sender: 'b1' },
      { op: 'qRefused', poll: j(poll('pa', { groupId: 'g2' })), sender: 'a1' },
      // A member votes for itself: taken. For another: not.
      { op: 'qReceive', poll: j(poll('pa', { votes: [vote('b1', ['o2'], { updatedAt: iso(T0 - 8 * MIN) }), vote('a1', ['o3'], { updatedAt: iso(T0) })] })), sender: 'b1' },
      // An older vote of the same voter loses, a newer one wins.
      { op: 'qReceive', poll: j(poll('pa', { votes: [vote('b1', ['o1'], { updatedAt: iso(T0 - 9 * MIN) })] })), sender: 'b1' },
      { op: 'qReceive', poll: j(poll('pa', { votes: [vote('b1', ['o3', 'o1', 'o3', 'zz', 5], { updatedAt: iso(T0 - 7 * MIN) })] })), sender: 'b1' },
      // Question, options and removal only from the creator.
      { op: 'qReceive', poll: j(poll('pa', { question: 'Gekapert', options: [{ id: 'k', label: 'K' }], updatedAt: iso(T0), deleted: true, deletedAt: iso(T0) })), sender: 'b1' },
      { op: 'qReceive', poll: j(poll('pa', { question: 'Gekapert', updatedAt: iso(T0), createdBy: 'b1' })), sender: 'b1' },
      // The creator: multiple choice now, options shrink — votes are fitted.
      { op: 'qReceive', poll: j(poll('pa', { question: 'Neu', multi: true, options: [{ id: 'o1', label: 'Ja!' }, { id: 'o3', label: 'Vielleicht' }], updatedAt: iso(T0 - 5 * MIN) })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pa', { question: 'Älter', updatedAt: iso(T0 - 6 * MIN) })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pa', { groupId: 'g2', updatedAt: iso(T0) })), sender: 'a1' },
      { op: 'qLoad', groupId: 'g1' },
      // A deadline: votes stamped after it do not count (also ones already here).
      { op: 'qReceive', poll: j(poll('pb', { deadline: iso(T0 - 8 * MIN), votes: [vote('a1', ['o1']), vote('a1', ['o2'], { updatedAt: iso(T0 - 7 * MIN) })] })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pb', { deadline: iso(T0 - 8 * MIN), votes: [vote('b1', ['o1'], { updatedAt: iso(T0 - 7 * MIN) })] })), sender: 'b1' },
      { op: 'qReceive', poll: j(poll('pb', { deadline: iso(T0 - 8 * MIN), votes: [vote('b1', ['o1'], { updatedAt: iso(T0 - 8 * MIN) })] })), sender: 'b1' },
      { op: 'qReceive', poll: j(poll('pb', { deadline: iso(T0 - 9 * MIN - 1), updatedAt: iso(T0 - 4 * MIN) })), sender: 'a1' },
      { op: 'qLoad', groupId: 'g1' },
      // My own linked device stands for me (account proven).
      { op: 'qReceive', poll: j(poll('pc', { createdBy: 'me2', votes: [vote('me1', ['o1'])] })), sender: 'me2' },
      { op: 'qReceive', poll: j(poll('pc', { createdBy: 'me2', question: 'Meine', updatedAt: iso(T0) })), sender: 'me1' },
      // Garbled polls, options and votes.
      { op: 'qReceive', poll: 'null', sender: 'a1' },
      { op: 'qReceive', poll: '"text"', sender: 'a1' },
      { op: 'qReceive', poll: j({ id: 5, groupId: 'g1', updatedAt: iso(T0) }), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('', {})), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('x'.repeat(129))), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pd', { groupId: '' })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pe')), sender: '' },
      { op: 'qReceive', poll: j(poll('pf', { updatedAt: iso(T0 + 5 * MIN + 1) })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pg', { updatedAt: iso(T0 + 5 * MIN) })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('ph', { updatedAt: 'z' })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pi', { updatedAt: 12345 })), sender: 'a1' },
      {
        op: 'qReceive',
        poll: j({
          extra: 1,
          ...poll('pj', {
            question: `${'F'.repeat(499)}\u{1F600}`, multi: 'yes', deadline: 'kaputt', createdBy: 7, createdAt: iso(T0 + 6 * MIN),
            deleted: true, deletedAt: 'kaputt',
            options: [
              { id: 'd1', label: 'eins' }, { id: 'd1', label: 'doppelt' }, { id: '', label: 'leer' }, { id: 5, label: 'Zahl' },
              { id: 'd2', label: 7 }, null, 'x', { id: 'x'.repeat(129), label: 'lang' }, { id: 'x'.repeat(128), label: 'L'.repeat(250) },
              ...Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, label: `N${i}` })),
            ],
            votes: [
              vote('a1', ['d1', 'n0', 'n55']), vote('a1', ['n1'], { updatedAt: iso(T0 - 8 * MIN) }), vote('', ['d1']), vote(5 as unknown as string, ['d1']),
              vote('a1', 'd1'), vote('a1', ['d1'], { updatedAt: 'z' }), null, { voterDeviceId: 'a1', optionIds: ['n2'], updatedAt: iso(T0 - 7 * MIN), voterName: 'N'.repeat(250) },
            ],
          }),
        }),
        sender: 'a1',
      },
      { op: 'qReceive', poll: j(poll('pk', { question: 5, options: 'none', votes: 'none', deleted: true, deletedAt: iso(T0 - MIN) })), sender: 'a1' },
      // Stamps in other forms Date.parse reads.
      { op: 'qReceive', poll: j(poll('pl', { updatedAt: '2026-10-21T11:00:00Z', createdAt: '2026-10-21', deadline: 'Wed, 21 Oct 2026 11:30:00 GMT', votes: [vote('a1', ['o1'], { updatedAt: '2026-10-21T11:30:00Z' }), vote('me2', ['o1'], { updatedAt: '2026-10-21T11:30:00.001Z' })] })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pl', { question: 'neu', updatedAt: '2026-10-21T11:00:01Z' })), sender: 'a1' },
      { op: 'qLoad', groupId: 'g1' },
      { op: 'qCount', groupId: 'g1' },
      // From my own device: every vote, meta by LWW, a group change too.
      { op: 'qSynced', poll: j(poll('pa', { question: 'Vom Handy', updatedAt: iso(T0), votes: [vote('zz', ['o1']), vote('b1', ['o3'], { updatedAt: iso(T0 - MIN) })] })) },
      { op: 'qSynced', poll: j(poll('pa', { groupId: 'g2', deleted: true, deletedAt: iso(T0) })) },
      { op: 'qSynced', poll: j(poll('pm', { createdBy: 'zz', votes: [vote('zz', ['o2']), vote('yy', ['o9'])] })) },
      { op: 'qSynced', poll: 'null' },
      { op: 'qRefused', poll: 'null', sender: 'a1' },
      { op: 'qRefused', poll: j({ id: 'pa' }), sender: 'a1' },
      { op: 'qWaits', poll: 'null', sender: 'a1' },
      { op: 'qWaits', poll: j({ id: 'neu', createdBy: 5 }), sender: 'a1' },
      { op: 'qWaits', poll: j({ id: 'neu', createdBy: 'me2' }), sender: 'me1' },
      { op: 'qLoad', groupId: 'g1' },
      { op: 'qLoad', groupId: 'g2' },
    ],
  },
  {
    name: 'poll-cap',
    steps: [
      ...SETUP,
      {
        op: 'raw', key: 'aregoland_polls', value: j([
          poll('old1', { deleted: true, deletedAt: iso(T0 - 61 * DAY) }),
          ...Array.from({ length: 199 }, (_, i) => poll(`c${i}`, { createdAt: iso(T0 - (i % 4) * MIN) })),
          poll('mark1', { deleted: true, deletedAt: iso(T0 - 2 * DAY) }),
          poll('mark2', { deleted: true }),
          poll('mark3', { deleted: true, deletedAt: iso(T0 - 3 * DAY) }),
        ]),
      },
      { op: 'qCount', groupId: 'g1' },
      { op: 'qCreate', groupId: 'g1', input: j({ question: 'Nummer 200', options: ['a'], multi: false }), me: ME },
      { op: 'qCreate', groupId: 'g1', input: j({ question: 'Nummer 201', options: ['a'], multi: false }), me: ME },
      { op: 'qReceive', poll: j(poll('neu1')), sender: 'a1' },
      { op: 'qVote', at: 3, optionAt: [0], me: ME },
      { op: 'qLoad', groupId: 'g1' },
    ],
  },
  {
    name: 'poll-stored-text',
    steps: [
      ...[null, '', 'kaputt', 'null', '{}', '[5,"x",true]', '[{"id":"a","groupId":"g1","createdAt":5},{"id":"b","groupId":"g1","createdAt":"z"},{"id":"c","groupId":"g1","deleted":0}]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_polls', value },
        { op: 'qLoad', groupId: 'g1' },
        { op: 'qCount', groupId: 'g1' },
      ]),
      // Records the writers cannot work on: no options, no votes, a null vote.
      { op: 'raw', key: 'aregoland_polls', value: '[{"id":"a","groupId":"g1","votes":[]},{"id":"b","groupId":"g1","options":[],"votes":[null]},{"id":"c","groupId":"g1","options":[null],"votes":[]},{"id":"d","groupId":"g1","options":[{"id":"o1"}],"votes":[{"voterDeviceId":"x","optionIds":"o1","updatedAt":"2026-10-21T11:00:00.000Z"}],"deadline":"kaputt","createdBy":"a1","updatedAt":"2026-10-21T11:00:00.000Z"}]' },
      { op: 'qVote', id: 'a', optionIds: [], me: ME },
      { op: 'qVote', id: 'b', optionIds: [], me: ME },
      { op: 'qVote', id: 'c', optionIds: [], me: ME },
      { op: 'qVote', id: 'd', optionIds: ['o1'], me: ME },
      { op: 'qRemove', id: 'a' },
      { op: 'qReceive', poll: j(poll('d', { votes: [vote('a1', ['o1'])] })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('b', { createdBy: 'a1', updatedAt: iso(T0) })), sender: 'a1' },
      { op: 'qSynced', poll: j(poll('a', { updatedAt: iso(T0) })) },
      // A deadline stored as a number or garbled: what fitting the votes reads.
      { op: 'raw', key: 'aregoland_polls', value: '[{"id":"e","groupId":"g1","options":[{"id":"o1"}],"votes":[],"deadline":5,"createdBy":"a1","updatedAt":"2026-10-21T11:00:00.000Z"},{"id":"f","groupId":"g1","options":[{"id":"o1"},{"id":"o2"}],"votes":[{"voterDeviceId":"a1","optionIds":["o1","o2","o1"],"updatedAt":"2026-10-21T11:00:00.000Z"}],"multi":1,"deadline":"","createdBy":"a1","updatedAt":"2026-10-21T11:00:00.000Z","x":1}]' },
      { op: 'qReceive', poll: j(poll('e', { votes: [vote('a1', ['o1'])] })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('f', { votes: [vote('b1', ['o2'])] })), sender: 'b1' },
      { op: 'qVote', id: 'e', optionIds: ['o1'], me: ME },
      { op: 'qClosed', at: 0 },
      // A null in the list: the readers throw before or after the match.
      { op: 'raw', key: 'aregoland_polls', value: '[{"id":"a","groupId":"g1","options":[],"votes":[]},null]' },
      { op: 'qLoad', groupId: 'g1' },
      { op: 'qCount', groupId: 'g1' },
      { op: 'qVote', id: 'a', optionIds: [], me: ME },
      { op: 'qVote', id: 'b', optionIds: [], me: ME },
      { op: 'qCreate', groupId: 'g1', input: j({ question: 'x', options: ['y'], multi: false }), me: ME },
      { op: 'qReceive', poll: j(poll('b')), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('a', { createdBy: 'a1' })), sender: 'a1' },
      { op: 'qWaits', poll: j(poll('b')), sender: 'a1' },
      { op: 'qRefused', poll: j(poll('b')), sender: 'a1' },
      { op: 'qRefused', poll: j(poll('a')), sender: 'a1' },
      { op: 'qGroupRemove', groupId: 'g1' },
      { op: 'qMove', from: 'g1', to: 'g2' },
      { op: 'raw', key: 'aregoland_polls', value: '[null,{"id":"a","groupId":"g1"}]' },
      { op: 'qRemove', id: 'a' },
      { op: 'qMove', from: 'g1', to: 'g2' },
      { op: 'qRefused', poll: '{}', sender: 'a1' },
      { op: 'raw', key: 'aregoland_polls', value: '[{"groupId":"g1"},""]' },
      { op: 'qRefused', poll: '{}', sender: 'a1' },
      { op: 'qRefused', poll: 'null', sender: 'a1' },
    ],
  },
  {
    name: 'poll-group-and-full',
    steps: [
      ...SETUP,
      { op: 'qReceive', poll: j(poll('ga')), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('gb', { groupId: 'g2' })), sender: 'a1' },
      { op: 'raw', key: `aregoland_poll_pending_${R1}`, value: j([poll('ga'), poll('gb', { groupId: 'g2' })]) },
      { op: 'raw', key: `aregoland_poll_pending_${R2}`, value: j([poll('ga')]) },
      { op: 'qMove', from: 'g1', to: 'g3' },
      { op: 'qMove', from: 'g1', to: 'g3' },
      { op: 'qMove', from: 'g3', to: '' },
      { op: 'qMove', from: 'g3', to: 'g3' },
      { op: 'qLoad', groupId: 'g3' },
      { op: 'qGroupRemove', groupId: 'g1' },
      { op: 'qGroupRemove', groupId: 'g2' },
      { op: 'qGroupRemove', groupId: 'g2' },
      { op: 'full', on: true },
      { op: 'qCreate', groupId: 'g1', input: j({ question: 'Brett', options: ['a'], multi: false }), me: ME },
      { op: 'qVote', at: 1, optionAt: [0], me: ME },
      { op: 'qLoad', groupId: 'g1' },
      { op: 'full', on: false },
      { op: 'raw', key: 'aregoland_polls', value: j([poll('big', { question: '@BIG@' })]), big: 600_000 },
      { op: 'full', on: true },
      { op: 'qCreate', groupId: 'g1', input: j({ question: 'nirgends', options: ['a'], multi: false }), me: ME },
      { op: 'qVote', id: 'big', optionIds: ['o1'], me: ME },
      { op: 'qRemove', id: 'big' },
      { op: 'qReceive', poll: j(poll('gc')), sender: 'a1' },
      { op: 'qMove', from: 'g1', to: 'g2' },
      { op: 'qGroupRemove', groupId: 'g1' },
      { op: 'full', on: false },
      { op: 'qCount', groupId: 'g1' },
    ],
  },
  {
    // 4115t: the members ticked in „… zuweisen" travel with the poll; the
    // one stored first stays — a later state cannot widen, narrow or add it.
    name: 'poll-audience',
    steps: [
      ...SETUP,
      { op: 'qCreate', groupId: 'g1', input: j({ question: 'Nur Ben', options: ['Ja', 'Nein'], multi: false, audience: ['b1', 'me1'] }), me: ME },
      { op: 'qCreate', groupId: 'g1', input: j({ question: 'Viele', options: ['A'], multi: false, audience: MANY(500) }), me: ME },
      ...BAD_AUDIENCES.map((audience) => ({ op: 'qCreate', groupId: 'g1', input: j({ question: 'Falsch', options: ['A'], multi: false, audience }), me: ME })),
      { op: 'qVote', at: 0, optionAt: [0], me: ME },
      { op: 'qRemove', at: 0 },
      { op: 'qReceive', poll: j(poll('pa', { audience: ['b1', 'me1'] })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pa', { question: 'weiter', audience: ['a1', 'b1', 'me1', 'x9'], updatedAt: iso(T0 - 5 * MIN) })), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pa', { audience: ['b1'], votes: [vote('b1', ['o2'])] })), sender: 'b1' },
      { op: 'qReceive', poll: j(poll('pb')), sender: 'a1' },
      { op: 'qReceive', poll: j(poll('pb', { question: 'enger', audience: ['b1'], updatedAt: iso(T0 - 5 * MIN) })), sender: 'a1' },
      ...BAD_AUDIENCES.map((audience) => ({ op: 'qReceive', poll: j(poll('pc', { audience })), sender: 'a1' })),
      { op: 'qReceive', poll: j(poll('pa', { question: 'falsch', audience: [], updatedAt: iso(T0 - 3 * MIN) })), sender: 'a1' },
      { op: 'qSynced', poll: j(poll('pa', { question: 'eigen', audience: ['zz'], updatedAt: iso(T0 - 2 * MIN) })) },
      { op: 'qSynced', poll: j(poll('pd', { audience: ['me1'] })) },
      { op: 'qLoad', groupId: 'g1' },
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
  const env = installEnv('circle-poll-vectors');
  // Card 11 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const polls = await import('../../../src/app/lib/poll');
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
    const stored = () => store.readLocalList<{ id?: unknown; options?: { id?: unknown }[] }>('aregoland_polls');
    const pickId = (step: Step) => (step.at !== undefined ? stored()[step.at as number]?.id : step.id) as string;
    const pickPoll = (step: Step) => (step.at !== undefined ? stored()[step.at as number] : JSON.parse(step.poll as string)) as never;
    const pickOptions = (step: Step) => [
      ...((step.optionAt as number[] | undefined) ?? []).map((k) => stored()[step.at as number]?.options?.[k]?.id as string),
      ...((step.optionIds as string[] | undefined) ?? []),
    ];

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
            case 'qLoad': ret = polls.loadPolls(step.groupId as string); break;
            case 'qCount': ret = polls.pollCount(step.groupId as string); break;
            case 'qCreate': ret = polls.createPoll(step.groupId as string, JSON.parse(step.input as string), JSON.parse(step.me as string)); break;
            case 'qVote': {
              const id = pickId(step);
              ret = polls.castVote(id, pickOptions(step), JSON.parse(step.me as string));
              break;
            }
            case 'qRemove': ret = polls.removePoll(pickId(step)); break;
            case 'qClosed': ret = polls.isPollClosed(pickPoll(step)); break;
            case 'qReceive': ret = polls.applyReceivedPoll(JSON.parse(step.poll as string), step.sender as string); break;
            case 'qSynced': ret = polls.applySyncedPoll(JSON.parse(step.poll as string)); break;
            case 'qRefused': ret = polls.isPollRefused(JSON.parse(step.poll as string), step.sender as string); break;
            case 'qWaits': ret = polls.pollWaitsForCreator(JSON.parse(step.poll as string), step.sender as string); break;
            case 'qGroupRemove': ret = polls.removeGroupPollsLocal(step.groupId as string); break;
            case 'qMove': ret = polls.moveGroupPollsLocal(step.from as string, step.to as string); break;
            default: throw new Error(`circle-poll vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-poll vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        // Only this card's events (the distributor's own are not its business).
        const mine = events.filter((t) => t === polls.POLL_EVENT || t === 'aregoland-circle-pending-changed');
        out.push({ ...step, now: clock, ret, events: mine, after: { store: committed(), shelf: shelved() } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'Kreis polls aregoland_polls (card 11 11.21, 2950c/2950x)',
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
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-poll: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('circle-poll: no step makes the code throw');
  if (!steps.some((s) => s.op === 'qCreate' && s.ret === 'null')) problems.push('circle-poll: no create was refused');
  if (!steps.some((s) => s.op === 'qReceive' && s.ret === 'true')) problems.push('circle-poll: no received poll was taken');
  if (!steps.some((s) => s.op === 'qReceive' && s.ret === 'false')) problems.push('circle-poll: no received poll was refused');
  if (!steps.some((s) => s.op === 'qCreate' && typeof s.ret === 'string' && s.ret.includes('"audience"'))) problems.push('circle-poll: no poll kept its audience');
  return problems;
}
