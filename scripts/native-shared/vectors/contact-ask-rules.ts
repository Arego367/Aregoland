/**
 * The ask-before-resend's rules (5987g, card 0 §0.134.8, card 0.69): what
 * `contact-delivery.ts` and `delivery-ask.ts` still decided themselves.
 * `askNames` — the ask's numbers; `askCandidate` — a source's entry with a
 * kind or none, a text id, an empty one, another value; `askEnough` —
 * candidate lists below, at and above one ask, with entries that are not
 * asked (no row, a row that never asks, recent, twice); `askRoute` — pair
 * rooms and other rooms, an open ask, a peer that understands the ask or
 * not, one that can be awaited and what came of it; `askPeer` — rooms seen
 * from me and from no one; `askPidMatch` — open and answered ids;
 * `askNotSent` — the outcomes; `askClear` — answers with messages, packets,
 * both and neither.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('contact-ask-rules-5987g');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/contact-ask-rules');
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

  add('names', 'askNames', {}, () => W.askNames());

  // ── askCandidate ──
  const cands: Array<[string, unknown]> = [
    ['message', { kind: 'message', id: 'm1' }], ['no kind', { id: 'm1' }], ['null kind', { kind: null, id: 'm1' }],
    ['empty kind', { kind: '', id: 'm1' }], ['unknown kind', { kind: 'whatever', id: 'm1' }], ['number kind', { kind: 7, id: 'm1' }],
    ['empty id', { kind: 'message', id: '' }], ['number id', { kind: 'message', id: 7 }], ['no id', { kind: 'message' }],
    ['null', null], ['undefined', undefined], ['number', 5], ['text', 'message'],
  ];
  for (const [n, c] of cands) add(`candidate: ${n}`, 'askCandidate', { c: c ?? null }, () => W.askCandidate(c));

  // ── askEnough ──
  const fill = (n: number, kind: string | null, recent = false, prefix = 'm') =>
    Array.from({ length: n }, (_, i) => ({ kind, id: `${prefix}${i}`, recent }));
  const lists: Array<[string, Array<{ kind: string | null; id: string; recent: boolean }>]> = [
    ['none', []],
    ['199 messages', fill(199, 'message')],
    ['200 messages', fill(200, 'message')],
    ['201 messages', fill(201, 'message')],
    ['200 files', fill(200, 'file')],
    ['200 never-asking', fill(200, 'group-area')],
    ['200 no row', fill(200, null)],
    ['200 recent', fill(200, 'message', true)],
    ['200 + 1 recent', [...fill(199, 'message'), ...fill(2, 'message', true, 'r')]],
    ['300 twice', [...fill(150, 'message'), ...fill(150, 'message')]],
    ['400 twice', [...fill(200, 'message'), ...fill(200, 'message')]],
    ['mixed 250', [...fill(100, 'message'), ...fill(100, 'group-area', false, 'g'), ...fill(50, 'file', false, 'f')]],
    ['mixed 300', [...fill(150, 'message'), ...fill(50, 'group-area', false, 'g'), ...fill(100, 'file', false, 'f')]],
  ];
  for (const [n, l] of lists) add(`enough: ${n}`, 'askEnough', { candidates: n }, () => W.askEnough(l));

  // ── askRoute ──
  for (const room of ['AC-ME:AC-YOU', 'group-1', '', ':']) {
    for (const open of [false, true]) {
      for (const supports of [false, true]) {
        for (const canAwait of [false, true]) {
          for (const awaited of [undefined, false, true]) {
            add(`route: ${JSON.stringify(room)} · open ${open} · supports ${supports} · await ${canAwait} · ${awaited}`, 'askRoute',
              { room, open, supports, canAwait, awaited: awaited ?? null }, () => W.askRoute(room, open, supports, canAwait, awaited));
          }
        }
      }
    }
  }

  // ── askPeer ──
  for (const room of ['AC-ME:AC-YOU', 'AC-YOU:AC-ME', 'AC-ME:AC-ME', 'group-1', '', ':', 'AC-ME:', ':AC-YOU', 'a:b:c']) {
    for (const me of ['AC-ME', undefined, '']) add(`peer: ${JSON.stringify(room)} · ${JSON.stringify(me)}`, 'askPeer', { room, me: me ?? null }, () => W.askPeer(room, me));
  }

  // ── askPidMatch ──
  for (const open of [undefined, '', 'ask-1']) {
    for (const pid of ['ask-1', 'ask-2', '', null, 7, undefined] as unknown[]) {
      add(`pid: ${JSON.stringify(open)} · ${JSON.stringify(pid)}`, 'askPidMatch', { open: open ?? null, pid: pid ?? null }, () => W.askPidMatch(open, pid));
    }
  }

  // ── askNotSent ──
  const outcomes: Array<{ answered: boolean; why?: string }> = [
    { answered: false, why: 'not-sent' }, { answered: false, why: 'timeout' }, { answered: true }, { answered: true, why: 'not-sent' }, { answered: false },
  ];
  for (const o of outcomes) add(`not sent: ${JSON.stringify(o)}`, 'askNotSent', o, () => W.askNotSent(o));

  // ── askClear ──
  for (const [n, m, p] of [['neither', [], []], ['messages', ['m1', 'm2'], []], ['packets', [], ['p1']], ['both', ['m1'], ['p1', 'p2', 'p3']]] as Array<[string, string[], string[]]>) {
    add(`clear: ${n}`, 'askClear', { messageIds: m, packetIds: p }, () => W.askClear(m, p));
  }

  return {
    note: 'Ask-before-resend rules (5987g): every case is one function of contact-ask-rules.ts with its arguments (args, JSON text; askEnough names its list) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('names') !== '{"timeoutMs":5000,"maxItems":200,"repeatMs":60000,"batchMax":50}') bad.push('contact-ask-rules: the ask numbers moved');
  if (ret('route: "group-1" · open false · supports true · await false · undefined') !== '"none"') bad.push('contact-ask-rules: a group room is asked');
  if (ret('pid: "ask-1" · "ask-2"') !== 'false') bad.push('contact-ask-rules: a foreign answer settles the ask');
  return bad;
}
