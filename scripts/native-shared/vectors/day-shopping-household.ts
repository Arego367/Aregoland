/**
 * Day shopping-household vectors (N2, card 5 part 3 second piece, 3897an;
 * card 5 5.62, 864, 1409e, 2944f #1, 2945 step-i, 3301 H5c, P16): the
 * household side of the shopping list, written by the web app's own functions
 * (`shopping-list.ts`) —
 *
 *   * the roster `aregoland_shopping_members(_id_<identity>)`: read, the active
 *     members, whether it is shared, the recipients; the merge (per device the
 *     newer entry, a leave stays a tombstone); adding a person (the stamp
 *     strictly over a tombstone, me ensured in it) and removing one (the
 *     announcement goes to the roster from before);
 *   * the payload; whether a sender belongs to the household (account-wide in
 *     my roster, never one I removed, the bootstrap only while I have none and
 *     only with me in the arriving roster);
 *   * a received household packet: only items and members whole in shape
 *     taken, a locally removed member not revived, a recipe row merged per
 *     field, a tombstone without a row of mine skipped;
 *   * the pending outbox per line (the newest version only, taken out only if
 *     it still holds what was sent);
 *   * the device-sync pots' apply: the page's item pot and the identity-tagged
 *     pots of a profile's list (the tag must match the entry).
 *
 * Each scenario starts on an empty store with its `seed`; each step is the
 * adapter's call — part `tasks`, act or question `k`, name `q`, the argument
 * text `a` (`day-core.ts` marks; `me` = my device id in that list, `myName` =
 * my name there, `wired` = the name a contact is added under) — with the web
 * answer (`ret`), the platform's answers the core may ask for (`in`: whether a
 * device is the sender's person), the events, the hand-overs to the own
 * devices in order (`sync`), the announcements (`send`) and the stored texts
 * after.
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_shopping_household.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

export const KEYS = ['aregoland_shopping_items', 'aregoland_shopping_members', 'aregoland_shopping_items_id_p1', 'aregoland_shopping_members_id_p1', 'aregoland_shopping_pantry_id_p1', 'aregoland_shopping_pending_room1'] as const;

interface Step { k: 'q' | 'a'; q: string; a: string; ret: string; in?: unknown; ev: string[]; sync: string[]; send: string[]; after: { store: Record<string, string | null> } }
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
const NOW = '2026-10-21T12:00:00.000Z';
const JWK = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' };

const M = (deviceId: string, over: Record<string, unknown> = {}) => ({ deviceId, name: `N ${deviceId.slice(0, 2)}`, updatedAt: T0, ...over });
const I = (id: string, over: Record<string, unknown> = {}) => ({ id, key: id.slice(2), name: id.slice(2), origin: id.startsWith('r:') ? 'recipe' : 'manual', boughtBy: [], updatedAt: T0, ...over });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-shopping-household-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  const send: string[] = [];
  const sync: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => {
      if (e.type === 'aregoland-send-shopping-list') {
        const d = (e as CustomEvent).detail as { recipientDeviceIds: string[]; silent?: boolean; fromDeviceId: string };
        send.push(`to ${d.recipientDeviceIds.join(',')}${d.silent ? ' silent' : ''} from ${d.fromDeviceId}`);
      } else if (e.type === 'aregoland-shopping-changed') events.push(e.type);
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
    const { ownShareableName, ownShareableNameAs } = await import('../../../src/app/lib/app-helpers');
    const { wireName } = await import('../../../src/app/lib/shareable-name');
    const { isSenderAccountProven } = await import('../../../src/app/lib/task-invitations');
    S.initShoppingListSync();
    const ds = (await import('../../../src/app/lib/device-sync')).getDeviceSync() as unknown as { broadcast: (e: { op: string; pot: string; id: string }) => Promise<void> };
    ds.broadcast = async (e) => { sync.push(`${e.op} ${e.pot} ${e.id}`); };

    const after = () => ({ store: Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])) });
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
    const step = (k: 'q' | 'a', q: string, args: Record<string, unknown>, call: () => unknown, prover?: (id: string) => boolean) => {
      events.length = 0; sync.length = 0; send.length = 0;
      const provens: Record<string, boolean> = {};
      if (prover) {
        const ids = new Set<string>();
        const walk = (v: unknown) => { if (typeof v === 'string' && /^[0-9a-f]{24}$/.test(v)) ids.add(v); else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x); };
        walk(args);
        try { walk(JSON.parse(localStorage.getItem('aregoland_shopping_members') ?? '[]')); walk(JSON.parse(localStorage.getItem('aregoland_shopping_members_id_p1') ?? '[]')); } catch { /* none */ }
        for (const id of ids) provens[id] = prover(id);
      }
      let ret: string;
      try { ret = dayText({ v: call() }); } catch (e) { if (!(e instanceof TypeError)) throw e; ret = j({ throws: 'TypeError' }); }
      cur.steps.push({ k, q, a: dayText(args), ret, ...(prover ? { in: { provens } } : {}), ev: [...events], sync: [...sync], send: [...send], after: after() });
    };
    const me = (scope?: string) => S.shoppingSelfId(scope);
    const myName = (scope?: string) => (scope ? ownShareableNameAs(me(scope)) : ownShareableName());

    // ── the roster ──────────────────────────────────────────────────────────
    const roster = () => [M(PEER), M(OTHER, { removed: true, updatedAt: LATER }), M(ME), M(''), null, M(STRANGER, { updatedAt: NOW })];
    for (const scope of [null, 'p1']) {
      const key = scope ? 'aregoland_shopping_members_id_p1' : 'aregoland_shopping_members';
      for (const [name, v] of [['none', undefined], ['broken', '{'], ['roster', roster()], ['only me', [M(scope ? PROF : ME)]]] as Array<[string, unknown]>) {
        scenario(`roster ${scope ?? 'page'} ${name}`, v === undefined ? {} : { [key]: v });
        step('q', 'shopMembers', { scope }, () => S.loadShoppingMembers(scope));
        step('q', 'shopActive', { scope }, () => S.activeMembers(scope));
        step('q', 'shopShared', { scope, me: me(scope ?? undefined) }, () => S.isHouseholdShared(scope));
        step('q', 'shopRecipients', { scope, me: me(scope ?? undefined) }, () => S.shoppingRecipientDevices(scope));
      }
    }
    scenario('merge');
    for (const [a, b] of [
      [[M(PEER)], [M(PEER, { name: 'neu', updatedAt: LATER })]], [[M(PEER, { updatedAt: LATER })], [M(PEER, { removed: true })]],
      [[M(PEER), null, { name: 'x' }], [M(OTHER), M(PEER, { updatedAt: T0, name: 'gleich' })]], [undefined, [M(PEER)]], [[M(PEER)], undefined],
    ] as Array<[unknown, unknown]>) step('q', 'shopMergeMembers', { a, b }, () => S.mergeShoppingMembers(a as never, b as never));

    // ── adding and removing ─────────────────────────────────────────────────
    for (const scope of [null, 'p1']) {
      const key = scope ? 'aregoland_shopping_members_id_p1' : 'aregoland_shopping_members';
      scenario(`add and remove ${scope ?? 'page'}`, { [key]: [M(OTHER, { removed: true, updatedAt: NOW })] });
      const add = (id: string, name: string) => step('a', 'shopAddMember', { deviceId: id, wired: wireName(name.trim()), scope, me: me(scope ?? undefined), myName: myName(scope ?? undefined) }, () => S.addShoppingMember(id, name as never, scope));
      add(` ${PEER} `, ' Paul ');
      add(PEER, '');
      add(OTHER, 'Olga');
      add(me(scope ?? undefined), 'Ich');
      add('   ', 'x');
      for (const id of [PEER, PEER, 'nope', '  ']) step('a', 'shopRemoveMember', { deviceId: id, scope, me: me(scope ?? undefined) }, () => S.removeShoppingMember(id, scope));
    }
    scenario('payload', { aregoland_shopping_items: [I('m:1'), I('r:salz', { removed: true })], aregoland_shopping_members: [M(PEER)] });
    step('q', 'shopPayload', { scope: null }, () => S.buildShoppingPayload());
    step('q', 'shopPayload', { scope: 'p1' }, () => S.buildShoppingPayload('p1'));

    // ── whether a sender belongs ────────────────────────────────────────────
    const senderCases: Array<[string, Record<string, unknown>, string, unknown[]]> = [
      ['in my roster', { aregoland_shopping_members: [M(PEER)] }, PEER, []],
      ['removed here', { aregoland_shopping_members: [M(PEER, { removed: true })] }, PEER, [M(PEER), M(ME)]],
      ['bootstrap', {}, PEER, [M(PEER), M(ME)]],
      ['bootstrap without me', {}, PEER, [M(PEER)]],
      ['bootstrap with me removed', {}, PEER, [M(PEER), M(ME, { removed: true })]],
      ['I have a household', { aregoland_shopping_members: [M(OTHER), M(ME)] }, PEER, [M(PEER), M(ME)]],
      ['no sender', {}, '', [M(PEER), M(ME)]],
    ];
    for (const [name, seed, sender, incoming] of senderCases) {
      scenario(`sender ${name}`, seed);
      step('q', 'shopSenderMember', { sender, members: incoming, scope: null, me: me() }, () => S.isShoppingSenderMember(sender, incoming as never), (id) => isSenderAccountProven(id, sender));
    }

    // ── a received packet ───────────────────────────────────────────────────
    const local = () => ({
      aregoland_shopping_members: [M(PEER), M(OTHER, { removed: true, updatedAt: LATER })],
      aregoland_shopping_items: [I('m:milch'), I('r:salz', { origin: 'recipe', projectedBy: PEER }), I('m:weg', { removed: true })],
    });
    scenario('received', local());
    const recv = (payload: unknown, scope: string | null = null) => step('a', 'shopReceived', { payload, scope }, () => S.applyReceivedShoppingList(payload, PEER, scope));
    for (const p of [null, 'x', [], {}, { items: 'x', members: 'y' }]) recv(p);
    recv({ members: [M(OTHER, { updatedAt: NOW }), M(PEER, { name: 'Paul', updatedAt: LATER }), M(STRANGER), { deviceId: 5 }, { deviceId: 'e1e1', updatedAt: 7 }, null], items: [] });
    recv({ members: [M(PEER, { name: 'Paul', updatedAt: LATER })] });
    recv({ items: [
      I('m:milch', { name: 'Hafermilch', updatedAt: LATER, boughtBy: [{ deviceId: PEER, name: 'P', at: LATER, bought: true }, { deviceId: 5 }, { deviceId: OTHER, at: 7 }, null] }),
      I('r:salz', { origin: 'recipe', store: 'Rewe', updatedAt: LATER, recipeRefs: [{ recipeName: 'Brot', count: 2 }, { recipeName: 5 }, null] }),
      I('r:neu', { origin: 'recipe' }), I('r:tot', { origin: 'recipe', removed: true }),
      I('m:weg', { updatedAt: NOW }), I('m:neu', { key: '', store: '', amount: 7, projectedBy: '', clearedAt: '', removed: 'yes', updatedAt: 3 }),
      { id: '', name: 'x' }, { id: 'm:x' }, { id: 5, name: 'y' }, null, 'text',
    ] });
    recv({ items: [I('m:milch', { name: 'Hafermilch', updatedAt: LATER, boughtBy: [{ deviceId: PEER, name: 'P', at: LATER, bought: true }] })] });
    scenario('received into a profile', { aregoland_shopping_items_id_p1: [I('m:1')] });
    recv({ items: [I('m:2')], members: [M(PEER)] }, 'p1');

    // ── the pending outbox ──────────────────────────────────────────────────
    scenario('pending', { aregoland_shopping_pending_room1: [{ items: [], members: [] }] });
    const v1 = { items: [I('m:1')], members: [M(PEER)] };
    const v2 = { items: [I('m:2')], members: [] };
    step('q', 'shopPending', { roomId: 'room1' }, () => S.loadShoppingPending('room1'));
    step('q', 'shopPending', { roomId: 'room9' }, () => S.loadShoppingPending('room9'));
    step('a', 'shopPendingAdd', { roomId: 'room1', payload: v1 }, () => S.addShoppingPending('room1', v1 as never));
    step('a', 'shopPendingRemove', { roomId: 'room1', sent: [v2] }, () => S.removeShoppingPending('room1', [v2] as never));
    step('a', 'shopPendingRemove', { roomId: 'room1', sent: [v1] }, () => S.removeShoppingPending('room1', [v1] as never));
    step('a', 'shopPendingAdd', { roomId: 'room1', payload: v2 }, () => S.addShoppingPending('room1', v2 as never));
    step('a', 'shopPendingRemove', { roomId: 'room1' }, () => S.removeShoppingPending('room1'));

    // ── the device-sync pots ────────────────────────────────────────────────
    scenario('pots', { aregoland_shopping_items: [I('m:1'), I('m:2')], aregoland_shopping_items_id_p1: [I('m:1')], aregoland_shopping_members_id_p1: [M(PEER)] });
    for (const inc of [I('m:3'), I('m:1', { name: 'neu', updatedAt: LATER }), I('m:1', { name: 'neu', updatedAt: LATER }), I(''), { name: 'x' }]) {
      step('a', 'shopPotUpsert', { pot: 'shopping_item', entry: inc }, () => S.applyShoppingItemUpsert(inc as never));
    }
    for (const id of ['m:2', 'nope']) step('a', 'shopPotRemove', { pot: 'shopping_item', id }, () => S.applyShoppingItemRemove(id));
    const W = (kind: string, identityId: unknown, id: string, entry: unknown, key?: string) => ({ kind, w: { key: key ?? `${identityId}|${id}`, identityId, entry, updatedAt: LATER } });
    for (const { kind, w } of [
      W('item', 'p1', 'm:2', I('m:2')), W('item', 'p1', 'm:1', I('m:1', { name: 'P', updatedAt: LATER })), W('item', 'p1', 'm:1', I('m:1', { name: 'P', updatedAt: LATER })),
      W('item', 'p1', 'm:9', I('m:2'), 'p1|m:9'), W('item', '', 'm:2', I('m:2')), W('item', 5, 'm:2', I('m:2')), W('item', 'p1', 'm:2', null),
      W('pantry', 'p1', 'salz', { id: 'salz', name: 'Salz', updatedAt: T0 }), W('pantry', 'p1', 'salz', { id: 'salz', name: 'SALZ', updatedAt: LATER }), W('pantry', 'p1', 'salz', { id: 'salz', name: 'alt', updatedAt: T0 }),
      W('member', 'p1', PEER, M(PEER, { name: 'neu', updatedAt: LATER })), W('member', 'p1', OTHER, M(OTHER)),
    ]) {
      step('a', 'shopIdPotUpsert', { kind, entry: w }, () => S.applyIdentityShoppingUpsert(kind as never, w as never));
    }
    for (const [kind, key] of [['item', 'p1|m:1'], ['item', 'p1|nope'], ['member', `p1|${OTHER}`], ['pantry', '|salz'], ['pantry', 'nosep'], ['pantry', 'p1|salz']]) {
      step('a', 'shopIdPotRemove', { kind, key }, () => S.applyIdentityShoppingRemove(kind as never, key));
    }

    return {
      note: 'Card 5 shopping household (3897an): each scenario starts on an empty store with seed (and a page identity and a profile p1); each step is the adapter call (part tasks, k, q, argument text a with day-core.ts marks; me = my device id in that list), the web answer ret, the platform answers the core may ask for (in: whether a device is the sender\'s person), the change events, hand-overs to the own devices in order (sync), announcements (send) and the stored texts after.',
      sources: ['src/app/lib/shopping-list.ts', 'src/app/lib/day-core.ts'],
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
  if (steps.length < 90) problems.push('day-shopping-household: fewer steps than written');
  if (!steps.some((s) => s.q === 'shopSenderMember' && s.ret === '{"v":false}' && s.a.includes('"me":"a2a2'))) problems.push('day-shopping-household: a sender is no longer refused');
  return problems;
}
