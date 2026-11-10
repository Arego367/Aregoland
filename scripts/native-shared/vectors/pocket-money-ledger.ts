/**
 * Pocket money ledger vectors (cover 4456, piece 4456s): the ledger of
 * `pocket-money.ts` (11.14), written by the web app's own code before it ran
 * on the core:
 *
 *   * the ledger of a child (its own records over the child's ids, the
 *     schedule's credits — or the stored ones, one per day, without a
 *     schedule —, newest first), the rows with the latest correction, the
 *     balance (credits, expenses, confirmed payouts);
 *   * a received record (every wire bound, every kind's own rule, a payout's
 *     confirmation only when newer), one from a peer (who may send what);
 *   * an expense, a correction (of a record of the child, never of a
 *     correction), paid out against a cash request (once), confirmed.
 *
 * After every step: the answer, what the web handed in (the child's ids,
 * today, the time, the id it drew), the `Date.parse` of every text in the
 * arguments and the stores, and the three stores. Time zone Europe/Berlin.
 * Built in a process of its own (`isolated.ts`). The committed file is the
 * web app's behaviour from before the switch (`core/tests/vectors_pocket_money_ledger.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 10, 9, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('pocket-money-ledger-vectors-4456s');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const P = await import('../../../src/app/lib/pocket-money');
    const A = await import('../../../src/app/lib/child-device-aliases');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const KEYS = { config: 'aregoland_pocket_money_config', ledger: 'aregoland_pocket_money_ledger', requests: 'aregoland_pocket_money_requests' } as const;
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'ME', displayName: 'Mama', publicKeyJwk: {}, privateKeyJwk: {} }));
    raw('aregoland_linked_children', JSON.stringify([{ childId: 'K1', groupId: 'K1' }, { childId: 'K2', groupId: 'K1' }, { childId: 'K3', groupId: 'K3' }]));
    const cfg = (child: string, extra: Record<string, unknown> = {}) => ({ childId: child, amountCents: 500, rhythm: 'weekly', weekday: 1, startDate: '2026-10-05', active: true, configuredBy: 'ME', updatedAt: '2026-10-05T00:00:00.000Z', history: [], carried: [], ...extra });
    const rec = (id: string, extra: Record<string, unknown> = {}) => ({ id, childId: 'K1', kind: 'expense', amountCents: 100, date: '2026-10-20', createdBy: 'K1', createdAt: '2026-10-20T10:00:00.000Z', ...extra });

    // ── Reading ──
    const read = (label: string, child: string) => {
      st({ op: 'ledger', label, child }, () => P.loadPocketMoneyLedger(child, '2026-11-10'));
      st({ op: 'rows', label, child }, () => P.loadPocketMoneyRows(child, '2026-11-10'));
      st({ op: 'balance', label, child }, () => P.pocketMoneyBalanceCents(child, '2026-11-10'));
    };
    raw(KEYS.ledger, JSON.stringify([
      { id: 'pm-K1-2026-09-07', childId: 'K1', kind: 'credit', amountCents: 300, date: '2026-09-07', createdBy: 'ME', createdAt: '2026-09-07T00:00:00.000Z' },
      { id: 'pm-K2-2026-09-07', childId: 'K2', kind: 'credit', amountCents: 999, date: '2026-09-07', createdBy: 'ME', createdAt: '2026-09-07T00:00:00.000Z' },
      rec('e1'), rec('e2', { childId: 'K2', date: '2026-10-21', createdAt: '2026-10-21T09:00:00.000Z', note: 'Eis' }),
      { id: 'pmp-r1', childId: 'K1', kind: 'payout', amountCents: 200, date: '2026-10-22', createdBy: 'ME', createdAt: '2026-10-22T08:00:00.000Z', payoutStatus: 'confirmed', updatedAt: '2026-10-22T09:00:00.000Z' },
      { id: 'pmp-r2', childId: 'K1', kind: 'payout', amountCents: 50, date: '2026-10-23', createdBy: 'ME', createdAt: '2026-10-23T08:00:00.000Z', payoutStatus: 'pending_child', updatedAt: '2026-10-23T08:00:00.000Z' },
      { id: 'pmc-1', childId: 'K1', kind: 'correction', amountCents: 80, date: '2026-10-20', createdBy: 'ME', createdAt: '2026-10-24T10:00:00.000Z', refId: 'e1', note: 'richtig' },
      { id: 'pmc-2', childId: 'K1', kind: 'correction', amountCents: 0, date: '2026-10-20', createdBy: 'ME', createdAt: '2026-10-24T09:00:00.000Z', refId: 'e1' },
      { id: 'pmc-3', childId: 'K1', kind: 'correction', amountCents: 10, date: '2026-10-21', createdBy: 'ME', createdAt: '2026-10-25T09:00:00.000Z', refId: 'e2' },
      { id: 'other', childId: 'K3', kind: 'expense', amountCents: 5, date: '2026-10-20', createdBy: 'K3', createdAt: '2026-10-20T10:00:00.000Z' },
    ]));
    read('stored credits only, no schedule', 'K1');
    raw(KEYS.config, JSON.stringify({ K1: cfg('K1', { carried: [{ id: 'pm-K1-2026-09-07', date: '2026-09-07', amountCents: 300 }] }) }));
    read('with a schedule', 'K1');
    read('the other device', 'K2');
    read('another child', 'K3');
    read('an unknown child', 'Z');

    // ── Received records ──
    raw(KEYS.config, null);
    raw(KEYS.ledger, null);
    const take = (label: string, e: unknown) => st({ op: 'entry', label, raw: JSON.stringify(e) }, () => P.applyIncomingPocketMoneyEntry(e));
    const peer = (label: string, e: unknown, child: boolean) => st({ op: 'peer', label, raw: JSON.stringify(e), child }, () => P.applyPocketMoneyEntryFromPeer(e, child));
    take('an expense', rec('e1'));
    take('the same again', rec('e1'));
    take('a correction', rec('c1', { kind: 'correction', amountCents: 0, refId: 'e1' }));
    take('a carried record', { id: 'pmk-pm-K1-2026-01-05-250', childId: 'K1', kind: 'carried', refId: 'pm-K1-2026-01-05', amountCents: 250, date: '2026-01-05', createdBy: 'ME', createdAt: '2026-01-05T00:00:00.000Z' });
    take('a payout pending', { ...rec('pmp-x'), kind: 'payout', payoutStatus: 'pending_child', updatedAt: '2026-10-20T10:00:00.000Z' });
    take('its confirmation, newer', { ...rec('pmp-x'), kind: 'payout', payoutStatus: 'confirmed', updatedAt: '2026-10-21T10:00:00.000Z' });
    take('a second confirmation', { ...rec('pmp-x'), kind: 'payout', payoutStatus: 'confirmed', updatedAt: '2026-10-22T10:00:00.000Z' });
    take('a payout pending 2', { ...rec('pmp-y'), kind: 'payout', payoutStatus: 'pending_child', updatedAt: '2026-10-20T10:00:00.000Z' });
    take('a confirmation not newer', { ...rec('pmp-y'), kind: 'payout', payoutStatus: 'confirmed', updatedAt: '2026-10-19T10:00:00.000Z' });
    take('a confirmation stamp in another form', { ...rec('pmp-y'), kind: 'payout', payoutStatus: 'confirmed', updatedAt: 'Wed, 21 Oct 2026 10:00:00 GMT' });
    for (const [label, e] of [
      ['no id', rec('')], ['a long id', rec('x'.repeat(201))], ['a long note', rec('n1', { note: 'x'.repeat(4001) })], ['a null note', rec('n2', { note: null })],
      ['a status that is none', rec('n3', { payoutStatus: 'maybe' })], ['a kind that is none', rec('n4', { kind: 'gift' })], ['too much', rec('n5', { amountCents: 100001 })],
      ['a day that is none', rec('n6', { date: '2026-02-30' })], ['an amount as text', rec('n7', { amountCents: '5' })], ['a fraction', rec('n8', { amountCents: 1.5 })], ['zero', rec('n9', { amountCents: 0 })],
      ['a correction of itself', rec('c2', { kind: 'correction', refId: 'c2' })], ['a correction without ref', rec('c3', { kind: 'correction' })],
      ['a carried with the wrong id', { id: 'pmk-x', childId: 'K1', kind: 'carried', refId: 'pm-K1-2026-01-05', amountCents: 250, date: '2026-01-05', createdAt: 'x' }],
      ['a carried ref of another form', { id: 'pmk-q-1-1', childId: 'K1', kind: 'carried', refId: 'q-1', amountCents: 1, date: '2026-01-05', createdAt: 'x' }],
      ['a long createdAt', rec('n10', { createdAt: 'x'.repeat(65) })], ['nothing', null], ['a list', [1]],
    ] as const) take(label, e);
    peer('a credit from a peer', rec('p1', { kind: 'credit' }), false);
    peer('a carried from a peer', rec('p2', { kind: 'carried' }), false);
    peer('an expense from the child', rec('p3'), true);
    peer('an expense from a guardian', rec('p4'), false);
    peer('a correction from the child', rec('p5', { kind: 'correction', refId: 'p4' }), true);
    peer('a confirmation from a guardian', { ...rec('pmp-z'), kind: 'payout', payoutStatus: 'confirmed', updatedAt: 'x' }, false);
    peer('a payout from the child', { ...rec('pmp-z'), kind: 'payout', payoutStatus: 'pending_child' }, true);
    peer('a confirmation of an unknown payout', { ...rec('pmp-z'), kind: 'payout', payoutStatus: 'confirmed', updatedAt: '2026-10-25T10:00:00.000Z' }, true);
    peer('no kind', { id: 'q' }, false);

    // ── Writing ──
    const expense = (label: string, args: Record<string, unknown>) => st({ op: 'expense', label, args: JSON.stringify(args), child: args.childId }, () => P.addPocketMoneyExpense(args as never));
    const correct = (label: string, args: Record<string, unknown>) => st({ op: 'correction', label, args: JSON.stringify(args), child: args.childId }, () => P.addPocketMoneyCorrection(args as never));
    clock(3600_000);
    expense('an expense', { childId: 'K1', amountCents: 250, note: '  Kino  ', createdBy: 'K1' });
    expense('a blank note', { childId: 'K1', amountCents: 50, note: '   ', createdBy: 'K1' });
    expense('a fraction', { childId: 'K1', amountCents: 2.5, note: 'x', createdBy: 'K1' });
    expense('too much', { childId: 'K1', amountCents: 100001, note: 'x', createdBy: 'K1' });
    correct('a correction of e1', { childId: 'K1', refId: 'e1', amountCents: 30, note: ' neu ', createdBy: 'ME' });
    correct('of a record of another child', { childId: 'K3', refId: 'e1', amountCents: 30, createdBy: 'ME' });
    correct('of a correction', { childId: 'K1', refId: 'c1', amountCents: 30, createdBy: 'ME' });
    correct('of nothing', { childId: 'K1', refId: 'nope', amountCents: 30, createdBy: 'ME' });
    correct('negative', { childId: 'K1', refId: 'e1', amountCents: -1, createdBy: 'ME' });
    correct('a correction with a long note', { childId: 'K1', refId: 'e1', amountCents: 1, note: 'x'.repeat(4001), createdBy: 'ME' });
    raw(KEYS.requests, JSON.stringify([{ id: 'r9', childId: 'K1', kind: 'cash', status: 'open', amountCents: 300, text: ' Fahrrad ', createdBy: 'K1', createdAt: 'x', updatedAt: 'x' }]));
    const paid = (label: string, request: Record<string, unknown>) => st({ op: 'paid', label, request: JSON.stringify(request), by: 'ME' }, () => P.markPocketMoneyPaid(request as never, 'ME'));
    paid('a cash request paid', { id: 'r9', childId: 'K1', kind: 'cash', status: 'open', amountCents: 300, text: ' Fahrrad ', createdBy: 'K1', createdAt: 'x', updatedAt: 'x' });
    paid('the same again', { id: 'r9', childId: 'K1', kind: 'cash', status: 'open', amountCents: 300, createdBy: 'K1', createdAt: 'x', updatedAt: 'x' });
    paid('a wish', { id: 'r8', childId: 'K1', kind: 'wish', status: 'open', createdBy: 'K1', createdAt: 'x', updatedAt: 'x' });
    paid('done already', { id: 'r7', childId: 'K1', kind: 'cash', status: 'done', amountCents: 5, createdBy: 'K1', createdAt: 'x', updatedAt: 'x' });
    paid('no amount', { id: 'r6', childId: 'K1', kind: 'cash', status: 'open', createdBy: 'K1', createdAt: 'x', updatedAt: 'x' });
    clock(60_000);
    st({ op: 'confirm', label: 'the child confirms', id: 'pmp-r9' }, () => P.confirmPocketMoneyReceived('pmp-r9'));
    st({ op: 'confirm', label: 'again', id: 'pmp-r9' }, () => P.confirmPocketMoneyReceived('pmp-r9'));
    st({ op: 'confirm', label: 'an expense', id: 'e1' }, () => P.confirmPocketMoneyReceived('e1'));
    st({ op: 'confirm', label: 'unknown', id: 'nope' }, () => P.confirmPocketMoneyReceived('nope'));
    read('after writing', 'K1');

    const strings = (v: unknown, out: Set<string>) => {
      if (typeof v === 'string') { out.add(v); if (v.startsWith('{') || v.startsWith('[')) { try { strings(JSON.parse(v), out); } catch { /* text */ } } }
      else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
      else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
    };
    const pad = (n: number) => String(n).padStart(2, '0');
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      if (typeof step.child === 'string') step.aliases = [...A.childAliasSet(step.child as string)];
      const d = new Date();
      step.today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      step.at = d.toISOString();
      const texts = new Set<string>(['']);
      strings(step, texts);
      for (const k of Object.values(KEYS)) strings(localStorage.getItem(k), texts);
      const parsed: Record<string, number | null> = {};
      for (const t of texts) for (const x of [t, `${t}T00:00:00Z`]) { const ms = RealDate.parse(x); parsed[x] = Number.isNaN(ms) ? null : ms; }
      step.dateParse = parsed;
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      // The id the web drew (answered to the core's `rid`).
      if ((step.op === 'expense' || step.op === 'correction') && ret && typeof ret === 'object') step.drawn = (ret as { id: string }).id;
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret, stores });
    }
    localStorage.clear();
    return { about: 'the pocket money ledger (cover 4456, 4456s)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown }>;
  if (!steps.some((s) => s.op === 'entry' && s.ret === true) || !steps.some((s) => s.op === 'entry' && s.ret === false)) problems.push('pocket-money-ledger: received records never both taken and refused');
  if (!steps.some((s) => s.op === 'balance' && typeof s.ret === 'number' && s.ret !== 0)) problems.push('pocket-money-ledger: no balance');
  if (!steps.some((s) => s.op === 'expense' && s.ret)) problems.push('pocket-money-ledger: no expense');
  return problems;
}
