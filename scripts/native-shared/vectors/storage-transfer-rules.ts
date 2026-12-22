/**
 * The storage and transfer rest (5988e, card 0 §0.134.8): what
 * `incoming-transfers.ts`, `storage-limit.ts` and `transfer-gate.ts` still
 * decided themselves.
 * `incomingHead` — a head against lists of none, one and several bubbles:
 * the same file under another line of the same chat (first, later, twice),
 * the same line, another chat, another message, empty ids, look-alike ids
 * (case, spaces, Unicode), with and without a bubble on its own line;
 * `keyStoreFull` — every refusal the local store names, none, odd texts;
 * `storageToast` — both toasts, the notice with the cloud on, off and unsaid;
 * `transferKinds` — the kinds and their order.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text) and
 * its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('storage-transfer-rules-5988e');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

type E = { lineKey: string; chatRoomId: string; msgId: string };

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/storage-transfer-rules');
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

  add('kinds', 'transferKinds', {}, () => W.transferKinds());

  for (const f of ['full', 'blocked', 'other', '', 'FULL', ' full', null, undefined]) {
    add(`full: ${f === undefined ? "undefined" : J(f)}`, 'keyStoreFull', { failure: f ?? null }, () => W.keyStoreFull(f as string | null | undefined));
  }

  add('toast: warn', 'storageToast', { which: 'warn' }, () => W.storageToast('warn'));
  add('toast: warn, cloud off', 'storageToast', { which: 'warn', cloudOff: true }, () => W.storageToast('warn', true));
  for (const off of [true, false, undefined]) {
    add(`toast: notice, cloud off ${J(off)}`, 'storageToast', { which: 'notice', cloudOff: off ?? null }, () => W.storageToast('notice', off));
  }

  const e = (lineKey: string, chatRoomId: string, msgId: string): E => ({ lineKey, chatRoomId, msgId });
  const heads: Array<[string, E]> = [
    ['plain', e('room|m1', 'chat-a', 'm1')],
    ['empty ids', e('', '', '')],
    ['unicode', e('räum|ü1', 'chät', 'ü1')],
  ];
  const lists: Array<[string, (h: E) => E[]]> = [
    ['none', () => []],
    ['own line only', (h) => [e(h.lineKey, h.chatRoomId, h.msgId)]],
    ['same file other line', (h) => [e(h.lineKey + '#2', h.chatRoomId, h.msgId)]],
    ['same file other line, later', (h) => [e('x|1', 'chat-b', 'z'), e('y|2', h.chatRoomId, 'other'), e(h.lineKey + '#2', h.chatRoomId, h.msgId)]],
    ['same file on two other lines', (h) => [e(h.lineKey + '#2', h.chatRoomId, h.msgId), e(h.lineKey + '#3', h.chatRoomId, h.msgId)]],
    ['own line then same file', (h) => [e(h.lineKey, h.chatRoomId, h.msgId), e(h.lineKey + '#2', h.chatRoomId, h.msgId)]],
    ['same message other chat', (h) => [e(h.lineKey + '#2', h.chatRoomId + 'x', h.msgId)]],
    ['same chat other message', (h) => [e(h.lineKey + '#2', h.chatRoomId, h.msgId + 'x')]],
    ['own line other file', (h) => [e(h.lineKey, 'chat-z', 'zz')]],
    ['case look-alike', (h) => [e(h.lineKey + '#2', h.chatRoomId.toUpperCase(), h.msgId.toUpperCase())]],
    ['space look-alike', (h) => [e(h.lineKey + '#2', ` ${h.chatRoomId}`, `${h.msgId} `)]],
    ['decomposed look-alike', (h) => [e(h.lineKey + '#2', h.chatRoomId.normalize('NFD'), h.msgId.normalize('NFD'))]],
  ];
  for (const [hn, h] of heads) {
    for (const [ln, list] of lists) {
      for (const had of [false, true]) {
        const others = list(h);
        add(`head: ${hn}, ${ln}, had ${had}`, 'incomingHead', { head: h, had, others }, () => W.incomingHead(h, had, others));
      }
    }
  }

  return {
    note: 'Storage and transfer rest (5988e): every case is one function of storage-transfer-rules.ts with its arguments (args, JSON text) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('full: "blocked"') !== 'false') bad.push('storage-transfer-rules: a closed store counts as full');
  if (ret('head: plain, same file other line, had false') !== '{"same":0,"keep":"same"}') bad.push('storage-transfer-rules: a second device\'s head opens a second bubble');
  if (ret('head: plain, same message other chat, had false') !== '{"same":null,"keep":"new"}') bad.push('storage-transfer-rules: a head merges across chats');
  return bad;
}
