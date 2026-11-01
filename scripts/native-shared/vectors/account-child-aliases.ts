/**
 * Child alias vectors (N2, 3642o, card 2 guardian side part 3d, 3900ag): the
 * ids a child is known under and the child's cloud log, from the guardian
 * side — written by the web app's own code in `child-device-aliases.ts` and
 * `child-cloud-log.ts` before they ran on the core:
 *
 *   * a child's ids: the own account (its devices), the server's linked rows
 *     joined over group and AL-ID until nothing new comes, the remembered rows,
 *     a hint, at most 32, texts trimmed as JavaScript trims;
 *   * the memory `aregoland_child_alias_memory` from every shape; rows
 *     remembered (new, the same again, a new group, an AL-ID learnt), the join
 *     kept alive and the rows that hang on nothing pruned, at most 200; what is
 *     announced to the own devices; merged from a sister device (a new group,
 *     nothing new, another AL-ID refused, broken items);
 *   * the cloud log `aregoland_child_cloud_log`: one per child and provider,
 *     at most 30 per child and 150 in all, bounded texts, self-determined
 *     children left out, removed by id.
 *
 * After every step: the answer, the memory, the cloud log and what was
 * announced. Built in a process of its own (`isolated.ts`). The committed file
 * is the web app's behaviour from before the switch
 * (`core/tests/vectors_account_child_aliases.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 2, 8, 0, 0);

export async function build() {
  const env = installEnv('account-child-aliases-vectors-3900ag');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const realRandom = Math.random;
  let seed = 7;
  Math.random = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const A = await import('../../../src/app/lib/child-device-aliases');
    const L = await import('../../../src/app/lib/child-cloud-log');
    const K = await import('../../../src/app/lib/guardian-children');
    await core.whenCards();
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    const MEM = 'aregoland_child_alias_memory';
    const LOG = 'aregoland_child_cloud_log';
    const announced: unknown[] = [];
    A.onChildAliasMemoryChange((items) => { announced.push(...items); });
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ' ME-1 ', displayName: 'Mama', publicKeyJwk: {}, privateKeyJwk: {} }));

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const aliases = (label: string, child: unknown, hint?: Record<string, unknown>) => st({ op: 'aliases', label, child, ...(hint ? { hint } : {}) }, () => A.childDeviceAliases(child as string, hint as never));

    // The own account.
    raw('aregoland_account_devices', JSON.stringify({ 'ME-1': { deviceId: 'ME-1' }, ' ME-2 ': { deviceId: 'ME-2b' }, '': { deviceId: 'ME-3' }, x: null }));
    aliases('myself', 'ME-1');
    aliases('a sister of mine', 'ME-2b');
    aliases('empty', '  ');
    aliases('not a text', 5);
    // The server's rows, joined over group and AL-ID.
    raw('aregoland_linked_children', JSON.stringify([
      { childId: 'A', groupId: 'A', alId: 'AL-1' },
      { childId: 'B', groupId: 'A' },
      { childId: 'C', alId: 'AL-1' },
      { childId: 'D', groupId: 'D' },
      { childId: ' E ', groupId: 'D ', alId: '﻿AL-2' },
      null, 5, { childId: '' },
    ]));
    aliases('A', 'A');
    aliases('B', 'B');
    aliases('C by AL-ID', 'C');
    aliases('E trimmed', 'E');
    aliases('unknown', 'Z');
    aliases('unknown with a hint group', 'Z', { groupId: 'D' });
    aliases('unknown with a hint AL-ID', 'Z', { alId: ' AL-1' });
    aliases('a hint that is no text', 'Z', { groupId: 5 });
    // The memory from every shape.
    for (const shape of [null, '', 'kaputt', '[1]', '5', JSON.stringify({ OLD: { groups: ['A', '', 7, ' '], alId: ' AL-9 ', seenAt: 's', changedAt: '' }, X: null, Y: [1], Z: 'q', W: { groups: 'A' } })]) {
      raw(MEM, shape);
      st({ op: 'memory', label: `shape ${String(shape).slice(0, 12)}` }, () => A.readChildAliasMemory());
      aliases(`A with memory ${String(shape).slice(0, 8)}`, 'A');
    }
    raw(MEM, null);
    // Remembered.
    const remember = (label: string, rows: unknown) => st({ op: 'remember', label, rows: JSON.stringify(rows) }, () => A.rememberChildAliases(rows as never));
    remember('first rows', [{ childId: 'A', groupId: 'A', alId: 'AL-1' }, { childId: 'B', groupId: 'A' }, { childId: 'C' }, { childId: '' }, null]);
    clock(1000);
    remember('the same again', [{ childId: 'A', groupId: 'A', alId: 'AL-1' }]);
    remember('a new group', [{ childId: 'A', groupId: 'A2' }]);
    remember('an AL-ID learnt', [{ childId: 'C', alId: 'AL-3' }]);
    clock(1000);
    remember('only B now (A joined over the group, C pruned)', [{ childId: 'B', groupId: 'A' }]);
    aliases('A from memory only', 'A');
    remember('not a list', 'x');
    clock(1000);
    remember('205 children (200 kept, the oldest go)', Array.from({ length: 205 }, (_, i) => ({ childId: `K${String(i).padStart(3, '0')}`, groupId: 'BIG' })));
    // Merged from a sister device.
    raw(MEM, JSON.stringify({ A: { groups: ['A'], alId: 'AL-1', seenAt: '2026-11-01T00:00:00.000Z', changedAt: '2026-11-01T00:00:00.000Z' } }));
    const merge = (label: string, item: unknown) => st({ op: 'merge', label, item: JSON.stringify(item) }, () => A.mergeChildAliasMemory(item));
    merge('a new group', { childId: 'A', groups: ['A', 'A3'], alId: 'AL-1', changedAt: '2026-11-02T00:00:00.000Z' });
    merge('nothing new', { childId: 'A', groups: ['A3'] });
    merge('another AL-ID', { childId: 'A', groups: ['A9'], alId: 'AL-EVIL' });
    merge('an older stamp', { childId: 'A', groups: ['A4'], changedAt: '2020-01-01T00:00:00.000Z' });
    merge('a new child', { childId: 'N', groups: [' N ', ''], changedAt: '2026-11-03T00:00:00.000Z' });
    merge('no groups', { childId: 'Q', groups: [] });
    merge('groups not a list', { childId: 'Q', groups: 'A' });
    merge('no child', { groups: ['A'] });
    merge('nothing', null);
    st({ op: 'memory', label: 'after the merges' }, () => A.readChildAliasMemory());

    // The cloud log.
    raw('aregoland_linked_children', JSON.stringify([{ childId: 'A', groupId: 'A', displayName: 'Emma', fsk_stufe: 0 }, { childId: 'S', groupId: 'S', displayName: 'Sam', fsk_stufe: 16 }]));
    for (const shape of [null, '', 'kaputt', '{}', JSON.stringify([{ id: 'o1', childId: 'S', provider: 'p', label: 'l', noticedAt: 1 }, { id: 'o2', childId: 'A', provider: 'q', label: '', noticedAt: 2 }]), JSON.stringify([{ id: 'o1', childId: 'S', provider: 'p', label: 'l', noticedAt: 1 }, { id: 'o2', childId: 'A', provider: 'q', label: '', noticedAt: 2 }, 5])]) {
      raw(LOG, shape);
      st({ op: 'log', label: `shape ${String(shape).slice(0, 10)}` }, () => L.loadChildCloudLog());
    }
    const add = (label: string, notice: Record<string, unknown>) => st({ op: 'add', label, notice: JSON.stringify(notice) }, () => L.addChildCloudNotice(notice as never));
    add('a drive', { childId: 'A', provider: 'google-drive', label: 'Emma' });
    add('the same provider again', { childId: 'A', provider: 'google-drive', label: 'Emma 2', id: 'given', noticedAt: 5 });
    add('long texts', { childId: 'A', provider: 'p'.repeat(40), label: '😀'.repeat(150) });
    add('odd values', { childId: 'B', provider: 7, label: null });
    st({ op: 'add', label: '35 for one child (30 kept)' }, () => { for (let i = 0; i < 35; i++) L.addChildCloudNotice({ childId: 'M', provider: `p${i}`, label: '' }); return L.loadChildCloudLog().length; });
    st({ op: 'add', label: '160 in all (150 kept)' }, () => { for (let i = 0; i < 160; i++) L.addChildCloudNotice({ childId: `C${i}`, provider: 'x', label: '' }); return L.loadChildCloudLog().length; });
    st({ op: 'remove', label: 'by id' }, () => { const first = L.loadChildCloudLog()[0]; L.removeChildCloudNotice(first.id); return first.id; });
    st({ op: 'remove', label: 'unknown' }, () => L.removeChildCloudNotice('nope'));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      // The self-determined children among those the log names (card 4's answer, as the web hands it in).
      try {
        const list = JSON.parse(localStorage.getItem(LOG) ?? '[]');
        if (Array.isArray(list)) step.selfDetermined = [...new Set(list.map((n: { childId?: unknown }) => n?.childId).filter((c: unknown): c is string => typeof c === 'string'))].filter((c) => K.isLinkedChildSelfDetermined(c));
      } catch { step.selfDetermined = []; }
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      out.push({ ...step, now, error, ret, memory: localStorage.getItem(MEM), log: localStorage.getItem(LOG), linked: localStorage.getItem('aregoland_linked_children'), announced: announced.splice(0) });
    }
    localStorage.clear();
    return { about: 'the ids a child is known under and the child cloud log (card 2 guardian side part 3d, 3900ag)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    Math.random = realRandom;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: unknown; announced: unknown[] }>;
  if (steps.some((s) => s.error)) problems.push('account-child-aliases: a step threw');
  if (!steps.some((s) => s.announced.length > 0)) problems.push('account-child-aliases: nothing was announced');
  if (!steps.some((s) => s.op === 'aliases' && Array.isArray(s.ret) && s.ret.length > 2)) problems.push('account-child-aliases: no join');
  return problems;
}
