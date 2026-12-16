/**
 * The Welcome outbox's rules beside its stored text (5986d, card 0 §0.134.8):
 * what `mls/welcome-pending.ts` still decided itself —
 *
 *   * which pair room's Welcomes travel to the own devices and to whom, and
 *     the pot id `<target>|<key>` there and back;
 *   * what the mirror upserts (new or changed) and removes (gone);
 *   * when a sister's Welcome is taken in: its form, and the later epoch wins;
 *     whether the outbox holds a Welcome (of an epoch);
 *   * the Nest order that carries a Welcome: the receipt `mls:<house>:<epoch>`,
 *     whether it is held, the older epochs it replaces, its tombstone id.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('mls-welcome-travel-5986d');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/mls/welcome-travel');
  const cases: Array<{ name: string; fn: string; args: string; ret: string | null }> = [];
  const add = (name: string, fn: string, args: unknown, run: () => unknown) => {
    let ret: string | null;
    try {
      ret = J(run());
    } catch (e) {
      ret = `throws ${(e as Error).name}`;
    }
    cases.push({ name, fn, args: JSON.stringify(args), ret });
  };
  const ME = 'f0f0f0f0';
  const T = 'a1a1a1a1';

  // ── which rooms travel ─────────────────────────────────────────────────
  for (const [label, room, me] of [
    ['me first', `${ME}:${T}`, ME], ['me second', `${T}:${ME}`, ME], ['not mine', `${T}:b2b2`, ME],
    ['three parts', `${ME}:${T}:x`, ME], ['one part', ME, ME], ['to myself', `${ME}:${ME}`, ME],
    ['empty target', `${ME}:`, ME], ['empty me', `:${T}`, ''], ['empty room', '', ME], ['umlaut ids', `${ME}:Gerät-ü`, ME],
  ] as Array<[string, string, string]>) {
    add(`travel: ${label}`, 'welcomeTravelTarget', { roomId: room, me }, () => W.welcomeTravelTarget(room, me));
  }

  // ── pot ids ────────────────────────────────────────────────────────────
  for (const [t, k] of [[T, 'welcome:space-1'], ['', 'k'], [T, ''], [T, 'a|b']] as Array<[string, string]>) {
    add(`pot id: ${JSON.stringify([t, k])}`, 'welcomePotId', { target: t, key: k }, () => W.welcomePotId(t, k));
  }
  for (const [id, me] of [
    [`${T}|welcome:space-1`, ME], [`${T}|a|b`, ME], ['|key', ME], ['nobar', ME], [`${T}|`, ME], [`${T}|k`, ''], ['', ME], ['ü|ä', ME],
  ] as Array<[string, string]>) {
    add(`pot split: ${JSON.stringify(id)} me ${JSON.stringify(me)}`, 'welcomePotSplit', { potId: id, me }, () => W.welcomePotSplit(id, me));
  }

  // ── the mirror ─────────────────────────────────────────────────────────
  for (const [label, now, was] of [
    ['nothing', [], []],
    ['a new one', [['a|1', 'x']], []],
    ['the same', [['a|1', 'x']], [['a|1', 'x']]],
    ['changed', [['a|1', 'y']], [['a|1', 'x']]],
    ['gone', [], [['a|1', 'x']]],
    ['mixed', [['b|1', 'y'], ['a|1', 'x'], ['c|1', 'z']], [['a|1', 'x'], ['d|1', 'q'], ['b|1', 'old']]],
  ] as Array<[string, Array<[string, string]>, Array<[string, string]>]>) {
    add(`mirror: ${label}`, 'welcomeMirrorDiff', { now, mirrored: was }, () => W.welcomeMirrorDiff(now, was));
  }

  // ── taking in a sister's Welcome ───────────────────────────────────────
  const inner = { v: 1, spaceId: 'space-1', welcome: 'AAEC', ownKeyPackage: 'AAED', epoch: 3 };
  for (const [label, me, w] of [
    ['whole', ME, { target: T, key: 'welcome:space-1', inner, at: 'x' }],
    ['no me', '', { target: T, key: 'k', inner }],
    ['null', ME, null], ['a text', ME, 'w'],
    ['target me', ME, { target: ME, key: 'k', inner }], ['target empty', ME, { target: '', key: 'k', inner }],
    ['target number', ME, { target: 5, key: 'k', inner }], ['key empty', ME, { target: T, key: '', inner }],
    ['no inner', ME, { target: T, key: 'k' }], ['inner a text', ME, { target: T, key: 'k', inner: 'x' }],
    ['inner a list', ME, { target: T, key: 'k', inner: [] }], ['welcome empty', ME, { target: T, key: 'k', inner: { ...inner, welcome: '' } }],
    ['welcome a number', ME, { target: T, key: 'k', inner: { ...inner, welcome: 1 } }],
  ] as Array<[string, string, unknown]>) {
    add(`adopt shape: ${label}`, 'welcomeAdoptShape', { me, w }, () => W.welcomeAdoptShape(me, w));
  }
  const held = [{ key: 'welcome:space-1', inner: { epoch: 3 } }, { key: 'welcome:space-2', inner: { epoch: '7' } }, { key: 'welcome:space-3', inner: {} }];
  for (const [key, epoch] of [
    ['welcome:space-1', 2], ['welcome:space-1', 3], ['welcome:space-1', 4], ['welcome:space-1', '4'], ['welcome:space-1', null],
    ['welcome:space-2', 7], ['welcome:space-2', 8], ['welcome:space-3', 1], ['welcome:space-9', 0], ['welcome:space-1', 'x'],
  ] as Array<[string, unknown]>) {
    add(`adopt newer: ${key} epoch ${JSON.stringify(epoch)}`, 'welcomeAdoptNewer', { items: held, key, epoch }, () => W.welcomeAdoptNewer(held, key, epoch));
    add(`held: ${key} epoch ${JSON.stringify(epoch)}`, 'welcomeHeld', { items: held, key, epoch }, () => W.welcomeHeld(held, key, { epoch }));
  }
  for (const key of ['welcome:space-1', 'welcome:space-9', '']) {
    add(`held: ${key} any epoch`, 'welcomeHeld', { items: held, key }, () => W.welcomeHeld(held, key));
  }

  // ── the Nest order ─────────────────────────────────────────────────────
  for (const [label, i] of [
    ['epoch 3', { spaceId: 'space-1', epoch: 3 }], ['epoch 0', { spaceId: 'space-1', epoch: 0 }], ['no epoch', { spaceId: 'space-1' }],
    ['epoch text', { spaceId: 'space-1', epoch: '12' }], ['epoch word', { spaceId: 'space-1', epoch: 'x' }], ['epoch 2.5', { spaceId: 'space-1', epoch: 2.5 }],
    ['epoch -1', { spaceId: 'space-1', epoch: -1 }], ['umlaut house', { spaceId: 'Haus-ü', epoch: 1 }],
  ] as Array<[string, { spaceId: string; epoch?: unknown }]>) {
    add(`receipt: ${label}`, 'welcomeReceipt', { inner: i }, () => W.welcomeReceipt(i));
  }
  const receipts = ['mls:space-1:2', 'mls:space-1:3', 'mls:space-10:1', 'mls:space-2:3', 'chat:1'];
  for (const [label, t, i] of [
    ['epoch 3', T, { spaceId: 'space-1', epoch: 3 }], ['epoch 4', T, { spaceId: 'space-1', epoch: 4 }],
    ['another house', T, { spaceId: 'space-2', epoch: 1 }], ['no target', '', { spaceId: 'space-1', epoch: 3 }],
    ['no house', T, { epoch: 3 }], ['empty house', T, { spaceId: '', epoch: 3 }], ['no inner', T, null],
  ] as Array<[string, string, { spaceId?: string; epoch?: unknown } | null]>) {
    add(`order: ${label}`, 'welcomeOrder', { target: t, inner: i, receipts }, () => W.welcomeOrder(t, i, receipts));
  }
  add('order: none held', 'welcomeOrder', { target: T, inner: { spaceId: 'space-1', epoch: 3 }, receipts: [] }, () => W.welcomeOrder(T, { spaceId: 'space-1', epoch: 3 }, []));

  return {
    note: 'Welcome outbox rules (5986d): every case is one function of mls/welcome-travel.ts with its arguments (args, JSON text) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('adopt newer: welcome:space-1 epoch 3') !== 'false') bad.push('mls-welcome-travel: a sister Welcome of the same epoch replaces the own');
  if (ret('receipt: epoch 3') !== '"mls:space-1:3"') bad.push('mls-welcome-travel: the Nest receipt moved');
  if (ret('travel: to myself') !== 'null') bad.push('mls-welcome-travel: a room to myself travels');
  return bad;
}
