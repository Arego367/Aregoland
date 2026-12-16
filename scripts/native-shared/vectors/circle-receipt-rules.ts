/**
 * The circle receipt rules (5987e, card 0 §0.134.8, card 11 11.66): what
 * `circle-receipt-queues.ts`, `circle-receipts.ts` and `circle-pot.ts` still
 * decided themselves. `dropEndedLine` — the give-up of one line („Nicht mehr
 * senden"): ended and not ended entries, a deadline that is no number, the
 * caller's pick by group, Sendung or entry, the `circle:` records once each
 * (and not the records of other queues); `flushWaits`, `flushEntry`,
 * `flushAfter`, `flushEnds` — the resend loop: whether the line waits for
 * receipts per row, whether an entry goes and with which receipt id, what the
 * line's answer means, the row's cap; `orderOfMark` — the pot's gate lookup;
 * `legacyMerge` — an old device-local list moved into the pot.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('circle-receipt-rules-5987e');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/circle-receipt-rules');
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

  const NOW = 1_800_000_000_000;
  const PAST = NOW - 1;
  const LATER = NOW + 60_000;

  // ── dropEndedLine ──
  const r = (o: Record<string, unknown>) => o;
  const lines: Array<{ name: string; queue: 'pinboard' | 'cost' | 'moment' | 'timeline' | 'meal' | 'attachment'; items: Array<Record<string, unknown>> }> = [
    {
      name: 'pinboard', queue: 'pinboard', items: [
        r({ id: 'p1', groupId: 'g1', _receipt: { ackId: 'a1', triesUntil: PAST } }),
        r({ id: 'p2', groupId: 'g1', _receipt: { ackId: 'a2', triesUntil: LATER } }),
        r({ id: 'p3', groupId: 'g2', _receipt: { triesUntil: NOW } }),
        r({ id: 'p1', groupId: 'g1', _receipt: { ackId: 'a4', triesUntil: PAST } }),
        r({ id: 'p5', groupId: 'g1' }),
        r({ id: 'p6', groupId: 'g1', _receipt: { triesUntil: String(PAST) } }),
        r({ id: 'p7', groupId: '', _receipt: { triesUntil: PAST } }),
        r({ id: 'p8', groupId: 'g1', _receipt: [PAST] }),
      ],
    },
    {
      name: 'cost', queue: 'cost', items: [
        r({ item: { id: 'c1', groupId: 'g1' }, _receipt: { triesUntil: PAST } }),
        r({ item: { groupId: 'g1' }, _receipt: { triesUntil: PAST } }),
        r({ item: null, _receipt: { triesUntil: PAST } }),
      ],
    },
    {
      name: 'moment', queue: 'moment', items: [
        r({ kind: 'post', momentId: 'm1', moment: { groupId: 'g1' }, _receipt: { triesUntil: PAST } }),
        r({ kind: 'react', momentId: 'm1', _receipt: { triesUntil: PAST } }),
        r({ kind: 'comment', momentId: 'm2', msg: { comment: { id: 'k1' } }, _receipt: { triesUntil: PAST } }),
        r({ kind: 'revoke', momentId: 'm3', groupId: 'g2', _receipt: { triesUntil: PAST } }),
        r({ kind: 'react', momentId: 'm9', _receipt: { triesUntil: LATER } }),
      ],
    },
    {
      name: 'timeline', queue: 'timeline', items: [
        r({ key: 't1', evt: { groupId: 'g1', action: 'group_announce' }, _receipt: { triesUntil: PAST } }),
        r({ key: 't2', evt: { groupId: 'g2', action: 'member_added' }, _receipt: { triesUntil: PAST } }),
      ],
    },
    { name: 'meal', queue: 'meal', items: [r({ id: 'ms1', _receipt: { triesUntil: PAST } }), r({ id: 'ms2', _receipt: { triesUntil: LATER } })] },
    {
      name: 'attachment', queue: 'attachment', items: [
        r({ attachmentId: 'f1', groupId: 'g1', _receipt: { triesUntil: PAST } }),
        r({ attachmentId: 'f2', scope: 'task', groupId: 'g1', _receipt: { triesUntil: PAST } }),
      ],
    },
    { name: 'empty', queue: 'pinboard', items: [] },
  ];
  const momentGroups: Record<string, string> = { m1: 'g1', m2: 'g2' };
  const rules = { momentGroup: (id: unknown) => momentGroups[id as string] ?? null };
  type Pick = (g: string | null, k: string, item: Record<string, unknown>) => boolean;
  const picks: Array<[string, Pick]> = [
    ['all', () => true],
    ['none', () => false],
    ['group g1', (g) => g === 'g1'],
    ['no group', (g) => g === null],
    ['circle keys', (_g, k) => k.startsWith('circle:')],
    ['by entry', (_g, _k, item) => typeof item.id === 'string' && item.id.endsWith('1')],
  ];
  for (const line of lines) {
    for (const [pn, pick] of picks) {
      for (const now of [NOW, PAST - 1]) {
        const seen: string[] = [];
        add(`drop: ${line.name} · ${pn} · ${now === NOW ? 'now' : 'before'}`, 'dropEndedLine', { queue: line.queue, items: line.items, now, pick: pn }, () => {
          const d = W.dropEndedLine(line.queue, line.items, now, (g, k, item) => {
            const yes = pick(g, k, item);
            seen.push(`${g}|${k}|${yes}`);
            return yes;
          }, rules);
          return { ...d, asked: [...new Set(seen)].sort() };
        });
      }
    }
  }

  // ── flushWaits ──
  const KINDS = ['group-area', 'group-moment', 'group-timeline', 'meal-suggestion', 'group-area-switch', 'message-edit', 'message-delete', 'chat-clear',
    'history-restore-ask', 'history-restore-grant', 'calendar-resync', 'booking', 'absence', 'room-task', 'room-task-revoke', 'shopping-list', 'pocket-money',
    'family-round', 'nest-invite', 'nest-invite-answer'] as const;
  for (const kind of KINDS) {
    for (const ack of [true, false]) add(`waits: ${kind} · ${ack}`, 'flushWaits', { kind, acknowledges: ack }, () => W.flushWaits(kind, ack));
  }

  // ── flushEntry ──
  const entries: Array<[string, unknown]> = [
    ['no marks', { id: 'e' }],
    ['ack id', { id: 'e', _receipt: { ackId: 'a1' } }],
    ['ack id, future deadline', { id: 'e', _receipt: { ackId: 'a1', triesUntil: LATER, attempts: 2, sending: 'circle:poll:e' } }],
    ['ack id, deadline now', { id: 'e', _receipt: { ackId: 'a1', triesUntil: NOW } }],
    ['ack id, past deadline', { id: 'e', _receipt: { ackId: 'a1', triesUntil: PAST } }],
    ['deadline text', { id: 'e', _receipt: { ackId: 'a1', triesUntil: String(PAST) } }],
    ['deadline null', { id: 'e', _receipt: { ackId: 'a1', triesUntil: null } }],
    ['empty ack id', { id: 'e', _receipt: { ackId: '' } }],
    ['ack id number', { id: 'e', _receipt: { ackId: 7 } }],
    ['ack id zero', { id: 'e', _receipt: { ackId: 0 } }],
    ['marks a list', { id: 'e', _receipt: ['a1'] }],
    ['marks null', { id: 'e', _receipt: null }],
    ['marks text', { id: 'e', _receipt: 'a1' }],
    ['nested', { id: 'e', msg: { a: [1, { b: 2 }] }, _receipt: { ackId: 'a1' }, z: 1 }],
  ];
  for (const [n, item] of entries) {
    for (const waits of [true, false]) {
      for (const now of [NOW, PAST - 1]) {
        add(`entry: ${n} · ${waits ? 'waits' : 'own send'} · ${now === NOW ? 'now' : 'before'}`, 'flushEntry', { waits, item, now }, () => W.flushEntry(waits, item, now));
      }
    }
  }

  // ── flushAfter ──
  for (const sent of [true, false, 'skip', 'not-due'] as const) {
    for (const ob of [null, 'a1']) add(`after: ${sent} · ${ob}`, 'flushAfter', { sent, ob }, () => W.flushAfter(sent, ob));
  }

  // ── flushEnds ──
  for (const kind of KINDS) {
    for (const n of [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 20, 50]) add(`ends: ${kind} · ${n}`, 'flushEnds', { kind, attempts: n }, () => W.flushEnds(kind, n));
  }
  for (const n of ['11', '3', 'x', null] as unknown[]) add(`ends: group-area · ${JSON.stringify(n)}`, 'flushEnds', { kind: 'group-area', attempts: n }, () => W.flushEnds('group-area', n as number));

  // ── orderOfMark ──
  const orders = [{ receipt: 'c-1', target: 't' }, { receipt: 'c-2' }, { target: 't' }, { receipt: 'c-2', target: 'u' }, { receipt: 7 }];
  for (const mark of ['c-1', 'c-2', 'c-3', '7', '']) add(`order: ${mark}`, 'orderOfMark', { mark, orders }, () => W.orderOfMark(mark, orders));
  add('order: none', 'orderOfMark', { mark: 'c-1', orders: [] }, () => W.orderOfMark('c-1', []));

  // ── legacyMerge ──
  const nows: Array<[string, unknown[]]> = [['empty', []], ['two', [{ id: 'n1', _receipt: { order: 'c-1' } }, { id: 'n2' }]]];
  const olds: Array<[string, unknown[]]> = [
    ['empty', []],
    ['objects', [{ id: 'o1', _receipt: { ackId: 'a', attempts: 2, triesUntil: LATER } }, { id: 'o2' }]],
    ['junk', [null, 0, 'x', [1], true, { id: 'o3' }, [], {}]],
    ['only junk', [null, 1, 'x', []]],
  ];
  for (const [nn, now] of nows) {
    for (const [on, old] of olds) add(`legacy: ${nn} + ${on}`, 'legacyMerge', { now, old }, () => W.legacyMerge(now, old));
  }

  return {
    note: 'Circle receipt rules (5987e): every case is one function of circle-receipt-rules.ts with its arguments (args, JSON text; the give-up names its pick, and its answer lists what the pick was asked) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (!ret('drop: pinboard · all · before')?.startsWith('{"items":null')) bad.push('circle-receipt-rules: the give-up drops an entry whose trying has not ended');
  if (ret('after: false · a1') !== '"stop"') bad.push('circle-receipt-rules: a refused entry does not stop the resend run');
  if (ret('entry: ack id, past deadline · waits · now') !== 'null') bad.push('circle-receipt-rules: an ended entry goes out again');
  return bad;
}
