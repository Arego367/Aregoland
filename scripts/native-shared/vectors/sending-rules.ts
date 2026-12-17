/**
 * The sending rules beside the ledger and the verdict (5987h, card 0
 * §0.134.8): what `sending-ledger.ts`, `sending-read.ts`, `sending-resend.ts`
 * and `sending-sweep.ts` still decided themselves. `sendingId` — every kind
 * with plain, empty, colon and umlaut ids, both task objects and another;
 * `chatSendingIds` — none, some; `sweepPick` — shown by id, by prefix, not
 * shown, done and not, chat and other; `sweepReached` — every parked person
 * acknowledged, a receipt that does not match, a missing one, another device
 * of the same person, no one parked; `ordersNaming` — payloads that name an
 * event, a task, a list, none, another type, no payload; `recordDevices` —
 * no record, maps missing, index-like keys, with and without reached;
 * `reparkShape` — text, media, file, mine or not; `kreisWhatKey` — every
 * queue with and without its title or day, an unknown queue;
 * `kreisNamesKey` — none to five names; `kreisLineNames` — unknown names,
 * repeats, a fallback that is a name.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('sending-rules-5987h');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/sending-rules');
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

  // ── sendingId ──
  const ids = ['m1', '', 'a:b', 'Grüße-ß', '12'];
  for (const kind of ['chat', 'invite', 'answer', 'inviteFirst', 'taskStatus', 'listItemPrefix'] as const) {
    for (const a of ids) add(`id: ${kind} · ${JSON.stringify(a)}`, 'sendingId', { kind, a }, () => W.sendingId(kind, a));
  }
  const objects: Record<string, string[]> = {
    withdraw: ['event', 'task', 'task-list'],
    taskInvite: ['task', 'task-list', 'other'],
    taskInviteFirst: ['task', 'task-list', ''],
    listItemStatus: ['L1', '', 'L:ü'],
    circle: ['moment', 'pinboard', 'bring', 'food', 'poll', 'timetable', 'cost', 'budget'],
  };
  for (const [kind, as] of Object.entries(objects)) {
    for (const a of as) for (const b of ids) {
      add(`id: ${kind} · ${JSON.stringify(a)} · ${JSON.stringify(b)}`, 'sendingId', { kind, a, b }, () => W.sendingId(kind as W.SendingIdKind, a, b));
    }
  }

  // ── chatSendingIds ──
  for (const list of [[], ['m1'], ['m1', 'm2', '', 'Grüße', 'm1']]) add(`chat ids: ${JSON.stringify(list)}`, 'chatSendingIds', { ids: list }, () => W.chatSendingIds(list));

  // ── sweepPick ──
  const recs = [
    { id: 'chat:m1' }, { id: 'chat:m2', done: true }, { id: 'chat:m3' }, { id: 'invite:e1' }, { id: 'list-item-status:L1:t1' },
    { id: 'list-item-status:L2:t1' }, { id: 'circle:moment:x' }, { id: 'chat:' }, { id: 'chatm4' }, { id: 'withdraw:task:t9', done: true },
  ];
  const picks: Array<[string, string[], string[]]> = [
    ['nothing shown', [], []],
    ['ids', ['chat:m1', 'chat:m2', 'invite:e1', 'gone:1'], []],
    ['prefixes', [], ['list-item-status:L1:', 'chat:']],
    ['both', ['chat:m3', 'circle:moment:x'], ['list-item-status:L2:']],
    ['empty prefix', [], ['']],
    ['all ids', recs.map((r) => r.id), []],
  ];
  for (const [n, shown, prefixes] of picks) {
    add(`sweep pick: ${n}`, 'sweepPick', { records: recs, shown, prefixes }, () => W.sweepPick(recs, shown, prefixes));
  }
  add('sweep pick: no records', 'sweepPick', { records: [], shown: ['chat:m1'], prefixes: ['chat:'] }, () => W.sweepPick([], ['chat:m1'], ['chat:']));

  // ── sweepReached ──
  const at = '2026-12-17T00:00:00.000Z';
  const r = (id: string, parked: Record<string, string>, reached: Record<string, string>, ended?: Record<string, string>) =>
    ({ id, parked, reached, ...(ended ? { ended } : {}), updatedAt: at });
  const reachedSets: Array<[string, ReturnType<typeof r>[], string[][]]> = [
    ['all reached', [r('chat:a', { D1: 'a', D2: 'a' }, { D1: 'a', D2: 'a' })], []],
    ['one missing', [r('chat:b', { D1: 'b', D2: 'b' }, { D1: 'b' })], []],
    ['wrong receipt', [r('chat:c', { D1: 'c' }, { D1: 'x' })], []],
    ['sister reached', [r('chat:d', { D1: 'd', D2: 'd' }, { D1: 'd', D3: 'd' })], [['D2', 'D3'], ['D3', 'D2']]],
    ['sister unpaired', [r('chat:e', { D1: 'e', D2: 'e' }, { D1: 'e', D3: 'e' })], []],
    ['no one parked', [r('chat:f', {}, {})], []],
    ['ended', [r('chat:g', { D1: 'g' }, {}, { D1: 'g' })], []],
    ['index keys', [r('chat:h', { '7': 'h', D1: 'h' }, { D1: 'h', '7': 'h' })], []],
    ['mixed', [
      r('chat:a', { D1: 'a' }, { D1: 'a' }), r('chat:b', { D1: 'b' }, {}), r('chat:c', { D1: 'c', D2: 'c' }, { D2: 'c', D1: 'c' }),
    ], []],
    ['none', [], []],
  ];
  for (const [n, rs, same] of reachedSets) {
    add(`sweep reached: ${n}`, 'sweepReached', { records: rs, same, now: 1_800_000_000_000 }, () => W.sweepReached(rs, same, 1_800_000_000_000));
  }

  // ── ordersNaming ──
  const payloads: unknown[] = [
    { eventId: 'E1' }, { taskId: 'E1' }, { listId: 'E1' }, { eventId: 'E2', taskId: 'E1' }, { eventId: 'E2' }, null, undefined, 'E1',
    { eventId: 7 }, { listId: ['E1'] }, {}, { kind: 'x', taskId: '' }, [],
  ];
  for (const id of ['E1', 'E2', '', 'nope']) {
    add(`orders naming: ${JSON.stringify(id)}`, 'ordersNaming', { orders: payloads.map((p) => p ?? null), id }, () => W.ordersNaming(payloads, id));
  }
  add('orders naming: none', 'ordersNaming', { orders: [], id: 'E1' }, () => W.ordersNaming([], 'E1'));

  // ── recordDevices ──
  const devSets: Array<[string, Array<ReturnType<typeof r> | null | undefined>]> = [
    ['none', []],
    ['nulls', [null, undefined]],
    ['one', [r('chat:a', { D1: 'a', D2: 'a' }, { D3: 'a' }, { D2: 'a' })]],
    ['index keys', [r('chat:b', { D1: 'b', '12': 'b', '3': 'b' }, { '5': 'b', D9: 'b' }, { '0': 'b' })]],
    ['several', [r('x:1', { A: '1' }, { B: '1' }), null, r('x:2', { A: '2' }, {}, { C: '2' })]],
    ['maps missing', [{ id: 'chat:z', updatedAt: at } as unknown as ReturnType<typeof r>]],
  ];
  for (const [n, rs] of devSets) {
    for (const withReached of [true, false]) {
      add(`record devices: ${n} · ${withReached}`, 'recordDevices', { records: rs.map((x) => x ?? null), reached: withReached }, () => W.recordDevices(rs, withReached));
    }
  }

  // ── reparkShape ──
  for (const type of ['text', 'image', undefined]) {
    for (const mediaId of [undefined, '', 'med1']) {
      for (const fileData of [undefined, '', 'data:x,AAAA']) {
        for (const sender of ['me', 'them']) {
          const m = { type, mediaId, fileData, sender };
          add(`repark: ${JSON.stringify(m)}`, 'reparkShape', m, () => W.reparkShape(m));
        }
      }
    }
  }

  // ── kreisWhatKey ──
  const queues = ['moment', 'pinboard', 'attachment', 'bring', 'food', 'meal', 'poll', 'timetable', 'cost', 'budget', 'areas', 'timeline', 'other', ''];
  for (const q of queues) {
    for (const title of [null, '', 'Einkauf „Grün“']) {
      for (const day of [null, '', '17.12.']) {
        add(`what: ${q} · ${JSON.stringify(title)} · ${JSON.stringify(day)}`, 'kreisWhatKey', { queue: q, title, day }, () => W.kreisWhatKey(q, title, day));
      }
    }
  }

  // ── kreisNamesKey ──
  const people = ['Karin', 'Emma', 'Mia', 'Jörg', 'Lea'];
  for (let n = 0; n <= 5; n++) add(`names: ${n}`, 'kreisNamesKey', { names: people.slice(0, n) }, () => W.kreisNamesKey(people.slice(0, n)));
  add('names: one empty', 'kreisNamesKey', { names: [''] }, () => W.kreisNamesKey(['']));

  // ── kreisLineNames ──
  const lines: Array<[string, Array<string | null>, string]> = [
    ['none', [], 'Mitglied'],
    ['plain', ['Karin', 'Emma'], 'Mitglied'],
    ['unknown', [null, 'Karin', null], 'Mitglied'],
    ['repeats', ['Karin', 'Emma', 'Karin', 'Emma', 'Mia'], 'Mitglied'],
    ['fallback a name', ['Mitglied', null, 'Karin'], 'Mitglied'],
    ['empty', ['', null, ''], ''],
  ];
  for (const [n, names, fallback] of lines) add(`line names: ${n}`, 'kreisLineNames', { names, fallback }, () => W.kreisLineNames(names, fallback));

  return {
    note: 'Sending rules (5987h): every case is one function of sending-rules.ts with its arguments (args, JSON text) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('id: taskInvite · "task-list" · "m1"') !== '"list-invite:m1"') bad.push('sending-rules: a list invitation has another id');
  if (ret('sweep reached: mixed') !== '["chat:a","chat:c"]') bad.push('sending-rules: the start sweep folds other chat sendings');
  if (ret('names: 4') !== '{"key":"kreis.sendingNamesMore","vars":{"a":"Karin","b":"Emma","count":2}}') bad.push('sending-rules: the names of a circle line count otherwise');
  return bad;
}
