/**
 * The small group-key rules (5986h, card 0 §0.134.8): what
 * `mls/commit-broadcast.ts`, `mls/group-manager.ts` and `mls/mode.ts` still
 * decided themselves —
 *
 *   * how long a sent broadcast waits for the server (10 s) and how a frame on
 *     that line reads: the house room full, exactly this frame taken or
 *     refused, or no answer at all;
 *   * which device ids a remove commit names (each once, none empty);
 *   * which wire form each group operation takes;
 *   * what a processed commit (596c), a resync (596d) and an application
 *     message lead to;
 *   * whether a house's encryption switch is due (what it wants is not what
 *     it runs).
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text or `throws <name>`).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('mls-small-rules-5986h');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/mls/small-rules');
  const M = await import('../../../src/app/lib/mls/mode');
  const cases: Array<{ name: string; fn: string; args: string; ret: string | null }> = [];
  const add = (name: string, fn: string, args: unknown, run: () => unknown) => {
    let ret: string | null;
    try {
      ret = J(run());
    } catch (e) {
      ret = `throws ${(e as Error).name}`;
    }
    cases.push({ name, fn, args: JSON.stringify(args ?? null), ret });
  };

  add('answer deadline', 'mlsPublishAnswerMs', {}, () => W.mlsPublishAnswerMs());

  const ACK = 'a1b2c3';
  for (const [label, data] of [
    ['room full', { type: 'join_rejected', reason: 'full' }],
    ['room full with an ack of another frame', { type: 'join_rejected', reason: 'full', ack: 'other' }],
    ['join refused for another reason', { type: 'join_rejected', reason: 'auth' }],
    ['join refused, no reason', { type: 'join_rejected' }],
    ['taken', { type: 'relay_accepted', ack: ACK }],
    ['refused', { type: 'relay_refused', ack: ACK }],
    ['taken, another frame', { type: 'relay_accepted', ack: 'other' }],
    ['refused, another frame', { type: 'relay_refused', ack: 'other' }],
    ['taken, no ack', { type: 'relay_accepted' }],
    ['the ack in capitals', { type: 'relay_accepted', ack: ACK.toUpperCase() }],
    ['the ack as a number', { type: 'relay_accepted', ack: 123 }],
    ['the type in capitals', { type: 'RELAY_ACCEPTED', ack: ACK }],
    ['joined', { type: 'joined', roomId: 'space-mls:h1' }],
    ['a broadcast of the house with our ack', { algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'AAAA', epoch: 3, ack: ACK }],
    ['a broadcast with a long body', { algo: 'mls-rfc9420-v1', kind: 'application', msg: 'A'.repeat(4096), epoch: 9 }],
    ['an empty object', {}],
    ['null', null],
    ['a text', 'relay_accepted'],
    ['a number', 7],
    ['a list', [{ type: 'relay_accepted', ack: ACK }]],
    ['true', true],
    ['full as a list member', { type: ['join_rejected'], reason: 'full' }],
    ['reason in capitals', { type: 'join_rejected', reason: 'FULL' }],
  ] as Array<[string, unknown]>) {
    add(`answer: ${label}`, 'mlsPublishAnswer', { data, ack: ACK }, () => W.mlsPublishAnswer(data, ACK));
  }
  add('answer: an empty ack against a frame without one', 'mlsPublishAnswer', { data: { type: 'relay_accepted', ack: '' }, ack: '' }, () => W.mlsPublishAnswer({ type: 'relay_accepted', ack: '' }, ''));

  for (const [label, ids] of [
    ['none', []],
    ['one', ['dev-1']],
    ['twice the same', ['dev-1', 'dev-1']],
    ['order kept', ['dev-3', 'dev-1', 'dev-2', 'dev-1', 'dev-3']],
    ['an empty id', ['', 'dev-1', '']],
    ['only empty', ['', '']],
    ['case differs', ['dev-a', 'DEV-A']],
    ['a node leaf', ['node-haus-1', 'dev-1']],
    ['with a space', [' ', 'dev-1']],
  ] as Array<[string, string[]]>) {
    add(`remove ids: ${label}`, 'mlsRemoveIds', { ids }, () => W.mlsRemoveIds(ids));
  }

  const ats = ['found', 'joinOwn', 'joinWelcome', 'add', 'commit', 'groupInfo', 'application', 'other'] as const;
  const kinds = ['keyPackage', 'welcome', 'private', 'public', 'groupInfo', 'unknown', '', undefined] as const;
  for (const at of ats) {
    for (const kind of kinds) {
      add(`wire: ${at} reads ${kind === undefined ? 'nothing' : JSON.stringify(kind)}`, 'mlsWireWanted', { at, kind }, () => W.mlsWireWanted(at as never, kind));
    }
  }

  for (const kind of ['commit', 'application', 'proposal', 'other']) {
    for (const stillMember of [true, false, undefined]) {
      for (const after of [true, false]) {
        const res = { kind, stillMember, after };
        add(`commit: ${kind} still ${stillMember} after ${after}`, 'mlsCommitNext', res, () => W.mlsCommitNext(res));
      }
    }
    for (const after of [true, false]) {
      const res = { kind, after };
      add(`application: ${kind} after ${after}`, 'mlsApplicationNext', res, () => W.mlsApplicationNext(res));
    }
  }
  for (const kind of ['joined', 'selfRemoved', 'notAhead', 'other', '']) {
    add(`resync: ${kind || 'empty'}`, 'mlsResyncNext', { kind }, () => W.mlsResyncNext(kind));
  }

  const members = (n: number) => Array.from({ length: n }, (_, i) => ({ deviceId: `dev-${i}` }));
  for (const protocol of [undefined, 'sender-keys', 'mls'] as const) {
    for (const n of [0, 1, 2, 3, 4, 6]) {
      for (const threshold of [1, 3, 5]) {
        const space = { founderId: 'dev-0', members: members(n), encryptionProtocol: protocol };
        add(`switch: ${protocol ?? 'unlocked'} ${n} members threshold ${threshold}`, 'isEncryptionSwitchPending', { space, threshold },
          () => M.isEncryptionSwitchPending(space, threshold));
      }
    }
  }
  add('switch: no members list', 'isEncryptionSwitchPending', { space: { founderId: 'dev-0' }, threshold: 3 }, () => M.isEncryptionSwitchPending({ founderId: 'dev-0' } as never, 3));
  add('switch: no house', 'isEncryptionSwitchPending', { space: null, threshold: 3 }, () => M.isEncryptionSwitchPending(null as never, 3));

  return {
    note: 'Small group-key rules (5986h): every case is one function of mls/small-rules.ts or mls/mode.ts with its arguments (args, JSON text) and its answer (ret, JSON text or "throws <name>").',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('answer deadline') !== '10000') bad.push('mls-small-rules: the broadcast deadline moved');
  if (ret('answer: taken, another frame') !== '"none"') bad.push('mls-small-rules: another frame\'s answer counts');
  if (ret('commit: commit still false after true') !== '"selfRemoved"') bad.push('mls-small-rules: a removed device keeps its state');
  if (doc.cases.length < 150) bad.push(`mls-small-rules: only ${doc.cases.length} cases`);
  return bad;
}
