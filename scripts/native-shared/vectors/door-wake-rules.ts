/**
 * The door's and the wake-back's rules (5987f, card 0 §0.134.8): what
 * `delivery-pipeline.ts` and `delivery-wake.ts` still decided themselves.
 * `doorKind` — every row: does it not go through the door (`server-relay`),
 * does it fan out live without it; `doorSamePairs` — every row with the wire
 * able or not to wait for the spread and to unpark, over target lists with
 * anchors, sisters and strangers (card 4's answer stands in: same letter =
 * one account); `wakeWay` — a wake-up's room in clear, by token or not at all;
 * `wakeNonceStep` — a copy of a wake-up with its nonce handled, being
 * resolved, missing, fresh, and after waiting; `wakeBackPeer`,
 * `wakeRoomPeer` — pair rooms, group rooms, myself, empty.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('door-wake-rules-5987f');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const P = await import('../../../src/app/lib/delivery-pipeline');
  const W = await import('../../../src/app/lib/delivery-door-wake-rules');
  const cases: Array<{ name: string; fn: string; args: string; ret: string | null }> = [];
  const add = (name: string, fn: string, args: unknown, run: () => unknown) => {
    let ret: string | null;
    try {
      ret = J(run());
    } catch (e) {
      ret = `throws ${(e as Error).name}`;
    }
    cases.push({ name, fn, args: JSON.stringify(args) ?? 'undefined', ret });
  };

  const kinds = Object.keys(P.DELIVERY_RULES).sort() as Array<keyof typeof P.DELIVERY_RULES>;

  // ── doorKind ──
  for (const kind of kinds) add(`kind: ${kind}`, 'doorKind', { kind }, () => W.doorKind(kind));

  // ── doorSamePairs ──
  const account = (id: string) => id.replace(/[0-9]+$/, '');
  const same = () => (a: string, b: string) => account(a) === account(b);
  const lists: Array<[string, Array<{ deviceId: string; isAnchor: boolean }>]> = [
    ['none', []],
    ['anchor only', [{ deviceId: 'A1', isAnchor: true }]],
    ['anchor + sister', [{ deviceId: 'A1', isAnchor: true }, { deviceId: 'A2', isAnchor: false }]],
    ['anchor + stranger', [{ deviceId: 'A1', isAnchor: true }, { deviceId: 'B1', isAnchor: false }]],
    ['two people', [
      { deviceId: 'B2', isAnchor: false }, { deviceId: 'A1', isAnchor: true }, { deviceId: 'A2', isAnchor: false },
      { deviceId: 'B1', isAnchor: true }, { deviceId: 'A3', isAnchor: false }, { deviceId: 'C1', isAnchor: false },
    ]],
    ['two anchors one person', [{ deviceId: 'A1', isAnchor: true }, { deviceId: 'A2', isAnchor: true }, { deviceId: 'A3', isAnchor: false }]],
    ['no anchor', [{ deviceId: 'A1', isAnchor: false }, { deviceId: 'A2', isAnchor: false }]],
  ];
  const hasForms: Array<[string, { awaitSpread: boolean; unpark: boolean }]> = [
    ['both', { awaitSpread: true, unpark: true }], ['no wait', { awaitSpread: false, unpark: true }],
    ['no unpark', { awaitSpread: true, unpark: false }], ['neither', { awaitSpread: false, unpark: false }],
  ];
  for (const kind of kinds) {
    for (const [hn, has] of hasForms) {
      for (const [ln, targets] of lists) {
        if (hn !== 'both' && ln !== 'two people') continue;
        add(`pairs: ${kind} · ${hn} · ${ln}`, 'doorSamePairs', { kind, has, targets }, () => W.doorSamePairs(kind, has, targets, same));
      }
    }
  }

  // ── wakeWay ──
  const ways: Array<[string, { room?: unknown; rn?: unknown; rt?: unknown }]> = [
    ['nothing', {}], ['room', { room: 'a:b' }], ['empty room', { room: '' }], ['token', { rn: 'n', rt: 't' }],
    ['rn only', { rn: 'n' }], ['rt only', { rt: 't' }], ['room and token', { room: 'a:b', rn: 'n', rt: 't' }],
    ['empty room and token', { room: '', rn: 'n', rt: 't' }], ['empty rn', { rn: '', rt: 't' }], ['null room', { room: null, rn: 'n', rt: 't' }],
  ];
  for (const [n, r] of ways) add(`way: ${n}`, 'wakeWay', r, () => W.wakeWay(r));

  // ── wakeNonceStep ──
  for (const nonce of [undefined, '', 'n1']) {
    for (const seen of [false, true]) {
      for (const running of [false, true]) {
        add(`nonce: ${JSON.stringify(nonce)} · seen ${seen} · running ${running}`, 'wakeNonceStep', { nonce, seen, running }, () => W.wakeNonceStep(nonce, seen, running));
      }
    }
  }
  for (const waited of ['', 'a:b']) add(`nonce: waited ${JSON.stringify(waited)}`, 'wakeNonceStep', { nonce: 'n1', waited }, () => W.wakeNonceStep('n1', false, true, waited));

  // ── wakeBackPeer, wakeRoomPeer ──
  const ME = 'AC-ME';
  const rooms = ['AC-ME:AC-YOU', 'AC-YOU:AC-ME', 'AC-ME:AC-ME', 'AC-A:AC-B', 'group-1', 'fg-2', '', ':', 'AC-ME:', ':AC-YOU', 'a:b:c', 'AC-ME:AC-YOU:AC-ME'];
  for (const room of rooms) {
    for (const me of [ME, '']) {
      add(`back: ${JSON.stringify(room)} · ${JSON.stringify(me)}`, 'wakeBackPeer', { room, me }, () => W.wakeBackPeer(room, me));
      add(`room: ${JSON.stringify(room)} · ${JSON.stringify(me)}`, 'wakeRoomPeer', { room, me }, () => W.wakeRoomPeer(room, me));
    }
  }

  return {
    note: 'Door and wake-back rules (5987f): every case is one function of delivery-door-wake-rules.ts with its arguments (args, JSON text; card 4 stands in: ids with the same letters are one account) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('kind: group-call') !== '{"serverRelay":false,"directFanout":true}') bad.push('door-wake-rules: the group call ring does not fan out live');
  if (ret('back: "AC-ME:AC-ME" · "AC-ME"') !== 'null') bad.push('door-wake-rules: a wake-back goes to myself');
  if (ret('nonce: "n1" · seen true · running false') !== '"handled"') bad.push('door-wake-rules: a handled wake-up is resolved again');
  return bad;
}
