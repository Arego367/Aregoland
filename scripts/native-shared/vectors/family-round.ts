/**
 * Family round vectors (cover 4456, piece 4456e): a child's list of its
 * guardians, held by its guardians (`family-round.ts`, card 11 11.14),
 * written by the web app's own code before it ran on the core:
 *
 *   * the rounds store from every shape; a round under its id, else the
 *     newest over the child's ids (the server's rows), stamps of every kind;
 *     read exactly (raw, its own id, whole) for a permission;
 *   * the child's own round (only on a child account);
 *   * the shape a round must have (child id, guardians 1–8 texts, siblings
 *     optional up to 32, a stamp); the newer stamp wins (`Date.parse`, also a
 *     stamp in another form or none), from a guardian line and from the own
 *     devices' pot (stamp before shape);
 *   * the queue per line: one per child, the newest, at most 10, removed by
 *     child and stamp, what throws on a bent queue.
 *
 * After every step: the answer, what the web knew (`isChild`), the
 * `Date.parse` answers it gave (`dateParse`) and the stores. Built in a
 * process of its own (`isolated.ts`). The committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_family_round.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 10, 11, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('family-round-vectors-4456e');
  const RealDate = Date;
  const realParse = RealDate.parse.bind(RealDate);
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
    const F = await import('../../../src/app/lib/family-round');
    const S = await import('../../../src/app/lib/sync-engine');
    const LK = await import('../../../src/app/lib/child-lock');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    F.initFamilyRoundSync();

    const ROUNDS = 'aregoland_family_round';
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const _clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const round = (childId: unknown, updatedAt: unknown, extra: Record<string, unknown> = {}) => ({ childId, guardianIds: ['G1', 'G2'], siblingIds: [], sentBy: childId, updatedAt, ...extra });

    raw('aregoland_identity', JSON.stringify({ deviceId: 'ME', displayName: 'Mama', publicKeyJwk: {}, privateKeyJwk: {} }));
    // The server's rows: one child, two devices in one group.
    raw('aregoland_linked_children', JSON.stringify([{ childId: 'K1', groupId: 'K1' }, { childId: 'K2', groupId: 'K1' }, { childId: 'K3', groupId: 'K3' }]));

    // ── Reading ──
    const get = (label: string, child: string) => st({ op: 'round', label, child }, () => F.getFamilyRound(child));
    const exact = (label: string, child: string) => st({ op: 'exact', label, child }, () => F.getFamilyRoundExact(child));
    for (const shape of [null, '', 'kaputt', '[]', '5', 'null']) {
      raw(ROUNDS, shape);
      get(`shape ${String(shape)}`, 'K1');
      exact(`exact shape ${String(shape)}`, 'K1');
    }
    raw(ROUNDS, JSON.stringify({ K2: round('K2', '2026-11-01T00:00:00.000Z'), X: round('X', '2026-12-01T00:00:00.000Z') }));
    get('over an alias', 'K1');
    exact('exact: not under the alias', 'K1');
    raw(ROUNDS, JSON.stringify({ K2: round('K2', '2026-11-01T00:00:00.000Z'), K1x: 0, K3: round('K3', 5) }));
    get('the alias round', 'K1');
    raw(ROUNDS, JSON.stringify({ K1: round('K1', '2026-10-01T00:00:00.000Z'), K2: round('K2', '2026-11-01T00:00:00.000Z') }));
    get('its own id wins over a newer alias', 'K1');
    get('from the other device', 'K2');
    raw(ROUNDS, JSON.stringify({ K2: round('K2', 7), K1zz: 1 }));
    get('a number stamp', 'K1');
    raw(ROUNDS, JSON.stringify({ K2: round('K2', null) }));
    get('no stamp', 'K1');
    get('an unknown child', 'Z9');
    raw(ROUNDS, JSON.stringify({ K1: round('K1', '2026-10-01T00:00:00.000Z', { extra: [1] }), K3: round('K1', '2026-10-01T00:00:00.000Z'), B: { childId: 'B', guardianIds: [''], updatedAt: 'x' } }));
    exact('exact: whole and its own id', 'K1');
    exact('exact: another id inside', 'K3');
    exact('exact: a bent round', 'B');
    exact('exact: empty id', '');

    // ── The child's own round ──
    st({ op: 'own', label: 'an adult has none', me: 'ME' }, () => F.computeOwnFamilyRound('ME'));
    raw('aregoland_identity', JSON.stringify({ deviceId: 'KID', displayName: 'Mia', publicKeyJwk: {}, privateKeyJwk: {}, is_child: true, guardians: ['G1', 'G2'] }));
    st({ op: 'own', label: 'a child sends its guardians', me: 'KID' }, () => F.computeOwnFamilyRound('KID'));
    raw('aregoland_identity', JSON.stringify({ deviceId: 'ME', displayName: 'Mama', publicKeyJwk: {}, privateKeyJwk: {} }));

    // ── Taking a round in ──
    raw(ROUNDS, null);
    const take = (label: string, r: unknown) => st({ op: 'incoming', label, round: JSON.stringify(r) }, () => F.applyIncomingFamilyRound(r));
    take('a first round', round('K1', '2026-11-10T10:00:00.000Z'));
    take('the same again', round('K1', '2026-11-10T10:00:00.000Z'));
    take('an older one', round('K1', '2026-11-09T10:00:00.000Z'));
    take('a newer one', round('K1', '2026-11-10T11:00:00.000Z', { extra: 'kept' }));
    take('a stamp in another form', round('K1', 'Tue, 10 Nov 2026 12:00:00 GMT'));
    take('a stamp that does not read', round('K1', 'bald'));
    take('without siblings', { childId: 'K3', guardianIds: ['G1'], sentBy: 'K3', updatedAt: '2026-11-10T10:00:00.000Z' });
    for (const [label, r] of [
      ['no child', round('', 'x')],
      ['child no text', round(5, 'x')],
      ['no guardians', { ...round('K4', 'x'), guardianIds: 'G1' }],
      ['an empty guardian', { ...round('K4', 'x'), guardianIds: ['G1', ''] }],
      ['nine guardians', { ...round('K4', 'x'), guardianIds: Array.from({ length: 9 }, (_, i) => `G${i}`) }],
      ['eight guardians', { ...round('K5', '2026-11-10T10:00:00.000Z'), guardianIds: Array.from({ length: 8 }, (_, i) => `G${i}`) }],
      ['siblings not a list', { ...round('K4', 'x'), siblingIds: 'S' }],
      ['33 siblings', { ...round('K4', 'x'), siblingIds: Array.from({ length: 33 }, (_, i) => `S${i}`) }],
      ['an empty sibling', { ...round('K4', 'x'), siblingIds: [''] }],
      ['no stamp', { childId: 'K4', guardianIds: ['G1'] }],
      ['a number stamp', round('K4', 5)],
      ['nothing', null],
      ['a list', [1]],
    ] as const) take(label, r);
    // A stored round with a stamp that does not read: any newer one is taken.
    raw(ROUNDS, JSON.stringify({ K1: round('K1', 'bald'), K6: 5 }));
    take('over a stamp that does not read', round('K1', '2020-01-01T00:00:00.000Z'));
    take('over a stored round that is no object', round('K6', '2020-01-01T00:00:00.000Z'));
    take('a stamp at 1970', round('K7', '1970-01-01T00:00:00.000Z'));
    take('the same 1970 stamp again', round('K7', '1970-01-01T00:00:00.000Z'));

    // ── From the own devices (the pot) ──
    const pot = (label: string, r: unknown) => st({ op: 'pot', label, round: JSON.stringify(r) }, async () => { await S.applySyncState({ type: 'sync_state', full: false, maxSeq: 1, pots: { family_round: [r] } } as never); return null; });
    pot('a newer round', round('K1', '2026-11-11T00:00:00.000Z'));
    pot('an older round', round('K1', '2026-11-01T00:00:00.000Z'));
    pot('a bent round', { childId: 'K8', guardianIds: [5], updatedAt: '2026-11-11T00:00:00.000Z' });
    pot('a new child', round('K9', '2026-11-11T00:00:00.000Z'));
    st({ op: 'all', label: 'the pot\'s state' }, () => F.loadFamilyRoundPending('ME:none').length);

    // ── The queue per line ──
    // 4350e: it lies in the travelling pot — its lines are pair rooms of this
    // device; each step carries the line's list handed in (`queue`), the
    // stamped round (`stamped`) and the list laid (`wrote`), all as JSON text.
    const { loadCircleQueue } = await import('../../../src/app/lib/circle-pot');
    const { stampReceipt } = await import('../../../src/app/lib/circle-receipts');
    raw('aregoland_identity', JSON.stringify({ deviceId: 'ME', displayName: 'Ich', publicKeyJwk: {}, privateKeyJwk: {} }));
    const R1 = 'ME:R1', R2 = 'ME:R2', R3 = 'ME:R3';
    const add = (label: string, room: string, r: unknown) => st({ op: 'addPending', label, room, round: JSON.stringify(r) }, () => F.addFamilyRoundPending(room, r as never));
    const remove = (label: string, room: string, r: unknown) => st({ op: 'removePending', label, room, round: JSON.stringify(r) }, () => F.removeFamilyRoundPending(room, r as never));
    const write = (label: string, room: string, items: unknown[]) => st({ op: 'pendingWrite', label, room, items: JSON.stringify(items) }, () => F.writeFamilyRoundPending(room, items));
    add('a first one', R1, round('K1', 'a'));
    add('the same child again: replaced', R1, round('K1', 'b'));
    add('another child', R1, round('K2', 'c'));
    st({ op: 'addMany', label: '12 children (10 kept)', room: R2 }, () => { const r: boolean[] = []; for (let i = 0; i < 12; i++) r.push(F.addFamilyRoundPending(R2, round(`C${i}`, 'x') as never)); return r; });
    st({ op: 'pending', label: 'the queue', room: R1 }, () => F.loadFamilyRoundPending(R1));
    remove('an older stamp stays', R1, round('K1', 'a'));
    remove('the right one goes', R1, round('K1', 'b'));
    remove('the last one goes', R1, round('K2', 'c'));
    for (const items of [[], [5, { childId: 'K1', updatedAt: 'z' }], [null, 'kaputt']]) {
      write(`a line laid with ${JSON.stringify(items).slice(0, 12)}`, R3, items);
      add(`add on ${JSON.stringify(items).slice(0, 12)}`, R3, round('K1', 'n'));
      write(`a line laid with ${JSON.stringify(items).slice(0, 12)}`, R3, items);
      remove(`remove on ${JSON.stringify(items).slice(0, 12)}`, R3, round('K1', 'z'));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      step.isChild = LK.isChildAccount();
      // The platform's `Date.parse` of both stamps a step compares (taken from
      // its inputs, whoever parses them), for the replay.
      const parsed = new Map<string, number | null>();
      if (step.op === 'incoming' || step.op === 'pot') {
        const incoming = JSON.parse(step.round as string) as { childId?: unknown; updatedAt?: unknown } | null;
        let stored: unknown;
        try { stored = (JSON.parse(localStorage.getItem(ROUNDS) ?? '{}') as Record<string, { updatedAt?: unknown } | null>)?.[String(incoming?.childId)]?.updatedAt; } catch { stored = undefined; }
        for (const x of [incoming?.updatedAt, stored]) { const ms = realParse(String(x)); parsed.set(String(x), Number.isNaN(ms) ? null : ms); }
      }
      const pendOp = ['pending', 'addPending', 'removePending', 'addMany'].includes(step.op as string);
      if (pendOp) step.queue = JSON.stringify(loadCircleQueue(step.room as string, 'family-round'));
      if (step.op === 'addPending') step.stamped = JSON.stringify(stampReceipt(JSON.parse(step.round as string), 'family-round', null));
      if (step.op === 'addMany') step.stamped = JSON.stringify(Array.from({ length: 12 }, (_, i) => stampReceipt(round(`C${i}`, 'x'), 'family-round', null)));
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      if (pendOp && step.op !== 'pending') step.wrote = JSON.stringify(loadCircleQueue(step.room as string, 'family-round'));
      const stores: Record<string, string | null> = { rounds: localStorage.getItem(ROUNDS) };
      out.push({ ...step, now, error, ret, dateParse: Object.fromEntries(parsed), stores });
    }
    localStorage.clear();
    return { about: 'the family round: a child\'s guardians, held by its guardians (cover 4456, 4456e)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label: string; error: string | null; ret: unknown; stores: Record<string, string | null> }>;
  if (!steps.some((s) => s.op === 'incoming' && s.ret === true) || !steps.some((s) => s.op === 'incoming' && s.ret === false)) problems.push('family-round: incoming never both taken and refused');
  if (!steps.some((s) => s.op === 'pot' && (s.stores.rounds ?? '').includes('K9'))) problems.push('family-round: the pot never took a round');
  // 4350e: the queue lies in the pot, whose writer lays only entries that are objects — no bent entry reaches the rules any more.
  return problems;
}
