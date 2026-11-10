/**
 * Pocket money requests vectors (cover 4456, piece 4456t): the wishes and
 * cash requests of `pocket-money.ts` (11.14) and its queue per line, written
 * by the web app's own code before it ran on the core:
 *
 *   * a child's requests over its ids, newest first; adding a wish or a cash
 *     request (the text trimmed, the amount's bounds), resolving one (only an
 *     open one);
 *   * a received request (every wire bound, a status change only with a
 *     newer stamp that is not from the future, never back to open) and one
 *     from a peer (only the child opens, only a guardian resolves);
 *   * the queue per line: one item per slot (a config per child, a record or
 *     a request per id), the newest kept, the cap of 500, leaving only with
 *     the stamp that was sent (a config's `carried` read by content).
 *
 * After every step: the answer or the error, what the web handed in (the
 * child's ids, the time, the id it drew), the `Date.parse` of every text in
 * the arguments and the stores, and the stores. Time zone Europe/Berlin.
 * Built in a process of its own (`isolated.ts`). The committed file is the
 * web app's behaviour from before the switch (`core/tests/vectors_pocket_money_requests.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 10, 9, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('pocket-money-requests-vectors-4456t');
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

    // 4350d: the queue per line lies in the travelling pot — the steps carry the
    // line's list handed in (`queue`), the stamped entry (`stamped`) and the list
    // laid (`wrote`), all as JSON text.
    const KEYS = { requests: 'aregoland_pocket_money_requests' } as const;
    const R1 = 'ME:P1', R2 = 'ME:P2';
    const { loadCircleQueue } = await import('../../../src/app/lib/circle-pot');
    const { stampReceipt } = await import('../../../src/app/lib/circle-receipts');
    const RQ = await import('../../../src/app/lib/pocket-money-requests');
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'ME', displayName: 'Mama', publicKeyJwk: {}, privateKeyJwk: {} }));
    raw('aregoland_linked_children', JSON.stringify([{ childId: 'K1', groupId: 'K1' }, { childId: 'K2', groupId: 'K1' }, { childId: 'K3', groupId: 'K3' }]));

    // ── Adding, reading, resolving ──
    const add = (label: string, args: Record<string, unknown>) => st({ op: 'request', label, args: JSON.stringify(args) }, () => P.addPocketMoneyRequest(args as never));
    const load = (label: string, child: string) => st({ op: 'requests', label, child }, () => P.loadPocketMoneyRequests(child));
    const resolve = (label: string, id: string, status: string, by: string) => st({ op: 'resolve', label, id, status, by }, () => P.resolvePocketMoneyRequest(id, status as never, by));
    load('nothing yet', 'K1');
    add('a wish', { childId: 'K1', kind: 'wish', text: '  Lego  ', createdBy: 'K1' });
    clock(60_000);
    add('a cash request', { childId: 'K1', kind: 'cash', amountCents: 300, text: ' Kino ', createdBy: 'K1' });
    clock(60_000);
    add('a cash request without a note', { childId: 'K2', kind: 'cash', amountCents: 50, text: '   ', createdBy: 'K2' });
    add('a wish with an amount', { childId: 'K3', kind: 'wish', text: 'Ball', amountCents: 5, createdBy: 'K3' });
    add('a blank wish', { childId: 'K1', kind: 'wish', text: '   ', createdBy: 'K1' });
    add('a wish without text', { childId: 'K1', kind: 'wish', createdBy: 'K1' });
    add('cash of zero', { childId: 'K1', kind: 'cash', amountCents: 0, createdBy: 'K1' });
    add('cash of a fraction', { childId: 'K1', kind: 'cash', amountCents: 1.5, createdBy: 'K1' });
    add('cash too much', { childId: 'K1', kind: 'cash', amountCents: 100001, createdBy: 'K1' });
    add('cash at the bound', { childId: 'K1', kind: 'cash', amountCents: 100000, createdBy: 'K1' });
    add('cash without an amount', { childId: 'K1', kind: 'cash', createdBy: 'K1' });
    load('the child over its ids', 'K1');
    load('the other device', 'K2');
    load('another child', 'K3');
    load('an unknown child', 'Z');
    st({ op: 'resolveFirst', label: 'done', status: 'done', by: 'ME', child: 'K1' }, () => { const r = P.loadPocketMoneyRequests('K1').find((x) => x.kind === 'wish'); return r ? P.resolvePocketMoneyRequest(r.id, 'done', 'ME') : null; });
    resolve('unknown', 'nope', 'done', 'ME');
    clock(60_000);

    // ── Received requests ──
    const req = (id: string, extra: Record<string, unknown> = {}) => ({ id, childId: 'K1', kind: 'cash', text: 'Eis', amountCents: 200, status: 'open', createdBy: 'K1', createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z', ...extra });
    const take = (label: string, r: unknown) => st({ op: 'requestIn', label, raw: JSON.stringify(r) }, () => P.applyIncomingPocketMoneyRequest(r));
    const peer = (label: string, r: unknown, child: boolean) => st({ op: 'requestPeer', label, raw: JSON.stringify(r), child }, () => P.applyPocketMoneyRequestFromPeer(r, child));
    raw(KEYS.requests, null);
    take('a new one', req('r1', { extra: 'dropped' }));
    take('the same again', req('r1'));
    take('done, newer', req('r1', { status: 'done', resolvedBy: 'ME', updatedAt: '2026-11-02T10:00:00.000Z' }));
    take('back to open, newer', req('r1', { status: 'open', updatedAt: '2026-11-03T10:00:00.000Z' }));
    take('declined, newer, no resolver', req('r1', { status: 'declined', updatedAt: '2026-11-04T10:00:00.000Z' }));
    take('done, older', req('r1', { status: 'done', resolvedBy: 'X', updatedAt: '2026-11-01T11:00:00.000Z' }));
    take('done, from the future', req('r1', { status: 'done', resolvedBy: 'X', updatedAt: '2099-01-01T00:00:00.000Z' }));
    take('done, a stamp that is none', req('r1', { status: 'done', resolvedBy: 'X', updatedAt: 'gestern' }));
    take('done, a stamp in another form', req('r1', { status: 'done', resolvedBy: 'Y', updatedAt: 'Thu, 05 Nov 2026 10:00:00 GMT' }));
    take('a wish', req('r2', { kind: 'wish', amountCents: undefined, text: 'Buch' }));
    for (const [label, r] of [
      ['no id', req('')], ['a long id', req('x'.repeat(201))], ['a number for an id', req(5 as never)], ['no child', req('n0', { childId: '' })],
      ['a long text', req('n1', { text: 'x'.repeat(4001) })], ['a long creator', req('n2', { createdBy: 'x'.repeat(201) })], ['a long resolver', req('n3', { resolvedBy: 'x'.repeat(201) })],
      ['an amount as text', req('n4', { amountCents: '5' })], ['a fraction', req('n5', { amountCents: 1.5 })], ['a kind that is none', req('n6', { kind: 'gift' })],
      ['a status that is none', req('n7', { status: 'maybe' })], ['no createdAt', req('n8', { createdAt: undefined })], ['a long updatedAt', req('n9', { updatedAt: 'x'.repeat(65) })],
      ['cash without an amount', req('n10', { amountCents: undefined })], ['cash of zero', req('n11', { amountCents: 0 })], ['cash too much', req('n12', { amountCents: 100001 })],
      ['a wish with a fraction', req('n13', { kind: 'wish', amountCents: 0.5 })], ['nothing', null], ['a list', [1]], ['a number', 7],
    ] as const) take(label, r);
    raw(KEYS.requests, JSON.stringify([req('s1', { updatedAt: 'kaputt' }), req('s2', { status: 'done', updatedAt: '2026-11-01T10:00:00.000Z' })]));
    take('newer than a stamp that is none here', req('s1', { status: 'done', updatedAt: '2026-11-01T09:00:00.000Z' }));
    take('open again over a done one', req('s2', { status: 'open', updatedAt: '2026-11-05T10:00:00.000Z' }));
    raw(KEYS.requests, null);
    peer('opened by the child', req('p1'), true);
    peer('opened by a guardian', req('p2'), false);
    peer('resolved by the child', req('p1', { status: 'done', updatedAt: '2026-11-06T10:00:00.000Z' }), true);
    peer('resolved by a guardian', req('p1', { status: 'done', resolvedBy: 'ME', updatedAt: '2026-11-06T10:00:00.000Z' }), false);
    peer('nothing', null, false);
    peer('nothing from the child', 0, true);
    peer('no status from a guardian', { id: 'q' }, false);
    raw(KEYS.requests, JSON.stringify([req('t1', { createdAt: 5 }), req('t2', { createdAt: '2026-11-02T10:00:00.000Z' })]));
    load('a stamp that is no text', 'K1');
    raw(KEYS.requests, JSON.stringify([null, req('t3')]));
    load('a request that is none', 'K1');
    resolve('over a request that is none', 't3', 'done', 'ME');
    take('over a request that is none', req('t3'));
    raw(KEYS.requests, null);

    // ── The queue per line ──
    const cfg = (extra: Record<string, unknown> = {}) => ({ childId: 'K1', amountCents: 500, rhythm: 'weekly', weekday: 1, startDate: '2026-10-05', active: true, configuredBy: 'ME', updatedAt: '2026-10-05T00:00:00.000Z', history: [], ...extra });
    const ent = (id: string, extra: Record<string, unknown> = {}) => ({ id, childId: 'K1', kind: 'expense', amountCents: 100, date: '2026-10-20', createdBy: 'K1', createdAt: '2026-10-20T10:00:00.000Z', ...extra });
    const qAdd = (label: string, room: string, item: unknown) => st({ op: 'pendingAdd', label, room, item: JSON.stringify(item) }, () => P.addPocketMoneyPending(room, item as never));
    const qRemove = (label: string, room: string, item: unknown) => st({ op: 'pendingRemove', label, room, item: JSON.stringify(item) }, () => P.removePocketMoneyPending(room, item as never));
    const qLoad = (label: string, room: string) => st({ op: 'pending', label, room }, () => P.loadPocketMoneyPending(room));
    const qWrite = (label: string, room: string, items: unknown[]) => st({ op: 'pendingWrite', label, room, items: JSON.stringify(items) }, () => RQ.writePocketMoneyPending(room, items));
    qLoad('empty', R1);
    qAdd('a config', R1, { kind: 'config', config: cfg({ carried: [{ id: 'pm-K1-2026-09-07', date: '2026-09-07', amountCents: 300 }] }) });
    qAdd('a newer config', R1, { kind: 'config', config: cfg({ updatedAt: '2026-10-06T00:00:00.000Z', carried: [{ id: 'pm-K1-2026-09-07', date: '2026-09-07', amountCents: 300 }] }) });
    qAdd('a config of another child', R1, { kind: 'config', config: cfg({ childId: 'K3' }) });
    qAdd('a record', R1, { kind: 'entry', entry: ent('e1') });
    qAdd('a payout', R1, { kind: 'entry', entry: ent('pmp-1', { kind: 'payout', payoutStatus: 'pending_child', updatedAt: null }) });
    qAdd('a request', R1, { kind: 'request', request: req('r1') });
    qAdd('another line', R2, { kind: 'request', request: req('r1') });
    qLoad('the line', R1);
    qRemove('the config with other carried', R1, { kind: 'config', config: cfg({ updatedAt: '2026-10-06T00:00:00.000Z', carried: [{ id: 'pm-K1-2026-09-07', date: '2026-09-07', amountCents: 301 }] }) });
    qRemove('the config sent', R1, { kind: 'config', config: cfg({ updatedAt: '2026-10-06T00:00:00.000Z', carried: [{ id: 'pm-K1-2026-09-07', date: '2026-09-07', amountCents: 300 }] }) });
    qRemove('a config without carried', R1, { kind: 'config', config: cfg({ childId: 'K3' }) });
    qRemove('a record with another stamp', R1, { kind: 'entry', entry: ent('e1', { updatedAt: '2026-10-21T10:00:00.000Z' }) });
    qRemove('a record sent', R1, { kind: 'entry', entry: ent('e1') });
    qRemove('a payout over its createdAt', R1, { kind: 'entry', entry: ent('pmp-1', { kind: 'payout' }) });
    qRemove('a request of an older stamp', R1, { kind: 'request', request: req('r1', { updatedAt: 'x' }) });
    qRemove('a request sent', R1, { kind: 'request', request: req('r1') });
    qRemove('from an empty line', R1, { kind: 'request', request: req('r1') });
    qLoad('the other line', R2);
    const full = Array.from({ length: 500 }, (_, i) => ({ kind: 'entry', entry: { id: `f${i}` } }));
    qWrite('a full line', R1, full);
    qAdd('a full line', R1, { kind: 'entry', entry: { id: 'f500' } });
    qAdd('a full line, the same slot', R1, { kind: 'entry', entry: { id: 'f3', updatedAt: 'u' } });
    qWrite('a line laid with what is no entry', R1, [null, 5, 'kaputt']);
    qLoad('a line of nothing that counts', R1);
    qAdd('onto it', R1, { kind: 'entry', entry: ent('g2') });
    qAdd('an item without its body', R2, { kind: 'config' });

    const strings = (v: unknown, out: Set<string>) => {
      if (typeof v === 'string') { out.add(v); if (v.startsWith('{') || v.startsWith('[')) { try { strings(JSON.parse(v), out); } catch { /* text */ } } }
      else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
      else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
    };
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      if (typeof step.child === 'string') step.aliases = [...A.childAliasSet(step.child as string)];
      const pend = step.op === 'pending' || step.op === 'pendingAdd' || step.op === 'pendingRemove';
      if (pend) step.queue = JSON.stringify(loadCircleQueue(step.room as string, 'pocket-money'));
      if (step.op === 'pendingAdd') {
        try { step.stamped = JSON.stringify(stampReceipt(JSON.parse(step.item as string), 'pocket-money', null)); } catch { step.stamped = step.item; }
      }
      step.at = new Date().toISOString();
      const texts = new Set<string>(['']);
      strings(step, texts);
      for (const k of Object.values(KEYS)) strings(localStorage.getItem(k), texts);
      const parsed: Record<string, number | null> = {};
      for (const t of texts) { const ms = RealDate.parse(t); parsed[t] = Number.isNaN(ms) ? null : ms; }
      step.dateParse = parsed;
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      // The id the web drew (answered to the core's `rid`).
      if (step.op === 'request' && ret && typeof ret === 'object') step.drawn = (ret as { id: string }).id;
      if (step.op === 'pendingAdd' || step.op === 'pendingRemove') step.wrote = JSON.stringify(loadCircleQueue(step.room as string, 'pocket-money'));
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)), stores });
    }
    localStorage.clear();
    return { about: 'the pocket money requests and the queue per line (cover 4456, 4456t)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; error: string | null }>;
  if (!steps.some((s) => s.op === 'requestIn' && s.ret === true) || !steps.some((s) => s.op === 'requestIn' && s.ret === false)) problems.push('pocket-money-requests: received requests never both taken and refused');
  if (!steps.some((s) => s.op === 'request' && s.ret)) problems.push('pocket-money-requests: no request added');
  if (!steps.some((s) => s.op === 'pendingAdd' && s.ret === false)) problems.push('pocket-money-requests: the cap never refused');
  return problems;
}
