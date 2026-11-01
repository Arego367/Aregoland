/**
 * Guardian notes vectors (N2, 3642o, card 2 guardian side part 2d, 3900t): the
 * guardian side's strings and notes — written by the web app's own code in
 * `guardian-grant-signing.ts`, `guardian-witness.ts`, `guardian-drop-note.ts`,
 * `guardian-bitten.ts`, `guardian-bitte-state.ts` and `guardian-bridge-diag.ts`
 * before they ran on the core:
 *
 *   * every signed string (the approvals, the unlink, the co-guardian removal,
 *     the account anchor, the export, the audit rebind with its sorted list);
 *   * which guardians the server names are witnessed here;
 *   * the dropped-guardian note `aregoland_guardian_drop_note` from every
 *     shape — claimed, cleared, one forgotten, unchanged writes left alone;
 *   * the child's own requests `aregoland_child_guardian_bitten` from every
 *     shape (the AL-ID normalised, one per id) — added, reached, withdrawn,
 *     dropped — and the open requests with their sign against the relay store;
 *   * the diagnosis kinds and lines.
 *
 * After every step: the answer, both stores and the diagnosis lines. Built in
 * a process of its own (`isolated.ts`). The committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_account_guardian_notes.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const now = Date.UTC(2026, 10, 1, 14, 0, 0);
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

export async function build() {
  const env = installEnv('account-guardian-notes-vectors-3900t');
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    const GS = await import('../../../src/app/lib/guardian-grant-signing');
    const W = await import('../../../src/app/lib/guardian-witness');
    const DN = await import('../../../src/app/lib/guardian-drop-note');
    const B = await import('../../../src/app/lib/guardian-bitten');
    const BS = await import('../../../src/app/lib/guardian-bitte-state');
    const BD = await import('../../../src/app/lib/guardian-bridge-diag');
    const G = await import('../../../src/app/lib/diagnostics');
    const I = await import('../../../src/app/auth/identity');
    const L = await import('../../../src/app/lib/child-lock');
    const CT = await import('../../../src/app/auth/contacts');
    await core.whenCards();
    localStorage.clear();
    // The window's events, counted: which writes announce themselves.
    const events: string[] = [];
    const w = globalThis as unknown as { window?: Record<string, unknown>; Event?: unknown };
    if (!w.window) w.window = globalThis as unknown as Record<string, unknown>;
    if (typeof w.Event !== 'function') w.Event = class { type: string; constructor(t: string) { this.type = t; } };
    const realDispatch = w.window.dispatchEvent;
    w.window.dispatchEvent = (e: { type: string }) => { events.push(e.type); return true; };
    const NOTE = 'aregoland_guardian_drop_note';
    const BIT = 'aregoland_child_guardian_bitten';
    const REL = 'aregoland_pending_guardian_relays';
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'KID-1', displayName: 'Kid', publicKeyJwk: {}, privateKeyJwk: {}, is_child: true, guardians: ['G-1'], createdAt: '2026-01-01T00:00:00.000Z' }));
    localStorage.setItem('aregoland_guardian_anchors', JSON.stringify([{ id: 'G-ANKER' }]));
    G.setProbeEnabled('guardian', true);
    G.clearProbe('guardian');

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });

    // The signed strings.
    const u = 'Ä😀é';
    const strings: Array<[string, unknown[], (...a: string[]) => string]> = [
      ['contactApproval', ['KID-1', 'C-2', '2026-11-01T14:00:00.000Z', 'enc'], GS.contactApprovalSignedData as never],
      ['spaceJoinApproval', ['KID-1', 'S-1', 'F-1', 'ts', 'sealed', u], GS.spaceJoinApprovalSignedData as never],
      ['groupJoinApproval', ['KID-1', 'G-9', 'digest', 'ts'], GS.groupJoinApprovalSignedData as never],
      ['calendarInviteApproval', ['', 'E-1', 'd', ''], GS.calendarInviteApprovalSignedData as never],
      ['groupCreateApproval', ['KID-1', 'R-1', 'c', 'ts'], GS.groupCreateApprovalSignedData as never],
      ['childUnlink', ['KID-1', 'ts'], GS.childUnlinkSignedData as never],
      ['childRemoveCoGuardian', ['KID-1', 'G-2', 'ts'], GS.childRemoveCoGuardianSignedData as never],
      ['childAccountAnchor', ['KID-1', 'ts'], GS.childAccountAnchorSignedData as never],
      ['childExport', [u, 'ts'], GS.childExportSignedData as never],
      ['guardianAuditRebind', ['KID-1', 'G-1', 'a|b'], GS.guardianAuditRebindSignedData as never],
    ];
    for (const [kind, args, fn] of strings) st({ op: 'signed', kind, args }, () => fn(...(args as string[])));
    for (const entries of [
      [],
      [{ kategorie: 'fsk', aktion: 'set', timestamp: 't2' }, { kategorie: 'fsk', aktion: 'set', timestamp: 't1' }, { kategorie: 'b', aktion: 'x', timestamp: 't' }],
      [{ kategorie: '￿', aktion: 'a', timestamp: '1' }, { kategorie: '😀', aktion: 'a', timestamp: '1' }, { kategorie: 'Z', aktion: 'a', timestamp: '1' }, { kategorie: 'Z', aktion: 'a', timestamp: '1' }],
    ]) st({ op: 'rebindList', entries }, () => GS.guardianAuditRebindListe(entries));
    // Witnessed or not.
    for (const [child, server] of [
      ['KID-1', ['G-1', 'KID-1', 'G-1', '', 7, null, 'G-X']],
      ['', ['KID-1']],
      ['KID-1', []],
    ] as Array<[string, unknown[]]>) {
      // Witnessed here: this device (no linked devices, family round or consents in this world).
      st({ op: 'split', child, server, known: child ? ['KID-1'] : [] }, () => W.splitWitnessedGuardians(child, server as string[]));
    }
    // The dropped-guardian note.
    for (const shape of [null, '', 'kaputt', '{}', '["G-1","",5,"G-2"]']) {
      raw(NOTE, shape);
      st({ op: 'dropped', label: `shape ${String(shape)}` }, () => DN.loadDroppedGuardians());
    }
    st({ op: 'noteClaimed', claimed: ['G-1', 'G-ANKER', 'G-1', '', 4, 'G-3'] }, () => DN.noteClaimedGuardians(['G-1', 'G-ANKER', 'G-1', '', 4, 'G-3']));
    st({ op: 'noteClaimed', claimed: ['G-1', 'G-3'], label: 'unchanged' }, () => DN.noteClaimedGuardians(['G-1', 'G-3']));
    st({ op: 'forgetDropped', id: 'G-9' }, () => DN.forgetDroppedGuardian('G-9'));
    st({ op: 'forgetDropped', id: 'G-1' }, () => DN.forgetDroppedGuardian('G-1'));
    st({ op: 'clearDropped' }, () => DN.clearDroppedGuardians());
    st({ op: 'clearDropped', label: 'again' }, () => DN.clearDroppedGuardians());
    // The child's own requests, from every shape.
    for (const shape of [null, '', 'kaputt', '{}', JSON.stringify([
      null, 5, 'x', [1],
      { relayId: 'r1', kind: 'contact', deviceId: 'D-1', displayName: 'Ana', alId: ' AL-12 ', askedAt: 5, reached: true, withdrawn: false, extra: 1 },
      { relayId: 'r1b', kind: 'contact', deviceId: 'D-1', displayName: 'dup' },
      { relayId: 7, kind: 'contact', deviceId: 'D-2' },
      { relayId: '', kind: 'contact', deviceId: 'D-3', displayName: 9, alId: 'kein', askedAt: 'x' },
      { relayId: 'r4', kind: 'other', deviceId: 'D-4' },
      { relayId: 'r5', kind: 'contact', deviceId: '' },
      { relayId: 'r6', kind: 'contact', deviceId: 'D-6', alId: 'AL-77', askedAt: Number.POSITIVE_INFINITY, withdrawn: true },
    ])]) {
      raw(BIT, shape);
      st({ op: 'bitten', label: `shape ${String(shape).slice(0, 12)}` }, () => B.loadGuardianBitten());
    }
    raw(BIT, null);
    st({ op: 'add', bitte: { kind: 'contact', deviceId: 'D-1', displayName: 'Ana', alId: 'AL-1', relayId: 'r1', askedAt: now, reached: true, withdrawn: true } }, () => B.addGuardianBitte({ kind: 'contact', deviceId: 'D-1', displayName: 'Ana', alId: 'AL-1', relayId: 'r1', askedAt: now, reached: true, withdrawn: true } as never));
    st({ op: 'add', bitte: { kind: 'contact', deviceId: 'D-2', displayName: 'Ben', relayId: 'r2', askedAt: now } }, () => B.addGuardianBitte({ kind: 'contact', deviceId: 'D-2', displayName: 'Ben', relayId: 'r2', askedAt: now }));
    st({ op: 'add', bitte: { kind: 'contact', deviceId: 'D-3', displayName: 'Cem', relayId: '', askedAt: now } }, () => B.addGuardianBitte({ kind: 'contact', deviceId: 'D-3', displayName: 'Cem', relayId: '', askedAt: now }));
    st({ op: 'add', bitte: { kind: 'contact', deviceId: 'D-1', displayName: 'Ana neu', relayId: 'r1n', askedAt: now + 1 } }, () => B.addGuardianBitte({ kind: 'contact', deviceId: 'D-1', displayName: 'Ana neu', relayId: 'r1n', askedAt: now + 1 }));
    st({ op: 'reached', relayId: 'r2' }, () => B.noteGuardianBitteReached('r2'));
    st({ op: 'reached', relayId: 'r2', label: 'again' }, () => B.noteGuardianBitteReached('r2'));
    st({ op: 'reached', relayId: 'nope' }, () => B.noteGuardianBitteReached('nope'));
    st({ op: 'withdraw', id: 'contact:D-3' }, () => B.withdrawGuardianBitte('contact:D-3'));
    st({ op: 'withdraw', id: 'contact:D-3', label: 'again' }, () => B.withdrawGuardianBitte('contact:D-3'));
    st({ op: 'withdraw', id: 'contact:none' }, () => B.withdrawGuardianBitte('contact:none'));
    st({ op: 'withdrawn', id: 'contact:D-3' }, () => B.withdrawnGuardianBitte('contact:D-3'));
    st({ op: 'withdrawn', id: 'contact:D-2' }, () => B.withdrawnGuardianBitte('contact:D-2'));
    // Open requests against the relay store.
    raw(REL, JSON.stringify([
      { key: 'contact_scan_request:D-1', payload: { t: 'contact_scan_request' }, createdAt: 1, relayId: 'r1n', deliveredTo: [], unsealedFor: ['G-1'] },
      { key: 'contact_scan_request:D-4', payload: { t: 'contact_scan_request' }, createdAt: 1, relayId: 'r4', deliveredTo: ['G-1'] },
      { key: 'contact_scan_request:D-5', payload: { t: 'contact_scan_request' }, createdAt: 1, relayId: 'r5', deliveredTo: [] },
    ]));
    st({ op: 'add', bitte: { kind: 'contact', deviceId: 'D-4', displayName: 'Dan', relayId: 'r4', askedAt: now } }, () => B.addGuardianBitte({ kind: 'contact', deviceId: 'D-4', displayName: 'Dan', relayId: 'r4', askedAt: now }));
    st({ op: 'add', bitte: { kind: 'contact', deviceId: 'D-5', displayName: 'Eli', relayId: 'r5', askedAt: now } }, () => B.addGuardianBitte({ kind: 'contact', deviceId: 'D-5', displayName: 'Eli', relayId: 'r5', askedAt: now }));
    st({ op: 'add', bitte: { kind: 'contact', deviceId: 'D-6', displayName: 'Fay', relayId: 'gone', askedAt: now } }, () => B.addGuardianBitte({ kind: 'contact', deviceId: 'D-6', displayName: 'Fay', relayId: 'gone', askedAt: now }));
    st({ op: 'add', bitte: { kind: 'contact', deviceId: 'D-7', displayName: 'Gil', relayId: 'r5', askedAt: now } }, () => B.addGuardianBitte({ kind: 'contact', deviceId: 'D-7', displayName: 'Gil', relayId: 'r5', askedAt: now }));
    st({ op: 'withdraw', id: 'contact:D-7' }, () => B.withdrawGuardianBitte('contact:D-7'));
    st({ op: 'approve', deviceId: 'D-5' }, () => localStorage.setItem('aregoland_guardian_approved', JSON.stringify(['D-5'])));
    st({ op: 'open' }, () => BS.openGuardianBitten());
    st({ op: 'open', label: 'again' }, () => BS.openGuardianBitten());
    st({ op: 'dropBitten', ids: [] }, () => B.dropGuardianBitten([]));
    st({ op: 'dropBitten', ids: ['contact:D-2', 'contact:x'] }, () => B.dropGuardianBitten(['contact:D-2', 'contact:x']));
    st({ op: 'dropBitten', ids: ['contact:x'], label: 'nothing' }, () => B.dropGuardianBitten(['contact:x']));
    // The diagnosis kinds and lines.
    for (const p of [{ t: 'contact_scan_request' }, { t: 'Bad Kind' }, { t: '' }, { t: 5 }, ['x'], null, 'x', { t: 'a'.repeat(48) }, { t: 'a'.repeat(49) }, { t: '9a' }]) {
      st({ op: 'relayKind', payload: p }, () => BD.relayKind(p));
    }
    for (const m of [{ type: 'child_settings_update' }, { type: '' }, { type: 3 }, null, [1]]) st({ op: 'deliveryKind', message: m }, () => BD.deliveryKind(m));
    st({ op: 'lines' }, () => {
      BD.logGuardianOut('k', 'queued');
      BD.logGuardianOut('k', 'acked', '2 Geräte');
      BD.logGuardianOut('k', 'x', '');
      BD.logGuardianIn('k', 'arrived', 'd');
      BD.logGuardianAnswerOut('k', 'sent', 3);
      BD.logGuardianAnswerOut('k', 'sent', 0.5);
      BD.logGuardianAnswerOut('k', 'sent');
      BD.logGuardianAnswerIn('k', 'filed', 'x');
      BD.logGuardianAnswerIn('k', 'filed');
    });
    
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      // What the web hands the core: the AL-IDs normalised, the answered requests.
      const norm: Record<string, string | null> = {};
      try {
        const list = JSON.parse(localStorage.getItem(BIT) ?? '[]');
        if (Array.isArray(list)) for (const it of list) if (it && typeof it.alId === 'string') norm[it.alId] = I.normalizeAlId(it.alId);
      } catch { /* not a list */ }
      step.norm = norm;
      if (step.op === 'open') {
        step.answered = B.loadGuardianBitten().filter((b) => L.loadVerwalterApproved().includes(b.deviceId) || CT.loadContacts().some((c) => c.deviceId === b.deviceId)).map((b) => b.deviceId);
      }
      if (step.op === 'add') step.bitteText = JSON.stringify(step.bitte);
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      const probe = G.getProbeText('guardian', 'Guardian').split('\n').filter((l) => / (child|guardian)(→|←)(guardian|child) /.test(l)).map((l) => l.replace(/^.*? ((child|guardian)(→|←)(guardian|child) )/, '$1'));
      G.clearProbe('guardian');
      out.push({ ...step, now, ret, error, note: localStorage.getItem(NOTE), bitten: localStorage.getItem(BIT), relays: localStorage.getItem(REL), probe, events: events.splice(0) });
    }
    localStorage.clear();
    w.window.dispatchEvent = realDispatch;
    return { about: "the guardian side's strings and notes (card 2 guardian side part 2d, 3900t)", steps: out };
  } finally {
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: unknown; probe: string[] }>;
  if (steps.some((s) => s.error)) problems.push('account-guardian-notes: a step threw');
  if (!steps.some((s) => s.op === 'open' && Array.isArray(s.ret) && s.ret.length > 0)) problems.push('account-guardian-notes: no open request');
  if (!steps.some((s) => s.op === 'lines' && s.probe.length >= 8)) problems.push('account-guardian-notes: the lines were not written');
  return problems;
}
