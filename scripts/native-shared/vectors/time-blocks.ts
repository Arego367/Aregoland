/**
 * Time block vectors (N2 follow-up 4460e; card 5 5.10, 1079, 2944b #15,
 * 3300e, 3412): the time blocks of the week, written by the web app's own
 * `time-blocks-store.ts` —
 *
 *   * the stored list `aregoland_calendar_time_blocks` read: old forms
 *     migrated (one `dayOfWeek` and a `type` → days, a name by the type,
 *     interruptible, priority; the old do-not-disturb's messagers and callers
 *     merged into `allowedContacts`), a priority 0 after the first taken as
 *     its place, sorted by priority; a text that is no list, or a block that
 *     cannot be read, is none;
 *   * the whole list stored: the order counted anew, only a block that really
 *     changed (its members in order, the change stamp aside) stamped and sent
 *     (`add` or `update`), a removed one sent as removed, every block's
 *     reminders cancelled and planned anew, the permission asked when a
 *     changed block carries a reminder.
 *
 * The three modules it asks — the stamp and sending (`calendar-sync.ts`),
 * the reminders (`reminder-scheduler.ts`), the permission ask — are stood in
 * by `time-blocks-rig.ts` (a resolve hook); `calls` records them in order.
 * Same harness as `people.ts`: arguments as JSON text in the day border's
 * form (absent = `undefined`), the answer, the store after. Since 4460e the
 * file is an adapter over the core, so writing this file runs the core
 * (`core/tests/vectors_time_blocks.rs`).
 */
import { register } from 'node:module';
import { type Scenario, type Step, play, problemsOf, text, withRig } from './people';
import { dayText, dayValue } from '../../../src/app/lib/day-core';

const KEY = 'aregoland_calendar_time_blocks';
const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = dayText(v);
  return out;
};
const put = (raw: string | null): Step => ({ op: 'put', raw });
const j = JSON.stringify;

const B = (o: Record<string, unknown>) => ({ id: 'b1', name: 'Arbeit', daysOfWeek: [0, 1, 2, 3, 4], startTime: '09:00', endTime: '17:00', isInterruptible: false, priority: 0, ...o });

const RAWS: (string | null)[] = [
  null, '', '[]', 'x', '{}', '"ab"', '5', 'null', '[null]', '[5]', '["x"]',
  j([B({})]), j([B({ id: 'b1' }), B({ id: 'b2', priority: 0 }), B({ id: 'b3', priority: 0 })]),
  j([B({ id: 'a', priority: 3 }), B({ id: 'b', priority: 1 }), B({ id: 'c', priority: 2 }), B({ id: 'd', priority: 1 })]),
  j([{ id: 'o1', dayOfWeek: 2, type: 'work', startTime: '08:00', endTime: '12:00' }]),
  j([{ id: 'o2', type: 'interruptible', startTime: '08:00', endTime: '09:00', bufferBefore: 5, bufferAfter: 10 }]),
  j([{ id: 'o3', type: 'buffer', daysOfWeek: [5, 6], startTime: '1', endTime: '2' }, { id: 'o4', type: 'other', name: 'Sport', startTime: 'a', endTime: 'b' }]),
  j([{ id: 'o5', name: 'X', daysOfWeek: [], priority: 2 }, { id: 'o6', name: 'Y', daysOfWeek: [1], priority: 'x' }]),
  j([B({ id: 'd1', doNotDisturb: { enabled: true, allowedMessagers: ['p1', 'p2'], allowedCallers: ['p2', 'p3'], notificationMode: 'silent' } })]),
  j([B({ id: 'd2', doNotDisturb: { enabled: false, allowedContacts: ['p9'] } })]),
  j([B({ id: 'd3', doNotDisturb: { enabled: true, allowedContacts: ['p9'], allowedCallers: ['p1'] } })]),
  j([B({ id: 'd4', doNotDisturb: { enabled: true, allowedMessagers: 'ab' } })]),
  j([B({ id: 'd5', doNotDisturb: null }), B({ id: 'd6', doNotDisturb: { enabled: true } })]),
  j([B({ id: 'd7', doNotDisturb: { enabled: true, allowedMessagers: 5 } })]),
  j([B({ id: 'p1', priority: null }), B({ id: 'p2', priority: '1' }), B({ id: 'p3', priority: 2 })]),
  j([{ id: 'n', daysOfWeek: [1], priority: 1 }]), j([B({ id: 'ext', reminders: [{ id: 'r', offsetMinutes: 5 }], color: 'blue', extra: { a: 1 } })]),
];

const LOAD: Scenario = { name: 'the stored list read', steps: RAWS.flatMap((raw) => [put(raw), step('load')]) };

const persistScenario = (name: string, first: string | null, nexts: unknown[]): Scenario => ({
  name,
  steps: [put(first), ...nexts.flatMap((next) => [step('persist', { next }), step('load')])],
});

