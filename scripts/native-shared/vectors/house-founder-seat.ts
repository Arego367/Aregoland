/**
 * House founder seat vectors (N2, 4010aa; card 6 part 3, slice 5e — the
 * founder's own continuation (3301cs) and the seat moves to another device of
 * the founder's account (3510bh/3510bz)): written by the web app's own
 * functions in `space-member-continue.ts` — whether a founder may continue as
 * another identity, whether the seat may move to this device, the house after
 * the seat moved (founder id, hand-over and its chain, the old grants gone),
 * which houses' seats a leaving device holds, whether a removal may go on,
 * whom the new founder signs a role grant anew and the house with them.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), the houses that count as dead (`dead`) and its answer (`ret`). The
 * hand-over, the server's approval, the grants and MLS around these stay on
 * the web; `space-founder-continue` and `device-remove-seat-moves` smoke them.
 *
 * Since 4010aa these functions are adapters over the core
 * (`core/src/cards/house/member_continue.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_founder_seat.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-founder-seat-4010aa');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const cont = await import('../../../src/app/lib/space-member-continue');
    const T0 = '2026-01-01T00:00:00.000Z';
    const AT = new Date(FIXED_NOW).toISOString();
    const F = 'f'.repeat(24), F2 = 'e'.repeat(24), M = 'a'.repeat(24), N = 'b'.repeat(24), G = 'c'.repeat(24);
    const SP = 'space-4010aa';
    const row = (id: string, role: string, extra: Record<string, unknown> = {}) => ({ deviceId: id, displayName: id.slice(0, 3), role, roles: [role], joinedAt: T0, ...extra });
    const house = (extra: Record<string, unknown> = {}) => ({
      id: SP, name: 'Sonnenweg', founderId: F,
      members: [row(F, 'founder'), row(M, 'admin', { roles: ['admin', 'Kassenwart'], roleGrant: { by: F } }), row(N, 'member'), row(G, 'guest')],
      removedMembers: [], ...extra,
    });
    const transfer = (from: string, to: string, at: number, sig: string, space = SP) => ({ v: 1, space_id: space, old_founder_id: from, new_founder_id: to, transferred_at: at, account_signature: sig });

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, dead: string[] = []) => {
      let ret: string | null;
      try {
        ret = J(run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: argText(args), dead, ret });
    };

    // ── may the founder continue as another identity ───────────────────────
    const start = (label: string, space: unknown, from: string | null, to: string | null) =>
      add(`continue start: ${label}`, 'founderContinueStart', { space, fromId: from, toId: to }, () => cont.founderContinueStart(space as never, from, to));
    await start('the founder as a new identity', house(), F, F2);
    await start('no house', null, F, F2);
    await start('no old identity', house(), null, F2);
    await start('no new identity', house(), F, null);
    await start('the same identity', house(), F, F);
    await start('not the founder', house(), M, F2);
    await start('the new identity is a member already', house(), F, N);
    await start('a house without a roster', { id: SP, founderId: F }, F, F2);

    // ── may the seat move to this device ───────────────────────────────────
    const seat = (label: string, space: unknown, me: string | null, founderDevice: boolean) =>
      add(`seat start: ${label}`, 'seatMoveStart', { space, meId: me, founderDevice }, () => cont.seatMoveStart(space as never, me, founderDevice));
    await seat('a founder device of the account', house(), F2, true);
    await seat('no house', null, F2, true);
    await seat('a house without founder', house({ founderId: '' }), F2, true);
    await seat('no identity', house(), null, true);
    await seat('already the founder', house(), F, true);
    await seat('not a founder device', house(), F2, false);

    // ── the house after the seat moved ─────────────────────────────────────
    const rekeyed = cont.continueMemberInSpace(house() as never, F, F2, { displayName: 'Fritz', at: AT })!;
    const hand = transfer(F, F2, FIXED_NOW, 'sig-new');
    const next = (label: string, space: unknown, re: unknown, to: string, handOver: unknown) =>
      add(`seat next: ${label}`, 'founderSeatNext', { space, rekeyed: re, newFounderId: to, handOver, at: AT }, () => cont.founderSeatNext(space as never, re as never, to, handOver as never, AT));
    await next('a first hand-over', house(), rekeyed, F2, hand);
    const before = transfer('9'.repeat(24), F, FIXED_NOW - 86_400_000, 'sig-old');
    await next('the hand-over before it joins the chain', house({ founderTransfer: before }), rekeyed, F2, hand);
    await next('a chain held already, a link twice', house({ founderTransfer: before, founderTransferChain: [before, transfer('8'.repeat(24), '9'.repeat(24), FIXED_NOW - 2 * 86_400_000, 'sig-older')] }), rekeyed, F2, hand);
    await next('a link of another house stays out', house({ founderTransferChain: [transfer('7'.repeat(24), F, FIXED_NOW - 86_400_000, 'sig-x', 'space-other')] }), rekeyed, F2, hand);
    await next('a broken link stays out', house({ founderTransferChain: [{ v: 2 }, null, 'x'] }), rekeyed, F2, hand);
    await next('a chain past 32 links keeps the newest', house({ founderTransferChain: Array.from({ length: 40 }, (_, i) => transfer(`${i}`.padStart(24, '0'), F, FIXED_NOW - (50 - i) * 86_400_000, `sig-${i}`)) }), rekeyed, F2, hand);
    await next('every old grant goes', house(), { ...rekeyed, members: rekeyed.members.map((m) => ({ ...m, roleGrant: { by: F } })) }, F2, hand);

    // ── which seats a leaving device holds ─────────────────────────────────
    const spaces = [house(), { ...house(), id: 'space-dead' }, { ...house(), id: 'space-other', founderId: M }, null, { name: 'no id', founderId: F }, { ...house(), id: 'space-two' }];
    add('seats: the alive houses it founds', 'seatSpaceIds', { spaces, leavingId: F }, () => cont.seatSpaceIds(spaces as never, F, (id) => id === 'space-dead'), ['space-dead']);
    add('seats: none for another device', 'seatSpaceIds', { spaces, leavingId: G }, () => cont.seatSpaceIds(spaces as never, G, () => false));
    add('seats: no houses', 'seatSpaceIds', { spaces: [], leavingId: F }, () => cont.seatSpaceIds([], F, () => false));

    // ── may the removal go on ──────────────────────────────────────────────
    for (const [label, outcome, anyway] of [
      ['every house moved', { ok: true, failed: [], unreachable: [] }, false],
      ['a house without network', { ok: false, failed: ['Sonnenweg'], unreachable: ['Sonnenweg'] }, false],
      ['a house without network, remove anyway', { ok: false, failed: ['Sonnenweg'], unreachable: ['Sonnenweg'] }, true],
      ['a house refused', { ok: false, failed: ['Sonnenweg'], unreachable: [] }, false],
      ['a house refused, remove anyway', { ok: false, failed: ['Sonnenweg'], unreachable: [] }, true],
    ] as const) {
      add(`removal: ${label}`, 'removalAfterSeatMoves', { outcome, removeAnyway: anyway }, () => cont.removalAfterSeatMoves(outcome as never, anyway));
    }

    // ── what the new founder signs anew ────────────────────────────────────
    const moved = cont.founderSeatNext(house() as never, rekeyed, F2, hand as never, AT);
    add('resign: the members with a role', 'resignTargets', { space: moved, meId: F2 }, () => cont.resignTargets(moved, F2));
    add('resign: the old role field only', 'resignTargets', { space: { ...moved, members: [row(F2, 'founder'), { deviceId: N, role: 'admin', joinedAt: T0 }, { deviceId: G, roles: [], joinedAt: T0 }] }, meId: F2 },
      () => cont.resignTargets({ ...moved, members: [row(F2, 'founder'), { deviceId: N, role: 'admin', joinedAt: T0 }, { deviceId: G, roles: [], joinedAt: T0 }] } as never, F2));
    add('resign: nobody', 'resignTargets', { space: { ...moved, members: [row(F2, 'founder')] }, meId: F2 }, () => cont.resignTargets({ ...moved, members: [row(F2, 'founder')] } as never, F2));
    const grants = { [M]: { v: 1, target_device_id: M, roles: ['admin', 'Kassenwart'] }, nobody: { v: 1 } };
    add('grants: put on their members', 'withGrants', { space: moved, grants }, () => cont.withGrants(moved, grants));
    add('grants: none', 'withGrants', { space: moved, grants: {} }, () => cont.withGrants(moved, {}));

    return {
      note: 'Card 6 founder seat (4010aa): every case is one web function of space-member-continue.ts with its arguments (args, each JSON text), the houses that count as dead (dead) and its answer (ret).',
      cases,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 30) problems.push('house-founder-seat: fewer cases than written');
  return problems;
}
