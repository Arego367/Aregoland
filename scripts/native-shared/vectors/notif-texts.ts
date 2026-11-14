/**
 * The notification texts pushed to the background receivers (2958, 4454bd,
 * card 0 part `delivery`): written by the web's own merge — what is laid over
 * the German defaults of `notif-text-table.ts`: only known keys, only
 * non-empty texts (JavaScript's trim) within the limit (JavaScript's length),
 * a text whose German carries `%1$s` only with it; anything else keeps its
 * German; nothing readable pushed → all German.
 *
 * Since 4454bd the merge is the core's and the page pushes its outcome; the
 * committed file is the web's behaviour from before
 * (`core/tests/vectors_notif_texts.rs`).
 */
import { installEnv } from './env';

export async function build() {
  const env = installEnv('notif-texts-vectors-4454');
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const table = await import('../../../src/app/lib/notif-text-table');
    const page = (await import('../../../src/app/lib/notif-texts')) as Record<string, unknown>;
    const merge = (page.mergeNotifTexts ?? (table as Record<string, unknown>).mergeNotifTexts) as (p: unknown) => Record<string, string>;
    const keys = Object.keys(table.NOTIF_TEXT_DEFAULTS);
    const plain = keys.find((k) => !table.NOTIF_TEXT_DEFAULTS[k as never].includes('%1$s'))!;
    const withArg = keys.find((k) => table.NOTIF_TEXT_DEFAULTS[k as never].includes('%1$s'))!;
    const cases: Array<[string, unknown]> = [
      ['nothing', null], ['undefined', undefined], ['a text', 'x'], ['a number', 7], ['an array', ['Neu']], ['empty', {}],
      ['a full English push', Object.fromEntries(keys.map((k) => [k, table.NOTIF_TEXT_DEFAULTS[k as never].replace('Neue', 'New') + ' (en)']))],
      ['taken and kept', { [plain]: 'Probe', [withArg]: 'Probe %1$s', unknown_key: 'x' }],
      ['placeholder lost', { [withArg]: 'ohne Platzhalter' }],
      ['placeholder where none belongs', { [plain]: 'mit %1$s' }],
      ['empty and blank', { [plain]: '', [withArg]: '   %1$s' }],
      ['only spaces', { [plain]: ' \t\n  ﻿' }],
      ['NEL is no space to JavaScript', { [plain]: '\u0085' }],
      ['exactly the limit', { [plain]: 'x'.repeat(300) }],
      ['one past the limit', { [plain]: 'x'.repeat(301) }],
      ['the limit in UTF-16', { [plain]: '😀'.repeat(150), [withArg]: '😀'.repeat(150) + '%1$s' }],
      ['not a text', { [plain]: 5, [withArg]: { t: '%1$s' } }],
    ];
    const steps = cases.map(([name, pushed]) => ({ name, pushed: pushed === undefined ? '(undefined)' : JSON.stringify(pushed), merged: merge(pushed) }));
    return {
      about: 'the notification texts pushed to the background receivers (4454bd, card 0 part `delivery`)',
      defaults: keys.map((k) => [k, table.NOTIF_TEXT_DEFAULTS[k as never]]),
      steps,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.steps.some((s) => Object.values(s.merged).includes('Probe'))) bad.push('notif-texts: no pushed text was ever taken');
  return bad;
}
