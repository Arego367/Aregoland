/**
 * Parent inbox vectors, part 1 (cover 4456, piece 4456i): the guardian's
 * inbox of contact requests for a child of `parent-inbox.ts` (card 2 2.5,
 * 1021k/302, 2943 D13, 2958lw/ly), written by the web app's own code before it
 * ran on the core:
 *
 *   * adding a request (one per child and sender, the newest wins; texts
 *     capped at 200; at most 50 per child and 300 in all, the oldest go; a
 *     relay id answered here adds nothing; an answered card whose yes still
 *     waits in the delivery queue answers a repeat), reading the inbox;
 *   * accepting (the card stays, answered) and rejecting (the card goes), the
 *     relay ids answered here (at most 300, the oldest go);
 *   * the answers that travel to the account's other guardian devices: stored
 *     (a newer one for the same pair replaces the older), taken from the pot
 *     (its shape, only my children), and the open cards they clear.
 *
 * After every step: the answer or the error, the `Date.parse` of every text,
 * the drawn ids and the stores. Built in a process of its own (`isolated.ts`).
 * The committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_parent_inbox_requests.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 12, 9, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('parent-inbox-requests-vectors-4456i');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const realRandom = Math.random;
  let seed = 7;
  Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const I = await import('../../../src/app/lib/parent-inbox');
    const S = await import('../../../src/app/lib/sync-engine');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'ME', displayName: 'Mama', publicKeyJwk: {}, privateKeyJwk: {} }));
    const mine = new Set(['K1', 'K2']);
    I.initChildRequestAnswerSync((c) => mine.has(c));

    const KEYS = { inbox: 'aregoland_parent_inbox', answered: 'aregoland_parent_inbox_answered', answers: 'aregoland_parent_inbox_answers', outbox: 'aregoland_pending_guardian_deliveries' } as const;
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const add = (label: string, req: Record<string, unknown>) => st({ op: 'add', label, req: JSON.stringify(req) }, () => I.addPendingChildRequest(req as never));
    const load = (label: string) => st({ op: 'load', label }, () => I.loadPendingChildRequests());
    const answer = (label: string, verb: 'accept' | 'reject', id: string, at?: number) => st({ op: verb, label, id, at: at ?? null }, () => (verb === 'accept' ? I.acceptPendingChildRequest(id, at) : I.rejectPendingChildRequest(id, at)));
    const asked = (label: string, relayId: unknown) => st({ op: 'answered', label, relayId: JSON.stringify(relayId ?? null) }, () => I.isChildRequestAnswered(relayId));
    const elsewhere = (label: string, a: Record<string, unknown>) => st({ op: 'elsewhere', label, answer: JSON.stringify(a) }, () => I.dropRequestsAnsweredElsewhere(a as never));
    const pot = (label: string, a: unknown) => st({ op: 'pot', label, answer: JSON.stringify(a), mine: [...mine] }, async () => { await S.applySyncState({ type: 'sync_state', full: false, maxSeq: 1, pots: { child_request_answer: [a] } } as never); return null; });
    const req = (from: string, extra: Record<string, unknown> = {}) => ({ childId: 'K1', fromDeviceId: from, fromDisplayName: `Name ${from}`, kind: 'connect', ...extra });

    // ── Adding and reading ──
    load('empty');
    add('a request', req('A', { preview: 'Hallo', fromPublicKeyJwk: { kty: 'EC' } }));
    clock(1000);
    add('a second sender', req('B', { kind: 'message', relayId: 'rel-B', initiatedByChild: true }));
    clock(1000);
    add('the first again, newer', req('A', { kind: 'call', preview: 'x'.repeat(250), fromDisplayName: 'y'.repeat(250) }));
    add('with its own id and time', req('C', { id: 'own-id', receivedAt: 5, initiatedByChild: false }));
    add('a long relay id', req('D', { relayId: 'r'.repeat(80) }));
    add('a relay id that is no text', req('E', { relayId: 7 }));
    add('a name that is no text', req('F', { fromDisplayName: 5, preview: 9 }));
    add('another child', req('A', { childId: 'K2' }));
    load('the inbox');

    // ── Answering ──
    const first = (from: string) => `first:${from}`;
    st({ op: 'acceptFrom', label: 'accept B', from: 'B', child: 'K1' }, () => { const r = I.loadPendingChildRequests().find((x) => x.fromDeviceId === 'B' && x.childId === 'K1'); return r ? I.acceptPendingChildRequest(r.id) : null; });
    st({ op: 'acceptFrom', label: 'accept B again', from: 'B', child: 'K1' }, () => { const r = I.loadPendingChildRequests().find((x) => x.fromDeviceId === 'B' && x.childId === 'K1'); return r ? I.acceptPendingChildRequest(r.id) : null; });
    asked('B is answered', 'rel-B');
    asked('an unknown relay id', 'rel-Z');
    asked('no relay id', '');
    asked('a number', 5);
    add('B again with its answered relay id', req('B', { relayId: 'rel-B' }));
    add('B again without a relay id, its yes not held', req('B'));
    raw(KEYS.outbox, JSON.stringify([{ childId: 'K1', key: 'contact:G', message: { t: 'x' } }]));
    add('G', req('G'));
    st({ op: 'acceptFrom', label: 'accept G', from: 'G', child: 'K1', at: 1_794_500_000_000 }, () => { const r = I.loadPendingChildRequests().find((x) => x.fromDeviceId === 'G'); return r ? I.acceptPendingChildRequest(r.id, 1_794_500_000_000) : null; });
    add('G again while its yes is held', req('G', { preview: 'neu' }));
    st({ op: 'rejectFrom', label: 'reject C', from: 'C', child: 'K1' }, () => I.rejectPendingChildRequest('own-id'));
    answer('reject unknown', 'reject', 'nope');
    answer('accept unknown', 'accept', 'nope');
    void first;
    load('after answering');

    // ── Answers from the other devices ──
    elsewhere('an answer for A', { id: 'K1|A', childId: 'K1', fromDeviceId: 'A', answeredAt: new RealDate(now + 60_000).toISOString() });
    add('A again', req('A', { relayId: 'rel-A2' }));
    clock(1000);
    elsewhere('an answer with another relay id', { id: 'K1|A', childId: 'K1', fromDeviceId: 'A', relayId: 'rel-other', answeredAt: new RealDate(now).toISOString() });
    elsewhere('an answer with its relay id', { id: 'K1|A', childId: 'K1', fromDeviceId: 'A', relayId: 'rel-A2', answeredAt: new RealDate(now).toISOString() });
    add('H', req('H'));
    elsewhere('an answer older than the card', { id: 'K1|H', childId: 'K1', fromDeviceId: 'H', answeredAt: '2020-01-01T00:00:00.000Z' });
    elsewhere('an answer stamped in another form', { id: 'K1|H', childId: 'K1', fromDeviceId: 'H', answeredAt: 'Thu, 31 Dec 2099 00:00:00 GMT' });
    add('J', req('J'));
    elsewhere('an answer that is no time', { id: 'K1|J', childId: 'K1', fromDeviceId: 'J', answeredAt: 'gestern' });
    pot('from the pot', { id: 'K1|J', childId: 'K1', fromDeviceId: 'J', relayId: 'q'.repeat(80), answeredAt: new RealDate(now + 1000).toISOString(), extra: 1 });
    pot('the same again', { id: 'K1|J', childId: 'K1', fromDeviceId: 'J', relayId: 'q'.repeat(80), answeredAt: new RealDate(now + 1000).toISOString() });
    pot('older', { id: 'K1|J', childId: 'K1', fromDeviceId: 'J', answeredAt: new RealDate(now - 1000).toISOString() });
    pot('not my child', { id: 'K9|J', childId: 'K9', fromDeviceId: 'J', answeredAt: new RealDate(now).toISOString() });
    pot('an id that does not fit', { id: 'K1|X', childId: 'K1', fromDeviceId: 'J', answeredAt: new RealDate(now).toISOString() });
    pot('no stamp', { id: 'K2|A', childId: 'K2', fromDeviceId: 'A' });
    pot('a relay id that is no text', { id: 'K2|B', childId: 'K2', fromDeviceId: 'B', relayId: 5, answeredAt: 'x' });
    asked('a relay id known from an answer', 'q'.repeat(64));
    st({ op: 'potState', label: 'the pot\'s state' }, () => S.buildFullState?.().pots?.child_request_answer ?? null);

    // ── The caps ──
    raw(KEYS.inbox, null);
    raw(KEYS.answered, JSON.stringify([...Array.from({ length: 300 }, (_, i) => `a${i}`), 5]));
    for (let i = 0; i < 52; i++) add(`flood ${i}`, req(`F${i}`, { childId: 'K2', relayId: i === 3 ? 'a3' : undefined }));
    st({ op: 'acceptFrom', label: 'accept F10', from: 'F10', child: 'K2' }, () => { const r = I.loadPendingChildRequests().find((x) => x.fromDeviceId === 'F10'); return r ? I.acceptPendingChildRequest(r.id) : null; });
    st({ op: 'count', label: 'how many are kept' }, () => I.loadPendingChildRequests().length);
    raw(KEYS.inbox, JSON.stringify([null]));
    add('over a card that is none', req('N'));
    raw(KEYS.inbox, 'kaputt');
    load('an inbox that does not read');
    add('onto an inbox that does not read', req('N'));

    const strings = (v: unknown, out: Set<string>) => {
      if (typeof v === 'string') { out.add(v); if (v.startsWith('{') || v.startsWith('[')) { try { strings(JSON.parse(v), out); } catch { /* text */ } } }
      else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
      else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
    };
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      const before = seed;
      const texts = new Set<string>(['']);
      strings(step, texts);
      for (const k of Object.values(KEYS)) strings(localStorage.getItem(k), texts);
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      for (const k of Object.values(KEYS)) strings(localStorage.getItem(k), texts);
      const parsed: Record<string, number | null> = {};
      for (const t of texts) { const ms = RealDate.parse(t); parsed[t] = Number.isNaN(ms) ? null : ms; }
      step.dateParse = parsed;
      if (seed !== before && ret && typeof ret === 'object' && typeof (ret as { id?: unknown }).id === 'string') step.drawn = (ret as { id: string }).id;
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)), stores });
    }
    localStorage.clear();
    return { about: 'the parent inbox of contact requests (cover 4456, 4456i)', steps: out };
  } finally {
    Math.random = realRandom;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown }>;
  if (!steps.some((s) => s.op === 'add' && s.ret === null) || !steps.some((s) => s.op === 'add' && s.ret)) problems.push('parent-inbox-requests: requests never both added and refused');
  if (!steps.some((s) => s.op === 'elsewhere' && s.ret === true)) problems.push('parent-inbox-requests: no answer from another device cleared a card');
  return problems;
}
