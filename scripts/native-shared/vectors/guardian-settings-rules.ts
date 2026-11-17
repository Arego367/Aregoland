/**
 * Guardian settings delivery, the rules left on the web (cover 4456, piece
 * 4456aq; card 2 2.5.20 — 1601, 1979c/d, 4306c, 4351c), written by the web
 * app's own code before they ran on the core:
 *
 *   * the mark for ONE device of the child (`dev:<device>`), what of a sister
 *     device's mark is taken (a new entry, its stamp or none);
 *   * what one mark stands for — the child person and its devices to serve
 *     (all its linked devices, or the one device while it is linked) — and
 *     what a run does with it: drop it (nobody linked), keep it (no key yet)
 *     or serve it, and which marks a served entry leaves;
 *   * under which id the held profile lies (the child person's even when
 *     empty, else the first device that holds one);
 *   * whether a re-delivery goes past the server (its stamp older than the
 *     server's four-minute window);
 *   * what one sending comes to: the result, the devices marked for
 *     re-delivery, whether the audit note is written.
 *
 * After every step: the answer or the error. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_guardian_settings_rules.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('guardian-settings-rules-vectors-4456aq');
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const RS = await import('../../../src/app/lib/child-settings-resend');
    const SE = await import('../../../src/app/lib/guardian-settings-send');
    localStorage.clear();
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });

    // ── The marks ──
    for (const id of ['K1', '', 'dev:K1', 'ä/b']) st({ op: 'deviceMark', label: id || 'empty', id }, () => RS.deviceMarkEntry(id));
    raw('aregoland_child_resend_pending', JSON.stringify(['K1', 'dev:K2']));
    for (const [label, item] of [
      ['a new mark with its stamp', { entry: 'K3', at: '2026-11-17T08:00:00.000Z' }], ['a new mark, no stamp', { entry: 'dev:K4' }],
      ['a new mark, an empty stamp', { entry: 'K5', at: '' }], ['a stamp that is no text', { entry: 'K6', at: 5 }],
      ['a mark held here', { entry: 'K1', at: 'x' }], ['a device mark held here', { entry: 'dev:K2' }],
      ['no entry', { at: 'x' }], ['an entry that is no text', { entry: 7 }], ['an empty entry', { entry: '' }], ['nothing', null],
    ] as const) {
      st({ op: 'adoptable', label, item: JSON.stringify(item) }, () => RS.adoptableMark(item as never));
    }

    // ── What a mark stands for ──
    raw('aregoland_linked_children', JSON.stringify([
      { childId: 'A1', displayName: 'Mia', groupId: 'A1' }, { childId: 'A2', displayName: 'Mia', groupId: 'A1' },
      { childId: 'B1', displayName: 'Ben' }, { childId: 'C1', displayName: 'Cleo', groupId: '' }, { childId: 'D1', displayName: 'Dan', groupId: null },
    ]));
    for (const entry of ['A1', 'A2', 'B1', 'C1', '', 'D1', 'X', 'dev:A2', 'dev:A1', 'dev:B1', 'dev:C1', 'dev:X', 'dev:', 'dev:dev:A1']) {
      st({ op: 'plan', label: entry || 'empty', entry }, () => RS.resendEntryPlan(entry));
    }
    for (const [label, devices, keyed] of [
      ['nobody linked', [], []], ['no key at all', ['A1', 'A2'], []], ['one key', ['A1', 'A2'], ['A2']], ['every key', ['A1'], ['A1']],
      ['a key for another device', ['A1'], ['Z']], ['twice the same device', ['A1', 'A1'], []],
    ] as const) {
      st({ op: 'verdict', label, devices: [...devices], keyed: [...keyed] }, () => RS.resendEntryVerdict([...devices], [...keyed]));
    }
    for (const [label, entry, missed, incomplete] of [
      ['all went out', 'A1', [], false], ['one missed', 'A1', ['A2'], false], ['two missed, twice', 'A1', ['A2', 'A1', 'A2'], false],
      ['incomplete', 'A1', ['A2'], true], ['incomplete, nothing missed', 'dev:A2', [], true], ['a device mark served', 'dev:A2', [], false],
    ] as const) {
      st({ op: 'keep', label, entry, missed: [...missed], incomplete }, () => RS.resendKeep(entry, [...missed], incomplete));
    }

    // ── Whose profile ──
    const profiles = (label: string, p: Record<string, unknown> | null) => raw('aregoland_child_profiles', p === null ? null : JSON.stringify(p));
    for (const [label, p] of [
      ['none', null], ['the person', { A1: { displayName: 'Mia' } }], ['only a device', { A2: { displayName: 'Mia' } }],
      ['the person empty, a device full', { A1: '', A2: { displayName: 'Mia' } }], ['the person null', { A1: null, A2: { displayName: 'Mia' } }],
      ['devices only, the second', { A9: {}, A2: { x: 1 } }], ['a device false', { A2: false }], ['not an object', ['x']],
    ] as const) {
      profiles(label, p as Record<string, unknown> | null);
      st({ op: 'profileSource', label, group: 'A1', devices: ['A1', 'A2'] }, () => RS.profileSource('A1', ['A1', 'A2']));
      st({ op: 'profileSource', label: `${label}, no devices`, group: 'A1', devices: [] }, () => RS.profileSource('A1', []));
    }

    // ── Past the server ──
    const NOW = Date.UTC(2026, 10, 17, 12, 0, 0);
    for (const [label, redelivery, ts] of [
      ['fresh', true, '2026-11-17T11:59:00.000Z'], ['just inside', true, '2026-11-17T11:56:00.000Z'], ['just past', true, '2026-11-17T11:55:59.999Z'],
      ['old', true, '2026-11-16T12:00:00.000Z'], ['old, no re-delivery', false, '2026-11-16T12:00:00.000Z'], ['in the future', true, '2026-11-18T12:00:00.000Z'],
      ['no time', true, ''], ['no date', true, 'gestern'], ['a date only', true, '2026-11-16'],
    ] as const) {
      // `stamp`: what JavaScript's Date.parse reads of the stamp (`null` = nothing) — the web hands it in.
      const stamp = Date.parse(ts);
      st({ op: 'pastServer', label, redelivery, ts, stamp: Number.isNaN(stamp) ? null : stamp, now: NOW }, () => SE.pastServerWindow(redelivery, ts, NOW));
    }

    // ── What a sending comes to ──
    const base = { targets: 3, delivered: 1, keyless: ['K2'], failed: ['K3'], refused: [] as string[], refusalCode: null as string | null, payload: true, anyKey: true, hold: true };
    for (const [label, o] of [
      ['mixed', base], ['not held', { ...base, hold: false }], ['nothing went out', { ...base, delivered: 0 }], ['no key at all', { ...base, delivered: 0, keyless: ['K1', 'K2', 'K3'], failed: [], anyKey: false }],
      ['no value, no key', { ...base, payload: false, anyKey: false }], ['refused for good', { ...base, refused: ['K4'], refusalCode: 'not_guardian' }],
      ['all delivered', { ...base, delivered: 3, keyless: [], failed: [] }], ['no devices', { ...base, targets: 0, delivered: 0, keyless: [], failed: [], anyKey: false }],
    ] as const) {
      st({ op: 'outcome', label, o: JSON.stringify(o) }, () => SE.settingSendOutcome(JSON.parse(JSON.stringify(o))));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: 'the guardian settings delivery rules left on the web (cover 4456, 4456aq)', steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown }>;
  const verdicts = new Set(steps.filter((s) => s.op === 'verdict').map((s) => (s.ret as { verdict?: string })?.verdict));
  for (const v of ['drop', 'keep', 'go']) if (!verdicts.has(v)) problems.push(`guardian-settings-rules: no entry was ever judged ${v}`);
  const past = steps.filter((s) => s.op === 'pastServer').map((s) => s.ret);
  if (!past.includes(true) || !past.includes(false)) problems.push('guardian-settings-rules: the server window never went both ways');
  return problems;
}
