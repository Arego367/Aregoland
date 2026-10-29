/**
 * Circle budget vectors (N2, card 11 11.23, 2950b/2950c/2950f; 4004a): the
 * budget mode of a Kreis group — the config map `aregoland_budget_config`
 * (one personal allowance per member and group, with its history of closed
 * periods and the carried credits of before) and the ledger
 * `aregoland_budget_ledger` (`group-budget.ts`), written by the web app's own
 * functions step by step: own configs (the cut to today, the history closed
 * up to today, odd inputs), the migration of stored credits into `carried`
 * (the heal stamped `updatedAt + 1 ms`), the ledger with its computed credits
 * (weekly and monthly, day 28, month ends, leap years, long horizons with the
 * cap of 5000 dates, history clipped at the day asked for, the legacy path
 * over stored credits), the balance, own expenses (bounds, the quota of 3000
 * live rows, the note), their removal (owner only), received configs and
 * expenses with the owner rule (account proof), the LWW of a config with the
 * union of `carried` (smaller id, then higher amount), a frozen stamp healed,
 * received expenses (insert-only union, only the tombstone changes a known
 * row, owner, group and kind bound to the stored row), the covered and
 * malformed questions, items from my own devices, a group's local clean-up
 * and move (credit ids re-derived), stored texts JavaScript reads in its own
 * way, records that make the code throw, a store that refuses (shelf and
 * nowhere), stamps in other forms.
 *
 * The credit rules (`pocket-money.ts`: `creditDatesBetween`,
 * `scheduledCredits`, `closeCreditSchedule`, `mergeCarriedCredits`,
 * `mergeIncomingSchedule`, `isValidCreditHistory`, …) are pinned through the
 * budget here; pocket money keeps its own copy until its own port.
 *
 * The clock moves one minute per step unless a step sets `now`; the device
 * runs in Europe/Berlin and `today` is the local calendar day the web hands
 * in. Records the caller builds and every answer are recorded as JSON TEXT.
 * The account rule (`isSenderAccountProven`) runs on my identity and my
 * linked devices (`identity`).
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_circle_budget.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;
const R1 = 'me1:a1';
const R2 = 'me1:b1';

const KEYS = ['aregoland_budget_config', 'aregoland_budget_ledger', `aregoland_budget_pending_${R1}`, `aregoland_budget_pending_${R2}`] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);
const at = (day: string, hm = '10:00') => Date.parse(`${day}T${hm}:00Z`);

const SETUP: Step[] = [{ op: 'identity', deviceId: 'me1', linked: ['me2'] }];

const cfg = (over: Record<string, unknown> = {}) => ({
  groupId: 'g1', memberDeviceId: 'a1', amountCents: 20000, rhythm: 'monthly', dayOfMonth: 1,
  startDate: '2026-09-01', active: true, updatedAt: iso(T0 - 10 * MIN), history: [] as unknown[], carried: [] as unknown[], ...over,
});
const exp = (id: string, over: Record<string, unknown> = {}) => ({
  id: `gbe-${id}`, groupId: 'g1', memberDeviceId: 'a1', kind: 'expense', amountCents: 500, date: '2026-10-20',
  note: 'Kaffee', createdAt: iso(T0 - 10 * MIN), updatedAt: iso(T0 - 10 * MIN), ...over,
});
const credit = (g: string, m: string, date: string, over: Record<string, unknown> = {}) => ({
  id: `gb-${g}-${m}-${date}`, groupId: g, memberDeviceId: m, kind: 'credit', amountCents: 1000, date, createdAt: `${date}T00:00:00.000Z`, ...over,
});
const period = (from: string, until: string, over: Record<string, unknown> = {}) => ({
  from, until, amountCents: 1500, rhythm: 'monthly', dayOfMonth: 1, ...over,
});
/**
 * A long list in a step is written as `"@FILL@"` and the step's `fill`:
 * `n` copies of the JSON text `item`, where `{i}` is the index (from
 * `from`) and `{date}` a day of it (336 a year from 2026: months 1–12, days
 * 1–28) — so the file holds the rule, not the thousands of rows.
 */
interface Fill { n: number; from?: number; item: string }
const fillDate = (k: number) => `${2026 + Math.floor(k / 336)}-${String(Math.floor((k % 336) / 28) + 1).padStart(2, '0')}-${String((k % 28) + 1).padStart(2, '0')}`;
const filled = (t: string, f: Fill | undefined) => (f
  ? t.replace('"@FILL@"', Array.from({ length: f.n }, (_, i) => f.item.replaceAll('{i}', String(i + (f.from ?? 0))).replaceAll('{date}', fillDate(i + (f.from ?? 0)))).join(','))
  : t);

const SET = (over: Record<string, unknown>) => j({ groupId: 'g1', memberDeviceId: 'me1', amountCents: 20000, rhythm: 'monthly', dayOfMonth: 1, ...over });
const ADD = (over: Record<string, unknown>) => j({ groupId: 'g1', memberDeviceId: 'me1', amountCents: 450, note: ' Kino ', ...over });

