/**
 * Day shopping-flow vectors (4460ay; card 5 5.62, 794/807, 2945 step-i,
 * 3005ai, 3301 H5c, 4350c): what `shopping-list.ts` still decided on the web
 * after the list's store and household moved (3897c/an), written by the web
 * app's own functions —
 *
 *   * the view by store (`groupByStore`): removed items out, the store
 *     trimmed, the „egal" bucket last, the rest in the platform's collation
 *     (`localeCompare`; handed in as each store's place, `in.orders`);
 *   * whether a tick stands (`isBought`);
 *   * whom an announcement reaches (`announceShoppingList`): the recipients,
 *     the ids that gate my name, the payload — and the event as it went out;
 *   * what the profiles' tagged pots hold (`readState` of the identity pots);
 *   * the waiting list on a pair line (4350c): its shape filter, what a send
 *     leaves of it, the move of the old device-local version.
 *
 * Each step is the question `q` of part `tasks`, the argument text `a` as the
 * adapter sends it (`day-core.ts` marks), the platform's answers (`in`) and
 * the web answer `ret`; an announcement also what went out (`send`). Steps of
 * the waiting list read their facts from a real pair room; the pot's random
 * order ids are written as `c-<n>` in order of appearance.
 *
 * Since 4460ay these functions ask the core (`core/src/cards/day/
 * shopping_flow.rs`, `core/tests/vectors_day_shopping_flow.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = [
  'aregoland_shopping_items', 'aregoland_shopping_members',
  'aregoland_shopping_items_id_p1', 'aregoland_shopping_members_id_p1', 'aregoland_shopping_pantry_id_p1',
  'aregoland_shopping_items_id_p2', 'aregoland_shopping_members_id_p2', 'aregoland_shopping_pantry_id_p2',
] as const;

interface Step { q: string; a: string; in?: { orders: Record<string, number> }; ret: string; send?: string[] }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);

function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now(): number { return FIXED_NOW; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const ME = 'a2a2a2a2a2a2a2a2a2a2a2a2';
const PROF = 'a7a7a7a7a7a7a7a7a7a7a7a7';
const PEER = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const OTHER = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const STRANGER = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const T0 = '2026-10-10T08:00:00.000Z';
const LATER = '2026-10-20T08:00:00.000Z';
const JWK = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' };

const M = (deviceId: string, over: Record<string, unknown> = {}) => ({ deviceId, name: `N ${deviceId.slice(0, 2)}`, updatedAt: T0, ...over });
const I = (id: string, over: Record<string, unknown> = {}) => ({ id, key: id.slice(2), name: id.slice(2), origin: id.startsWith('r:') ? 'recipe' : 'manual', boughtBy: [], updatedAt: T0, ...over });
const B = (deviceId: string, bought: unknown, at = LATER) => ({ deviceId, name: `N ${deviceId.slice(0, 2)}`, at, bought });

/** The places the adapter hands in: every store text of the list, trimmed, in `localeCompare` order. */
function orders(items: unknown): Record<string, number> {
  const names: string[] = [];
  if (Array.isArray(items)) {
    for (const it of items) {
      const st = it && typeof it === 'object' ? (it as { store?: unknown }).store : undefined;
      if (typeof st === 'string' && st.trim()) names.push(st.trim());
    }
  }
  const out: Record<string, number> = {};
  let place = -1;
  let prev = '';
  [...new Set(names)].sort((a, b) => a.localeCompare(b)).forEach((n, i) => {
    if (i === 0 || prev.localeCompare(n) !== 0) place++;
    out[n] = place;
    prev = n;
  });
  return out;
}

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = process.env.TZ || 'Europe/Berlin';
  const env = installEnv('day-shopping-flow-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const send: string[] = [];
  const sentTo: string[][] = [];
  let pendingWrites = 0;
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => {
      if (e.type === 'aregoland-send-shopping-list') {
        const d = (e as CustomEvent).detail as { recipientDeviceIds: string[]; silent?: boolean; fromDeviceId: string; payload: unknown };
        sentTo.push(d.recipientDeviceIds);
        send.push(`to ${d.recipientDeviceIds.join(',')}${d.silent ? ' silent' : ''} from ${d.fromDeviceId} ${j(d.payload)}`);
      } else if (e.type === 'aregoland-circle-pending-changed') pendingWrites++;
      return true;
    },
    configurable: true, writable: true,
  });
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  const quiet = [console.error, console.warn, console.info] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const S = await import('../../../src/app/lib/shopping-list');
    const keysStore = await import('../../../src/app/lib/identities/keys');
    const registry = await import('../../../src/app/lib/identities/registry');
    const { snapshotPots } = await import('../../../src/app/lib/sync-engine');
    const { loadCircleQueue, writeCircleQueue } = await import('../../../src/app/lib/circle-pot');
    const { targetOfRoom } = await import('../../../src/app/lib/delivery-queue');
    const { ownIdentityForRoom } = await import('../../../src/app/lib/identities/haus-identity');
    S.initShoppingListSync();

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, seed: Record<string, unknown> = {}) => {
      localStorage.clear();
      store.resetLocalWriteState();
      localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Anna', publicKeyJwk: JWK, privateKeyJwk: { ...JWK, d: 'jpsQnnGQmL-YBIffH1136cspYG6-0iY7X1fCE9-E9LI' }, keyType: 'jwk', createdAt: T0 }));
      keysStore.writeIdentityKeys({ identityId: 'p1', deviceId: PROF, publicKeyJwk: JWK as never, privateKeyJwk: JWK as never, eudiHash: 'h', profileRoot: PROF, accountSecret: null } as never);
      registry.putIdentity({ id: 'p1', deviceIds: [PROF], alId: null, nickname: 'Pia', avatar: null, createdAt: T0, hidden: false } as never);
      const s: Record<string, string> = {};
      for (const [k, v] of Object.entries(seed)) { s[k] = typeof v === 'string' ? v : j(v); localStorage.setItem(k, s[k]); }
      cur = { name, seed: s, steps: [] };
      scenarios.push(cur);
    };
    const answer = (call: () => unknown): string => {
      try { return dayText({ v: call() }); } catch (e) { if (!(e instanceof TypeError)) throw e; return j({ throws: 'TypeError' }); }
    };
    const step = (q: string, args: Record<string, unknown>, call: () => unknown, extra: Partial<Step> = {}) => {
      cur.steps.push({ q, a: dayText(args), ...(extra.in ? { in: extra.in } : {}), ret: answer(call), ...(extra.send ? { send: extra.send } : {}) });
    };

    // ── the view by store ───────────────────────────────────────────────────
    scenario('the view by store');
    const LISTS: unknown[] = [
      [],
      [I('m:1', { store: 'Rewe' }), I('m:2', { store: ' Aldi ' }), I('m:3'), I('m:4', { store: 'Rewe ' }), I('m:5', { store: '' }), I('m:6', { store: 'aldi' }), I('m:7', { store: '   ' })],
      [I('m:1', { store: 'Zoo', removed: true }), I('m:2', { store: 'Bäcker' }), I('m:3', { store: 'Baecker' }), I('m:4', { store: 'Bacon' }), I('m:5', { store: 'Ärzte' }), I('m:6', { store: 'Apotheke' }), I('m:7', { store: 'zoo' })],
      [I('m:1', { store: 'é' }), I('m:2', { store: 'é' }), I('m:3', { store: 'E' }), I('m:4', { store: 'e' }), I('m:5', { store: '10' }), I('m:6', { store: '9' }), I('m:7', { store: '#' }), I('m:8', { store: 'ß' }), I('m:9', { store: 'ss' })],
      [I('m:1', { store: null }), I('m:2', { removed: 'yes', store: 'X' }), I('m:3', { removed: 0, store: 'X' }), 'text', I('m:4', { store: '﻿Lidl ' }), I('m:5', { store: 'Lidl' })],
      [I('m:1', { store: 'A' }), I('m:2', { removed: true, store: 5 })],
      [I('m:1', { store: 5 })],
      [I('m:1', { store: 'A' }), null],
      [I('m:1', { store: 'A' }), I('m:2', { store: {} })],
      null, undefined, 'abc', {},
    ];
    for (const items of LISTS) step('shopGroups', { items }, () => S.groupByStore(items as never), { in: { orders: orders(items) } });

    // ── whether a tick stands ───────────────────────────────────────────────
    scenario('whether a tick stands');
    for (const item of [
      I('m:1'), I('m:1', { boughtBy: [B(PEER, true)] }), I('m:1', { boughtBy: [B(PEER, false), B(ME, false)] }), I('m:1', { boughtBy: [B(PEER, false), B(ME, 1)] }),
      I('m:1', { boughtBy: undefined }), I('m:1', { boughtBy: null }), I('m:1', { boughtBy: 'x' }), I('m:1', { boughtBy: [null] }), { id: 'x' }, null, undefined, 'x',
    ]) step('shopBought', { item }, () => S.isBought(item as never));

    // ── whom an announcement reaches ────────────────────────────────────────
    const roster = () => [M(PEER), M(OTHER, { removed: true, updatedAt: LATER }), M(ME), M(''), M(STRANGER, { name: 'Sven' })];
    const items = () => [I('m:milch', { boughtBy: [B(ME, true), B(PEER, true)] }), I('r:salz', { removed: true })];
    const audiences: Array<[string, Record<string, unknown>, string | null, boolean]> = [
      ['page roster', { aregoland_shopping_members: roster(), aregoland_shopping_items: items() }, null, false],
      ['page roster silent', { aregoland_shopping_members: roster(), aregoland_shopping_items: items() }, null, true],
      ['page only me', { aregoland_shopping_members: [M(ME)] }, null, false],
      ['page none', {}, null, false],
      ['page broken roster', { aregoland_shopping_members: '{' }, null, false],
      ['profile', { aregoland_shopping_members_id_p1: [M(PEER), M(PROF), M(ME)], aregoland_shopping_items_id_p1: items() }, 'p1', false],
      ['profile without keys', { aregoland_shopping_members_id_p2: [M(PEER), M(OTHER)], aregoland_shopping_items_id_p2: items() }, 'p2', false],
      // (A member without an id makes card 4's gate throw inside the event's
      // try: nothing goes out, the audience is not seen — the attack test.)
    ];
    for (const [name, seed, scope, silent] of audiences) {
      scenario(`announce ${name}`, seed);
      send.length = 0;
      sentTo.length = 0;
      const args = { scope, me: S.shoppingSelfId(scope), recipients: S.shoppingRecipientDevices(scope) };
      S.announceShoppingList({ scope, ...(silent ? { silent: true } : {}) });
      const went = [...send];
      const reached = went.length > 0;
      step('shopAudience', args, () => {
        if (!reached) return null;
        const to = sentTo[0];
        return { to, gate: [...to, ...S.activeMembers(scope).map((m) => m.deviceId)], payload: S.buildShoppingPayload(scope) };
      }, { send: went });
    }

    // ── the profiles' tagged pots ───────────────────────────────────────────
    scenario('the profiles\' pots', {
      aregoland_shopping_items: [I('m:page')],
      aregoland_shopping_items_id_p1: [I('m:1', { boughtBy: [B(PEER, true, '2026-10-22T00:00:00.000Z'), B(ME, false, '2026-10-23T00:00:00.000Z')] }), I('m:2', { updatedAt: undefined }), { name: 'ohne id' }],
      aregoland_shopping_pantry_id_p1: [{ id: 'salz', name: 'Salz', updatedAt: T0 }, { id: 'öl', name: 'Öl' }],
      aregoland_shopping_members_id_p1: [M(PEER), M(PROF, { updatedAt: null })],
      aregoland_shopping_items_id_p2: [I('m:9', { updatedAt: 5 })],
      aregoland_shopping_members_id_p2: [],
    });
    const POTS: Record<string, string> = { item: 'shopping_item_identity', pantry: 'shopping_pantry_identity', member: 'shopping_member_identity' };
    for (const kind of ['item', 'pantry', 'member']) {
      step('shopIdState', { kind }, () => [...(snapshotPots().get(POTS[kind])?.values() ?? [])].map((t) => JSON.parse(t)));
    }
    scenario('no profile lists', { aregoland_shopping_items: [I('m:page')] });
    for (const kind of ['item', 'pantry', 'member']) {
      step('shopIdState', { kind }, () => [...(snapshotPots().get(POTS[kind])?.values() ?? [])].map((t) => JSON.parse(t)));
    }

    // ── the waiting list on a pair line ─────────────────────────────────────
    const room = [ME, PEER].sort().join(':');
    const list = (name: string) => ({ items: [{ id: `m:${name}`, name, updatedAt: T0 }], members: [] });
    const msg = (name: string) => ({ _t: 'shopping_list_post', senderDeviceId: ME, payload: list(name) });
    scenario('the waiting list\'s shape');
    for (const raw of [
      [{ msg: msg('Milch') }],
      [{ msg: msg('Milch') }, { msg: msg('Brot') }],
      [null, 'x', 5, [], {}, { msg: 0 }, { msg: '' }, { msg: 'text' }, { msg: msg('Brot') }],
      [],
    ]) {
      writeCircleQueue(room, 'shopping', 'shopping-list', raw);
      const items = loadCircleQueue<unknown>(room, 'shopping');
      step('shopQueueKeep', { items }, () => S.loadShoppingPendingEntries(room));
    }

    scenario('what a send leaves');
    const sends: Array<[string, unknown[], unknown]> = [
      ['nothing waits, sent', [], list('Milch')],
      ['nothing waits, all', [], undefined],
      ['the sent one waits', [{ msg: msg('Milch') }], list('Milch')],
      ['a newer one waits', [{ msg: msg('Butter') }], list('Milch')],
      ['clear all', [{ msg: msg('Butter') }], undefined],
      ['sent null', [{ msg: msg('Butter') }], null],
      ['same members in another order', [{ msg: msg('Milch') }], { members: [], items: [{ id: 'm:Milch', name: 'Milch', updatedAt: T0 }] }],
      ['two wait, one sent', [{ msg: msg('Milch') }, { msg: msg('Brot') }], list('Brot')],
      ['a payload missing', [{ msg: { _t: 'shopping_list_post', senderDeviceId: ME } }], undefined],
    ];
    for (const [, waiting, sent] of sends) {
      writeCircleQueue(room, 'shopping', 'shopping-list', waiting);
      const before = S.loadShoppingPendingEntries(room);
      pendingWrites = 0;
      S.removeShoppingPending(room, sent as never);
      const wrote = pendingWrites > 0;
      step('shopAfterSend', { items: before, sent }, () => (wrote ? S.loadShoppingPendingEntries(room) : null));
    }

    scenario('the old waiting list moves');
    const legacy: Array<[string, string, unknown, unknown[]]> = [
      ['two versions', room, [list('Alt'), list('Neu')], []],
      ['a version already waits', room, [list('Alt')], [{ msg: msg('Jetzt') }]],
      ['empty', room, [], []],
      ['nothing but odd values', room, [null, 'x', 5, list('Ok'), 7], []],
      ['no list', room, '{', []],
      ['an array as the newest', room, [list('A'), []], []],
      ['not my room', `${OTHER}:${STRANGER}`, [list('Fremd')], []],
      ['my room with myself', `${ME}:${ME}`, [list('Selbst')], []],
    ];
    for (const [, r, old, waiting] of legacy) {
      for (const k of store.listLocalKeys(S.SHOPPING_PENDING_PREFIX)) store.dropLocal(k);
      writeCircleQueue(room, 'shopping', 'shopping-list', []);
      if (waiting.length) writeCircleQueue(room, 'shopping', 'shopping-list', waiting);
      const key = `${S.SHOPPING_PENDING_PREFIX}${r}`;
      localStorage.setItem(key, typeof old === 'string' ? old : j(old));
      const me = ownIdentityForRoom(r)?.deviceId ?? null;
      const target = me ? targetOfRoom(r) : null;
      const args = { me, target, old: target ? store.readLocalList<unknown>(key) : [], queued: target ? S.loadShoppingPendingEntries(r).length : 0 };
      pendingWrites = 0;
      const moved = S.migrateLegacyShoppingPending();
      const wrote = pendingWrites > 0;
      const kept = localStorage.getItem(key) !== null;
      step('shopLegacy', args, () => (kept ? { skip: true } : { msg: wrote ? S.loadShoppingPendingEntries(r)[0]?.msg : undefined, moved: moved === 1 }));
      localStorage.removeItem(key);
    }

    // The pot's order ids are drawn at random: written as `c-<n>` in order of appearance.
    const ids = new Map<string, string>();
    const mask = (t: string) => t.replace(/c-[0-9a-f]{32}/g, (id) => { if (!ids.has(id)) ids.set(id, `c-${ids.size}`); return ids.get(id)!; });
    for (const sc of scenarios) for (const st of sc.steps) { st.a = mask(st.a); st.ret = mask(st.ret); }

    return {
      note: 'Card 5 shopping flow (4460ay): each scenario starts on an empty store with seed (and a page identity and a profile p1 with keys; p2 has none); each step is question q of part tasks, its argument text a (day-core.ts marks), the platform answers in (orders: each store\'s place in localeCompare order) and the web answer ret; an announcement also what went out (send). The pot\'s order ids are c-<n>.',
      sources: ['src/app/lib/shopping-list.ts'],
      keys: [...KEYS],
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (!hadWindow) delete g.window;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 55) problems.push('day-shopping-flow: fewer steps than written');
  if (!steps.some((s) => s.q === 'shopGroups' && s.ret.includes('"store":""') && !s.ret.includes('throws'))) problems.push('day-shopping-flow: no „egal" bucket');
  if (!steps.some((s) => s.q === 'shopAudience' && s.ret === '{"v":null}')) problems.push('day-shopping-flow: an announcement always reaches someone');
  if (!steps.some((s) => s.q === 'shopLegacy' && s.ret.includes('"skip":true'))) problems.push('day-shopping-flow: no old list stays lying');
  return problems;
}
