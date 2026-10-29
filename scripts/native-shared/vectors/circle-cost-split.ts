/**
 * Circle cost split vectors (N2, card 11 11.22, 2950b/2950c/2950x; 4004a):
 * the two records of „Kosten teilen" — the expenses `aregoland_cost_expenses`
 * and the settlements `aregoland_cost_settlements` (`cost-split.ts`) —
 * written by the web app's own functions: every own writer step by step
 * (an expense with its bounds — amount rounded, at least one cent, at most
 * ten million euros, at most 200 participants, shares 0..1000 — a removal
 * mark, a settlement claimed, confirmed, retracted), the readers (newest
 * first in JavaScript's sort order, the stored name, the count, the claimed
 * settlements), the deterministic split (`splitByWeight`, f64 shares, the
 * remainder cents to the largest fractions, ties by device id compared as
 * UTF-16 units, non-ASCII ids pinned) and the debt overview
 * (`computeDebts`: records out of bounds skipped, a `1e999` that once froze
 * every member, duplicate and odd device ids as `Map` keys), the receive
 * rules (`costItemRefusal`: malformed / future / unauthorized with the
 * creator, debtor and creditor roles and the account proof;
 * `applyReceivedCostItem` / `applySyncedCostItem` with the cleaned wire
 * form; `isCostItemCovered`), the cap of 2000 items per group and list, the
 * local clean-up and move of a group (with its pending queues), stored texts
 * JavaScript reads in its own way, records that make the code throw, a store
 * that refuses (shelf and nowhere), stamps in forms other than
 * `toISOString`.
 *
 * The clock moves one minute per step unless a step sets `now`. Records the
 * caller builds and every answer are recorded as JSON TEXT — the file sorts
 * object members, the store keeps the writer's order. The ids the web draws
 * (`rid`) come from the file's seeded stream: a draw more or less than the
 * old code made shifts every later id. The account rule
 * (`isSenderAccountProven`) runs on my identity and my linked devices
 * (`identity`).
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_circle_cost_split.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;
const R1 = 'me1:a1';
const R2 = 'me1:b1';
const EXP = 'aregoland_cost_expenses';
const STL = 'aregoland_cost_settlements';

const KEYS = [EXP, STL, `aregoland_cost_pending_${R1}`, `aregoland_cost_pending_${R2}`] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const SETUP: Step[] = [{ op: 'identity', deviceId: 'me1', linked: ['me2'] }];

const ME = j({ deviceId: 'me1' });
const people = (...ids: string[]) => ids.map((d) => ({ deviceId: d, name: `Name ${d}` }));
const input = (over: Record<string, unknown> = {}) => j({
  note: 'Pizza', amountCents: 3000, payerDeviceId: 'me1', payerName: 'Ich', participants: people('me1', 'a1'), splitMode: 'equal', ...over,
});
const expense = (id: string, over: Record<string, unknown> = {}) => ({
  id, groupId: 'g1', note: `Posten ${id}`, amountCents: 3000, payerDeviceId: 'a1', payerName: 'Anna',
  participants: people('a1', 'b1'), splitMode: 'equal', createdBy: 'a1',
  createdAt: iso(T0 - 10 * MIN), updatedAt: iso(T0 - 10 * MIN), ...over,
});
const settlement = (id: string, over: Record<string, unknown> = {}) => ({
  id, groupId: 'g1', fromDeviceId: 'b1', fromName: 'Ben', toDeviceId: 'a1', toName: 'Anna', amountCents: 1500,
  status: 'claimed', createdBy: 'b1', createdAt: iso(T0 - 10 * MIN), updatedAt: iso(T0 - 10 * MIN), ...over,
});
const w = (...pairs: [unknown, unknown][]) => j(pairs.map(([deviceId, weight]) => ({ deviceId, weight })));

const SCENARIOS: Scenario[] = [
  {
    name: 'cost-own',
    steps: [
      ...SETUP,
      { op: 'cLoad', groupId: 'g1' },
      { op: 'cCreate', groupId: 'g1', input: input({ note: ' Pizza ' }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: 1234.5, splitMode: 'shares', participants: [{ deviceId: 'me1', name: 'Ich', shares: 3 }, { deviceId: 'a1', name: 'Anna', shares: 7 }], receiptId: 'rcp-1', receiptMime: 'image/jpeg' }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ note: '   ', splitMode: 'weird', amountCents: 1 }), me: ME },
      { op: 'cCreate', groupId: 'g2', input: input({ note: 'Andere Gruppe', amountCents: 999_999_999 }), me: j({ deviceId: 'me1', name: 'x' }) },
      // Amounts: rounded, at least one cent, at most 1e9; JavaScript's Math.round of a non-number.
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: 0 }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: 0.49 }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: -5 }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: 1_000_000_001 }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: 999_999_999.5 }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: 1_000_000_000.5 }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: '250' }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: ' 0x10 ' }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: 'zwölf' }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: null }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: [7] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: true }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: { a: 1 } }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: -0.5 }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ amountCents: 2.5 }), me: ME },
      // Participants and shares.
      { op: 'cCreate', groupId: 'g1', input: input({ participants: Array.from({ length: 201 }, (_, i) => ({ deviceId: `p${i}`, name: '' })) }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: Array.from({ length: 200 }, (_, i) => ({ deviceId: `p${i}`, name: '', shares: i % 2 })) }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: [{ deviceId: 'a1', shares: 1001 }] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: [{ deviceId: 'a1', shares: 1000 }, { deviceId: 'b1', shares: 0 }] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: [{ deviceId: 'a1', shares: 2.5 }] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: [{ deviceId: 'a1', shares: -1 }] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: [{ deviceId: 'a1', shares: '3' }] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: [{ deviceId: 'a1', shares: null }] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: [] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: [5, 'x', { deviceId: 'a1', name: 'A' }, { deviceId: 'a1', name: 'doppelt' }] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: { length: 300 } }), me: ME },
      // What made the web code throw (an id drawn before it threw, or not).
      { op: 'cCreate', groupId: 'g1', input: input({ participants: null }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: 'abc' }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: {} }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ participants: [null] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: input({ note: 5 }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: j({ amountCents: 100, participants: [] }), me: ME },
      { op: 'cCreate', groupId: 'g1', input: j({ note: 'Nur das', amountCents: 100, participants: [] }), me: j({}) },
      { op: 'cCreate', groupId: 'g1', input: input({ payerDeviceId: 5, payerName: null, receiptId: '', note: '\u{1F600} ä' }), me: ME },
      { op: 'cLoad', groupId: 'g1' },
      { op: 'cCount', groupId: 'g1' },
      { op: 'cCount', groupId: 'g2' },
      { op: 'cName', groupId: 'g1', deviceId: 'a1' },
      { op: 'cName', groupId: 'g1', deviceId: 'me1' },
      { op: 'cName', groupId: 'g1', deviceId: 'zz' },
      { op: 'cDebts', groupId: 'g1' },
      { op: 'cDebts', groupId: 'g2' },
      // Removal marks: again on a removed one (written again), none for a missing id.
      { op: 'cRemove', at: 0 },
      { op: 'cRemove', at: 0 },
      { op: 'cRemove', id: 'gibtsnicht' },
      { op: 'cLoad', groupId: 'g1' },
      { op: 'cCount', groupId: 'g1' },
      // Settlements: claim, confirm, retract.
      { op: 'cClaim', groupId: 'g1', from: j({ deviceId: 'me1', name: 'Ich' }), to: j({ deviceId: 'a1', name: 'Anna' }), amount: '1500', me: ME },
      { op: 'cClaim', groupId: 'g1', from: j({ deviceId: 'me1', name: 'Ich' }), to: j({ deviceId: 'a1', name: 'Anna' }), amount: '0', me: ME },
      { op: 'cClaim', groupId: 'g1', from: j({ deviceId: 'me1', name: 'Ich' }), to: j({ deviceId: 'a1', name: 'Anna' }), amount: '1000000000.4', me: ME },
      { op: 'cClaim', groupId: 'g1', from: j({ deviceId: 'me1', name: 'Ich' }), to: j({ deviceId: 'b1', name: '' }), amount: '"77"', me: ME },
      { op: 'cClaim', groupId: 'g1', from: j({ deviceId: 'me1', name: 'Ich' }), to: j({ deviceId: 'a1' }), amount: '"x"', me: ME },
      { op: 'cClaim', groupId: 'g1', from: 'null', to: j({ deviceId: 'a1' }), amount: '5', me: ME },
      { op: 'cClaim', groupId: 'g1', from: j({ deviceId: 'me1' }), to: 'null', amount: '0', me: ME },
      { op: 'cClaim', groupId: 'g2', from: j({ name: 'Ohne' }), to: j({ deviceId: 'a1', name: 'Anna' }), amount: '12.5', me: ME },
      { op: 'cSettle', groupId: 'g1' },
      { op: 'cClaimed', groupId: 'g1' },
      { op: 'cConfirm', at: 0 },
      { op: 'cConfirm', at: 0 },
      { op: 'cRetract', at: 0 },
      { op: 'cRetract', at: 1 },
      { op: 'cRetract', at: 1 },
      // A retracted settlement is still `claimed` — the web confirms it.
      { op: 'cConfirm', at: 1 },
      { op: 'cConfirm', id: 'gibtsnicht' },
      { op: 'cRetract', id: 'gibtsnicht' },
      { op: 'cSettle', groupId: 'g1' },
      { op: 'cSettle', groupId: 'g2' },
      { op: 'cClaimed', groupId: 'g1' },
      { op: 'cDebts', groupId: 'g1' },
      { op: 'cName', groupId: 'g1', deviceId: 'b1' },
      { op: 'cName', groupId: 'g2', deviceId: 'a1' },
      { op: 'cList', kind: 'expense' },
      { op: 'cList', kind: 'settlement' },
    ],
  },
  {
    name: 'cost-split',
    steps: [
      { op: 'cSplit', amount: 100, weights: w(['a', 1], ['b', 1], ['c', 1]) },
      { op: 'cSplit', amount: 100, weights: w(['c', 1], ['b', 1], ['a', 1]) },
      { op: 'cSplit', amount: 1, weights: w(['z', 1], ['ä', 1], ['é', 1], ['Z', 1], ['\u{1F600}', 1], ['￿', 1]) },
      { op: 'cSplit', amount: 2, weights: w(['￿', 1], ['\u{1F600}', 1], ['a', 1]) },
      { op: 'cSplit', amount: 999_999_999, weights: w(['x', 3], ['y', 7], ['z', 1000]) },
      { op: 'cSplit', amount: 1, weights: w(['x', 3], ['y', 7], ['z', 1000]) },
      { op: 'cSplit', amount: 1000, weights: w(['x', 3], ['y', 7]) },
      { op: 'cSplit', amount: 10, weights: w(['x', 3], ['y', 3], ['z', 3]) },
      { op: 'cSplit', amount: 7, weights: w(['a', 0], ['b', 0]) },
      { op: 'cSplit', amount: 0, weights: w(['a', 1], ['b', 1]) },
      { op: 'cSplit', amount: 5, weights: w(['a', -3], ['b', 2]) },
      { op: 'cSplit', amount: 5, weights: '[]' },
      { op: 'cSplit', amount: 10, weights: w(['a', 1], ['a', 2], ['b', 1]) },
      { op: 'cSplit', amount: 3, weights: w([5, 1], ['5', 1], [null, 1], ['', 1]) },
      { op: 'cSplit', amount: 100, weights: w(['a', 0.1], ['b', 0.2], ['c', 0.3]) },
      { op: 'cSplit', amount: 999_999_999, weights: j(Array.from({ length: 200 }, (_, i) => ({ deviceId: `d${(i * 37) % 200}`, weight: 1 + (i % 3) }))) },
      { op: 'cSplitExpense', expense: j(expense('e', { amountCents: 1001, splitMode: 'shares', participants: [{ deviceId: 'a1', shares: 3 }, { deviceId: 'b1' }, { deviceId: 'c1', shares: 0 }] })) },
      { op: 'cSplitExpense', expense: j(expense('e', { amountCents: 1001, splitMode: 'equal', participants: [{ deviceId: 'a1', shares: 3 }, { deviceId: 'b1' }, { deviceId: 'c1', shares: 0 }] })) },
      { op: 'cSplitExpense', expense: j(expense('e', { amountCents: 10, splitMode: 'shares', participants: [{ deviceId: 'a1', shares: -2 }, { deviceId: 'b1', shares: null }] })) },
      { op: 'cSplitExpense', expense: j(expense('e', { participants: [null] })) },
      { op: 'cSplitExpense', expense: j(expense('e', { participants: 'ab' })) },
    ],
  },
  {
    name: 'cost-debts',
    steps: [
      {
        op: 'raw', key: EXP, value: j([
          expense('e1', { amountCents: 3000, payerDeviceId: 'a1', participants: people('a1', 'b1', 'c1') }),
          expense('e2', { amountCents: 1001, payerDeviceId: 'b1', splitMode: 'shares', participants: [{ deviceId: 'a1', shares: 3 }, { deviceId: 'b1', shares: 7 }, { deviceId: 'c1', shares: 1000 }] }),
          expense('e3', { amountCents: 500, payerDeviceId: 'd1', participants: [] }),
          expense('e4', { amountCents: 999, payerDeviceId: 'c1', participants: people('a1', 'a1', 'b1') }),
          expense('e5', { amountCents: 100, deleted: true, payerDeviceId: 'z1', participants: people('a1') }),
          expense('e6', { groupId: 'g2', amountCents: 100, payerDeviceId: 'z1', participants: people('a1') }),
          expense('e7', { amountCents: 700, payerDeviceId: 'ä', participants: people('é', 'Z', '\u{1F600}', '￿') }),
        ]),
      },
      {
        op: 'raw', key: STL, value: j([
          settlement('s1', { status: 'confirmed', amountCents: 400 }),
          settlement('s2', { status: 'claimed', amountCents: 999 }),
          settlement('s3', { status: 'confirmed', amountCents: 50, fromDeviceId: 'c1', toDeviceId: 'b1', deleted: true }),
          settlement('s4', { status: 'confirmed', amountCents: 1.5 }),
          settlement('s5', { status: 'confirmed', amountCents: 25, fromDeviceId: 'a1', toDeviceId: 'a1' }),
        ]),
      },
      { op: 'cDebts', groupId: 'g1' },
      { op: 'cDebts', groupId: 'g2' },
      { op: 'cDebts', groupId: 'g3' },
      { op: 'cName', groupId: 'g1', deviceId: 'c1' },
      { op: 'cName', groupId: 'g1', deviceId: 'b1' },
      { op: 'cClaimed', groupId: 'g1' },
      // Records from before 2950: 1e999, odd amounts and shares, odd device ids as Map keys.
      { op: 'raw', key: STL, value: null },
      {
        op: 'raw', key: EXP, value: `[${[
          j(expense('f1', { amountCents: 3000, payerDeviceId: 'a1', participants: people('a1', 'b1') })),
          j(expense('f2', { payerDeviceId: 'b1', participants: people('a1', 'b1') })).replace('"amountCents":3000', '"amountCents":1e999'),
          j(expense('f3', { amountCents: -1 })),
          j(expense('f4', { amountCents: 1_000_000_001 })),
          j(expense('f5', { amountCents: 10.5 })),
          j(expense('f6', { amountCents: '100' })),
          j(expense('f7', { participants: 'ab' })),
          j(expense('f8', { participants: Array.from({ length: 201 }, (_, i) => ({ deviceId: `p${i}` })) })),
          j(expense('f9', { splitMode: 'shares', participants: [{ deviceId: 'a1', shares: 1e300 }] })),
          j(expense('f10', { splitMode: 'shares', participants: [{ deviceId: 'a1', shares: 1.5 }] })),
          j(expense('f11', { amountCents: 0, payerDeviceId: 'q1', participants: people('a1') })),
          j(expense('f12', { amountCents: 11, payerDeviceId: 5, participants: [{ deviceId: 5 }, { deviceId: '5' }, {}, { deviceId: null }, 7] })),
          j(expense('f13', { amountCents: 9, payerDeviceId: { o: 1 }, participants: [{ deviceId: { o: 1 } }, { deviceId: [1] }, { deviceId: true }] })),
          j(expense('f14', { amountCents: 6, payerDeviceId: 'a1', participants: [null, { deviceId: 'b1' }].slice(1) })),
          j(expense('f15', { amountCents: 6, payerDeviceId: 'b1', participants: [{ deviceId: 'a1', shares: null }] })),
          j(expense('f16', { amountCents: 6, payerDeviceId: 'b1', participants: [{ deviceId: 'a1' }], createdAt: 5 })),
        ].join(',')}]`,
      },
      { op: 'cDebts', groupId: 'g1' },
      { op: 'cLoad', groupId: 'g1' },
      { op: 'cName', groupId: 'g1', deviceId: 'a1' },
      // A null participant: the split throws (the bounds read it with `?.`).
      { op: 'raw', key: EXP, value: j([expense('h1', { participants: [{ deviceId: 'a1' }, null] })]) },
      { op: 'cDebts', groupId: 'g1' },
      { op: 'cName', groupId: 'g1', deviceId: 'a1' },
      { op: 'cName', groupId: 'g1', deviceId: 'b1' },
      // Many big records stay balanced and finish.
      {
        op: 'raw', key: EXP, n: 300, each: Array.from({ length: 18 }, (_, i) => j(expense('big@I@', {
          amountCents: 1_000_000_000 - i, payerDeviceId: `m${i % 7}`, splitMode: i % 2 ? 'shares' : 'equal',
          participants: Array.from({ length: 1 + (i % 9) }, (_, k) => ({ deviceId: `m${(i + k) % 11}`, shares: (k * 13 + i * 97) % 1001 })),
          createdAt: iso(T0 - (i % 17) * MIN),
        }))),
      },
      { op: 'raw', key: STL, n: 40, each: Array.from({ length: 12 }, (_, i) => j(settlement('bs@I@', { status: i % 3 ? 'confirmed' : 'claimed', fromDeviceId: `m${i % 11}`, toDeviceId: `m${(i * 5) % 11}`, amountCents: 1_000_000_000 - i * 7 }))) },
      { op: 'cDebts', groupId: 'g1' },
    ],
  },
  {
    name: 'cost-received',
    steps: [
      ...SETUP,
      // A new expense only from its creator (account); from my own devices no binding.
      { op: 'cRefusal', kind: 'expense', item: j(expense('ea')), sender: 'b1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('ea')), sender: 'b1' },
      { op: 'cCovered', kind: 'expense', item: j(expense('ea')) },
      { op: 'cRefusal', kind: 'expense', item: j(expense('ea')), sender: 'a1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('ea', { extra: 1, participants: [{ deviceId: 'a1', name: 5, shares: 2, x: 1 }, { deviceId: 'a1', name: 'doppelt', shares: 5000 }, null, 'b1', { deviceId: 7 }, { deviceId: 'b1' }] })), sender: 'a1' },
      { op: 'cCovered', kind: 'expense', item: j(expense('ea')) },
      { op: 'cCovered', kind: 'expense', item: j(expense('ea', { updatedAt: iso(T0 - 9 * MIN) })) },
      { op: 'cCovered', kind: 'settlement', item: j(expense('ea')) },
      { op: 'cCovered', kind: 'expense', item: 'null' },
      { op: 'cCovered', kind: 'expense', item: j({ id: 'ea' }) },
      { op: 'cCovered', kind: 'expense', item: j({ id: 'ea', updatedAt: 'kaputt' }) },
      { op: 'cLoad', groupId: 'g1' },
      // Not newer: never refused, not taken.
      { op: 'cRefusal', kind: 'expense', item: j(expense('ea', { note: 'Gekapert' })), sender: 'b1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('ea', { note: 'Gekapert' })), sender: 'b1' },
      // Newer: only the creator; nobody moves it into another group or changes its creator.
      { op: 'cRefusal', kind: 'expense', item: j(expense('ea', { note: 'Gekapert', updatedAt: iso(T0) })), sender: 'b1' },
      { op: 'cRefusal', kind: 'expense', item: j(expense('ea', { note: 'Umgezogen', groupId: 'g2', updatedAt: iso(T0) })), sender: 'a1' },
      { op: 'cRefusal', kind: 'expense', item: j(expense('ea', { createdBy: 'b1', updatedAt: iso(T0) })), sender: 'b1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('ea', { note: 'Neu', amountCents: 4000, updatedAt: iso(T0 - 5 * MIN), deleted: 'ja' })), sender: 'a1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('ea', { note: 'Älter', updatedAt: iso(T0 - 6 * MIN) })), sender: 'a1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('ea', { deleted: true, updatedAt: iso(T0 - 4 * MIN) })), sender: 'a1' },
      { op: 'cLoad', groupId: 'g1' },
      { op: 'cCount', groupId: 'g1' },
      // My linked device stands for me.
      { op: 'cReceive', kind: 'expense', item: j(expense('eb', { createdBy: 'me2' })), sender: 'me1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('eb', { createdBy: 'me2', note: 'Vom Handy', updatedAt: iso(T0) })), sender: 'me2' },
      { op: 'cReceive', kind: 'expense', item: j(expense('ec', { createdBy: '' })), sender: '' },
      { op: 'cRefusal', kind: 'expense', item: j(expense('ec', { createdBy: 'a1' })), sender: '' },
      // Malformed and future.
      ...['null', '"text"', '[1]', j({ id: 5, groupId: 'g1' }), j(expense('', {})), j(expense('ed', { groupId: '' })), j(expense('ed', { amountCents: 0 })),
        j(expense('ed', { amountCents: 1.5 })), j(expense('ed', { amountCents: '100' })), j(expense('ed', { amountCents: 1_000_000_001 })),
        j(expense('ed', { participants: Array.from({ length: 201 }, (_, i) => ({ deviceId: `p${i}` })) })),
        j(expense('ed', { participants: [{ deviceId: 'a1', shares: 1.5 }] })), j(expense('ed', { participants: [{ deviceId: 'a1', shares: '1' }] })),
        j(expense('ed', { updatedAt: 'z' })), j(expense('ed', { updatedAt: 12345 })), j(expense('ed', { updatedAt: '' })),
        j(expense('ed', { updatedAt: iso(T0 + 5 * MIN + 1) })), j(expense('ed', { updatedAt: '9999-01-01T00:00:00.000Z' })),
      ].flatMap((item) => [
        { op: 'cRefusal', kind: 'expense', item, sender: 'a1' },
        { op: 'cReceive', kind: 'expense', item, sender: 'a1' },
      ]),
      { op: 'cRefusal', kind: 'expense', item: j(expense('ee', { updatedAt: iso(T0 + 5 * MIN) })), sender: 'a1' },
      // Fields in other shapes: cleaned to the stored form.
      { op: 'cReceive', kind: 'expense', item: j({ id: 'ef', groupId: 'g1', amountCents: 5, updatedAt: iso(T0 - MIN), createdBy: 'a1' }), sender: 'a1' },
      { op: 'cReceive', kind: 'expense', item: j({ updatedAt: iso(T0 - MIN), x: 1, amountCents: 5, groupId: 'g1', id: 'eg', note: 7, payerDeviceId: 3, payerName: ['x'], participants: 'none', splitMode: 'shares', receiptId: 5, receiptMime: 'image/png', createdBy: 'a1', createdAt: 9, deleted: 1 }), sender: 'a1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('eh', { participants: [{ deviceId: '\u{1F600}', name: 'N'.repeat(300), shares: 0 }], note: 'N'.repeat(5000), id: 'x'.repeat(300) })), sender: 'a1' },
      // Stamps in other forms Date.parse reads.
      { op: 'cReceive', kind: 'expense', item: j(expense('ei', { updatedAt: '2026-10-21T11:00:00Z', createdAt: '2026-10-21' })), sender: 'a1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('ei', { note: 'neuer', updatedAt: 'Wed, 21 Oct 2026 11:30:00 GMT' })), sender: 'a1' },
      { op: 'cCovered', kind: 'expense', item: j(expense('ei', { updatedAt: '2026-10-21T11:30:00Z' })) },
      { op: 'cLoad', groupId: 'g1' },
      // Settlements: claimed and retracted only by the debtor, confirmed only by the creditor, final once confirmed.
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sa')), sender: 'a1' },
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sa', { status: 'confirmed' })), sender: 'b1' },
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sa', { status: 'confirmed' })), sender: 'a1' },
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sa', { status: 'confirmed', deleted: true })), sender: 'a1' },
      { op: 'cReceive', kind: 'settlement', item: j(settlement('sa')), sender: 'b1' },
      { op: 'cReceive', kind: 'settlement', item: j(settlement('sb', { status: 'weird' })), sender: 'b1' },
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sa', { status: 'confirmed', amountCents: 1, updatedAt: iso(T0 - 5 * MIN) })), sender: 'a1' },
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sa', { status: 'confirmed', toDeviceId: 'c1', updatedAt: iso(T0 - 5 * MIN) })), sender: 'c1' },
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sa', { status: 'confirmed', groupId: 'g2', updatedAt: iso(T0 - 5 * MIN) })), sender: 'a1' },
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sa', { status: 'confirmed', updatedAt: iso(T0 - 5 * MIN) })), sender: 'b1' },
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sa', { deleted: true, updatedAt: iso(T0 - 5 * MIN) })), sender: 'a1' },
      { op: 'cReceive', kind: 'settlement', item: j(settlement('sa', { status: 'confirmed', updatedAt: iso(T0 - 5 * MIN), fromName: 9 })), sender: 'a1' },
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sa', { deleted: true, updatedAt: iso(T0 - 4 * MIN) })), sender: 'b1' },
      { op: 'cReceive', kind: 'settlement', item: j(settlement('sb', { deleted: true, updatedAt: iso(T0 - 4 * MIN) })), sender: 'b1' },
      { op: 'cRefusal', kind: 'settlement', item: j(settlement('sb', { updatedAt: iso(T0 - 3 * MIN) })), sender: 'b1' },
      { op: 'cRefusal', kind: 'bogus', item: j(settlement('sc')), sender: 'b1' },
      { op: 'cReceive', kind: 'bogus', item: j(settlement('sc')), sender: 'b1' },
      { op: 'cSettle', groupId: 'g1' },
      { op: 'cClaimed', groupId: 'g1' },
      { op: 'cDebts', groupId: 'g1' },
      // From my own devices: no role binding, LWW, a group change too.
      { op: 'cSynced', kind: 'expense', item: j(expense('ea', { groupId: 'g2', createdBy: 'zz', note: 'Vom PC', updatedAt: iso(T0) })) },
      { op: 'cSynced', kind: 'settlement', item: j(settlement('sa', { status: 'claimed', amountCents: 3, updatedAt: iso(T0) })) },
      { op: 'cSynced', kind: 'expense', item: j(expense('ej', { createdBy: 'zz' })) },
      { op: 'cSynced', kind: 'expense', item: 'null' },
      { op: 'cSynced', kind: 'expense', item: j(expense('ek', { updatedAt: iso(T0 + 6 * MIN) })) },
      { op: 'cRefusal', kind: 'expense', item: j(expense('ek', { updatedAt: iso(T0 + 6 * MIN) })), sender: null },
      { op: 'cRefusal', kind: 'expense', item: j(expense('ek', { updatedAt: 'z' })), sender: null },
      { op: 'cLoad', groupId: 'g1' },
      { op: 'cLoad', groupId: 'g2' },
      { op: 'cSettle', groupId: 'g1' },
    ],
  },
  {
    name: 'cost-cap',
    steps: [
      ...SETUP,
      { op: 'raw', key: EXP, n: 2000, each: Array.from({ length: 20 }, (_, i) => j(expense('c@I@', { deleted: i % 5 === 0 ? true : undefined, createdAt: iso(T0 - (i % 4) * MIN) }))) },
      { op: 'raw', key: STL, n: 1999, each: [j(settlement('t@I@'))], tail: 'null,5' },
      { op: 'cCount', groupId: 'g1' },
      { op: 'cCreate', groupId: 'g1', input: input(), me: ME },
      { op: 'cCreate', groupId: 'g2', input: input(), me: ME },
      { op: 'cReceive', kind: 'expense', item: j(expense('neu1')), sender: 'a1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('c1', { note: 'neuer', updatedAt: iso(T0) })), sender: 'a1' },
      { op: 'cSynced', kind: 'expense', item: j(expense('neu2', { groupId: 'g3' })) },
      { op: 'cClaim', groupId: 'g1', from: j({ deviceId: 'me1', name: 'Ich' }), to: j({ deviceId: 'a1', name: 'Anna' }), amount: '5', me: ME },
      { op: 'cClaim', groupId: 'g2', from: j({ deviceId: 'me1', name: 'Ich' }), to: j({ deviceId: 'a1', name: 'Anna' }), amount: '5', me: ME },
      { op: 'cCount', groupId: 'g1' },
    ],
  },
  {
    name: 'cost-stored-text',
    steps: [
      ...[null, '', 'kaputt', 'null', '{}', '[5,"x",true]', '[{"id":"a","groupId":"g1","createdAt":5},{"id":"b","groupId":"g1","createdAt":"z"},{"id":"c","groupId":"g1","deleted":0},{"id":"d","groupId":"g1","createdAt":"z"}]'].flatMap((value) => [
        { op: 'raw', key: EXP, value },
        { op: 'raw', key: STL, value },
        { op: 'cLoad', groupId: 'g1' },
        { op: 'cSettle', groupId: 'g1' },
        { op: 'cCount', groupId: 'g1' },
        { op: 'cClaimed', groupId: 'g1' },
        { op: 'cList', kind: 'expense' },
      ]),
      // Names the stored-name reader cannot read.
      { op: 'raw', key: EXP, value: '[{"id":"a","groupId":"g1","payerDeviceId":"x","payerName":5,"participants":[]}]' },
      { op: 'raw', key: STL, value: '[{"id":"s","groupId":"g1","fromDeviceId":"y","fromName":["a"],"toDeviceId":"z","toName":"  "}]' },
      { op: 'cName', groupId: 'g1', deviceId: 'x' },
      { op: 'cName', groupId: 'g1', deviceId: 'y' },
      { op: 'cName', groupId: 'g1', deviceId: 'z' },
      { op: 'cName', groupId: 'g1', deviceId: 'q' },
      { op: 'raw', key: EXP, value: '[{"id":"a","groupId":"g1","payerDeviceId":"x","payerName":"  "}]' },
      { op: 'cName', groupId: 'g1', deviceId: 'x' },
      { op: 'raw', key: EXP, value: '[{"id":"a","groupId":"g1","payerDeviceId":"x","payerName":"","participants":[{"deviceId":"x","name":0},{"deviceId":"x","name":" X "}]},{"id":"b","groupId":"g1","participants":{}}]' },
      { op: 'cName', groupId: 'g1', deviceId: 'x' },
      { op: 'raw', key: EXP, value: '[{"id":"a","groupId":"g1","payerDeviceId":"x","payerName":"","participants":[null]}]' },
      { op: 'cName', groupId: 'g1', deviceId: 'x' },
      { op: 'raw', key: STL, value: '[{"id":"s","groupId":"g1","fromDeviceId":"y","fromName":true}]' },
      { op: 'raw', key: EXP, value: null },
      { op: 'cName', groupId: 'g1', deviceId: 'y' },
      // A null in the lists: the readers throw before or after the match.
      { op: 'raw', key: EXP, value: '[{"id":"a","groupId":"g1","amountCents":5,"participants":[],"createdBy":"a1","updatedAt":"2026-10-21T11:00:00.000Z"},null]' },
      { op: 'raw', key: STL, value: '[{"id":"s","groupId":"g1","status":"claimed","amountCents":5},null]' },
      { op: 'cLoad', groupId: 'g1' },
      { op: 'cSettle', groupId: 'g1' },
      { op: 'cCount', groupId: 'g1' },
      { op: 'cDebts', groupId: 'g1' },
      { op: 'cName', groupId: 'g1', deviceId: 'x' },
      { op: 'cRemove', id: 'a' },
      { op: 'cRemove', id: 'b' },
      { op: 'cConfirm', id: 's' },
      { op: 'cConfirm', id: 't' },
      { op: 'cRetract', id: 's' },
      { op: 'cCreate', groupId: 'g1', input: input(), me: ME },
      { op: 'cClaim', groupId: 'g1', from: j({ deviceId: 'me1', name: 'Ich' }), to: j({ deviceId: 'a1', name: 'Anna' }), amount: '5', me: ME },
      { op: 'cCovered', kind: 'expense', item: j(expense('a')) },
      { op: 'cCovered', kind: 'expense', item: j(expense('zz')) },
      { op: 'cRefusal', kind: 'expense', item: j(expense('a')), sender: 'a1' },
      { op: 'cRefusal', kind: 'expense', item: j(expense('a')), sender: null },
      { op: 'cReceive', kind: 'expense', item: j(expense('zz')), sender: 'a1' },
      { op: 'cSynced', kind: 'expense', item: j(expense('zz')) },
      { op: 'cSynced', kind: 'expense', item: j(expense('a', { updatedAt: iso(T0) })) },
      { op: 'cGroupRemove', groupId: 'g1' },
      { op: 'cMove', from: 'g1', to: 'g2' },
      { op: 'raw', key: EXP, value: '[null,{"id":"a","groupId":"g1"}]' },
      { op: 'raw', key: STL, value: '[]' },
      { op: 'cRemove', id: 'a' },
      { op: 'cMove', from: 'g1', to: 'g2' },
      { op: 'cGroupRemove', groupId: 'g2' },
      // Odd records the writers still work on.
      { op: 'raw', key: EXP, value: '[5,"x",{"id":"a","groupId":"g1","deleted":false,"x":1,"updatedAt":3}]' },
      { op: 'raw', key: STL, value: '[{"id":"s","groupId":"g1","status":"claimed","deleted":0,"updatedAt":3},{"id":"t","status":"claimed","deleted":true}]' },
      { op: 'cRemove', id: 'a' },
      { op: 'cRetract', id: 's' },
      { op: 'cConfirm', id: 't' },
      { op: 'cMove', from: 'g1', to: 'g2' },
      { op: 'cGroupRemove', groupId: 'g2' },
    ],
  },
  {
    name: 'cost-group-and-full',
    steps: [
      ...SETUP,
      { op: 'cReceive', kind: 'expense', item: j(expense('ga', { receiptId: 'rcp-a' })), sender: 'a1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('gb', { groupId: 'g2', receiptId: 'rcp-b' })), sender: 'a1' },
      { op: 'cReceive', kind: 'expense', item: j(expense('gc', { receiptId: '' })), sender: 'a1' },
      { op: 'cReceive', kind: 'settlement', item: j(settlement('sa')), sender: 'b1' },
      { op: 'cReceive', kind: 'settlement', item: j(settlement('sb', { groupId: 'g2' })), sender: 'b1' },
      { op: 'raw', key: `aregoland_cost_pending_${R1}`, value: j([{ kind: 'expense', item: expense('ga') }, { kind: 'settlement', item: settlement('sb', { groupId: 'g2' }) }]) },
      { op: 'raw', key: `aregoland_cost_pending_${R2}`, value: j([{ kind: 'expense', item: expense('ga') }, { kind: 'expense' }]) },
      { op: 'cMove', from: 'g1', to: 'g3' },
      { op: 'cMove', from: 'g1', to: 'g3' },
      { op: 'cMove', from: 'g3', to: '' },
      { op: 'cMove', from: 'g3', to: 'g3' },
      { op: 'cMove', from: 'g2', to: 'g3' },
      { op: 'cLoad', groupId: 'g3' },
      { op: 'cSettle', groupId: 'g3' },
      { op: 'cGroupRemove', groupId: 'g1' },
      { op: 'cGroupRemove', groupId: 'g3' },
      { op: 'cGroupRemove', groupId: 'g3' },
      { op: 'cReceive', kind: 'settlement', item: j(settlement('sc', { groupId: 'g4' })), sender: 'b1' },
      { op: 'cGroupRemove', groupId: 'g4' },
      // A store that refuses: what lies on the shelf counts as held.
      { op: 'full', on: true },
      { op: 'cCreate', groupId: 'g1', input: input({ note: 'Brett' }), me: ME },
      { op: 'cClaim', groupId: 'g1', from: j({ deviceId: 'me1', name: 'Ich' }), to: j({ deviceId: 'a1', name: 'Anna' }), amount: '5', me: ME },
      { op: 'cRemove', at: 0 },
      { op: 'cLoad', groupId: 'g1' },
      { op: 'full', on: false },
      // Too big for the shelf: stored nowhere.
      { op: 'raw', key: EXP, value: j([expense('big', { note: '@BIG@', receiptId: 'rcp-big' })]), big: 600_000 },
      { op: 'raw', key: STL, value: j([settlement('bigs', { fromName: '@BIG@' })]), big: 600_000 },
      { op: 'full', on: true },
      { op: 'cCreate', groupId: 'g1', input: input({ note: 'nirgends' }), me: ME },
      { op: 'cRemove', id: 'big' },
      { op: 'cClaim', groupId: 'g1', from: j({ deviceId: 'me1', name: 'Ich' }), to: j({ deviceId: 'a1', name: 'Anna' }), amount: '5', me: ME },
      { op: 'cRetract', id: 'bigs' },
      { op: 'cConfirm', id: 'bigs' },
      { op: 'cReceive', kind: 'expense', item: j(expense('gd')), sender: 'a1' },
      { op: 'cMove', from: 'g1', to: 'g2' },
      { op: 'cGroupRemove', groupId: 'g1' },
      { op: 'full', on: false },
      { op: 'cCount', groupId: 'g1' },
      { op: 'cSettle', groupId: 'g1' },
    ],
  },
];

/**
 * A long stored list without its text in the file: `n` records, record `i`
 * the template `each[i % each.length]` with `@I@` as `i`, then `tail`.
 */
