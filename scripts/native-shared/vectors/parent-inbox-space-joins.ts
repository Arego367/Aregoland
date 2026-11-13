/**
 * Parent inbox vectors, part 3 (cover 4456, piece 4456ab): a child's wish to
 * join a house in `parent-inbox.ts` (card 2 2.5; 1129a, 1291, 1979e, 2943 D13,
 * 2945ak/ao), written by the web app's own code before it ran on the core:
 *
 *   * the guardian's inbox of such wishes: adding (one per child and house,
 *     the newest wins; the house name capped at 200; at most 50 per child and
 *     300 in all; an answered wish whose yes still waits answers a repeat),
 *     reading, marking answered, removing;
 *   * the child's ask: the sealed name blob dropped when longer than 4096, the
 *     pre-key bundle only while blob and bundle stay within 5000, the ids and
 *     names capped, `above_level` only when set — and the ask goes even where
 *     the tier says none, when the house lies above the child's level.
 *
 * After every step: the answer or the error, the drawn ids, the tier, and the
 * inbox and the relay queue as payloads. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_parent_inbox_space_joins.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 13, 9, 0, 0);

export async function build() {
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('parent-inbox-space-joins-vectors-4456ab');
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
  let seed = 11;
  Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const I = await import('../../../src/app/lib/parent-inbox');
    const L = await import('../../../src/app/lib/child-lock');
    const T = await import('../../../src/app/lib/guardian-notify-tier');
    const S = await import('../../../src/app/lib/local-store');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'ME', displayName: 'Mama', publicKeyJwk: {}, privateKeyJwk: {} }));
    const KEYS = { inbox: 'aregoland_parent_space_join_inbox', outbox: 'aregoland_pending_guardian_deliveries' } as const;
    const RELAYS = 'aregoland_pending_guardian_relays';

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const add = (label: string, req: Record<string, unknown>) => st({ op: 'add', label, req: JSON.stringify(req) }, () => I.addPendingChildSpaceJoinRequest(req as never));
    const load = (label: string) => st({ op: 'load', label }, () => I.loadPendingChildSpaceJoinRequests());
    const mark = (label: string, id: string, at?: number) => st({ op: 'mark', label, id, at: at ?? null }, () => { I.markPendingChildSpaceJoinRequestAnswered(id, at); return null; });
    const remove = (label: string, id: string) => st({ op: 'remove', label, id }, () => { I.removePendingChildSpaceJoinRequest(id); return null; });
    const ask = (label: string, req: Record<string, unknown>) => st({ op: 'ask', label, req: JSON.stringify(req) }, () => I.requestSpaceJoinApproval(req as never));
    const wish = (child: string, space: string, extra: Record<string, unknown> = {}) => ({ id: `${child}-${space}`, childId: child, spaceId: space, spaceName: `Haus ${space}`, gruenderId: 'G', sealed: 'blob', ...extra });

    // ── The guardian's inbox ──
    load('empty');
    add('a wish', wish('K1', 'H1', { bundle: { b: 1 }, aboveLevel: true }));
    clock(1000);
    add('a second house', wish('K1', 'H2', { spaceName: 'n'.repeat(250) }));
    add('the first again, newer', wish('K1', 'H1', { id: 'again', spaceName: 'Neu' }));
    add('without an id or time', { childId: 'K2', spaceId: 'H1', spaceName: 5, gruenderId: 'G', sealed: 's', bundle: 0, aboveLevel: false });
    add('without a name', { childId: 'K2', spaceId: 'H3', gruenderId: 'G' });
    load('the inbox');
    mark('mark H2', 'K1-H2', 1_794_600_000_000);
    mark('mark H2 again', 'K1-H2', 1_794_700_000_000);
    mark('mark unknown', 'nope');
    add('H2 again, its yes not held', wish('K1', 'H2', { id: 'h2b' }));
    raw(KEYS.outbox, JSON.stringify([{ childId: 'K1', key: 'spacejoin:H2', message: { t: 'x' } }]));
    mark('mark H2 anew', 'h2b');
    add('H2 again while its yes is held', wish('K1', 'H2', { id: 'h2c', spaceName: 'anders' }));
    remove('remove the first', 'again');
    remove('remove unknown', 'nope');
    load('after');
    raw(KEYS.inbox, null);
    for (let i = 0; i < 53; i++) add(`flood ${i}`, wish('K3', `F${i}`));
    st({ op: 'count', label: 'how many are kept' }, () => I.loadPendingChildSpaceJoinRequests().length);
    raw(KEYS.inbox, JSON.stringify([null]));
    add('over a wish that is none', wish('K1', 'N'));
    mark('mark over a wish that is none', 'x');
    remove('remove over a wish that is none', 'x');
    raw(KEYS.inbox, 'kaputt');
    load('an inbox that does not read');
    add('onto an inbox that does not read', wish('K1', 'N'));

    // ── The child's ask ──
    st({ op: 'account', label: 'a child of 6' }, () => { L.noteServerAccountState({ level: 6, isChild: true }); });
    const relay = (label: string, req: Record<string, unknown>) => ask(label, req);
    relay('an ask', { spaceId: 'H1', spaceName: 'Fussball', gruenderId: 'G1', sealed: 'b'.repeat(100), bundle: { k: 'v' } });
    relay('a blob too long', { spaceId: 'H2', spaceName: 'x', gruenderId: 'G1', sealed: 'b'.repeat(4097), bundle: { k: 'v' } });
    relay('a blob at the bound', { spaceId: 'H3', spaceName: 'x', gruenderId: 'G1', sealed: 'b'.repeat(4096) });
    relay('a bundle too long beside the blob', { spaceId: 'H4', spaceName: 'x', gruenderId: 'G1', sealed: 'b'.repeat(3000), bundle: { k: 'v'.repeat(2000) } });
    relay('a bundle at the bound', { spaceId: 'H5', spaceName: 'x', gruenderId: 'G1', sealed: 'b'.repeat(3000), bundle: { k: 'v'.repeat(1992) } });
    relay('no blob, a bundle', { spaceId: 'H6', spaceName: 'n'.repeat(100), gruenderId: 'g'.repeat(100), bundle: [1, 2] });
    relay('long ids, above the level', { spaceId: 'i'.repeat(100), spaceName: 'x', gruenderId: 'G1', aboveLevel: true });
    relay('a bundle that is falsy', { spaceId: 'H7', spaceName: 'x', gruenderId: 'G1', sealed: 's', bundle: 0 });
    st({ op: 'account', label: 'a child of 12' }, () => { L.noteServerAccountState({ level: 12, isChild: true }); });
    relay('at tier none', { spaceId: 'H8', spaceName: 'x', gruenderId: 'G1' });
    relay('at tier none, above the level', { spaceId: 'H9', spaceName: 'x', gruenderId: 'G1', aboveLevel: true });

    const strings = (v: unknown, out: Set<string>) => {
      if (typeof v === 'string') { out.add(v); if (v.startsWith('{') || v.startsWith('[')) { try { strings(JSON.parse(v), out); } catch { /* text */ } } }
      else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
      else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
    };
    void strings;
    const relays = () => S.readLocalList<Record<string, unknown>>(S.localKey(RELAYS, { travels: 'pot', pot: 'guardian_relay_pending' })).map((i) => ({ key: i.key, payload: i.payload }));
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      const before = seed;
      step.tier = T.guardianNotifyTier();
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      if (seed !== before && ret && typeof ret === 'object' && typeof (ret as { id?: unknown }).id === 'string') step.drawn = (ret as { id: string }).id;
      else if (seed !== before) step.drawn = 'drawn-and-dropped';
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)), stores, relays: relays() });
    }
    localStorage.clear();
    return { about: 'a child\'s wish to join a house (cover 4456, 4456ab)', steps: out };
  } finally {
    Math.random = realRandom;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; relays: unknown[] }>;
  if (!steps.some((s) => s.op === 'add' && s.ret)) problems.push('parent-inbox-space-joins: no wish was added');
  if (!steps.some((s) => s.op === 'ask' && s.ret === 'silent') || !steps.some((s) => s.op === 'ask' && s.ret !== 'silent')) problems.push('parent-inbox-space-joins: the ask never both went and stayed silent');
  return problems;
}
