/**
 * Small guardian rules left on the web, second group (cover 4456, piece
 * 4456bu; card 2 2.5 — 2786e, 1375h, 3900t), written by the web app's own
 * code before they ran on the core:
 *
 *   * a contact ask: whether the id fits the queue, whether the ask is kept
 *     (waiting or silent), its relay payload and entry, its id;
 *   * which asks are answered (approved, or already a contact);
 *   * a history entry's id, who may write the child's history, the guard
 *     before noting an action, the pot's id and time;
 *   * the children's alias map and the server's raw rows;
 *   * which key of a child is used.
 *
 * After every step: the answer or the error. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_guardian_small_rest_two.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('guardian-small-rest-two-vectors-4456bu');
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const B = await import('../../../src/app/lib/guardian-bitte-state');
    const N = await import('../../../src/app/lib/guardian-bitten');
    const A = await import('../../../src/app/lib/child-guardian-audit');
    const C = await import('../../../src/app/lib/guardian-children');
    const L = await import('../../../src/app/lib/child-lock');
    localStorage.clear();
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string) => st({ op: 'raw', key, value }, () => localStorage.setItem(key, value));

    // ── A contact ask ──
    const long = 'X'.repeat(64);
    for (const id of ['A1', '', long, long + 'Y', 'ä'.repeat(64)]) st({ op: 'fits', id }, () => B.bitteFits(id));
    const plans: Array<[string, Record<string, unknown>]> = [
      ['waiting, an AL-ID', { deviceId: 'A1', displayName: 'Ben', alId: 'AL-12', sent: 'queued', waits: true }],
      ['silent', { deviceId: 'A1', displayName: 'Ben', alId: null, sent: 'silent', waits: false }],
      ['delivered', { deviceId: 'A1', displayName: 'Ben', alId: null, sent: 'delivered', waits: false }],
      ['refused', { deviceId: 'A1', displayName: 'Ben', alId: null, sent: 'refused', waits: false }],
      ['no name', { deviceId: 'A1', displayName: null, alId: '', sent: 'queued', waits: true }],
      ['a name that is no text', { deviceId: 'A1', displayName: 5, alId: null, sent: 'silent', waits: true }],
      ['a long id', { deviceId: long + 'TAIL', displayName: 'x', alId: null, sent: 'queued', waits: true }],
    ];
    for (const [label, f] of plans) st({ op: 'plan', label, f }, () => B.bittePlan(f as never));
    for (const id of ['A1', '', 'a:b']) st({ op: 'bitteId', id }, () => N.guardianBitteId({ kind: 'contact', deviceId: id }));

    // ── Which asks are answered ──
    raw('aregoland_child_guardian_bitten', JSON.stringify([
      { kind: 'contact', deviceId: 'A1', displayName: 'A', relayId: 'r1', askedAt: 1 },
      { kind: 'contact', deviceId: 'A2', displayName: 'B', relayId: 'r2', askedAt: 2 },
      { kind: 'contact', deviceId: 'A3', displayName: 'C', relayId: '', askedAt: 3 },
    ]));
    st({ op: 'answered', label: 'none', contacts: [] }, () => B.bitteAnsweredIds([]));
    st({ op: 'answered', label: 'a contact', contacts: ['A2', 'Z'] }, () => B.bitteAnsweredIds(['A2', 'Z']));
    st({ op: 'approve', id: 'A3' }, () => L.markVerwalterApproved('A3'));
    st({ op: 'answered', label: 'approved and a contact', contacts: ['A2'] }, () => B.bitteAnsweredIds(['A2']));

    // ── The child's history ──
    for (const [g, k, a, t] of [['G1', 'fsk', 'update', '2026-11-17T08:00:00.000Z'], ['', '', '', ''], ['G|1', 'a|b', 'c', 'd']]) {
      st({ op: 'entryId', g, k, a, t }, () => A.childAuditEntryId(g, k, a, t));
      st({ op: 'admits', g, k, a }, () => A.auditAdmits(g, k, a));
    }
    for (const current of [false, true]) for (const former of [false, true]) st({ op: 'writer', current, former }, () => A.auditWriterMay(current, former));
    for (const [label, e] of [['an entry', { id: 'x|y', zeitstempel: 'T' }], ['no id', { zeitstempel: 'T' }], ['a number id', { id: 5 }], ['null id', { id: null, zeitstempel: null }]] as const) {
      st({ op: 'potId', label, e }, () => A.childAuditPotId(e as never));
      st({ op: 'potAt', label, e }, () => A.childAuditPotAt(e as never));
    }

    // ── The children's alias map and raw rows ──
    const rows = [{ childId: 'K1', groupId: 'G1', alId: 'AL-1' }, { childId: 'K2' }, { childId: 'K1', groupId: 'G9' }, { childId: 7 }, { childId: '' }];
    for (const plain of [false, true]) st({ op: 'aliasMap', plain, rows }, () => C.childAliasMap(rows as never, plain));
    for (const [label, r] of [['rows', [{ child_id: 'K1', group_id: 'G1', al_id: 'AL-1' }, { child_id: '' }, null, { child_id: 5 }, { child_id: 'K2' }, 'x']], ['no list', { child_id: 'K1' }], ['empty', []]] as const) {
      st({ op: 'rawRows', label, raw: r }, () => C.rawChildRows(r));
    }

    // ── Which key of a child ──
    const kc = { kty: 'EC', x: 'c' }, kl = { kty: 'EC', x: 'l' };
    for (const [label, c, l] of [['both', kc, kl], ['only learned', null, kl], ['only contact', kc, null], ['none', null, null]] as const) {
      st({ op: 'key', label, contact: c, learned: l }, () => C.childKeyPick(c as never, l as never));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: "small guardian rules left on the web, second group (cover 4456, 4456bu)", steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.steps as Array<{ op: string; ret: unknown; error: string | null }>;
  return steps.some((s) => s.error) ? ['guardian-small-rest-two: a step threw'] : [];
}
