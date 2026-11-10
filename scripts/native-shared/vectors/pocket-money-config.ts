/**
 * Pocket money config vectors (cover 4456, piece 4456r): the configs of
 * `pocket-money.ts` (11.14), written by the web app's own code before they
 * ran on the core:
 *
 *   * the configs from every shape; a child's config — its own id, else the
 *     newest over the child's ids (the server's rows);
 *   * setting a config: a first one, a change (the old schedule closed at the
 *     change, the new one starting after its history), stored legacy credits
 *     lifted into `carried` records of the ledger (once), a config that does
 *     not hold its shape (nothing set, the lift stays);
 *   * lifting a config's credits; a received config (shape, a stamp from the
 *     future, older and newer, carried credits lifted, a stamp in another
 *     form); pocket money that belongs to no known child.
 *
 * After every step: the answer, what the web handed in (the child's ids,
 * today, the time) and the `Date.parse` answers of every text in the
 * arguments and the stores, and the three stores. Time zone Europe/Berlin.
 * Built in a process of its own (`isolated.ts`). The committed file is the
 * web app's behaviour from before the switch (`core/tests/vectors_pocket_money_config.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 10, 9, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('pocket-money-config-vectors-4456r');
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

    // ── Reading ──
    for (const shape of [null, '', 'kaputt', '[]', '5', JSON.stringify({ K9: { childId: 'K9', updatedAt: 'x' } })]) {
      raw(KEYS.config, shape);
      st({ op: 'configs', label: `shape ${String(shape).slice(0, 12)}` }, () => P.loadPocketMoneyConfigs());
      st({ op: 'config', label: `K1 on shape ${String(shape).slice(0, 12)}`, child: 'K1' }, () => P.getPocketMoneyConfig('K1'));
    }
    const cfg = (child: string, at: string, extra: Record<string, unknown> = {}) => ({ childId: child, amountCents: 500, rhythm: 'weekly', weekday: 1, startDate: '2026-03-02', active: true, configuredBy: 'ME', updatedAt: at, history: [], carried: [], ...extra });
    raw(KEYS.config, JSON.stringify({ K2: cfg('K2', '2026-11-01T00:00:00.000Z'), K1: cfg('K1', '2026-10-01T00:00:00.000Z') }));
    st({ op: 'config', label: 'its own id first, an alias only when newer', child: 'K1' }, () => P.getPocketMoneyConfig('K1'));
    st({ op: 'config', label: 'from the other device', child: 'K2' }, () => P.getPocketMoneyConfig('K2'));
    raw(KEYS.config, JSON.stringify({ K2: cfg('K2', 'Tue, 03 Nov 2026 10:00:00 GMT'), K1: cfg('K1', '2026-11-01T00:00:00.000Z') }));
    st({ op: 'config', label: 'an alias stamp in another form', child: 'K1' }, () => P.getPocketMoneyConfig('K1'));
    st({ op: 'config', label: 'an unknown child', child: 'Z' }, () => P.getPocketMoneyConfig('Z'));
    raw(KEYS.config, null);

    // ── Setting ──
    const setC = (label: string, args: Record<string, unknown>) => st({ op: 'set', label, args: JSON.stringify(args), child: args.childId }, () => P.setPocketMoneyConfig(args as never));
    raw(KEYS.ledger, JSON.stringify([
      { id: 'pm-K1-2026-02-02', childId: 'K1', kind: 'credit', amountCents: 300, date: '2026-02-02', createdBy: 'ME', createdAt: '2026-02-02T00:00:00.000Z' },
      { id: 'pm-K2-2026-02-09', childId: 'K2', kind: 'credit', amountCents: 300, date: '2026-02-09', createdBy: 'ME', createdAt: '2026-02-09T00:00:00.000Z' },
      { id: 'e1', childId: 'K1', kind: 'expense', amountCents: 50, date: '2026-02-03', createdBy: 'K1', createdAt: '2026-02-03T00:00:00.000Z' },
    ]));
    setC('a first config', { childId: 'K1', amountCents: 500.4, rhythm: 'weekly', weekday: 1, active: true, configuredBy: 'ME' });
    clock(7 * 86_400_000);
    setC('a change to monthly', { childId: 'K1', amountCents: 800, rhythm: 'monthly', dayOfMonth: 15, weekday: 3, active: true, configuredBy: 'ME' });
    clock(86_400_000);
    setC('paused', { childId: 'K1', amountCents: 800, rhythm: 'monthly', dayOfMonth: 15, active: false, configuredBy: 'ME' });
    setC('a weekday 7 sets nothing', { childId: 'K1', amountCents: 800, rhythm: 'weekly', weekday: 7, active: true, configuredBy: 'ME' });
    setC('no amount sets nothing', { childId: 'K3', amountCents: 0, rhythm: 'weekly', weekday: 1, active: true, configuredBy: 'ME' });
    setC('a new child', { childId: 'K3', amountCents: 200, rhythm: 'weekly', weekday: 5, active: true, configuredBy: 'ME' });
    st({ op: 'configs', label: 'after setting' }, () => P.loadPocketMoneyConfigs());

    // ── Lifting ──
    raw(KEYS.config, JSON.stringify({ K1: cfg('K1', '2026-11-01T00:00:00.000Z', { startDate: '2026-04-06', carried: [{ id: 'pm-K1-2026-01-05', date: '2026-01-05', amountCents: 250 }] }) }));
    raw(KEYS.ledger, JSON.stringify([{ id: 'pm-K1-2026-03-30', childId: 'K1', kind: 'credit', amountCents: 400, date: '2026-03-30', createdBy: 'ME', createdAt: 'x' }]));
    st({ op: 'lift', label: 'carried and legacy credits lifted', child: 'K1' }, () => P.liftPocketMoneyCarried('K1'));
    st({ op: 'lift', label: 'again: nothing new', child: 'K1' }, () => P.liftPocketMoneyCarried('K1'));
    st({ op: 'lift', label: 'no config', child: 'K3' }, () => P.liftPocketMoneyCarried('K3'));

    // ── A received config ──
    const take = (label: string, c: unknown) => st({ op: 'incoming', label, raw: JSON.stringify(c) }, () => P.applyIncomingPocketMoneyConfig(c));
    take('the same config again', cfg('K1', '2026-11-01T00:00:00.000Z', { startDate: '2026-04-06', carried: [{ id: 'pm-K1-2026-01-05', date: '2026-01-05', amountCents: 250 }] }));
    take('a newer one', cfg('K1', '2026-11-05T00:00:00.000Z', { amountCents: 900, startDate: '2026-04-06' }));
    take('an older one with a new carried credit', cfg('K1', '2026-10-05T00:00:00.000Z', { startDate: '2026-04-06', carried: [{ id: 'pm-K1-2026-01-12', date: '2026-01-12', amountCents: 75 }] }));
    take('a stamp from the future', cfg('K1', '2027-11-05T00:00:00.000Z', { amountCents: 1 }));
    take('a stamp in another form', cfg('K1', 'Mon, 09 Nov 2026 10:00:00 GMT', { amountCents: 950, startDate: '2026-04-06' }));
    take('a new child', cfg('K3', '2026-11-05T00:00:00.000Z', { startDate: '2026-04-06' }));
    for (const [label, c] of [
      ['no child', cfg('', 'x')], ['too much', cfg('K1', 'x', { amountCents: 100001 })], ['a day 29', cfg('K1', 'x', { rhythm: 'monthly', dayOfMonth: 29 })],
      ['no start', cfg('K1', 'x', { startDate: 5 })], ['active as text', cfg('K1', 'x', { active: 'yes' })], ['a carried id of another child', cfg('K1', '2026-11-06T00:00:00.000Z', { carried: [{ id: 'x-1', date: '2026-02-02', amountCents: 1 }] })],
      ['nothing', null], ['a list', [1]],
    ] as const) take(label, c);

    // ── Pocket money of no known child ──
    const stray = (label: string, children: string[]) => st({ op: 'unassigned', label, children }, () => P.hasUnassignedPocketMoney(children));
    stray('everything known', ['K1', 'K3']);
    stray('K3 unknown', ['K1']);
    raw(KEYS.config, JSON.stringify({ K1: cfg('K1', 'x') }));
    raw(KEYS.ledger, JSON.stringify([null, { childId: 'K7' }]));
    stray('a ledger entry of K7', ['K1']);
    raw(KEYS.ledger, JSON.stringify([{ childId: '' }, { childId: 5 }]));
    raw(KEYS.requests, JSON.stringify([{ childId: 'K8' }]));
    stray('a request of K8', ['K1']);
    raw(KEYS.requests, null);
    stray('only odd ids', ['K1']);

    const strings = (v: unknown, out: Set<string>) => {
      if (typeof v === 'string') { out.add(v); if (v.startsWith('{') || v.startsWith('[')) { try { strings(JSON.parse(v), out); } catch { /* text */ } } }
      else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
      else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
    };
    const pad = (n: number) => String(n).padStart(2, '0');
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      // What the web hands in: the child's ids (card 2), today, the time.
      if (typeof step.child === 'string') step.aliases = [...A.childAliasSet(step.child as string)];
      if (Array.isArray(step.children)) { const known = new Set<string>(); for (const c of step.children as string[]) for (const a of A.childAliasSet(c)) known.add(a); step.known = [...known]; }
      const d = new Date();
      step.today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      step.at = d.toISOString();
      const texts = new Set<string>();
      strings(step, texts);
      for (const k of Object.values(KEYS)) strings(localStorage.getItem(k), texts);
      const parsed: Record<string, number | null> = {};
      for (const t of texts) for (const x of [t, `${t}T00:00:00Z`]) { const ms = RealDate.parse(x); parsed[x] = Number.isNaN(ms) ? null : ms; }
      step.dateParse = parsed;
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret, stores });
    }
    localStorage.clear();
    return { about: 'the pocket money configs (cover 4456, 4456r)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; stores: Record<string, string | null> }>;
  if (!steps.some((s) => s.op === 'set' && s.ret)) problems.push('pocket-money-config: nothing was set');
  if (!steps.some((s) => (s.stores.ledger ?? '').includes('"carried"'))) problems.push('pocket-money-config: nothing was lifted');
  if (!steps.some((s) => s.op === 'incoming' && s.ret === true)) problems.push('pocket-money-config: no received config was taken');
  return problems;
}