const base = [B({ id: 'a', updatedAt: '2026-01-01T00:00:00.000Z' }), B({ id: 'b', priority: 1, name: 'Schule', updatedAt: '2026-01-01T00:00:00.000Z' })];
const PERSIST: Scenario[] = [
  persistScenario('stored anew: unchanged, changed, added, removed', j(base), [
    base,
    [base[0], { ...base[1], name: 'Uni' }],
    [base[1], base[0]],
    [...base, B({ id: 'c', priority: 7 })],
    [base[0]],
    [],
    [B({ id: 'x', reminders: [{ id: 'r1', offsetMinutes: 10 }] })],
    [B({ id: 'x', reminders: [{ id: 'r1', offsetMinutes: 10 }] })],
    [B({ id: 'x', reminders: [] }), B({ id: 'y', reminders: [{ id: 'r2' }] })],
  ]),
  persistScenario('member order and the stamp', j([{ id: 'm', name: 'A', priority: 0, updatedAt: 'old', daysOfWeek: [1] }]), [
    [{ id: 'm', name: 'A', priority: 0, daysOfWeek: [1] }],
    [{ id: 'm', name: 'A', priority: 0, updatedAt: 'other', daysOfWeek: [1] }],
    [{ updatedAt: 'x', id: 'm', name: 'A', priority: 0, daysOfWeek: [1] }],
    [{ id: 'm', name: 'A', daysOfWeek: [1], priority: 0 }],
    [{ id: 'm', name: 'A', priority: 0, daysOfWeek: [1], bufferBefore: undefined }],
    [{ id: 'm', name: 'A', priority: 5, daysOfWeek: [1] }],
  ]),
  persistScenario('odd lists', null, [
    [B({ id: 'q', reminders: 'abc' })], [B({ id: 'q', reminders: null })], [B({ id: 'r', reminders: [1] }), B({ id: 'r', name: 'twice' })],
    [B({ id: '', name: '' })], [B({ id: 5 }), B({ id: null })], [B({ id: 'u', name: '\ud800' })],
  ]),
  { name: 'a refusing store', steps: [put(j(base)), { op: 'full', on: true }, step('persist', { next: [base[1]] }), step('load'), { op: 'full', on: false }, step('load')] },
];

export const SCENARIOS = [LOAD, ...PERSIST];

const val = (t: unknown): unknown => (t === undefined ? undefined : dayValue(JSON.parse(t as string)));

let hooked = false;
function hookRig() {
  if (hooked) return;
  hooked = true;
  const stub = new URL('./time-blocks-rig.ts', import.meta.url).href;
  const hooks = `const STUB = ${JSON.stringify(stub)}; export async function resolve(s, c, n) { if (/(^|\\/)(calendar-sync|reminder-scheduler|notif-permission-ask)(\\.ts)?$/.test(s) && c.parentURL !== STUB) return { url: STUB, shortCircuit: true }; return n(s, c); }`;
  register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const T = await import('../../../src/app/lib/time-blocks-store');
  const g = globalThis as Record<string, unknown>;
  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    switch (st.op) {
      case 'put':
        if (a.raw === null) localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, a.raw as string);
        return { ret: null };
      case 'load': return { ret: text(T.loadTimeBlocks()) };
      case 'persist': {
        const rig = { calls: [] as unknown[] };
        g.__blockRig = rig;
        return { ret: text(T.persistTimeBlockList(val(a.next) as never)), extra: { calls: rig.calls } };
      }
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  hookRig();
  return withRig('time-blocks-4460e', [KEY], async (rig) => {
    const op = await rigOps();
    const full = async (st: Step) => {
      if (st.op !== 'full') return false;
      rig.setFull(st.on === true);
      return true;
    };
    const played = await play(rig, SCENARIOS, full, op);
    return {
      note: 'Card 5 time blocks (4460e): every step is one web function of time-blocks-store.ts with its arguments as JSON text in the day border form (absent = undefined), its answer ret (JSON text, or the error it threw), the events it fired and the store key after it (put: a raw store text; full: the store refuses writes). persist: the stamp, the sending, the reminders and the permission ask stood in, calls = what they were asked in order (the reminders\' plan after its cancel, a tick later).',
      sources: ['src/app/lib/time-blocks-store.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  type S = { op: string; ret: unknown; calls?: unknown };
  return problemsOf(doc, 'time-blocks', [
    ['no old block was migrated', (s) => s.op === 'load' && typeof s.ret === 'string' && s.ret.includes('"Unterbrechbar"')],
    ['no changed block was stamped', (s) => (s as S).op === 'persist' && JSON.stringify((s as S).calls).includes('"stamp"')],
    ['no removed block was sent', (s) => (s as S).op === 'persist' && JSON.stringify((s as S).calls).includes('"remove"')],
    ['the permission was never asked', (s) => (s as S).op === 'persist' && JSON.stringify((s as S).calls).includes('"askPermission"')],
  ]);
}
