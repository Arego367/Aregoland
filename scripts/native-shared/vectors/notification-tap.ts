/**
 * Where a tapped notification leads, page side (4454ay, card 0 part
 * `delivery`): written by the web's own `notification-tap.ts` and
 * `notification-start.ts` —
 *
 *   * a target from outside read and cleaned (`decodeNotificationTarget`): a
 *     JSON text or an object, every screen, the fields each keeps and drops,
 *     the wake's chat tags;
 *   * the exact targets a poster builds (a house with its channel, a wish, a
 *     place in the Kreis, a chat);
 *   * the tap reservation on a set clock: noted by a real tap, redeemed once by
 *     the first fitting message within 30 s (a coarse one within 180 s), not by
 *     another chat's, dropped by navigating or a new target, a coarse Kreis tap
 *     redeemed by the first news within 30 s — with each step's diagnostic line;
 *   * the inbox: the shell's taps by their running number (a settled one is a
 *     duplicate, an unreadable target taken by nobody), buffered until the app
 *     listens, handed over after, the worker's message and the address's
 *     fragment;
 *   * the start: the first screen and chat of a buffered target over a chat
 *     list (the named chat, exactly one fresh unread chat, groups only → Kreis).
 *
 * Driven through the module's own exports on a set clock with a real event
 * target as `window`; each step records what it returned, every event the page
 * fired and the stored tap number. Since 4454ay the rules are the core's; the
 * committed file is the web's behaviour from before
 * (`core/tests/vectors_notification_tap.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const T0 = FIXED_NOW;
const S = 1000;
const M = 60 * S;

const DECODE: unknown[] = [
  null, undefined, 7, true, 'nicht json', '"messages"', '[1,2]', [], {}, { screen: 'unbekannt' },
  { screen: 'messages' }, '{"screen":"messages"}',
  { screen: 'messages', cn: 'abcdefgh', ct: 'tag12345.tag67890' },
  { screen: 'messages', cn: 'abcdefgh', ct: 'tag12345.x.tag67890.' },
  { screen: 'messages', cn: 'short', ct: 'tag12345' },
  { screen: 'messages', cn: 'abcdefgh', ct: 'a1b2c3d4.e5f6g7h8.i9j0k1l2.m3n4o5p6.q7r8s9t0' },
  { screen: 'messages', cn: 'abcdefgh', ct: ['tag12345'] },
  { screen: 'messages', cn: 'abc+defgh', ct: 'tag12345' },
  { screen: 'messages', cn: 'a'.repeat(65), ct: 'tag12345' },
  { screen: 'chat', chatId: 'c1' }, { screen: 'chat' }, { screen: 'chat', chatId: '' }, { screen: 'chat', chatId: 5 },
  { screen: 'contacts' }, { screen: 'contacts', requestId: 'r1', x: 1 },
  { screen: 'calendar' }, { screen: 'calendar', date: '2026-11-14', eventId: 'e1' }, { screen: 'calendar', date: '14.11.2026', eventId: '' },
  { eventId: 'e2', screen: 'calendar', date: '2026-11-14' },
  { screen: 'family', child: 'k' },
  { screen: 'spaces' }, { screen: 'spaces', channelId: 'ch' }, { screen: 'spaces', spaceId: 's', channelId: 'ch', wishId: 'w' },
  { screen: 'spaces', spaceId: 's', wishId: 'w' }, { wishId: 'w', spaceId: 's', screen: 'spaces' },
  { screen: 'kreis' }, { screen: 'kreis', groupId: 'g' }, { screen: 'kreis', kids: true }, { screen: 'kreis', kids: 'true' }, { screen: 'kreis', groupId: 'g', kids: true },
  { screen: 'notifications', x: 1 },
  // 5561: a Nest notice — by its key, or the Wolke.
  { screen: 'nest', nestId: 'n1' }, { screen: 'nest' }, { screen: 'nest', nestId: '' }, { screen: 'nest', nestId: 7 }, '{"screen":"nest","nestId":"url:https://n.lan:8765"}',
  '{"screen":"chat","chatId":"a","chatId":"b"}', ' {"screen":"family"} ', '{"screen":"kreis","kids":true,"groupId":""}',
];

const BUILD: Array<[string, unknown[]]> = [
  ['space', []], ['space', ['s']], ['space', ['s', 'ch']], ['space', ['', 'ch']], ['space', [undefined, 'ch']],
  ['wish', ['s', 'w']], ['wish', ['', '']],
  ['kreis', [{ groupId: 'g' }]], ['kreis', [{ groupId: '' }]], ['kreis', [{ kids: true }]],
  ['chat', ['c1']], ['chat', ['']],
  ['nest', ['n1']], ['nest', ['']],
];

type Row = { id: string; name: string; roomId: string; isGroup: boolean; unreadCount: number; sortKey: number; avatarUrl?: string };

export async function build() {
  const env = installEnv('notification-tap-vectors-4454');
  const et = new EventTarget();
  const g = globalThis as Record<string, unknown>;
  const before = { add: g.addEventListener, remove: g.removeEventListener, dispatch: g.dispatchEvent, location: g.location, history: g.history };
  g.addEventListener = et.addEventListener.bind(et);
  g.removeEventListener = et.removeEventListener.bind(et);
  g.dispatchEvent = et.dispatchEvent.bind(et);
  let clock = T0;
  const realNow = Date.now;
  Date.now = () => clock;
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const tap = await import('../../../src/app/lib/notification-tap');
    const start = await import('../../../src/app/lib/notification-start');
    const chats = await import('../../../src/app/lib/chats');
    const target = await import('../../../src/app/lib/notification-target');

    let events: unknown[] = [];
    for (const name of [target.NOTIFICATION_TARGET_EVENT, target.NOTIFICATION_TAP_PROBE_EVENT, target.NOTIFICATION_TAP_SETTLED_EVENT, target.NOTIFICATION_TAP_CLAIM_EVENT, target.NOTIFICATION_TARGET_RESOLVED_EVENT]) {
      et.addEventListener(name, (ev) => { events.push({ event: name, detail: (ev as CustomEvent).detail ?? null }); });
    }
    const steps: unknown[] = [];
    const settle = async () => { await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0)); };
    const record = async (what: string, args: unknown, run: () => unknown) => {
      events = [];
      let ret: unknown;
      try { ret = run(); } catch (e) { ret = { threw: String(e) }; }
      await settle();
      steps.push({ do: what, args: args === undefined ? '(undefined)' : JSON.stringify(args), now: clock - T0, ret: ret === undefined ? '(undefined)' : ret, events, tid: localStorage.getItem('aregoland_last_notification_tid') });
    };

    // 1. decode
    for (const raw of DECODE) await record('decode', raw, () => tap.decodeNotificationTarget(raw));
    // 2. the exact targets
    const builders: Record<string, (...a: never[]) => unknown> = { space: tap.targetForSpace as never, wish: tap.targetForWish as never, kreis: tap.targetForKreis as never, chat: tap.targetForChat as never, nest: tap.targetForNest as never };
    for (const [name, args] of BUILD) await record(`build:${name}`, args, () => builders[name](...(args as never[])));

    // 3. the tap reservation on a set clock
    const at = (ms: number) => { clock = T0 + ms; };
    const tapSteps: Array<[number, string, () => unknown, unknown]> = [
      [0, 'claim', () => tap.claimNotificationTapFor('c1'), 'c1'],
      [0, 'note', () => tap.noteNotificationTap({ screen: 'chat', chatId: 'c1' }), { screen: 'chat', chatId: 'c1' }],
      [5 * S, 'claim', () => tap.claimNotificationTapFor('c2'), 'c2'],
      [6 * S, 'notHere', () => tap.noteTapNotRedeemed('kein Kopf'), 'kein Kopf'],
      [7 * S, 'claim', () => tap.claimNotificationTapFor('c1'), 'c1'],
      [8 * S, 'claim', () => tap.claimNotificationTapFor('c1'), 'c1'],
      [10 * S, 'note', () => tap.noteNotificationTap({ screen: 'chat', chatId: 'c1' }), { screen: 'chat', chatId: 'c1' }],
      [40 * S + 1, 'claim', () => tap.claimNotificationTapFor('c1'), 'c1'],
      [41 * S, 'note', () => tap.noteNotificationTap({ screen: 'messages' }), { screen: 'messages' }],
      [101 * S, 'claim', () => tap.claimNotificationTapFor('any'), 'any'],
      [102 * S, 'note', () => tap.noteNotificationTap({ screen: 'messages' }), { screen: 'messages' }],
      [282 * S + 1, 'claim', () => tap.claimNotificationTapFor('any'), 'any'],
      [283 * S, 'note', () => tap.noteNotificationTap({ screen: 'messages' }), { screen: 'messages' }],
      [284 * S, 'note', () => tap.noteNotificationTap({ screen: 'calendar', date: '2026-11-14' }), { screen: 'calendar', date: '2026-11-14' }],
      [285 * S, 'claim', () => tap.claimNotificationTapFor('x'), 'x'],
      [286 * S, 'note', () => tap.noteNotificationTap({ screen: 'chat', chatId: 'c3' }), { screen: 'chat', chatId: 'c3' }],
      [289 * S + 499, 'drop', () => tap.dropNotificationTap(), '(default)'],
      [290 * S, 'drop', () => tap.dropNotificationTap('again'), 'again'],
      [291 * S, 'notHere', () => tap.noteTapNotRedeemed('leer'), 'leer'],
      [292 * S, 'note', () => tap.noteNotificationTap(null), null],
      [293 * S, 'note', () => tap.noteNotificationTap({ screen: 'chat', chatId: '' } as never), { screen: 'chat', chatId: '' }],
      [294 * S, 'claim', () => tap.claimNotificationTapFor('y'), 'y'],
      [295 * S, 'claim', () => tap.claimNotificationTapFor(''), ''],
      [300 * S, 'circle', () => tap.claimCircleTap(), null],
      [301 * S, 'note', () => tap.noteNotificationTap({ screen: 'kreis' }), { screen: 'kreis' }],
      [331 * S, 'circle', () => tap.claimCircleTap(), null],
      [332 * S, 'circle', () => tap.claimCircleTap(), null],
      [333 * S, 'note', () => tap.noteNotificationTap({ screen: 'kreis' }), { screen: 'kreis' }],
      [334 * S, 'circle', () => tap.claimCircleTap(T0 + 364 * S), 'T0+364s'],
      [335 * S, 'note', () => tap.noteNotificationTap({ screen: 'kreis' }), { screen: 'kreis' }],
      [336 * S, 'circle', () => tap.claimCircleTap(T0 + 365 * S + 1), 'T0+365s+1'],
      [337 * S, 'note', () => tap.noteNotificationTap({ screen: 'kreis' }), { screen: 'kreis' }],
      [338 * S, 'note', () => tap.noteNotificationTap({ screen: 'kreis', groupId: 'g' }), { screen: 'kreis', groupId: 'g' }],
      [339 * S, 'circle', () => tap.claimCircleTap(), null],
      [340 * S, 'note', () => tap.noteNotificationTap({ screen: 'kreis' }), { screen: 'kreis' }],
      [341 * S, 'note', () => tap.noteNotificationTap({ screen: 'kreis', kids: true }), { screen: 'kreis', kids: true }],
      [342 * S, 'circle', () => tap.claimCircleTap(), null],
      [343 * S, 'note', () => tap.noteNotificationTap({ screen: 'kreis', groupId: '' } as never), { screen: 'kreis', groupId: '' }],
      [344 * S, 'note', () => tap.noteNotificationTap({ screen: 'messages' }), { screen: 'messages' }],
      [345 * S, 'drop', () => tap.dropNotificationTap('weiter'), 'weiter'],
      [346 * S, 'circle', () => tap.claimCircleTap(), null],
      [347 * S, 'claim', () => tap.claimNotificationTapFor('any'), 'any'],
      [347 * S, 'note', () => tap.noteNotificationTap({ screen: 'messages' }), { screen: 'messages' }],
      [346 * S, 'claim', () => tap.claimNotificationTapFor('back in time'), 'back in time'],
    ];
    for (const [ms, what, run, args] of tapSteps) { at(ms); await record(`tap:${what}`, args, run); }

    // 4. the inbox
    at(400 * S);
    const click = (detail: unknown) => et.dispatchEvent(new CustomEvent('aregolandnative:notification-clicked', { detail }));
    let swListener: ((ev: MessageEvent) => void) | null = null;
    const nav = (g.navigator ?? {}) as Record<string, unknown>;
    const navBefore = nav.serviceWorker;
    Object.defineProperty(nav, 'serviceWorker', { configurable: true, value: { addEventListener: (_n: string, l: never) => { swListener = l; }, removeEventListener: () => { swListener = null; } } });
    const replaced: string[] = [];
    g.location = { hash: '#a=1&nt=%7B%22screen%22%3A%22family%22%7D', href: 'https://app.test/start?x=1#a=1&nt=x', pathname: '/start', search: '?x=1' };
    g.history = { replaceState: (_s: unknown, _t: unknown, url: string) => { replaced.push(url); } };
    let received: unknown[] = [];
    await record('inbox:init', null, () => { tap.initNotificationTargetInbox(); return { replaced: [...replaced] }; });
    await record('peek', null, () => tap.peekPendingNotificationTarget());
    await record('click', { target: { screen: 'chat', chatId: 'c9' }, tid: 11 }, () => click({ target: { screen: 'chat', chatId: 'c9' }, tid: 11 }));
    await record('peek', null, () => tap.peekPendingNotificationTarget());
    await record('click', { target: { screen: 'chat', chatId: 'c9' }, tid: 11, replayed: true }, () => click({ target: { screen: 'chat', chatId: 'c9' }, tid: 11, replayed: true }));
    let off: (() => void) | null = null;
    await record('listen', null, () => { off = tap.onNotificationTarget((t) => { received.push(t); }); return null; });
    await record('received', null, () => { const r = received; received = []; return r; });
    await record('click', { target: '{"screen":"chat","chatId":"c9"}', tid: 11, replayed: 'ja' }, () => click({ target: '{"screen":"chat","chatId":"c9"}', tid: 11, replayed: 'ja' }));
    await record('click', { target: { screen: 'nope' }, tid: 12 }, () => click({ target: { screen: 'nope' }, tid: 12 }));
    await record('click', { target: { screen: 'calendar', date: '2026-11-15' }, tid: '13' }, () => click({ target: { screen: 'calendar', date: '2026-11-15' }, tid: '13' }));
    await record('click', { target: { screen: 'calendar' }, tid: 12 }, () => click({ target: { screen: 'calendar' }, tid: 12 }));
    await record('click', null, () => click(null));
    await record('sw', { type: 'notification-click', payload: { target: { screen: 'kreis', groupId: 'g2' } } }, () => swListener?.({ data: { type: 'notification-click', payload: { target: { screen: 'kreis', groupId: 'g2' } } } } as MessageEvent));
    await record('sw', { type: 'other' }, () => swListener?.({ data: { type: 'other', payload: { target: { screen: 'family' } } } } as MessageEvent));
    await record('sw', 'kaputt', () => swListener?.({ data: { type: 'notification-click', payload: { target: 'kaputt' } } } as MessageEvent));
    await record('received', null, () => { const r = received; received = []; return r; });
    await record('deliver', { screen: 'spaces' }, () => tap.deliverNotificationTarget({ screen: 'spaces' }));
    await record('deliver', null, () => tap.deliverNotificationTarget(null, 3));
    await record('unlisten', null, () => { off?.(); return null; });
    await record('deliver', { screen: 'spaces', spaceId: 's' }, () => tap.deliverNotificationTarget({ screen: 'spaces', spaceId: 's' }, 21));
    await record('deliver', { screen: 'family' }, () => tap.deliverNotificationTarget({ screen: 'family' }, 22));
    localStorage.setItem('aregoland_last_notification_tid', 'Infinity');
    await record('click', { target: { screen: 'family' }, tid: 22 }, () => click({ target: { screen: 'family' }, tid: 22 }));
    await record('listen', null, () => { off = tap.onNotificationTarget((t) => { received.push(t); }); return null; });
    await record('received', null, () => { const r = received; received = []; return r; });
    if (navBefore === undefined) delete nav.serviceWorker; else Object.defineProperty(nav, 'serviceWorker', { configurable: true, value: navBefore });

    // 5. the start screen over a chat list
    off?.();
    const rows = (list: Row[]) => {
      localStorage.removeItem(chats.CHATS_KEY);
      for (const r of list) chats.savePersistedChat({ avatarUrl: '', lastMessage: '', timestamp: '', ...r } as never);
      return chats.loadPersistedChats().map((c) => ({ id: c.id, isGroup: c.isGroup, unread: c.unreadCount, sortKey: c.sortKey }));
    };
    const one = (id: string, over: Partial<Row> = {}): Row => ({ id, name: `Name ${id}`, roomId: `room-${id}`, isGroup: false, unreadCount: 0, sortKey: clock - 20 * M, ...over });
    at(500 * S);
    const lists: Array<[string, Row[]]> = [
      ['empty', []],
      ['one fresh 1:1', [one('p1', { unreadCount: 2, sortKey: clock - 9 * M }), one('p2')]],
      ['one old unread', [one('p1', { unreadCount: 2, sortKey: clock - 10 * M - 1 }), one('p2')]],
      ['edge of fresh', [one('p1', { unreadCount: 1, sortKey: clock - 10 * M })]],
      ['two fresh', [one('p1', { unreadCount: 1, sortKey: clock - M }), one('p2', { unreadCount: 3, sortKey: clock - 2 * M })]],
      ['fresh groups', [one('g1', { isGroup: true, unreadCount: 1, sortKey: clock - M }), one('g2', { isGroup: true, unreadCount: 1, sortKey: clock - M })]],
      ['one fresh group', [one('g1', { isGroup: true, unreadCount: 1, sortKey: clock - M, avatarUrl: 'a.png' })]],
      ['group and person', [one('g1', { isGroup: true, unreadCount: 1, sortKey: clock - M }), one('p1', { unreadCount: 1, sortKey: clock - M })]],
      ['future sort key', [one('p1', { unreadCount: 1, sortKey: clock + M })]],
    ];
    const TARGETS: unknown[] = [
      { screen: 'messages' }, { screen: 'chat', chatId: 'p1' }, { screen: 'chat', chatId: 'zz' }, { screen: 'chat', chatId: 'g1' },
      { screen: 'contacts' }, { screen: 'calendar', date: '2026-11-14' }, { screen: 'family' }, { screen: 'spaces' }, { screen: 'kreis', kids: true }, { screen: 'notifications' },
      { screen: 'nest', nestId: 'n1' },
    ];
    for (const [label, list] of lists) {
      const shown = rows(list);
      await record('chats', label, () => shown);
      for (const t of TARGETS) {
        await record('start:chat', t, () => start.resolveTargetChat(t as never));
        await record('start:screen', t, () => start.screenForTarget(t as never));
        tap.deliverNotificationTarget(t as never);
        await record('start:state', t, () => start.notificationStartState());
      }
      await record('start:fallback', label, () => start.messageFallbackScreen());
    }
    await record('start:state', '(nothing buffered)', () => {
      off = tap.onNotificationTarget(() => undefined);
      off?.();
      return start.notificationStartState();
    });
    return { about: 'where a tapped notification leads, page side (4454ay, card 0 part `delivery`)', steps };
  } finally {
    Date.now = realNow;
    g.addEventListener = before.add; g.removeEventListener = before.remove; g.dispatchEvent = before.dispatch;
    g.location = before.location; g.history = before.history;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const steps = doc.steps as Array<{ do: string; events: Array<{ event: string; detail: { outcome?: string } }> }>;
  if (!steps.some((s) => s.events.some((e) => e.detail?.outcome === 'claimed'))) bad.push('notification-tap: no tap was ever redeemed');
  if (!steps.some((s) => s.do === 'start:state')) bad.push('notification-tap: no start was ever chosen');
  return bad;
}
