/**
 * The child's guardian state, the rules left on the web (cover 4456, piece
 * 4456ar; card 2 2.5 — 1707, 1824i, 1561e), written by the web app's own code
 * before they ran on the core:
 *
 *   * the legacy move: the value each category holds on this child device, in
 *     the form it is delivered (and none where nothing stands), and which
 *     guardian-approved contacts move (only those still in the contacts);
 *   * when a report goes: a change coalesced, a connect or pull after the
 *     minimum gap, one that already waits kept;
 *   * who may report (a child account with its id and an anchored guardian),
 *     and that an empty state goes only as the answer to a pull;
 *   * a guardian's pull answered only for this child device; the devices a
 *     guardian pulls from and the pull's frame;
 *   * the report of the legacy profile: only for a linked child under 12, not
 *     while a real profile delivery waits.
 *
 * After every step: the answer or the error. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_guardian_state_rules.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('guardian-state-rules-vectors-4456ar');
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const S = await import('../../../src/app/lib/child-guardian-state');
    const L = await import('../../../src/app/lib/child-lock');
    localStorage.clear();
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });

    // ── The legacy value per category ──
    const CATS = ['language', 'start_screen', 'world', 'room_likes', 'call_votes', 'allow_links', 'space_search', 'strangers', 'notifications', 'fsk', 'nope', ''];
    const legacy = (label: string) => { for (const k of CATS) st({ op: 'legacy', label: `${label}: ${k || 'none'}`, kategorie: k, at: '2026-11-17T08:00:00.000Z' }, () => S.legacySettingPayload(k, '2026-11-17T08:00:00.000Z')); };
    legacy('nothing stored');
    raw('aregoland_language', 'de'); raw('aregoland_start_screen', 'chats'); raw('aregoland_child_world_mode', 'off');
    raw('aregoland_child_room_likes', 'true'); raw('aregoland_child_call_votes', 'false'); raw('aregoland_child_allow_links', 'true');
    raw('aregoland_child_space_search', 'false'); raw('aregoland_child_strangers', 'false');
    raw('aregoland_notifications', JSON.stringify({ push: 1, messages: false, calls: 'x', extra: true }));
    raw('aregoland_guardian_fsk_last', '6');
    legacy('everything stored');
    raw('aregoland_language', ''); raw('aregoland_child_room_likes', 'TRUE'); raw('aregoland_child_call_votes', 'no');
    raw('aregoland_notifications', 'kaputt'); raw('aregoland_guardian_fsk_last', '16');
    legacy('odd values');
    raw('aregoland_notifications', 'null'); raw('aregoland_guardian_fsk_last', '0');
    legacy('null notifications, level 0');
    raw('aregoland_notifications', '[1]'); raw('aregoland_guardian_fsk_last', 'zwölf');
    legacy('a list, a level that is no number');

    // ── The approvals that move ──
    const contacts = (list: unknown[]) => raw('aregoland_contacts', JSON.stringify(list));
    st({ op: 'approve', label: 'C1, C2, C3 approved', ids: ['C1', 'C2', 'C3'] }, () => { for (const id of ['C1', 'C2', 'C3']) L.markVerwalterApproved(id); });
    contacts([]);
    st({ op: 'contacts', label: 'no contacts' }, () => S.legacyContacts());
    contacts([{ deviceId: 'C1', displayName: 'Ben', publicKeyJwk: { kty: 'EC' }, addedAt: 'x' }, { deviceId: 'C3', addedAt: 'x' }, { deviceId: 'C9', displayName: 'Fremd', addedAt: 'x' }]);
    st({ op: 'contacts', label: 'two of three still there' }, () => S.legacyContacts());
    contacts([{ deviceId: 'C2', displayName: '', addedAt: 'x' }]);
    st({ op: 'contacts', label: 'an empty name' }, () => S.legacyContacts());

    // ── When a report goes ──
    for (const [label, reason, armed, last, now] of [
      ['a change', 'change', false, 0, 100_000], ['a change re-arms', 'change', true, 90_000, 100_000], ['a connect, long ago', 'connect', false, 0, 100_000],
      ['a connect, just sent', 'connect', false, 99_000, 100_000], ['a pull, inside the gap', 'pull', false, 80_000, 100_000], ['a pull, a send waits', 'pull', true, 0, 100_000],
      ['a connect, a send waits', 'connect', true, 0, 100_000], ['a connect, the gap almost over', 'connect', false, 71_000, 100_000], ['sent in the future', 'pull', false, 200_000, 100_000],
    ] as const) {
      st({ op: 'schedule', label, reason, armed, last, now }, () => S.sendSchedule(reason, armed, last, now));
    }

    // ── Who may report; an empty state ──
    for (const [label, child, isChild, guardians] of [['a child with a guardian', 'K1', true, 1], ['no id', '', true, 1], ['no child account', 'K1', false, 2], ['no guardian', 'K1', true, 0], ['two guardians', 'K1', true, 2]] as const) {
      st({ op: 'open', label, child, isChild, guardians }, () => S.stateSendOpen(child, isChild, guardians));
    }
    st({ op: 'clear', label: 'an empty state' }, () => S.clearChildGuardianState());
    for (const answerEmpty of [false, true]) st({ op: 'emptyStop', label: `empty, answer ${answerEmpty}`, child: 'K1', answerEmpty }, () => S.stateSendEmptyStop('K1', answerEmpty));
    st({ op: 'record', label: 'a setting held' }, () => S.recordGuardianSetting('language', 'de', '2026-11-17T08:00:00.000Z'));
    for (const answerEmpty of [false, true]) st({ op: 'emptyStop', label: `held, answer ${answerEmpty}`, child: 'K1', answerEmpty }, () => S.stateSendEmptyStop('K1', answerEmpty));

    // ── The pull ──
    for (const [label, childId, me, isChild] of [['for me', 'K1', 'K1', true], ['for another', 'K2', 'K1', true], ['no id here', '', '', true], ['not a child account', 'K1', 'K1', false], ['an id that is no text', 5, '5', true], ['nothing', null, 'K1', true]] as const) {
      st({ op: 'pullAnswered', label, childId, me, isChild }, () => S.pullAnswered(childId, me, isChild));
    }
    const children = (list: unknown[]) => raw('aregoland_linked_children', JSON.stringify(list));
    children([]);
    st({ op: 'pullTargets', label: 'no children' }, () => S.pullTargets());
    children([{ childId: 'A1', displayName: 'Mia', groupId: 'A1', fsk_stufe: 6, alId: 'AL-1' }, { childId: 'A2', displayName: 'Mia', groupId: 'A1' }, { childId: 'A1', displayName: 'Mia' }, { childId: 'B1', displayName: 'Ben', fsk_stufe: 12 }, { childId: '', displayName: 'leer' }, { childId: 'C1', displayName: 'Cleo', fsk_stufe: 11, alId: null }]);
    st({ op: 'pullTargets', label: 'children, one twice' }, () => S.pullTargets());
    for (const [c, p] of [['A1', 'p1'], ['', 'p2'], ['ä', '']] as const) st({ op: 'pullFrame', label: `${c || 'none'} ${p || 'none'}`, child: c, pullId: p }, () => S.pullFrame(c, p));

    // ── The legacy profile report ──
    for (const id of ['A1', 'A2', 'B1', 'C1', 'X', '']) st({ op: 'resendRow', label: id || 'none', child: id }, () => S.legacyResendRow(id));
    const outbox = (list: unknown[]) => raw('aregoland_pending_guardian_deliveries', JSON.stringify(list));
    outbox([]);
    st({ op: 'resendHeld', label: 'nothing held', child: 'A1' }, () => S.legacyResendHeld('A1'));
    outbox([{ childId: 'A1', key: 'childprofile:A1', message: { type: 'child_profile_sync' }, createdAt: 1 }]);
    st({ op: 'resendHeld', label: 'the profile held', child: 'A1' }, () => S.legacyResendHeld('A1'));
    st({ op: 'resendHeld', label: 'held for another', child: 'A2' }, () => S.legacyResendHeld('A2'));
    outbox([{ childId: 'A2', key: 'childprofilereport:A2', message: { type: 'child_profile_sync' }, createdAt: 1 }, { childId: 'A1', key: 'childprofile:A2', message: { type: 'x' }, createdAt: 1 }]);
    st({ op: 'resendHeld', label: 'a report held', child: 'A2' }, () => S.legacyResendHeld('A2'));
    st({ op: 'resendHeld', label: 'another child key', child: 'A1' }, () => S.legacyResendHeld('A1'));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: "the child guardian state rules left on the web (cover 4456, 4456ar)", steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown }>;
  const ignored = steps.filter((s) => s.op === 'schedule').map((s) => (s.ret as { ignore?: boolean })?.ignore);
  if (!ignored.includes(true) || !ignored.includes(false)) problems.push('guardian-state-rules: the schedule never went both ways');
  if (!steps.some((s) => s.op === 'legacy' && s.ret === null) || !steps.some((s) => s.op === 'legacy' && typeof s.ret === 'string')) problems.push('guardian-state-rules: the legacy values were never both found and missing');
  return problems;
}
