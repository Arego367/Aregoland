/**
 * Circle end vectors (N2, 4011h; card 6 part 4, slice h for card 11 — a
 * circle group's end on this device, 0.1.78/1484/1875f/2786e/2950e): written by
 * the web app's own functions in `group-membership-ended.ts` (is a member
 * entry mine, has my membership ended, does the mark settle, taking me out as
 * one step) and `group-teardown.ts` (removing a group for me — the left
 * announcement only while I am a member, then the master data, the guardian's
 * yes, the content stores, the drafts, the pair-room queues — and the exit a
 * sibling device's deletion note brings).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), the moment (`now`), the whole store before (`seed`) and after
 * (`after`), its answer (`ret`) and, for a removal, whether the left
 * announcement ran and how many members it still saw (`announced`). The
 * stores themselves are cleared by their own functions on the web; they are
 * in `after`.
 *
 * Since 4011h these functions are adapters over the core
 * (`core/src/cards/house/group_end.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_end.rs`).
 */
import { installEnv, FIXED_NOW } from './env';
import { makeIndexedDB } from '../../../tests/harness/fake-indexeddb.mjs';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('circle-end-4011h');
  const realIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { value: makeIndexedDB().indexedDB, configurable: true, writable: true });
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  const clock = FIXED_NOW;
  g.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const realFetch = g.fetch;
  g.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const gm = await import('../../../src/app/lib/menschen-group-members');
    const me = await import('../../../src/app/lib/group-membership-ended');
    const td = await import('../../../src/app/lib/group-teardown');
    const se = await import('../../../src/app/lib/sync-engine');
    const ls = globalThis.localStorage;
    const ME = 'me-device';
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', createdAt: '2026-01-01T00:00:00.000Z' }));

    const snapshot = () => {
      const out: Record<string, string> = {};
      const keys: string[] = [];
      for (let i = 0; i < ls.length; i++) keys.push(ls.key(i)!);
      for (const k of keys.sort()) out[k] = ls.getItem(k)!;
      return out;
    };
    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, extra: () => Record<string, unknown> = () => ({})) => {
      const seed = snapshot();
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      cases.push({ name, fn, args: argText(args), now: clock, seed, after: snapshot(), ret, ...extra() });
    };
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const member = (id: string, role = 'member') => ({ deviceId: id, displayName: id, role, joinedAt: iso(clock - 86_400_000) });
    const group = (id: string, ended = false, members = [member('owner', 'owner'), member(ME), member('o2')]) => {
      gm.saveGroupMeta({ id, name: `Gruppe ${id}`, createdAt: iso(clock - 2 * 86_400_000), updatedAt: iso(clock - 86_400_000), ...(ended ? { membershipEndedAt: iso(clock - 1000) } : {}) } as never);
      gm.saveGroupMembers(id, members as never);
    };
    const content = (id: string) => {
      for (const k of [`chat:${id}`, `chat-editing:${id}`, `kreis-moment:${id}`, 'chat:other']) ls.setItem(`aregoland_draft:${k}`, JSON.stringify({ text: k, at: clock }));
    };

    // ── whose entry, ended, settled ─────────────────────────────────────────
    for (const [label, entry, my] of [['the same id', ME, ME], ['another', 'o2', ME], ['no entry', '', ME], ['no me', ME, '']] as Array<[string, string, string]>) {
      await add(`mine: ${label}`, 'isMyGroupEntry', { entryDeviceId: entry, myDeviceId: my }, () => me.isMyGroupEntry(entry, my));
    }
    group('g-member');
    group('g-ended', true, [member('owner', 'owner'), member('o2')]);
    group('g-ended-back', true);
    group('g-no-me', false, [member('owner', 'owner')]);
    for (const id of ['g-member', 'g-ended', 'g-ended-back', 'g-no-me', 'g-unknown', '']) {
      await add(`ended: ${id || 'no id'}`, 'groupMembershipEnded', { groupId: id }, () => me.groupMembershipEnded(id));
    }
    await add('ended: another me', 'groupMembershipEnded', { groupId: 'g-member', myDeviceId: 'o2' }, () => me.groupMembershipEnded('g-member', 'o2'));
    await add('ended: a stranger as me', 'groupMembershipEnded', { groupId: 'g-ended', myDeviceId: 'x' }, () => me.groupMembershipEnded('g-ended', 'x'));
    for (const id of ['g-ended', 'g-ended-back', 'g-member', '']) {
      await add(`settle: ${id || 'no id'}`, 'settleGroupMembershipEnded', { groupId: id }, () => me.settleGroupMembershipEnded(id));
    }
    await add('settle: as another me', 'settleGroupMembershipEnded', { groupId: 'g-ended', myDeviceId: 'o2' }, () => me.settleGroupMembershipEnded('g-ended', 'o2'));
    group('g-out');
    await add('end: taken out', 'endMyGroupMembership', { groupId: 'g-out', entryDeviceId: ME }, () => me.endMyGroupMembership('g-out', ME));
    await add('end: then it has ended', 'groupMembershipEnded', { groupId: 'g-out' }, () => me.groupMembershipEnded('g-out'));

    // ── removing a group for me ─────────────────────────────────────────────
    let announced: unknown = null;
    const removal = (label: string, id: string) => add(`remove: ${label}`, 'removeGroupForMe', { groupId: id }, () => {
      announced = null;
      td.removeGroupForMe(id, () => { announced = gm.loadGroupMembers(id).length; });
    }, () => ({ announced }));
    group('g-leave'); content('g-leave');
    await removal('a member leaves: announced first, all stores cleared', 'g-leave');
    group('g-ended-leave', true, [member('owner', 'owner'), member('o2')]); content('g-ended-leave');
    await removal('taken out before: nobody to tell', 'g-ended-leave');
    await removal('an unknown group', 'g-none');
    await removal('no id', '');
    await add('remove: without a fanout', 'removeGroupForMe', { groupId: 'g-member' }, () => td.removeGroupForMe('g-member'));
    group('g-content'); content('g-content');
    await add('content: the stores only', 'purgeGroupContentLocal', { groupId: 'g-content' }, () => td.purgeGroupContentLocal('g-content'));
    await add('content: no id', 'purgeGroupContentLocal', { groupId: '' }, () => td.purgeGroupContentLocal(''));

    // ── another of my devices removed it ────────────────────────────────────
    gm.initGroupSync();
    td.initGroupTeardown();
    group('g-sister'); content('g-sister');
    await add('sister: the deletion note of another own device', 'applyGroupExitFromSisterDevice', { groupId: 'g-sister' },
      () => se.applySyncState({ type: 'sync_state', full: false, maxSeq: 1, pots: {}, removes: { group: [{ id: 'g-sister', at: clock + 60_000 }] } } as never, 'cloud'));

    return {
      note: 'Card 11 circle end (4011h): every case is one web function of group-membership-ended.ts / group-teardown.ts with its arguments (args, each JSON text), the moment (now), the whole store before (seed) and after (after), its answer (ret) and for a removal whether the left announcement ran and how many members it still saw (announced). The sister case is the exit a sibling device\'s deletion note brings.',
      cases,
    };
  } finally {
    if (realIdb) Object.defineProperty(globalThis, 'indexedDB', realIdb);
    g.Date = RealDate;
    g.fetch = realFetch;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 25) problems.push('circle-end: fewer cases than written');
  return problems;
}