function many(step: Step): string {
  const each = step.each as string[];
  const items = Array.from({ length: step.n as number }, (_, i) => each[i % each.length].split('@I@').join(String(i)));
  if (step.tail !== undefined) items.push(step.tail as string);
  return `[${items.join(',')}]`;
}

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
  const env = installEnv('circle-cost-split-vectors');
  // Card 11 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const cost = await import('../../../src/app/lib/cost-split');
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
    const pickId = (step: Step, key: string) => (step.at !== undefined ? store.readLocalList<{ id?: unknown }>(key)[step.at as number]?.id : step.id) as string;
    const entries = (m: Map<unknown, number>) => [...m.entries()];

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
              if (step.each !== undefined) localStorage.setItem(step.key as string, many(step));
              else if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, (step.value as string).replace('@BIG@', 'z'.repeat((step.big as number | undefined) ?? 0)));
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'identity':
              localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: step.deviceId, displayName: 'Ich' }));
              localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(step.linked));
              ret = undefined;
              break;
            case 'cLoad': ret = cost.loadExpenses(step.groupId as string); break;
            case 'cSettle': ret = cost.loadSettlements(step.groupId as string); break;
            case 'cCount': ret = cost.costCount(step.groupId as string); break;
            case 'cClaimed': ret = cost.claimedSettlements(step.groupId as string); break;
            case 'cDebts': ret = cost.computeDebts(step.groupId as string); break;
            case 'cName': ret = cost.costStoredName(step.groupId as string, step.deviceId as string); break;
            case 'cList':
              // The distributor's state (`readState`) is the whole list as the readers see it.
              ret = store.readLocalList(step.kind === 'expense' ? EXP : STL);
              break;
            case 'cSplit': ret = entries(cost.splitByWeight(step.amount as number, JSON.parse(step.weights as string))); break;
            case 'cSplitExpense': ret = entries(cost.splitExpense(JSON.parse(step.expense as string))); break;
            case 'cCreate': ret = cost.createExpense(step.groupId as string, JSON.parse(step.input as string), JSON.parse(step.me as string)); break;
            case 'cRemove': ret = cost.removeExpense(pickId(step, EXP)); break;
            case 'cClaim':
              ret = cost.claimSettlement(step.groupId as string, JSON.parse(step.from as string), JSON.parse(step.to as string), JSON.parse(step.amount as string), JSON.parse(step.me as string));
              break;
            case 'cConfirm': ret = cost.confirmSettlement(pickId(step, STL)); break;
            case 'cRetract': ret = cost.removeSettlement(pickId(step, STL)); break;
            case 'cRefusal': ret = cost.costItemRefusal(step.kind as 'expense', JSON.parse(step.item as string), step.sender as string | null); break;
            case 'cReceive': ret = cost.applyReceivedCostItem(step.kind as 'expense', JSON.parse(step.item as string), step.sender as string); break;
            case 'cSynced': ret = cost.applySyncedCostItem(step.kind as 'expense', JSON.parse(step.item as string)); break;
            case 'cCovered': ret = cost.isCostItemCovered(step.kind as 'expense', JSON.parse(step.item as string)); break;
            case 'cGroupRemove': ret = cost.removeGroupCostsLocal(step.groupId as string); break;
            case 'cMove': ret = cost.moveGroupCostsLocal(step.from as string, step.to as string); break;
            default: throw new Error(`circle-cost-split vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-cost-split vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        // Only this card's events (the distributor's own are not its business).
        const mine = events.filter((t) => t === cost.COST_EVENT || t === 'aregoland-circle-pending-changed');
        out.push({ ...step, now: clock, ret, events: mine, after: { store: committed(), shelf: shelved() } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'Kreis cost split aregoland_cost_expenses / aregoland_cost_settlements (card 11 11.22, 2950b/2950c/2950x)',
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
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-cost-split: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('circle-cost-split: no step makes the code throw');
  if (!steps.some((s) => s.op === 'cCreate' && s.ret === 'null')) problems.push('circle-cost-split: no create was refused');
  if (!steps.some((s) => s.op === 'cReceive' && s.ret === 'true')) problems.push('circle-cost-split: no received item was taken');
  if (!steps.some((s) => s.op === 'cRefusal' && s.ret === '"unauthorized"')) problems.push('circle-cost-split: no item was refused for its role');
  if (!steps.some((s) => s.op === 'cDebts' && typeof s.ret === 'string' && s.ret.length > 2)) problems.push('circle-cost-split: no debts were computed');
  return problems;
}
