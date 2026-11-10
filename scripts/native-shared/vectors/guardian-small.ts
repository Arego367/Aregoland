/**
 * Guardian small rules vectors (cover 4456, piece 4456b): four small rule
 * sets of cards 2 and 11, written by the web app's own code before they ran
 * on the core:
 *
 *   * the co-guardians this guardian device consented to
 *     (`co-guardian-consents.ts`, `aregoland_co_guardian_consents`): only a
 *     yes, read raw from every shape, the same pair once, at most 32, empty
 *     ids refused;
 *   * a dropped guardian (`guardian-drop.ts`, 1725): whether the family card
 *     says why (a child account with no guardian and a note), and the repair
 *     once an anchor arrives — only noted ids that are anchored become
 *     guardians, their pending link and their note go;
 *   * the „Links erlauben" switch (`allow-links.ts`, 838): a FSK 0/6 child
 *     follows its guardian's value, everyone else their own, both default
 *     off, read raw; the hint key;
 *   * the round rules of a group window (`kreis-round.ts`, 11.2): who is in
 *     a round, the rows an area shows, when a group task is done.
 *
 * After every step: the answer, the web's own flags (`child`, `locked`, the
 * anchor ids — what card 4 and the web runtime answer) and the stores. Built
 * in a process of its own (`isolated.ts`). The committed file is the web
 * app's behaviour from before the switch (`core/tests/vectors_guardian_small.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 7, 9, 0, 0);

export async function build() {
  const env = installEnv('guardian-small-vectors-4456b');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const C = await import('../../../src/app/lib/co-guardian-consents');
    const D = await import('../../../src/app/lib/guardian-drop');
    const AN = await import('../../../src/app/lib/guardian-anchors');
    const LK = await import('../../../src/app/lib/child-lock');
    const L = await import('../../../src/app/lib/allow-links');
    const R = await import('../../../src/app/lib/kreis-round');
    localStorage.clear();
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    let repair: (() => void) | null = null;
    const realAdd = win.addEventListener as ((t: string, fn: unknown) => void) | undefined;
    win.addEventListener = (t: string, fn: unknown) => {
      if (t === AN.GUARDIAN_ANCHORS_CHANGED_EVENT) repair = fn as () => void;
      else realAdd?.call(win, t, fn);
    };
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    const KEYS = {
      consents: 'aregoland_co_guardian_consents',
      identity: 'aregoland_identity',
      note: 'aregoland_guardian_drop_note',
      anchors: 'aregoland_guardian_anchors',
      pending: 'aregoland_child_link_pending',
      fsk: 'aregoland_fsk',
      self: 'aregoland_allow_links',
      guardian: 'aregoland_child_allow_links',
    } as const;
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const ident = (rec: Record<string, unknown> | null) => raw(KEYS.identity, rec === null ? null : JSON.stringify({ deviceId: 'KID-1', displayName: 'Mia', publicKeyJwk: {}, privateKeyJwk: {}, ...rec }));

    // ── Co-guardian consents ──
    const remember = (label: string, child: string, guardian: string) => st({ op: 'remember', label, child, guardian }, () => C.rememberCoGuardianConsent(child, guardian));
    const consented = (label: string, child: string) => st({ op: 'consented', label, child }, () => C.consentedCoGuardianIds(child));
    for (const shape of [null, '', 'kaputt', '5', 'null', '{}', JSON.stringify([null, 5, 'x', [], { childId: 'K1' }, { childId: 'K1', guardianId: '' }, { childId: '', guardianId: 'G' }, { childId: 7, guardianId: 'G' }, { childId: 'K1', guardianId: 'G9', at: 'a', extra: [1, { z: 2 }] }])]) {
      raw(KEYS.consents, shape);
      consented(`shape ${String(shape).slice(0, 10)}`, 'K1');
    }
    remember('a yes kept beside the old one', 'K1', 'G1');
    consented('K1', 'K1');
    clock(1000);
    remember('the same pair again (moves to the end, new time)', 'K1', 'G9');
    remember('another child', 'K2', 'G1');
    remember('no child', '', 'G1');
    remember('no guardian', 'K1', '');
    consented('no child asked', '');
    consented('an unknown child', 'K3');
    st({ op: 'remember', label: '40 pairs (32 kept)' }, () => { for (let i = 0; i < 40; i++) C.rememberCoGuardianConsent(`K${i % 5}`, `G${String(i).padStart(2, '0')}`); return C.consentedCoGuardianIds('K4'); });
    consented('K0 after the cap', 'K0');
    raw(KEYS.consents, null);

    // ── A dropped guardian ──
    const shown = (label: string) => st({ op: 'dropShown', label }, () => D.isGuardianDropShown());
    const repaired = (label: string) => st({ op: 'repair', label }, () => { if (!repair) D.initGuardianDropRepair(); else repair(); return null; });
    shown('nothing at all');
    ident({ is_child: false, guardians: [] });
    shown('an adult');
    raw(KEYS.note, JSON.stringify(['G1', 'G2']));
    shown('an adult with a note');
    ident({ is_child: true, guardians: [] });
    shown('a child with a note');
    raw(KEYS.note, JSON.stringify([]));
    shown('a child, empty note');
    raw(KEYS.note, 'kaputt');
    shown('a child, broken note');
    raw(KEYS.note, JSON.stringify(['G1', '', 5, 'G2', 'G3']));
    shown('a child, the note with odd members');
    raw(KEYS.pending, JSON.stringify([{ parentId: 'G1', ts: '2026-11-07T08:00:00.000Z' }, { parentId: 'G3', ts: '2026-11-07T08:00:00.000Z' }]));
    repaired('first run: nothing anchored');
    st({ op: 'anchor', label: 'G1 anchored', id: 'G1' }, () => AN.addGuardianAnchor('G1'));
    st({ op: 'anchor', label: 'G7 anchored (not noted)', id: 'G7' }, () => AN.addGuardianAnchor('G7'));
    repaired('G1 taken over, G7 never');
    shown('a child with a guardian');
    clock(1000);
    st({ op: 'anchor', label: 'G2 and G3 anchored', id: 'G2' }, () => { AN.addGuardianAnchor('G2'); return AN.addGuardianAnchor('G3'); });
    repaired('G2 taken over, G3 refused (two at most)');
    shown('after the second repair');
    ident({ is_child: true, guardians: [] });
    raw(KEYS.note, JSON.stringify(['G7x']));
    repaired('a note nobody anchored');
    shown('still shown');
    raw(KEYS.note, null);
    raw(KEYS.anchors, null);
    raw(KEYS.pending, null);

    // ── Links allowed ──
    const links = (label: string) => st({ op: 'links', label }, () => ({ allowed: L.areLinksAllowed(), self: L.isSelfLinksAllowed(), lockedByGuardian: L.isLinksLockedByGuardian(), hint: L.linkBlockedHintKey() }));
    ident({ is_child: false, guardians: [] });
    links('an adult, nothing set');
    for (const v of ['1', 'true', '0', '', ' 1']) {
      raw(KEYS.self, v);
      links(`an adult, own value ${JSON.stringify(v)}`);
    }
    raw(KEYS.guardian, 'true');
    raw(KEYS.self, null);
    links('an adult, only a guardian value');
    ident({ is_child: true, guardians: ['G1'] });
    for (const lvl of [0, 6, 12, 16]) {
      raw(KEYS.fsk, JSON.stringify({ level: lvl }));
      for (const [g, s] of [['true', null], ['false', '1'], [null, '1'], ['1', null]] as const) {
        raw(KEYS.guardian, g);
        raw(KEYS.self, s);
        links(`a child at ${lvl}, guardian ${g}, own ${s}`);
      }
    }
    raw(KEYS.fsk, null);
    raw(KEYS.guardian, null);
    raw(KEYS.self, null);
    ident(null);

    // ── The round rules ──
    const round = (label: string, ids: string[], inIt: string[], mine: string[]) => st({ op: 'inRound', label, ids, round: inIt, mine }, () => R.inRound(ids, new Set(inIt), new Set(mine)));
    round('all in', ['a', 'b'], ['a', 'b'], []);
    round('one outside', ['a', 'b', 'c'], ['a', 'b'], []);
    round('one member', ['a'], ['a', 'b'], []);
    round('mine aside', ['me', 'a', 'me2'], ['a', 'b'], ['me', 'me2']);
    round('only mine', ['me', 'me2'], ['a'], ['me', 'me2']);
    round('nobody', [], ['a'], []);
    round('twice the same', ['a', 'a'], ['a'], []);
    round('mine in the round too', ['me'], ['me'], ['me']);
    const split = (label: string, rows: Array<{ date: string; onlyHere?: unknown }>) => st({ op: 'split', label, rows }, () => R.splitRoundRows(rows as Array<{ date: string; onlyHere?: boolean }>));
    split('none', []);
    split('one', [{ date: 'd1' }]);
    split('two', [{ date: 'd1' }, { date: 'd2', onlyHere: true }]);
    split('five, one only here', [{ date: 'd1' }, { date: 'd2' }, { date: 'd3', onlyHere: true }, { date: 'd4' }, { date: 'd5' }]);
    split('all hidden only here', [{ date: 'd1' }, { date: 'd2' }, { date: 'd3', onlyHere: true }, { date: 'd4', onlyHere: 1 }]);
    split('odd onlyHere values', [{ date: 'd1' }, { date: 'd2' }, { date: 'd3', onlyHere: 0 }, { date: 'd4', onlyHere: 'x' }, { date: '', onlyHere: null }]);
    const done = (label: string, task: Record<string, unknown>) => st({ op: 'taskDone', label, task }, () => R.circleTaskDone(task as never));
    done('mine done', { status: 'done' });
    done('mine open', { status: 'open' });
    done('no status', {});
    done('empty invited, mine done', { status: 'done', invitedMembers: [] });
    done('all invited done, mine open', { status: 'open', invitedMembers: [{ status: 'done' }, { status: 'done' }] });
    done('one invited open', { status: 'done', invitedMembers: [{ status: 'done' }, { status: 'pending' }] });
    done('an invited without status', { status: 'done', invitedMembers: [{ status: 'done' }, {}] });
    done('an odd status', { invitedMembers: [{ status: 5 }] });

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      // What the web runtime and card 4 answer, handed to the core as they stood before the step.
      step.isChild = LK.isChildAccount();
      step.locked = LK.isChildLocked();
      step.anchored = AN.getGuardianAnchorIds();
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${String((e as Error)?.message ?? e).slice(0, 80)}`; }
      const stores: Record<string, string | null> = {};
      for (const [k, name] of Object.entries(KEYS)) stores[k] = localStorage.getItem(name);
      out.push({ ...step, now, error, ret, stores });
    }
    localStorage.clear();
    return { about: 'guardian small rules: co-guardian consents, a dropped guardian, links allowed, the round rules (cover 4456, 4456b)', steps: out };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label: string; error: string | null; ret: unknown; locked: boolean; stores: Record<string, string | null> }>;
  if (steps.some((s) => s.error)) problems.push(`guardian-small: a step threw (${steps.find((s) => s.error)?.label})`);
  if (!steps.some((s) => s.op === 'links' && s.locked) || !steps.some((s) => s.op === 'links' && !s.locked)) problems.push('guardian-small: the links never saw both a locked and a free account');
  if (!steps.some((s) => s.op === 'repair' && (s.stores.identity ?? '').includes('"G1"'))) problems.push('guardian-small: no repair took a guardian over');
  if (!steps.some((s) => s.op === 'dropShown' && s.ret === true)) problems.push('guardian-small: the reason was never shown');
  return problems;
}
