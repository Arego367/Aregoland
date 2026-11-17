/**
 * The guardian settings, the rules left on the web (cover 4456, piece 4456at;
 * card 2 2.5 — 1445, 2947b, 1561e), written by the web app's own code before
 * they ran on the core:
 *
 *   * the start screens a guardian may choose, the guardian side's default
 *     notification switches, the categories a guardian may set;
 *   * the facts each category's apply needs;
 *   * what one apply comes to — not applied or ignored as it is, a write the
 *     store refused not applied, else the lock recorded;
 *   * the four switches over the device's own notification settings;
 *   * the derived lock facts.
 *
 * After every step: the answer or the error. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_guardian_settings_lists.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('guardian-settings-lists-vectors-4456at');
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const G = await import('../../../src/app/lib/guardian-settings');
    const L = await import('../../../src/app/lib/guardian-locks');
    localStorage.clear();
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });

    // ── The lists ──
    st({ op: 'lists' }, () => ({ startScreens: G.startScreens(), childNotif: G.defaultChildNotif(), categories: G.guardianSettingCategories() }));

    // ── The facts each category needs ──
    for (const k of ['language', 'start_screen', 'notifications', 'quiet_hours', 'visible_spaces', 'fsk', 'room_likes', 'rewards', 'nope', '']) {
      st({ op: 'factNames', kategorie: k }, () => G.guardianApplyFactNames(k));
    }

    // ── What one apply comes to ──
    const results: Array<[string, unknown]> = [
      ['applied, changed', { applied: true, changed: true }], ['applied, unchanged', { applied: true, changed: false }],
      ['not applied', { applied: false, changed: false, unknown: true }], ['ignored', { applied: true, changed: false, ignored: true }],
      ['not opened', { applied: false, changed: false, unopened: true }], ['ignored false', { applied: true, changed: true, ignored: false }],
    ];
    for (const [label, r] of results) {
      for (const [rejected, last] of [[false, null], [true, 'full'], [true, 'quota'], [true, null]] as const) {
        st({ op: 'settle', label: `${label}, rejected ${rejected} ${last}`, result: r, rejected, last }, () => G.settleGuardianApply(r as never, rejected, last as never));
      }
    }

    // ── The four switches merged ──
    const merges: Array<[string, unknown, unknown]> = [
      ['over a full set', { push: true, messages: false, calls: false, sounds: false, reminderTitle: true, widgetTitles: false }, { push: false, messages: true, calls: true, sounds: true }],
      ['over nothing', {}, { push: true, messages: true, calls: false, sounds: false }],
      ['extra members kept', { family: true, push: true }, { push: false, messages: false, calls: false, sounds: false }],
    ];
    for (const [label, cur, sw] of merges) st({ op: 'merge', label, current: cur, switches: sw }, () => G.mergeChildNotif(cur as object, sw as never));

    // ── The lock facts ──
    const raws: Array<[string, unknown]> = [
      ['no child', { child: false }],
      ['a child, nothing set', { child: true, self: false, locked: true, quiet: { enabled: false, windows: [] }, hidden: 0, fskMethod: null }],
      ['quiet on', { child: true, self: false, locked: false, quiet: { enabled: true, windows: [] }, hidden: 0, fskMethod: 'self' }],
      ['a window, no switch', { child: true, self: true, locked: false, quiet: { enabled: false, windows: [{ from: '20:00', to: '07:00' }] }, hidden: 2, fskMethod: 'parent' }],
      ['set by the guardian', { child: true, self: false, locked: true, quiet: { enabled: true, windows: [{}] }, hidden: 1, fskMethod: 'parent' }],
      ['eudi', { child: true, self: true, locked: false, quiet: { enabled: false, windows: [] }, hidden: 0, fskMethod: 'eudi' }],
    ];
    for (const [label, raw] of raws) st({ op: 'lockFacts', label, raw }, () => L.guardianLockFactsOf(raw as never));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: "the guardian settings rules left on the web (cover 4456, 4456at)", steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; error: string | null }>;
  const records = steps.filter((s) => s.op === 'settle').map((s) => (s.ret as { record?: boolean })?.record);
  if (!records.includes(true) || !records.includes(false)) problems.push('guardian-settings-lists: an apply never both recorded and not');
  if (steps.some((s) => s.error)) problems.push('guardian-settings-lists: a step threw');
  return problems;
}
