/**
 * Restore answer vectors (N2, 3835ap, card 10): what the restore button says
 * after a run, written by the web app's own `cloudRestoreAnswer`
 * (`cloud-restore-answer.ts`) for runs of every shape — nothing ran, all
 * broke, complete, an older stand, nothing of an area, packages and elements,
 * the account package, names the app does not know, each cause, a cause it
 * does not know, leftovers in `failed`, an area that got both answers.
 *
 * Since 3835ap the rule is the core's (`core/src/cards/cloud/restore_answer.rs`);
 * the committed file is the web app's behaviour from before
 * (`core/tests/vectors_cloud_restore_answer.rs`).
 */
import { installEnv } from './env';

type Short = { category: string; got: string; causes: string[] };
interface Run {
  ran: boolean;
  restored: string[];
  failed: { category: string; error: string }[];
  shortfall: Short[];
  binary: { restored: number; skipped: number };
}

const base = (p: Partial<Run>): Run => ({ ran: true, restored: [], failed: [], shortfall: [], binary: { restored: 0, skipped: 0 }, ...p });
const fail = (category: string) => ({ category, error: `Aregoland/${category}.QUE.bkv1: kaputt` });

const RUNS: Array<[string, Run]> = [
  ['did not run', base({ ran: false })],
  ['did not run but restored', base({ ran: false, restored: ['people'] })],
  ['empty run', base({})],
  ['complete', base({ restored: ['people', 'calendar'], binary: { restored: 3, skipped: 1 } })],
  ['only elements came back', base({ binary: { restored: 2, skipped: 0 } })],
  ['all broke', base({ failed: [fail('people'), fail('calendar')] })],
  ['all broke, not usable', base({ failed: [fail('people')], shortfall: [{ category: 'people', got: 'nothing', causes: ['not_usable'] }] })],
  ['all broke, storage full', base({ failed: [fail('people')], shortfall: [{ category: 'people', got: 'nothing', causes: ['storage_full'] }] })],
  ['older stand', base({ restored: ['people'], shortfall: [{ category: 'calendar', got: 'earlier', causes: ['older_than_before'] }] })],
  ['element of an area', base({ restored: ['people'], shortfall: [{ category: 'chatMedia/item-1', got: 'nothing', causes: ['unsealed'] }] })],
  ['account package', base({ restored: ['people'], shortfall: [{ category: 'account', got: 'nothing', causes: ['not_usable'] }] })],
  ['unknown names', base({ restored: ['people'], shortfall: [{ category: 'evil.name', got: 'nothing', causes: ['unknown_category'] }, { category: '/x', got: 'earlier', causes: [] }, { category: 'constructor', got: 'nothing', causes: [] }, { category: '__proto__/y', got: 'nothing', causes: [] }] })],
  ['every cause', base({ restored: ['people'], shortfall: [{ category: 'diary', got: 'nothing', causes: ['older_than_before', 'not_usable', 'storage_full', 'unsealed', 'unknown_category'] }] })],
  ['a cause the app does not know', base({ restored: ['people'], shortfall: [{ category: 'diary', got: 'nothing', causes: ['made_up'] }] })],
  ['nothing sticks over earlier', base({ restored: ['x'], shortfall: [{ category: 'people', got: 'earlier', causes: [] }, { category: 'chats', got: 'nothing', causes: [] }, { category: 'chatMedia/a', got: 'earlier', causes: [] }] })],
  ['earlier after nothing', base({ restored: ['x'], shortfall: [{ category: 'chats', got: 'nothing', causes: [] }, { category: 'people', got: 'earlier', causes: [] }] })],
  ['leftover failed', base({ restored: ['people'], failed: [fail('calendar'), fail('people'), fail('diary/item'), fail('nope')], shortfall: [{ category: 'people', got: 'earlier', causes: [] }] })],
  ['failed under a shortfall name', base({ restored: ['people'], failed: [fail('kreis')], shortfall: [{ category: 'kreis', got: 'nothing', causes: ['not_usable'] }] })],
  ['failed element under a package shortfall', base({ restored: ['people'], failed: [fail('kreis/a')], shortfall: [{ category: 'kreis', got: 'earlier', causes: [] }] })],
  ['every tile', base({ restored: ['a'], shortfall: ['profile', 'people', 'tasks', 'kreis', 'diary', 'spaceChats', 'world', 'pocketMoney', 'cloudFiles', 'passwords', 'zzz'].reverse().map((category) => ({ category, got: 'nothing', causes: [] })) })],
  ['an odd got', base({ restored: ['a'], shortfall: [{ category: 'world', got: 'some', causes: [] }] })],
  ['nothing came back, failed, specific cause elsewhere', base({ failed: [fail('people')], shortfall: [{ category: 'diary', got: 'nothing', causes: ['unsealed'] }] })],
];

export async function build() {
  const env = installEnv('cloud-restore-answer-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { cloudRestoreAnswer } = await import('../../../src/app/lib/cloud-restore-answer');
    const answers = RUNS.map(([name, run]) => ({ name, run: JSON.stringify(run), ret: JSON.stringify(cloudRestoreAnswer(run as never)) }));
    return { about: 'what the restore button says after a run (3835ap, card 10)', answers };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.answers.some((a) => a.ret.includes('"partial"'))) bad.push('cloud-restore-answer: no partial answer');
  return bad;
}
