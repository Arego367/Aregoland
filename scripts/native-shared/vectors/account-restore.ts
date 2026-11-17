/**
 * Restore-choice vectors (N2, cover 4457 piece 1, card 2 „Geräte“, card 0
 * 0.1.72): the one question a newly connected device asks — „was willst du
 * zurückholen?“ — written by the web app's own code in
 * `src/app/lib/restore-choice.ts` before it ran on the core:
 *
 *   * the groups: every known pot, the prefixes, an unknown pot, the table;
 *   * the phase `aregoland_restore_phase` and the choice
 *     `aregoland_restore_choice` from every stored shape, read by every reader
 *     (open, fetch pending, the hold per pot, the filter in force, the filter a
 *     request carries, the held-back rows and ids, the period, the floor
 *     `aregoland_restore_floor`, whether an answer ends the fetch);
 *   * begun, chosen (with and without chats, a period, everything, a
 *     fractional period), completed, widened on the way back (unticked rows,
 *     rows held by age, wider and narrower, chats with and without a floor) —
 *     also under a store that refuses every write;
 *   * the offers `aregoland_restore_offers` noted (newest per device, 12) and
 *     read from every shape, and their summary;
 *   * the drop check over filters, pots, times and kinds — odd filters too.
 *
 * After every step: the answer, the four stores as committed and as read
 * (the shelf of refused writes), and the events. Built in a process of its
 * own (`isolated.ts`). The committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_account_restore.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 7, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

const KEYS = ['aregoland_restore_phase', 'aregoland_restore_choice', 'aregoland_restore_floor', 'aregoland_restore_offers'] as const;
const PROBE_POTS = ['account_device', 'setting_theme', 'contact', 'chat_message', 'cal_event', 'task', 'diary_entry', 'password_entry', 'pocket_money_entry', 'cloudidx_a', 'spaceidx_b', 'world_seen', 'moment', 'zz_new_pot', ''];

export async function build() {
  const env = installEnv('account-restore-vectors-4457b');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const realSetItem = localStorage.setItem;
  let full = false;
  localStorage.setItem = function (this: Storage, k: string, v: string) {
    if (full) throw new DOMException('the store is full', 'QuotaExceededError');
    return realSetItem.call(this, k, v);
  };
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const R = await import('../../../src/app/lib/restore-choice');
    localStorage.clear();
    const events: string[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = (e: { type: string }) => { events.push(e.type); return true; };
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else realSetItem.call(localStorage, key, value); });
    const fullOn = (on: boolean) => st({ op: 'full', on }, () => { full = on; });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const reset = () => st({ op: 'reset' }, () => { full = false; for (const k of KEYS) store.dropLocal(k as never); for (const k of KEYS) localStorage.removeItem(k); });
    const ends: Array<[string | null | undefined, boolean]> = [[undefined, true], [undefined, false], [null, true], [null, false], ['nope', true]];
    const look = (label: string) => st({ op: 'look', label }, () => {
      const choice = R.loadRestoreChoice();
      return {
        phase: R.getRestorePhase(),
        open: R.isRestoreQuestionOpen(),
        fetchPending: R.isRestoreFetchPending(),
        holds: PROBE_POTS.map((p) => R.restoreQuestionHolds(p)),
        choice,
        active: R.activeRestoreFilter(),
        request: R.requestRestoreFilter(),
        rows: R.heldBackRows(),
        rowIds: R.heldBackGroupIds(),
        period: R.restorePeriodInForce(),
        floor: R.restoreHistoryFloor(),
        offers: R.listRestoreOffers(),
        ends: [...ends.map(([a, f]) => R.answerEndsFetch(a, f)), R.answerEndsFetch(choice?.fetchAsk ?? 'none', false)],
      };
    });

    // The groups.
    st({ op: 'table' }, () => ({ groups: R.RESTORE_GROUPS, always: R.alwaysGroupIds(), selectable: R.selectableGroupIds(), keys: R.RESTORE_STORAGE_KEYS }));
    const allPots = [...new Set([...R.RESTORE_GROUPS.flatMap((g) => g.pots), ...PROBE_POTS, 'setting_', 'cal_', 'calendar', 'cloudidx', 'Contact', ' contact', 'chat_message ', 'other', '__proto__', 'constructor', 'toString'])];
    st({ op: 'groupFor', pots: allPots }, () => allPots.map((p) => R.groupForPot(p)));

    // Every stored shape of the phase and the choice, read by every reader.
    look('empty');
    for (const phase of ['pending', 'chosen', 'done', 'none', 'Chosen', '"chosen"', '']) {
      raw('aregoland_restore_phase', phase);
      look(`phase ${phase}`);
    }
    raw('aregoland_restore_phase', 'chosen');
    const T = now;
    const iso = (ms: number) => new Date(ms).toISOString();
    for (const shape of [
      'kaputt', 'null', '5', '"x"', '[]', '{}', '{"groups":"chats"}',
      JSON.stringify({ groups: ['chats', 7, null, 'people'], days: 7, minUpdatedAtMs: T - 7 * DAY, decidedAt: iso(T) }),
      JSON.stringify({ groups: [], days: null, minUpdatedAtMs: null, decidedAt: iso(T) }),
      JSON.stringify({ groups: [], days: null, minUpdatedAtMs: null, decidedAt: 'gestern' }),
      JSON.stringify({ groups: ['chats'], days: '7', minUpdatedAtMs: String(T - 7 * DAY), decidedAt: 12 }),
      JSON.stringify({ groups: ['chats', 'calendar'], minUpdatedAtMs: T - 30 * DAY, decidedAt: iso(T) }),
      JSON.stringify({ groups: ['chats', 'calendar'], minUpdatedAtMs: T - 30 * DAY, decidedAt: 'kaputt' }),
      JSON.stringify({ groups: selectable(R), days: 30, minUpdatedAtMs: T - 30 * DAY, decidedAt: iso(T) }),
      JSON.stringify({ groups: selectable(R), days: null, minUpdatedAtMs: null, decidedAt: iso(T) }),
      JSON.stringify({ groups: ['chats'], days: 7, minUpdatedAtMs: T - 7 * DAY, decidedAt: iso(T), widened: { people: { days: null, minUpdatedAtMs: null }, tasks: { days: 90, minUpdatedAtMs: T - 90 * DAY }, bad: 5, worse: null, '3': { days: 'x' } }, fetching: ['people', 9, 'tasks'], fetchAsk: 'ASK-1' }),
      JSON.stringify({ groups: ['chats'], days: 7, minUpdatedAtMs: T - 7 * DAY, decidedAt: iso(T), widened: 'x', fetching: 'people', fetchAsk: 7 }),
      JSON.stringify({ groups: ['chats', 'people'], days: 7, minUpdatedAtMs: T - 7 * DAY, decidedAt: iso(T), widened: { chats: { days: 30, minUpdatedAtMs: T - 30 * DAY }, people: { days: 30, minUpdatedAtMs: T - 30 * DAY } } }),
      JSON.stringify({ groups: ['chats'], days: 7, minUpdatedAtMs: T - 7 * DAY, decidedAt: '2026-11-07T12:00:00+02:00', extra: true }),
    ]) {
      raw('aregoland_restore_choice', shape);
      for (const phase of ['chosen', 'done', 'pending']) {
        raw('aregoland_restore_phase', phase);
        look(`choice ${shape.slice(0, 40)} / ${phase}`);
      }
    }
    for (const floor of ['kaputt', '2026-01-01T00:00:00.000Z', '2026-01-01', '']) {
      raw('aregoland_restore_floor', floor);
      look(`floor ${floor}`);
    }

    // Begun, chosen, completed, widened.
    const begin = (label: string) => st({ op: 'begin', label }, () => R.beginRestoreChoice());
    const save = (groups: string[], days: number | null, at?: number) => st({ op: 'save', groups, days, at: at ?? null }, () => (at === undefined ? R.saveRestoreChoice(groups, days) : R.saveRestoreChoice(groups, days, at)));
    const widen = (groups: string[], days: number | null, at?: number) => st({ op: 'widen', groups, days, at: at ?? null }, () => (at === undefined ? R.widenRestoreChoice(groups, days) : R.widenRestoreChoice(groups, days, at)));
    const complete = (label: string) => st({ op: 'complete', label }, () => R.completeRestore());
    const offer = (o: unknown, label: string) => st({ op: 'offer', label, offer: JSON.stringify(o) }, () => R.noteRestoreOffer(o as never));

    for (const [groups, days] of [
      [['chats', 'calendar', 'chats', 'people'], 7],
      [['calendar', 'tasks'], 30],
      [[], null],
      [selectable(R), null],
      [['chats', 'basics', 'nope'], 1.5],
      [['chats'], 0],
    ] as Array<[string[], number | null]>) {
      reset();
      complete('before anything');
      begin('fresh');
      offer({ deviceId: 'D1', deviceName: 'Laptop', pots: { chat_message: { n: 10, bytes: 1000, oldest: '2025-01-01T00:00:00.000Z' } }, at: now }, 'one');
      look('begun');
      clock(1000);
      save(groups, days);
      look('chosen');
      widen(['people', 'chats', 'calendar', 'diary', 'basics', 'other'], 90);
      look('widened 90');
      clock(1000);
      widen(['people', 'tasks'], 10);
      look('widened 10');
      widen(['chats', 'tasks'], null);
      look('widened all');
      widen(['diary'], 3, now - 5 * DAY);
      look('widened with a time');
      complete('done');
      look('completed');
      complete('again');
      widen(['other'], 1);
      look('widened after done');
      begin('again');
      look('begun again');
    }
    // A choice from before `days` was stored, widened.
    reset();
    raw('aregoland_restore_phase', 'done');
    raw('aregoland_restore_choice', JSON.stringify({ groups: ['chats', 'calendar'], minUpdatedAtMs: T - 30 * DAY, decidedAt: iso(T) }));
    raw('aregoland_restore_floor', iso(T - 30 * DAY));
    look('old choice');
    widen(['chats'], 7);
    look('old choice narrower');
    widen(['chats', 'calendar'], 60);
    look('old choice wider');
    raw('aregoland_restore_floor', null);
    widen(['chats'], 365);
    look('no floor stays none');
    raw('aregoland_restore_floor', 'kaputt');
    raw('aregoland_restore_choice', JSON.stringify({ groups: [], days: 7, minUpdatedAtMs: T - 7 * DAY, decidedAt: iso(T) }));
    widen(['chats'], 30);
    look('broken floor');
    widen(['nothing'], 30);
    look('nothing to widen');
    raw('aregoland_restore_phase', 'pending');
    widen(['chats'], 30);
    look('widen while pending');

    // Under a store that refuses every write.
    for (const at of ['begin', 'save', 'widen', 'complete', 'offer']) {
      reset();
      begin('fresh');
      if (at !== 'begin' && at !== 'offer') save(['chats'], 7);
      if (at === 'complete') widen(['people'], 30);
      fullOn(true);
      if (at === 'begin') begin('refused');
      if (at === 'save') save(['people', 'chats'], 14);
      if (at === 'widen') widen(['people', 'calendar', 'chats'], 30);
      if (at === 'complete') complete('refused');
      if (at === 'offer') offer({ deviceId: 'D9', deviceName: 'Tablet', pots: { task: { n: 3, bytes: 30 } }, at: now }, 'refused');
      look(`refused ${at}`);
      fullOn(false);
      look(`after the refusal ${at}`);
    }

    // The offers.
    reset();
    begin('offers');
    offer({ deviceId: '', deviceName: 'x', pots: {}, at: now }, 'no device');
    for (let i = 0; i < 15; i++) {
      offer({ deviceId: `D${i % 14}`, deviceName: i % 3 ? `Gerät ${i}` : '  ', pots: { contact: { n: i, bytes: i * 10, oldest: `2025-0${(i % 9) + 1}-01T00:00:00.000Z`, newest: '2026-01-01T00:00:00.000Z' }, [`cal_${i % 2}`]: { n: 2, bytes: 5 }, zz: { n: 0, bytes: 1 } }, at: now + i }, `offer ${i}`);
    }
    look('fifteen offers');
    for (const shape of ['kaputt', '{}', '[1, null, {"deviceId":"A"}, {"deviceId":"B","pots":5}, {"deviceId":"C","pots":{}}, {"deviceId":7,"pots":{}}]']) {
      raw('aregoland_restore_offers', shape);
      look(`offers ${shape.slice(0, 20)}`);
      offer({ deviceId: 'C', deviceName: 'Neu', pots: { task: { n: 1, bytes: 1 } }, at: now }, `onto ${shape.slice(0, 10)}`);
    }
    const sums: Array<[string, unknown[], string | undefined]> = [
      ['none', [], undefined],
      ['two devices one pot', [{ deviceId: 'A', deviceName: 'Handy', pots: { chat_message: { n: 5, bytes: 500, oldest: '2025-03-01T00:00:00.000Z' } } }, { deviceId: 'B', deviceName: 'Laptop', pots: { chat_message: { n: 9, bytes: '900', oldest: '2024-03-01T00:00:00.000Z' }, chat_read: { n: 2, bytes: null } } }], 'Unbenannt'],
      ['unnamed and empty', [{ deviceId: 'A', deviceName: '', pots: { contact: { n: 0, bytes: 9 }, task: { n: 3, bytes: 'x' }, zz_x: { n: 1, bytes: 1 }, bad: null, worse: { n: '4' } } }], ''],
      ['unnamed with label', [{ deviceId: 'A', deviceName: '  ', pots: { contact: { n: 2, bytes: 1 } } }, { deviceId: 'B', pots: { contact: { n: 2, bytes: 7 } } }], 'Ohne Namen'],
      ['equal counts keep the first', [{ deviceId: 'A', deviceName: 'Eins', pots: { cal_x: { n: 4, bytes: 40 } } }, { deviceId: 'B', deviceName: 'Zwei', pots: { cal_x: { n: 4, bytes: 99, oldest: '2020-01-01' } } }], undefined],
      ['odd counts', [{ deviceId: 'A', deviceName: 'Eins', pots: { cal_x: { n: -3, bytes: -1 }, cal_y: { n: 2.5, bytes: 1.25 } } }, { deviceId: 'B', deviceName: 'Zwei', pots: { cal_x: { n: -1, bytes: 4 } } }], undefined],
    ];
    for (const [label, offers, unnamed] of sums) {
      st({ op: 'summarize', label, offers: JSON.stringify(offers), unnamed: unnamed ?? null }, () => (unnamed === undefined ? R.summarizeOffers(offers as never) : R.summarizeOffers(offers as never, unnamed)));
    }

    // The drop check.
    const filters: unknown[] = [
      null,
      {},
      { unticked: ['chats', 'people'], untickedBeforeMs: T },
      { unticked: ['chats'] },
      { minChangedAtMs: T - DAY },
      { minChangedAtMs: T - DAY, minChangedAtByGroup: { chats: null, people: T - 10 * DAY } },
      { unticked: ['calendar'], untickedBeforeMs: T, minChangedAtMs: T - DAY, minChangedAtByGroup: { tasks: T - 2 * DAY } },
      { unticked: 'chats,people', untickedBeforeMs: T },
      { unticked: ['chats'], untickedBeforeMs: String(T) },
      { minChangedAtMs: String(T - DAY) },
      { minChangedAtByGroup: { chats: T - DAY } },
      { minChangedAtByGroup: { chats: 'x' } },
      { unticked: ['basics', 'other'], untickedBeforeMs: T, minChangedAtMs: T },
      { unticked: 5, untickedBeforeMs: T },
      { minChangedAtByGroup: 'chats', minChangedAtMs: T },
      { unticked: [], untickedBeforeMs: null, minChangedAtMs: null },
      { unticked: { chats: 1 }, untickedBeforeMs: T },
      { minChangedAtByGroup: [T], minChangedAtMs: T },
    ];
    const times: Array<number | null | undefined> = [undefined, null, Number.NaN, T - 30 * DAY, T - 5 * DAY, T - DAY - 1, T - DAY, T - 1, T, T + DAY];
    const kinds = ['full', 'delta', 'change'] as const;
    const pots = ['chat_message', 'contact', 'cal_x', 'task', 'account_device', 'setting_x', 'zz_new', 'other'];
    for (const filter of filters) {
      const rows: unknown[] = [];
      st({ op: 'drops', filter: JSON.stringify(filter), times: times.map((t) => (t === undefined ? 'undefined' : t === null ? 'null' : Number.isNaN(t) ? 'NaN' : t)), pots, kinds: [...kinds] }, () => {
        for (const pot of pots) for (const t of times) for (const kind of kinds) {
          try { rows.push(R.filterDropsEntry(filter as never, pot, t, kind)); } catch { rows.push('threw'); }
        }
        return rows;
      });
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      const stores: Record<string, unknown> = {};
      const read: Record<string, unknown> = {};
      for (const k of KEYS) { stores[k] = localStorage.getItem(k); read[k] = store.readLocal(k); }
      out.push({ ...step, now, error, ret, stores, read, events: events.splice(0).filter((e) => e === R.RESTORE_CHANGED_EVENT).length });
    }
    for (const k of KEYS) store.dropLocal(k as never);
    localStorage.clear();
    return { about: 'the restore question of a newly connected device: groups, phase, choice, period, widening on the way back, the floor, the offers and the drop check (card 2 „Geräte“, 0.1.72; cover 4457 piece 1)', start: steps.length, steps: out };
  } finally {
    localStorage.setItem = realSetItem;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

function selectable(R: { selectableGroupIds(): string[] }): string[] {
  return R.selectableGroupIds();
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: unknown; stores: Record<string, unknown>; read: Record<string, unknown> }>;
  if (steps.some((s) => s.error && s.op !== 'save' && s.op !== 'widen')) problems.push('account-restore: a step threw');
  if (!steps.some((s) => s.op === 'save' && s.ret === true)) problems.push('account-restore: no choice was stored');
  if (!steps.some((s) => s.op === 'save' && s.ret === false)) problems.push('account-restore: no refused choice');
  if (!steps.some((s) => s.op === 'look' && (s.ret as { rows: unknown[] }).rows.length > 0)) problems.push('account-restore: no held-back row');
  if (!steps.some((s) => s.op === 'drops' && (s.ret as unknown[]).includes(true))) problems.push('account-restore: nothing was dropped');
  if (!steps.some((s) => s.stores.aregoland_restore_choice !== s.read.aregoland_restore_choice)) problems.push('account-restore: the shelf never showed');
  return problems;
}