const SCENARIOS: Scenario[] = [
  {
    name: 'budget-own',
    steps: [
      { op: 'bGet', groupId: 'g1', member: 'me1' },
      { op: 'bList', groupId: 'g1' },
      { op: 'bCount', groupId: 'g1' },
      { op: 'bLedger', groupId: 'g1', member: 'me1' },
      { op: 'bBalance', groupId: 'g1', member: 'me1' },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      // A first config: the cut is today (Berlin), no history yet.
      { op: 'bSet', input: SET({ dayOfMonth: 21 }) },
      { op: 'bGet', groupId: 'g1', member: 'me1' },
      { op: 'bLedger', groupId: 'g1', member: 'me1' },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2027-03-01' },
      { op: 'bBalance', groupId: 'g1', member: 'me1', at: '2027-03-01' },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      // Changed the same day: the old one closes up to today (its credit of today stays).
      { op: 'bSet', input: SET({ amountCents: 15000, rhythm: 'weekly', weekday: 3 }) },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-11-30' },
      // Late evening UTC is the next day in Berlin.
      { op: 'bSet', input: SET({ amountCents: 12345.5, rhythm: 'weekly' }), now: at('2026-10-21', '22:30') },
      { op: 'bGet', groupId: 'g1', member: 'me1' },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-12-31' },
      { op: 'bSet', input: SET({ amountCents: '250', rhythm: 'monthly', dayOfMonth: 28, active: false }), now: at('2026-10-25', '01:30') },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2027-02-28' },
      { op: 'bSet', input: SET({ amountCents: 10_000_000, dayOfMonth: 28 }), now: at('2026-11-02') },
      { op: 'bSet', input: SET({ amountCents: -5, dayOfMonth: 28 }) },
      { op: 'bSet', input: SET({ amountCents: 'abc' }) },
      { op: 'bSet', input: SET({ amountCents: null }) },
      { op: 'bSet', input: SET({ amountCents: [7] }) },
      { op: 'bSet', input: SET({ dayOfMonth: 29 }) },
      { op: 'bSet', input: SET({ dayOfMonth: 0 }) },
      { op: 'bSet', input: SET({ rhythm: 'weekly', weekday: 7 }) },
      { op: 'bSet', input: SET({ rhythm: 'weekly', weekday: '2' }) },
      { op: 'bSet', input: SET({ rhythm: 'daily', dayOfMonth: undefined }) },
      { op: 'bSet', input: SET({ groupId: '' }) },
      { op: 'bSet', input: SET({ memberDeviceId: 5 }) },
      { op: 'bGet', groupId: 'g1', member: 'me1' },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2028-03-01' },
      { op: 'bBalance', groupId: 'g1', member: 'me1', at: '2028-03-01' },
      // A second member's and a second group's config.
      { op: 'bSet', input: SET({ memberDeviceId: 'me2', amountCents: 5000, rhythm: 'weekly', weekday: 0 }) },
      { op: 'bSet', input: SET({ groupId: 'g2', amountCents: 7000, dayOfMonth: 15 }) },
      { op: 'bList', groupId: 'g1' },
      { op: 'bList', groupId: 'g2' },
      { op: 'bListAll' },
      { op: 'bCount', groupId: 'g1' },
      // Own expenses: bounds, note, date of today (Berlin).
      { op: 'bAdd', input: ADD({}) },
      { op: 'bAdd', input: ADD({ amountCents: 0.4 }) },
      { op: 'bAdd', input: ADD({ amountCents: 1_000_000, note: '   ' }) },
      { op: 'bAdd', input: ADD({ amountCents: 1_000_001 }) },
      { op: 'bAdd', input: ADD({ amountCents: 12.5, note: undefined }) },
      { op: 'bAdd', input: ADD({ amountCents: '99', note: null }) },
      { op: 'bAdd', input: ADD({ amountCents: 2 ** 60 }) },
      { op: 'bAdd', input: ADD({ amountCents: -3 }) },
      { op: 'bAdd', input: ADD({ amountCents: 300, note: 5 }) },
      { op: 'bAdd', input: ADD({ amountCents: 300, note: `${'N'.repeat(3)}\u{1F600} ` }), now: at('2026-11-02', '23:30') },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-11-30' },
      { op: 'bBalance', groupId: 'g1', member: 'me1', at: '2026-11-30' },
      // Removal: only the owner, only an expense.
      { op: 'bRemove', at: 0, owner: 'me2' },
      { op: 'bRemove', at: 0, owner: 'me1' },
      { op: 'bRemove', at: 0, owner: 'me1' },
      { op: 'bRemove', id: 'gbe-gibtsnicht', owner: 'me1' },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-11-30' },
      { op: 'bBalance', groupId: 'g1', member: 'me1', at: '2026-11-30' },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      { op: 'bCovered', kind: 'config', item: j({ groupId: 'g1', memberDeviceId: 'me1', updatedAt: iso(T0) }) },
      { op: 'bCovered', kind: 'entry', at: 1 },
    ],
  },
  {
    name: 'budget-credit-rules',
    steps: [
      ...SETUP,
      // Weekly across a year end and a leap day; monthly on day 28 and 1.
      { op: 'bReceive', kind: 'config', item: j(cfg({ rhythm: 'weekly', weekday: 6, dayOfMonth: undefined, startDate: '2027-12-20', history: [period('2026-02-26', '2026-03-03', { dayOfMonth: 28 }), period('2026-03-03', '2027-12-20', { rhythm: 'weekly', weekday: 1, dayOfMonth: undefined, amountCents: 700 })] })), sender: 'a1' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-03-02' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2028-03-04' },
      { op: 'bBalance', groupId: 'g1', member: 'a1', at: '2028-03-04' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2025-12-31' },
      // A history whose end lies after the day asked: clipped there.
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: 'b1', dayOfMonth: 28, startDate: '2027-01-10', history: [period('2026-01-01', '2027-01-10', { dayOfMonth: 28, amountCents: 0 })], updatedAt: iso(T0 - 9 * MIN) })), sender: 'b1' },
      { op: 'bLedger', groupId: 'g1', member: 'b1', at: '2026-04-28' },
      { op: 'bLedger', groupId: 'g1', member: 'b1', at: '2027-02-28' },
      { op: 'bBalance', groupId: 'g1', member: 'b1', at: '2027-02-28' },
      // Carried credits win their day; a carried day that a period also covers counts once.
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: 'c1', startDate: '2026-11-01', history: [period('2026-06-01', '2026-11-01')], carried: [{ id: 'gb-g1-c1-2026-06-01', date: '2026-06-01', amountCents: 999 }, { id: 'gb-alt-2026-05-15', date: '2026-05-15', amountCents: 1 }] })), sender: 'c1' },
      { op: 'bLedger', groupId: 'g1', member: 'c1', at: '2026-12-01' },
      // An inactive config: only its history counts.
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: 'd1', active: false, startDate: '2026-11-01', history: [period('2026-09-30', '2026-11-01', { rhythm: 'weekly', weekday: 3, dayOfMonth: undefined })] })), sender: 'd1' },
      { op: 'bLedger', groupId: 'g1', member: 'd1', at: '2027-01-01' },
      // The cap of 5000 dates per run: weekly from 2026 far into the future.
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: 'e1', rhythm: 'weekly', weekday: 2, dayOfMonth: undefined, startDate: '2026-01-01', amountCents: 1 })), sender: 'e1' },
      { op: 'bLedger', groupId: 'g1', member: 'e1', at: '2150-01-01' },
      { op: 'bBalance', groupId: 'g1', member: 'e1', at: '2150-01-01' },
      { op: 'bBalance', groupId: 'g1', member: 'e1', at: '2126-02-17' },
      { op: 'bBalance', groupId: 'g1', member: 'e1', at: '9999-12-31' },
      // Odd days asked for.
      { op: 'bLedger', groupId: 'g1', member: 'd1', at: '2026-02-31' },
      { op: 'bLedger', groupId: 'g1', member: 'd1', at: '2026-13-01' },
      { op: 'bLedger', groupId: 'g1', member: 'd1', at: 'kaputt' },
      { op: 'bLedger', groupId: 'g1', member: 'd1', at: '' },
      { op: 'bLedger', groupId: 'g1', member: 'zz', at: '2027-01-01' },
    ],
  },
  {
    name: 'budget-legacy',
    steps: [
      ...SETUP,
      // A config from before `history` and credits stored as rows.
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:me1': { groupId: 'g1', memberDeviceId: 'me1', amountCents: 3000, rhythm: 'monthly', dayOfMonth: 10, startDate: '2026-08-10', active: true, updatedAt: iso(T0 - 60 * MIN) } }) },
      {
        op: 'raw', key: 'aregoland_budget_ledger', value: j([
          credit('g1', 'me1', '2026-08-10'),
          credit('g1', 'me1', '2026-07-10', { id: 'gb-g1-me1-2026-07-10-b', amountCents: 2500 }),
          credit('g1', 'me1', '2026-07-10', { id: 'gb-g1-me1-2026-07-10-a', amountCents: 2000 }),
          credit('g1', 'me1', '2026-09-10', { amountCents: 1 }),
          credit('g1', 'me1', '2026-06-10', { deleted: true }),
          credit('g2', 'me1', '2026-06-10'),
          credit('g1', 'other', '2026-06-10'),
          exp('old', { memberDeviceId: 'me1', date: '2026-08-11', createdAt: '2026-08-11T09:00:00.000Z', updatedAt: '2026-08-11T09:00:00.000Z' }),
          exp('older', { memberDeviceId: 'me1', date: '2026-08-11', createdAt: '2026-08-11T08:00:00.000Z', updatedAt: undefined }),
        ]),
      },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-10-21' },
      { op: 'bBalance', groupId: 'g1', member: 'me1', at: '2026-10-21' },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      { op: 'bGet', groupId: 'g1', member: 'me1' },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-10-21' },
      // A credit row stored later (an old device) — migrate heals into carried again.
      { op: 'raw', key: 'aregoland_budget_ledger', value: j([credit('g1', 'me1', '2026-05-10', { id: 'gb-g1-me1-2026-05-10' }), credit('g1', 'me1', '2026-07-10', { id: 'gb-g1-me1-2026-07-10-0', amountCents: 50 }), credit('g1', 'me1', '2026-08-10', { id: 'gb-g1-me1-2026-08-10', amountCents: 9999 })]) },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      { op: 'bSet', input: SET({ amountCents: 4000, dayOfMonth: 10 }) },
      { op: 'bGet', groupId: 'g1', member: 'me1' },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-12-31' },
      // A legacy config that is changed directly (closeCreditSchedule lifts too).
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:me1': { groupId: 'g1', memberDeviceId: 'me1', amountCents: 3000, rhythm: 'weekly', weekday: 5, startDate: '2026-10-30', active: true, updatedAt: iso(T0 - 60 * MIN) } }) },
      { op: 'raw', key: 'aregoland_budget_ledger', value: j([credit('g1', 'me1', '2026-10-02'), credit('g1', 'me1', '2026-10-09'), credit('g1', 'me1', '2026-10-31')]) },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-11-13' },
      { op: 'bSet', input: SET({ amountCents: 4000, rhythm: 'weekly', weekday: 5 }) },
      { op: 'bGet', groupId: 'g1', member: 'me1' },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-11-13' },
      // A heal stamped one millisecond after its predecessor; a stamp in another form.
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:me1': { groupId: 'g1', memberDeviceId: 'me1', amountCents: 3000, rhythm: 'monthly', dayOfMonth: 10, startDate: '2026-08-10', active: true, updatedAt: '2026-10-21T11:00:00Z' }, 'g1:x': { groupId: 'g1', memberDeviceId: 'x', amountCents: 3000, rhythm: 'monthly', dayOfMonth: 10, startDate: '2026-08-10', active: true, updatedAt: 'kaputt' } }) },
      { op: 'raw', key: 'aregoland_budget_ledger', value: j([credit('g1', 'me1', '2026-08-10'), credit('g1', 'x', '2026-08-10')]) },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      { op: 'bMigrate', groupId: 'g1', member: 'x' },
      { op: 'bListAll' },
    ],
  },
  {
    name: 'budget-received-config',
    steps: [
      ...SETUP,
      { op: 'bReceive', kind: 'config', item: j(cfg()), sender: 'b1' },
      { op: 'bReceive', kind: 'config', item: j(cfg()), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: 'me2', extra: { x: 1 } })), sender: 'me1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: 'me1' })), sender: 'me2' },
      { op: 'bListAll' },
      { op: 'bCovered', kind: 'config', item: j(cfg()) },
      { op: 'bCovered', kind: 'config', item: j(cfg({ updatedAt: iso(T0) })) },
      { op: 'bCovered', kind: 'config', item: j(cfg({ updatedAt: 5 })) },
      { op: 'bCovered', kind: 'config', item: j(cfg({ memberDeviceId: 'zz' })) },
      { op: 'bCovered', kind: 'config', item: j({ groupId: 'g1' }) },
      { op: 'bCovered', kind: 'config', item: 'null' },
      // LWW: an older version loses, a newer wins; carried is a union either way.
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 1, updatedAt: iso(T0 - 20 * MIN) })), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 1, updatedAt: iso(T0 - 20 * MIN), carried: [{ id: 'gb-g1-a1-2026-08-01', date: '2026-08-01', amountCents: 200 }] })), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 1, updatedAt: iso(T0 - 20 * MIN), carried: [{ id: 'gb-g1-a1-2026-08-01', date: '2026-08-01', amountCents: 200 }] })), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 2, updatedAt: iso(T0 - 20 * MIN), carried: [{ id: 'gb-g1-a1-2026-08-01', date: '2026-08-01', amountCents: 300 }, { id: 'gb-a-2026-08-01', date: '2026-08-01', amountCents: 5 }, { id: 'gb-z-2026-07-01', date: '2026-07-01', amountCents: 5 }] })), sender: 'a1' },
      { op: 'bGet', groupId: 'g1', member: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 3, updatedAt: iso(T0 - 5 * MIN), history: undefined, carried: undefined })), sender: 'a1' },
      { op: 'bGet', groupId: 'g1', member: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 4, updatedAt: iso(T0 - 6 * MIN), carried: [{ id: 'gb-0', date: '2026-01-01', amountCents: 5 }] })), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 5, updatedAt: iso(T0 - 4 * MIN), history: [period('2026-01-01', '2026-09-01')], carried: [{ id: 'gb-0', date: '2026-01-01', amountCents: 5 }] })), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 5, updatedAt: iso(T0 - 4 * MIN) })), sender: 'a1' },
      { op: 'bGet', groupId: 'g1', member: 'a1' },
      // Stamps: far ahead refused, near ahead taken, other forms read by Date.parse.
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 6, updatedAt: iso(T0 + 30 * MIN) })), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 7, updatedAt: '2026-10-21T12:00:00Z' })), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 8, updatedAt: 'Wed, 21 Oct 2026 12:30:00 GMT' })), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 9, updatedAt: 'z' })), sender: 'a1' },
      { op: 'bGet', groupId: 'g1', member: 'a1' },
      // A stored stamp from before 2950 (far ahead, or no time) counts as the oldest.
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:a1': cfg({ amountCents: 11, updatedAt: '9999-01-01T00:00:00.000Z', carried: [{ id: 'gb-9', date: '2026-02-01', amountCents: 9 }] }), 'g1:b1': cfg({ memberDeviceId: 'b1', updatedAt: 'kaputt' }), 'g1:c1': 5, 'g1:d1': null }) },
      { op: 'bCovered', kind: 'config', item: j(cfg()) },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 12, updatedAt: iso(T0 - 100 * MIN) })), sender: 'a1' },
      { op: 'bGet', groupId: 'g1', member: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: 'b1', amountCents: 13, updatedAt: iso(T0 - 100 * MIN), history: undefined })), sender: 'b1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: 'c1', amountCents: 14 })), sender: 'c1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: 'd1', amountCents: 15 })), sender: 'd1' },
      { op: 'bListAll' },
      // Malformed configs.
      ...[
        { amountCents: 100001 }, { amountCents: 12.5 }, { amountCents: -1 }, { amountCents: '5' }, { rhythm: 'daily' },
        { dayOfMonth: 29 }, { rhythm: 'weekly', weekday: 7 }, { rhythm: 'weekly', weekday: 1.5 }, { startDate: '2026-02-31' },
        { startDate: '2025-12-31' }, { startDate: '2026-1-01' }, { active: 'yes' }, { updatedAt: 5 }, { groupId: '' }, { memberDeviceId: 7 },
        { history: 'none' }, { history: [null] }, { history: [period('2026-03-01', '2026-02-01')] }, { history: [period('2025-12-01', '2026-02-01')] },
        { history: [period('2026-03-01', '2026-05-01'), period('2026-04-01', '2026-06-01')] }, { history: [period('2026-03-01', '2026-10-01')], startDate: '2026-09-30' },
        { history: [period('2026-01-01', '2126-01-01', { rhythm: 'weekly', weekday: 0, dayOfMonth: undefined })], startDate: '2126-01-01' },
        { history: [period('2026-01-01', '2422-01-01')], startDate: '2422-01-01' },
        { history: [period('2026-01-01', '2442-01-01')], startDate: '2442-01-01' },
        { history: [period('2026-01-01', '2026-02-01', { amountCents: 100001 })] }, { history: [period('2026-01-01', '2026-02-01', { rhythm: 'x' })] },
        { history: [period('2026-02-31', '2026-03-01')] }, { history: [period('2026-01-01', '2026-13-01')] },
        { carried: 'none' }, { carried: [{ id: 'gbe-1', date: '2026-02-01', amountCents: 1 }] }, { carried: [{ id: 'gb-1', date: '2025-02-01', amountCents: 1 }] },
        { carried: [{ id: 'gb-1', date: '2026-2-01', amountCents: 1 }] }, { carried: [{ id: 'gb-1', date: '2026-02-01', amountCents: 1.5 }] }, { carried: [null] },
        { carried: [{ id: 'gb-1', date: '2026-02-31', amountCents: 1 }] },
      ].flatMap((over) => [
        { op: 'bMalformed', kind: 'config', item: j(cfg(over)) },
        { op: 'bReceive', kind: 'config', item: j(cfg({ ...over, updatedAt: (over as { updatedAt?: unknown }).updatedAt ?? iso(T0) })), sender: 'a1' },
      ]),
      { op: 'bMalformed', kind: 'config', item: j(cfg({ updatedAt: iso(T0 + DAY) })) },
      { op: 'bMalformed', kind: 'config', item: j(cfg({ updatedAt: 'z' })) },
      { op: 'bMalformed', kind: 'config', item: j(cfg({ updatedAt: '2026-10-21' })) },
      { op: 'bMalformed', kind: 'config', item: 'null' },
      { op: 'bMalformed', kind: 'config', item: '"text"' },
      { op: 'bMalformed', kind: 'other', item: j(cfg()) },
      { op: 'bReceive', kind: 'config', item: 'null', sender: 'a1' },
      { op: 'bReceive', kind: 'other', item: j(cfg()), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: '' })), sender: '' },
      // Too many carried after the union: the newer remote stands as it came.
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:a1': cfg({ carried: ['@FILL@'] }) }), fill: { n: 3000, item: j({ id: 'gb-l-{i}', date: '{date}', amountCents: 1 }) } },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 21, updatedAt: iso(T0 - 9 * MIN), carried: ['@FILL@'] })), fill: { n: 3000, from: 3000, item: j({ id: 'gb-r-{i}', date: '{date}', amountCents: 2 }) }, sender: 'a1' },
      { op: 'bGet', groupId: 'g1', member: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ amountCents: 22, updatedAt: iso(T0 - 20 * MIN), carried: ['@FILL@'] })), fill: { n: 3000, from: 6000, item: j({ id: 'gb-s-{i}', date: '{date}', amountCents: 2 }) }, sender: 'a1' },
      { op: 'bGet', groupId: 'g1', member: 'a1' },
      // From my own devices: no sender rule.
      { op: 'bSynced', kind: 'config', item: j(cfg({ memberDeviceId: 'zz', amountCents: 23 })) },
      { op: 'bSynced', kind: 'config', item: j(cfg({ memberDeviceId: 'zz', amountCents: 24, updatedAt: 'z' })) },
      { op: 'bSynced', kind: 'other', item: j(cfg()) },
      { op: 'bGet', groupId: 'g1', member: 'zz' },
    ],
  },
  {
    name: 'budget-received-entry',
    steps: [
      ...SETUP,
      { op: 'bReceive', kind: 'entry', item: j(exp('a')), sender: 'b1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('a')), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('a', { amountCents: 1 })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('m', { memberDeviceId: 'me2', note: 7, createdAt: 5, extra: 1 })), sender: 'me1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('n', { updatedAt: undefined, createdAt: undefined })), sender: 'a1' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-10-21' },
      { op: 'bBalance', groupId: 'g1', member: 'a1', at: '2026-10-21' },
      { op: 'bCovered', kind: 'entry', item: j(exp('a')) },
      { op: 'bCovered', kind: 'entry', item: j(exp('a', { updatedAt: iso(T0) })) },
      { op: 'bCovered', kind: 'entry', item: j(exp('n', { updatedAt: undefined })) },
      { op: 'bCovered', kind: 'entry', item: j(exp('zz')) },
      { op: 'bCovered', kind: 'other', item: j(exp('a')) },
      { op: 'bCovered', kind: 'entry', item: 'null' },
      // The tombstone: newer wins, older and equal do not; only the mutable fields move.
      { op: 'bReceive', kind: 'entry', item: j(exp('a', { amountCents: 777, note: undefined, date: '2026-10-19', deleted: true, updatedAt: iso(T0 - 10 * MIN), groupId: 'g1' })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('a', { amountCents: 777, note: undefined, date: '2026-10-19', deleted: true, updatedAt: iso(T0 - 2 * MIN), createdAt: 'x', kind: 'expense', extra: 2 })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('a', { amountCents: 778, updatedAt: iso(T0 - MIN), deleted: false })), sender: 'a1' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-10-21' },
      // Bound to the stored row: group, owner, kind.
      { op: 'bReceive', kind: 'entry', item: j(exp('a', { groupId: 'g2', updatedAt: iso(T0) })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('n', { memberDeviceId: 'b1', updatedAt: iso(T0) })), sender: 'b1' },
      { op: 'raw', key: 'aregoland_budget_ledger', value: j([credit('g1', 'a1', '2026-10-01', { id: 'gbe-credit' }), exp('n', { updatedAt: undefined })]) },
      { op: 'bReceive', kind: 'entry', item: j(exp('credit', { updatedAt: iso(T0) })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('n', { updatedAt: iso(T0 - 9 * MIN) })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('n', { updatedAt: iso(T0 - 11 * MIN), deleted: true })), sender: 'a1' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-10-21' },
      // Malformed rows.
      ...[
        { amountCents: 12.5 }, { amountCents: 0 }, { amountCents: -100 }, { amountCents: 1_000_001 }, { amountCents: 1_000_000 }, { amountCents: 2 ** 60 },
        { amountCents: '250' }, { date: '2026-02-31' }, { date: '2028-02-29' }, { date: '2026-02-29' }, { date: 'yesterday' }, { date: 20261001 },
        { updatedAt: 'z' }, { updatedAt: null }, { updatedAt: 5 }, { updatedAt: iso(T0 + DAY) }, { updatedAt: iso(T0 + 5 * MIN) }, { updatedAt: 'Wed, 21 Oct 2026 11:30:00 GMT' },
        { id: 'gb-g1-a1-2026-10-01' }, { id: '' }, { id: 5 }, { kind: 'credit' }, { kind: 'payout' }, { groupId: '' }, { memberDeviceId: 7 },
        { id: `gbe-${'x'.repeat(300)}`, note: 'N'.repeat(5000) },
      ].flatMap((over, k) => [
        { op: 'bMalformed', kind: 'entry', item: j(exp(`m${k}`, over)) },
        { op: 'bEntryMalformed', item: j(exp(`m${k}`, over)) },
        { op: 'bReceive', kind: 'entry', item: j(exp(`m${k}`, over)), sender: 'a1' },
      ]),
      { op: 'bMalformed', kind: 'entry', item: 'null' },
      { op: 'bMalformed', kind: 'entry', item: '[]' },
      { op: 'bMalformed', kind: 'entry', item: '"gbe-1"' },
      { op: 'bReceive', kind: 'entry', item: 'null', sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: '"x"', sender: 'a1' },
      // From my own devices: no quota, still the stored-row rule.
      { op: 'bSynced', kind: 'entry', item: j(exp('s', { memberDeviceId: 'zz' })) },
      { op: 'bSynced', kind: 'entry', item: j(exp('a', { memberDeviceId: 'zz', updatedAt: iso(T0) })) },
      { op: 'bSynced', kind: 'entry', item: j(exp('t', { kind: 'credit' })) },
      { op: 'bLedger', groupId: 'g1', member: 'zz', at: '2026-10-21' },
    ],
  },
  {
    name: 'budget-quota',
    steps: [
      ...SETUP,
      {
        op: 'raw', key: 'aregoland_budget_ledger', fill: { n: 2999, item: j(exp('q{i}', { note: undefined })) }, value: j([
          '@FILL@',
          exp('dead', { deleted: true }),
          exp('other', { memberDeviceId: 'b1' }),
          exp('g2', { groupId: 'g2' }),
          credit('g1', 'a1', '2026-10-01'),
        ]),
      },
      { op: 'bReceive', kind: 'entry', item: j(exp('new1')), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('new2')), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('new3', { deleted: true })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('q5', { deleted: true, updatedAt: iso(T0) })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('new4')), sender: 'a1' },
      { op: 'bSynced', kind: 'entry', item: j(exp('own1')) },
      { op: 'bReceive', kind: 'entry', item: j(exp('b2', { memberDeviceId: 'b1' })), sender: 'b1' },
      { op: 'bCount', groupId: 'g1' },
      // My own quota.
      {
        op: 'raw', key: 'aregoland_budget_ledger', value: j(['@FILL@']), fill: { n: 3000, item: j(exp('o{i}', { memberDeviceId: 'me1', note: undefined })) },
      },
      { op: 'bAdd', input: ADD({}) },
      { op: 'bRemove', id: 'gbe-o7', owner: 'me1' },
      { op: 'bAdd', input: ADD({ groupId: 'g2' }) },
      { op: 'bAdd', input: ADD({}) },
      { op: 'bAdd', input: ADD({}) },
    ],
  },
  {
    name: 'budget-stored-text',
    steps: [
      ...SETUP,
      ...[null, '', 'kaputt', 'null', '5', '"x"', '[]', '[{"groupId":"g1"}]', '{"g1:a1":null}', '{"g1:a1":5,"2":{"groupId":"g1","memberDeviceId":"z"},"g1:b1":"txt","g1:c1":[]}', '{"g1:a1":{"groupId":"g1","memberDeviceId":"a1","amountCents":1000,"rhythm":"monthly","dayOfMonth":1,"startDate":"2026-10-01","active":true}}'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_budget_config', value },
        { op: 'bGet', groupId: 'g1', member: 'a1' },
        { op: 'bList', groupId: 'g1' },
        { op: 'bListAll' },
        { op: 'bCount', groupId: 'g1' },
        { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-12-01' },
        { op: 'bCovered', kind: 'config', item: j(cfg()) },
      ]),
      ...[null, '', 'kaputt', '{}', '[5,"x",true]', '[{"id":"gbe-1","groupId":"g1","memberDeviceId":"a1","kind":"expense","amountCents":"5","date":"2026-10-01","createdAt":"T"},{"id":"gbe-2","groupId":"g1","memberDeviceId":"a1","kind":"other","amountCents":7,"date":3,"createdAt":4}]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_budget_ledger', value },
        { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-12-01' },
        { op: 'bBalance', groupId: 'g1', member: 'a1', at: '2026-12-01' },
        { op: 'bCovered', kind: 'entry', item: j(exp('1')) },
      ]),
      // Values JavaScript adds and compares in its own way.
      { op: 'raw', key: 'aregoland_budget_config', value: '{}' },
      { op: 'raw', key: 'aregoland_budget_ledger', value: '[{"groupId":"g1","memberDeviceId":"a1","kind":"expense","amountCents":5,"date":1,"createdAt":2},{"groupId":"g1","memberDeviceId":"a1","kind":"expense","amountCents":5,"date":"2026","createdAt":null}]' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-12-01' },
      { op: 'raw', key: 'aregoland_budget_ledger', value: '[{"groupId":"g1","memberDeviceId":"a1","kind":"expense","amountCents":5,"date":"2026","createdAt":true},{"groupId":"g1","memberDeviceId":"a1","kind":"expense","amountCents":5,"date":[1],"createdAt":{}}]' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-12-01' },
      { op: 'bBalance', groupId: 'g1', member: 'a1', at: '2026-12-01' },
      { op: 'raw', key: 'aregoland_budget_ledger', value: '[{"groupId":"g1","memberDeviceId":"a1","kind":"expense","amountCents":5,"date":"2026","createdAt":"x"}]' },
      { op: 'raw', key: 'aregoland_budget_config', value: '{"g1:a1":{"groupId":"g1","memberDeviceId":"a1","amountCents":"7","rhythm":"monthly","dayOfMonth":1,"startDate":"2026-10-01","active":true}}' },
      { op: 'bBalance', groupId: 'g1', member: 'a1', at: '2026-12-01' },
      { op: 'raw', key: 'aregoland_budget_config', value: '{"g1:a1":{"groupId":"g1","memberDeviceId":"a1","rhythm":"monthly","dayOfMonth":1,"startDate":"2026-10-01","active":true}}' },
      { op: 'bBalance', groupId: 'g1', member: 'a1', at: '2026-12-01' },
      { op: 'raw', key: 'aregoland_budget_ledger', value: '[]' },
      { op: 'bBalance', groupId: 'g1', member: 'a1', at: '2026-12-01' },
      // Stored credits with ids that are no text: the sort throws (two or more), one does not.
      { op: 'raw', key: 'aregoland_budget_ledger', value: '[{"id":5,"groupId":"g1","memberDeviceId":"a1","kind":"credit","date":"2026-09-01","amountCents":3}]' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-12-01' },
      { op: 'raw', key: 'aregoland_budget_ledger', value: '[{"id":5,"groupId":"g1","memberDeviceId":"a1","kind":"credit","date":"2026-09-01","amountCents":3},{"id":"a","groupId":"g1","memberDeviceId":"a1","kind":"credit","date":"2026-09-02","amountCents":3}]' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-12-01' },
      { op: 'bMigrate', groupId: 'g1', member: 'a1' },
      { op: 'bSet', input: SET({ memberDeviceId: 'a1' }) },
      { op: 'raw', key: 'aregoland_budget_ledger', value: '[{"id":"gb-b","groupId":"g1","memberDeviceId":"a1","kind":"credit","date":"2026-09-01","amountCents":3},{"id":"gb-a","groupId":"g1","memberDeviceId":"a1","kind":"credit","date":"2026-09-01","amountCents":4},{"id":"gb-ä","groupId":"g1","memberDeviceId":"a1","kind":"credit","date":"2026-09-03","amountCents":5},{"id":"gb-Z","groupId":"g1","memberDeviceId":"a1","kind":"credit","date":"2026-09-03","amountCents":6},{"id":"gb-_","groupId":"g1","memberDeviceId":"a1","kind":"credit","date":"2026-09-04","amountCents":6},{"id":"gb-1","groupId":"g1","memberDeviceId":"a1","kind":"credit","date":"2026-09-04","amountCents":6}]' },
      { op: 'bLedger', groupId: 'g1', member: 'a1', at: '2026-12-01' },
      { op: 'bMigrate', groupId: 'g1', member: 'a1' },
      { op: 'bGet', groupId: 'g1', member: 'a1' },
      // Configs whose rules are odd: day 31 and 0 roll, a negative weekday, no rhythm.
      ...[
        { dayOfMonth: 31, startDate: '2026-01-01' }, { dayOfMonth: 0, startDate: '2026-01-01' }, { dayOfMonth: -40, startDate: '2026-01-01' },
        { dayOfMonth: 1.5 }, { dayOfMonth: '1' }, { rhythm: 'weekly', weekday: -1, startDate: '2026-11-04' }, { rhythm: 'weekly', weekday: 9 },
        { rhythm: undefined }, { startDate: '2026-02-31' }, { startDate: 'kaputt' }, { startDate: 5 }, { active: 'ja' }, { active: 0 },
        { history: 'abc' }, { history: [null] }, { history: [5, { from: '2026-01-01', until: 'zzz', rhythm: 'monthly', dayOfMonth: 1, amountCents: 1 }] },
        { carried: 'xy' }, { carried: [null] }, { carried: [5, { id: 'gb-q', date: 7, amountCents: 1 }, { id: 'gb-p', date: '2026-02-01' }] }, { carried: {} },
      ].flatMap((over) => [
        { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:me1': cfg({ memberDeviceId: 'me1', history: undefined, carried: undefined, ...over }) }) },
        { op: 'raw', key: 'aregoland_budget_ledger', value: j([credit('g1', 'me1', '2026-06-01')]) },
        { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-12-15' },
        { op: 'bMigrate', groupId: 'g1', member: 'me1' },
        { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:me1': cfg({ memberDeviceId: 'me1', ...over }) }) },
        { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-12-15' },
        { op: 'bSet', input: SET({ amountCents: 100 }) },
      ]),
      // A heal whose stamp has no successor: RangeError.
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:me1': cfg({ memberDeviceId: 'me1', history: undefined, updatedAt: '+275760-09-13T00:00:00.000Z' }) }) },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:me1': cfg({ memberDeviceId: 'me1', history: undefined, updatedAt: 1_000 }) }) },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      // A null in the ledger: who throws.
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:me1': cfg({ memberDeviceId: 'me1' }) }) },
      { op: 'raw', key: 'aregoland_budget_ledger', value: j([exp('a', { memberDeviceId: 'me1' }), null]) },
      { op: 'bLedger', groupId: 'g1', member: 'me1', at: '2026-12-15' },
      { op: 'bBalance', groupId: 'g1', member: 'me1', at: '2026-12-15' },
      { op: 'bAdd', input: ADD({}) },
      { op: 'bAdd', input: ADD({ amountCents: 0 }) },
      { op: 'bRemove', id: 'gbe-a', owner: 'me1' },
      { op: 'bRemove', id: 'gbe-b', owner: 'me1' },
      { op: 'bSet', input: SET({}) },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('a')), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('b')), sender: 'a1' },
      { op: 'bCovered', kind: 'entry', item: j(exp('a')) },
      { op: 'bCovered', kind: 'entry', item: j(exp('b')) },
      { op: 'bGroupRemove', groupId: 'g1' },
      { op: 'bMove', from: 'g1', to: 'g2' },
      { op: 'raw', key: 'aregoland_budget_ledger', value: j([null, exp('a')]) },
      { op: 'bRemove', id: 'gbe-a', owner: 'a1' },
      { op: 'bMove', from: 'g1', to: 'g2' },
      { op: 'bReceive', kind: 'entry', item: j(exp('a')), sender: 'a1' },
      // A null config in the map.
      { op: 'raw', key: 'aregoland_budget_config', value: '{"g1:a1":null,"g2:a1":{"groupId":"g2"}}' },
      { op: 'bList', groupId: 'g1' },
      { op: 'bCount', groupId: 'g1' },
      { op: 'bListAll' },
      { op: 'bGroupRemove', groupId: 'g2' },
      { op: 'bMove', from: 'g2', to: 'g3' },
    ],
  },
  {
    name: 'budget-group-and-full',
    steps: [
      ...SETUP,
      { op: 'bReceive', kind: 'config', item: j(cfg({ carried: [{ id: 'gb-g1-a1-2026-08-01', date: '2026-08-01', amountCents: 5 }, { id: 'gb-odd', date: '2026-08-02', amountCents: 5 }] })), sender: 'a1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ memberDeviceId: 'b1', history: undefined, carried: undefined })), sender: 'b1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ groupId: 'g2' })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('a')), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('b', { groupId: 'g2' })), sender: 'a1' },
      {
        op: 'raw', key: 'aregoland_budget_ledger', value: j([
          exp('a'), exp('b', { groupId: 'g2' }), credit('g1', 'b1', '2026-08-01'), credit('g1', 'b1', '2026-08-01', { id: 'gb-g1-b1-2026-08-01-x' }), exp('c', { deleted: true }),
        ]),
      },
      { op: 'raw', key: `aregoland_budget_pending_${R1}`, value: j([{ kind: 'config', item: cfg() }, { kind: 'entry', item: exp('b', { groupId: 'g2' }) }]) },
      { op: 'raw', key: `aregoland_budget_pending_${R2}`, value: j([{ kind: 'entry', item: exp('a') }, { kind: 'entry', item: null }]) },
      { op: 'bMove', from: 'g1', to: 'g3' },
      { op: 'bMove', from: 'g1', to: 'g3' },
      { op: 'bMove', from: 'g3', to: '' },
      { op: 'bMove', from: 'g3', to: 'g3' },
      { op: 'bListAll' },
      { op: 'bLedger', groupId: 'g3', member: 'b1', at: '2026-10-21' },
      { op: 'bLedger', groupId: 'g3', member: 'a1', at: '2026-10-21' },
      // Moving onto a group that has a config of the same member already.
      { op: 'bMove', from: 'g3', to: 'g2' },
      { op: 'bListAll' },
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g4:a1': cfg({ groupId: 'g4', carried: 'none' }) }) },
      { op: 'bMove', from: 'g4', to: 'g5' },
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g4:a1': cfg({ groupId: 'g4', carried: [null] }) }) },
      { op: 'bMove', from: 'g4', to: 'g5' },
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g4:a1': cfg({ groupId: 'g4', carried: ['x', { id: 'gb-1', amountCents: 1 }] }), 'g5:a1': cfg({ groupId: 'g5' }), '7': cfg({ groupId: 'g4', memberDeviceId: 'b1' }) }) },
      { op: 'bMove', from: 'g4', to: 'g5' },
      { op: 'bListAll' },
      { op: 'bGroupRemove', groupId: 'g1' },
      { op: 'bGroupRemove', groupId: 'g2' },
      { op: 'bGroupRemove', groupId: 'g2' },
      { op: 'bListAll' },
      // A refusing store: shelf, then nowhere.
      { op: 'full', on: true },
      { op: 'bSet', input: SET({}) },
      { op: 'bAdd', input: ADD({}) },
      { op: 'bLedger', groupId: 'g1', member: 'me1' },
      { op: 'bRemove', at: 0, owner: 'me1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ groupId: 'g6' })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('f', { groupId: 'g6' })), sender: 'a1' },
      { op: 'bMove', from: 'g6', to: 'g7' },
      { op: 'bGroupRemove', groupId: 'g7' },
      { op: 'full', on: false },
      { op: 'raw', key: 'aregoland_budget_ledger', value: j([exp('big', { memberDeviceId: 'me1', note: '@BIG@' })]), big: 600_000 },
      { op: 'raw', key: 'aregoland_budget_config', value: j({ 'g1:me1': cfg({ memberDeviceId: 'me1', history: undefined, carried: undefined, note: '@BIG@' }) }), big: 600_000 },
      { op: 'full', on: true },
      { op: 'bSet', input: SET({}) },
      { op: 'bMigrate', groupId: 'g1', member: 'me1' },
      { op: 'bAdd', input: ADD({}) },
      { op: 'bRemove', id: 'gbe-big', owner: 'me1' },
      { op: 'bReceive', kind: 'config', item: j(cfg({ groupId: 'g6' })), sender: 'a1' },
      { op: 'bReceive', kind: 'entry', item: j(exp('g', { groupId: 'g6' })), sender: 'a1' },
      { op: 'bMove', from: 'g1', to: 'g8' },
      { op: 'bGroupRemove', groupId: 'g1' },
      { op: 'full', on: false },
      { op: 'bCount', groupId: 'g1' },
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

/** The local calendar day of the clock (`today()` of `group-budget.ts`). */
function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function build() {
  const env = installEnv('circle-budget-vectors');
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  // Card 11 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const budget = await import('../../../src/app/lib/group-budget');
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
    const text = (v: unknown) => (v === undefined ? null : typeof v === 'number' && !Number.isFinite(v) ? { number: String(v) } : rec(JSON.stringify(v)));
    const ledger = () => store.readLocalList<{ id?: unknown }>('aregoland_budget_ledger');
    const pickId = (step: Step) => (step.at !== undefined ? ledger()[step.at as number]?.id : step.id) as string;
    const parse = (t: unknown, step?: Step) => (t === undefined ? undefined : JSON.parse(filled(t as string, step?.fill as Fill | undefined)));

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      clock = T0;
      const out = [];
      let first = true;
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? (first ? T0 : clock + MIN);
        first = false;
        events.length = 0;
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, filled(step.value as string, step.fill as Fill | undefined).replace('@BIG@', 'z'.repeat((step.big as number | undefined) ?? 0)));
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'identity':
              localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: step.deviceId, displayName: 'Ich' }));
              localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(step.linked));
              ret = undefined;
              break;
            case 'bGet': ret = budget.getBudgetConfig(step.groupId as string, step.member as string); break;
            case 'bList': ret = budget.listBudgetConfigs(step.groupId as string); break;
            case 'bListAll': ret = budget.listAllBudgetConfigs(); break;
            case 'bCount': ret = budget.budgetCount(step.groupId as string); break;
            case 'bLedger': ret = budget.loadBudgetLedger(step.groupId as string, step.member as string, step.at as string | undefined); break;
            case 'bBalance': ret = budget.budgetBalanceCents(step.groupId as string, step.member as string, step.at as string | undefined); break;
            case 'bSet': ret = budget.setBudgetConfig(parse(step.input)); break;
            case 'bMigrate': ret = budget.migrateBudgetConfig(step.groupId as string, step.member as string); break;
            case 'bAdd': ret = budget.addBudgetExpense(parse(step.input)); break;
            case 'bRemove': ret = budget.removeBudgetExpense(pickId(step), step.owner as string); break;
            case 'bReceive': ret = budget.applyReceivedBudgetItem(step.kind as never, parse(step.item, step), step.sender as string); break;
            case 'bSynced': ret = budget.applySyncedBudgetItem(step.kind as never, parse(step.item)); break;
            case 'bCovered': {
              const item = step.at !== undefined ? ledger()[step.at as number] : parse(step.item);
              ret = budget.isBudgetItemCovered(step.kind as never, item);
              break;
            }
            case 'bMalformed': ret = budget.isBudgetItemMalformed(step.kind as never, parse(step.item)); break;
            case 'bEntryMalformed': ret = budget.isBudgetEntryMalformed(parse(step.item)); break;
            case 'bGroupRemove': ret = budget.removeGroupBudgetLocal(step.groupId as string); break;
            case 'bMove': ret = budget.moveGroupBudgetLocal(step.from as string, step.to as string); break;
            default: throw new Error(`circle-budget vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-budget vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        // Only this card's events (the distributor's own are not its business).
        const mine = events.filter((t) => t === budget.BUDGET_EVENT || t === 'aregoland-circle-pending-changed');
        out.push({ ...step, now: clock, today: localDay(clock), ret, events: mine, after: { store: committed(), shelf: shelved() } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'Kreis budget aregoland_budget_config / aregoland_budget_ledger with the credit rules (card 11 11.23, 2950b/c/f; 4004a)',
      scenarios,
    };
  } finally {
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-budget: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  const throws = (name: string) => steps.some((s) => typeof s.ret === 'object' && s.ret !== null && (s.ret as { throws?: string }).throws === name);
  if (!throws('TypeError')) problems.push('circle-budget: no step makes the code throw a TypeError');
  if (!throws('RangeError')) problems.push('circle-budget: no step makes the code throw a RangeError');
  if (!steps.some((s) => s.op === 'bSet' && s.ret === 'null')) problems.push('circle-budget: no config was refused');
  if (!steps.some((s) => s.op === 'bAdd' && s.ret === 'null')) problems.push('circle-budget: no expense was refused');
  if (!steps.some((s) => s.op === 'bReceive' && s.ret === 'true')) problems.push('circle-budget: no received item was taken');
  if (!steps.some((s) => s.op === 'bReceive' && s.ret === 'false')) problems.push('circle-budget: no received item was refused');
  return problems;
}
