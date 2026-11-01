/**
 * Circle group admission vectors (N2, 4010x; card 6 part 3, slice 6c — a
 * child's admission to a group by its guardian, 1730/1950/2950): written by
 * the web app's own functions in `group-guardian-admission.ts` — who decides
 * a group join, the guardian's yes per group (stored, synced in, dropped),
 * the invitations held for that yes (held, capped, found, dropped, dismissed
 * and brought back), the groups a child wants to found, the roster digests a
 * yes is signed over, and the sentence keys the screen shows.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), the stores before (`seed`) and after (`stores`) and its answer
 * (`ret`). What other modules hold (the child lock, the guardian's
 * confirmation, a group removed by me, the done marks, the sync engine) is an
 * argument here or stays outside.
 *
 * Since 4010x these functions are adapters over the core
 * (`core/src/cards/house/group_admission.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_group_admission.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

const STORES = ['aregoland_group_guardian_admitted', 'aregoland_group_invitations_held', 'aregoland_group_invitations_dismissed', 'aregoland_group_creations_held'];

export async function build() {
  const env = installEnv('circle-group-admission-4010x');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now() { return FIXED_NOW; }
  } as DateConstructor;
  g.Date = PinnedDate;
  const win = g as { dispatchEvent?: (e: Event) => boolean; CustomEvent?: unknown };
  const realDispatch = win.dispatchEvent;
  const realCustomEvent = win.CustomEvent;
  win.dispatchEvent = () => true;
  if (!realCustomEvent) win.CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const adm = await import('../../../src/app/lib/group-guardian-admission');
    const ls = globalThis.localStorage;
    const G = 'group-' + 'a'.repeat(24), G2 = 'group-' + 'b'.repeat(24), G3 = 'group-g' + 'c'.repeat(48);
    const ME = 'd'.repeat(24), A = 'e'.repeat(24), B = 'f'.repeat(24);

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, seed?: Record<string, string | null>) => {
      if (seed) for (const k of STORES) {
        const v = seed[k];
        if (v === undefined) continue;
        if (v === null) ls.removeItem(k);
        else ls.setItem(k, v);
      }
      const before = Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: argText(args), seed: before, ret, stores: Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)])) });
    };
    const none = Object.fromEntries(STORES.map((k) => [k, null])) as Record<string, string | null>;

    // ── who decides ────────────────────────────────────────────────────────
    for (const childLocked of [false, true]) for (const guardianConfirmed of [false, true]) for (const unverified of [false, true]) {
      const facts = { childLocked, guardianConfirmed, unverified };
      await add(`admission: ${JSON.stringify(facts)}`, 'admissionFrom', { facts }, () => adm.admissionFrom(facts));
    }

    // ── the guardian's yes ─────────────────────────────────────────────────
    const ADM = 'aregoland_group_guardian_admitted';
    await add('admitted: nothing stored', 'isGroupAdmittedByGuardian', { groupId: G }, () => adm.isGroupAdmittedByGuardian(G), none);
    await add('mark: the first yes', 'markGroupAdmittedByGuardian', { groupId: G }, () => adm.markGroupAdmittedByGuardian(G));
    await add('mark: the same yes again', 'markGroupAdmittedByGuardian', { groupId: G }, () => adm.markGroupAdmittedByGuardian(G));
    await add('mark: no group', 'markGroupAdmittedByGuardian', { groupId: '' }, () => adm.markGroupAdmittedByGuardian(''));
    await add('admitted: the group', 'isGroupAdmittedByGuardian', { groupId: G }, () => adm.isGroupAdmittedByGuardian(G));
    await add('admitted: another group', 'isGroupAdmittedByGuardian', { groupId: G2 }, () => adm.isGroupAdmittedByGuardian(G2));
    await add('admitted: no group', 'isGroupAdmittedByGuardian', { groupId: '' }, () => adm.isGroupAdmittedByGuardian(''));
    const oldForm = JSON.stringify([G, { id: G2, updatedAt: 7 }, { id: '' }, { id: 5 }, null, 3, { nope: true }]);
    await add('admitted: the old form and junk', 'isGroupAdmittedByGuardian', { groupId: G2 }, () => adm.isGroupAdmittedByGuardian(G2), { [ADM]: oldForm });
    await add('mark: on a store with the old form and junk', 'markGroupAdmittedByGuardian', { groupId: G3 }, () => adm.markGroupAdmittedByGuardian(G3), { [ADM]: oldForm });
    await add('admitted: a broken store', 'isGroupAdmittedByGuardian', { groupId: G }, () => adm.isGroupAdmittedByGuardian(G), { [ADM]: '{x' });
    await add('admitted: not a list', 'isGroupAdmittedByGuardian', { groupId: G }, () => adm.isGroupAdmittedByGuardian(G), { [ADM]: '{"a":1}' });
    for (const [label, r] of [['a record', { id: G2, updatedAt: '2026-10-01T00:00:00.000Z' }], ['a stamp as a number', { id: G3, updatedAt: 5 }], ['no stamp', { id: 'group-x' }], ['no id', { updatedAt: 'x' }], ['an id of another type', { id: 7 }], ['null', null], ['text', 'group-y']] as const) {
      await add(`sync in: ${label}`, 'admissionUpsert', { r }, () => adm.admissionUpsert(r), { [ADM]: JSON.stringify([{ id: G, updatedAt: '2026-09-01T00:00:00.000Z' }]) });
    }
    await add('sync in: known already', 'admissionUpsert', { r: { id: G, updatedAt: 'later' } }, () => adm.admissionUpsert({ id: G, updatedAt: 'later' }));
    await add('drop: the yes', 'dropAdmitted', { groupId: G }, () => adm.dropAdmitted(G), { [ADM]: JSON.stringify([{ id: G, updatedAt: 'a' }, { id: G2, updatedAt: 'b' }]) });
    await add('drop: the last yes', 'dropAdmitted', { groupId: G2 }, () => adm.dropAdmitted(G2));
    await add('drop: nothing there', 'dropAdmitted', { groupId: G }, () => adm.dropAdmitted(G));
    await add('may join: on its own', 'mayJoinFrom', { admission: 'self', groupId: G }, () => adm.mayJoinFrom('self', G), none);
    await add('may join: a guardian decides, no yes', 'mayJoinFrom', { admission: 'guardian', groupId: G }, () => adm.mayJoinFrom('guardian', G));
    await add('may join: a guardian said yes', 'mayJoinFrom', { admission: 'guardian', groupId: G }, () => adm.mayJoinFrom('guardian', G), { [ADM]: JSON.stringify([{ id: G, updatedAt: 'a' }]) });
    await add('may join: nobody decides, a yes from before', 'mayJoinFrom', { admission: 'none', groupId: G }, () => adm.mayJoinFrom('none', G));

    // ── invitations held for the yes ───────────────────────────────────────
    const HELD = 'aregoland_group_invitations_held';
    const inv = (groupId: string, heldAt: number, extra: Record<string, unknown> = {}) => ({ groupId, name: 'Kochen', members: [{ deviceId: A, displayName: 'Anna', role: 'owner' }, { deviceId: ME, displayName: 'Ich', role: 'member' }], senderDeviceId: A, fromInvitation: true, heldAt, ...extra });
    await add('held: nothing', 'loadHeldGroupInvitations', {}, () => adm.loadHeldGroupInvitations(), none);
    await add('hold: the first', 'holdGroupInvitation', { inv: inv(G, 10) }, () => adm.holdGroupInvitation(inv(G, 10) as never));
    await add('hold: a second group', 'holdGroupInvitation', { inv: inv(G2, 5, { guardianAsked: true, areas: { x: 1 } }) }, () => adm.holdGroupInvitation(inv(G2, 5, { guardianAsked: true, areas: { x: 1 } }) as never));
    await add('hold: the same group again replaces it', 'holdGroupInvitation', { inv: inv(G, 20, { name: 'Neu' }) }, () => adm.holdGroupInvitation(inv(G, 20, { name: 'Neu' }) as never));
    await add('held: two, oldest kept first', 'loadHeldGroupInvitations', {}, () => adm.loadHeldGroupInvitations());
    await add('held: the group', 'heldGroupInvitation', { groupId: G2 }, () => adm.heldGroupInvitation(G2));
    await add('held: another group', 'heldGroupInvitation', { groupId: G3 }, () => adm.heldGroupInvitation(G3));
    const many = JSON.stringify(Array.from({ length: 55 }, (_, i) => inv(`group-${String(i).padStart(24, '0')}`, 1000 - i)));
    await add('hold: past the cap of 50 the oldest go', 'holdGroupInvitation', { inv: inv(G3, 2000) }, () => adm.holdGroupInvitation(inv(G3, 2000) as never), { [HELD]: many });
    const junk = JSON.stringify([inv(G, 1), { groupId: '', members: [] }, { groupId: G2 }, { groupId: 5, members: [] }, null, 'x', { groupId: G3, members: 'no' }]);
    await add('held: junk entries are not invitations', 'loadHeldGroupInvitations', {}, () => adm.loadHeldGroupInvitations(), { [HELD]: junk });
    await add('hold: on a store with junk', 'holdGroupInvitation', { inv: inv(G2, 3) }, () => adm.holdGroupInvitation(inv(G2, 3) as never), { [HELD]: junk });
    await add('hold: an entry without a stamp sorts first', 'holdGroupInvitation', { inv: inv(G3, 9) }, () => adm.holdGroupInvitation(inv(G3, 9) as never), { [HELD]: JSON.stringify([inv(G, 5), { ...inv(G2, 0), heldAt: undefined }]) });
    await add('drop held: the group', 'dropHeld', { groupId: G }, () => adm.dropHeld(G), { [HELD]: JSON.stringify([inv(G, 1), inv(G2, 2)]) });
    await add('drop held: the last one', 'dropHeld', { groupId: G2 }, () => adm.dropHeld(G2));
    await add('drop held: nothing there', 'dropHeld', { groupId: G }, () => adm.dropHeld(G));

    // ── dismissed invitations ──────────────────────────────────────────────
    const DIS = 'aregoland_group_invitations_dismissed';
    await add('dismissed: nothing', 'isGroupInvitationDismissed', { groupId: G }, () => adm.isGroupInvitationDismissed(G), none);
    await add('dismiss: the group, its held invitation goes', 'dismissGroupInvitation', { groupId: G }, () => adm.dismissGroupInvitation(G), { [HELD]: JSON.stringify([inv(G, 1), inv(G2, 2)]) });
    await add('dismiss: again', 'dismissGroupInvitation', { groupId: G }, () => adm.dismissGroupInvitation(G));
    await add('dismiss: no group', 'dismissGroupInvitation', { groupId: '' }, () => adm.dismissGroupInvitation(''));
    await add('dismissed: the group', 'isGroupInvitationDismissed', { groupId: G }, () => adm.isGroupInvitationDismissed(G));
    await add('dismissed: no group', 'isGroupInvitationDismissed', { groupId: '' }, () => adm.isGroupInvitationDismissed(''));
    await add('dismiss: on a store with junk', 'dismissGroupInvitation', { groupId: G2 }, () => adm.dismissGroupInvitation(G2), { [DIS]: JSON.stringify([G, 5, null]) });
    await add('undismiss: the group', 'undismissGroupInvitation', { groupId: G }, () => adm.undismissGroupInvitation(G), { [DIS]: JSON.stringify([G, G2]) });
    await add('undismiss: the last one', 'undismissGroupInvitation', { groupId: G2 }, () => adm.undismissGroupInvitation(G2));
    await add('undismiss: nothing there', 'undismissGroupInvitation', { groupId: G }, () => adm.undismissGroupInvitation(G));

    // ── the lines under an invitation ──────────────────────────────────────
    for (const [label, admitted, removed] of [['no yes, not removed', false, false], ['no yes, removed by me', false, true], ['a yes, not removed', true, false], ['a yes, removed by me', true, true]] as const) {
      await add(`done line: ${label}`, 'doneLineFrom', { groupId: G, removed }, () => adm.doneLineFrom(G, removed), { [ADM]: admitted ? JSON.stringify([{ id: G, updatedAt: 'a' }]) : null });
    }
    for (const o of [
      { admission: 'guardian', guardianAsked: false, guardianName: 'Mama', isChild: true },
      { admission: 'guardian', guardianAsked: true, guardianName: 'Mama', isChild: true },
      { admission: 'guardian', guardianName: null, isChild: true },
      { admission: 'guardian', guardianName: '', isChild: true },
      { admission: 'none', isChild: true },
      { admission: 'none', isChild: false },
      { admission: 'self', isChild: false },
    ] as const) {
      await add(`held line: ${JSON.stringify(o)}`, 'heldInvitationLine', { opts: o }, () => adm.heldInvitationLine(o as never));
    }

    // ── groups a child wants to found ──────────────────────────────────────
    const CRE = 'aregoland_group_creations_held';
    const wish = (id: string, extra: Record<string, unknown> = {}) => ({ requestId: id, name: 'Fußball', members: [{ deviceId: A, displayName: 'Anna' }], requestedAt: 100, ...extra });
    await add('wishes: nothing', 'loadHeldGroupCreations', {}, () => adm.loadHeldGroupCreations(), none);
    await add('wish: the first', 'holdGroupCreation', { creation: wish('r1') }, () => adm.holdGroupCreation(wish('r1') as never));
    await add('wish: a second', 'holdGroupCreation', { creation: wish('r2', { name: 'Musik' }) }, () => adm.holdGroupCreation(wish('r2', { name: 'Musik' }) as never));
    await add('wish: the first again replaces it, at the end', 'holdGroupCreation', { creation: wish('r1', { requestedAt: 200 }) }, () => adm.holdGroupCreation(wish('r1', { requestedAt: 200 }) as never));
    await add('wish: the request', 'heldGroupCreation', { requestId: 'r2' }, () => adm.heldGroupCreation('r2'));
    await add('wish: unknown', 'heldGroupCreation', { requestId: 'r9' }, () => adm.heldGroupCreation('r9'));
    await add('wishes: junk entries are none', 'loadHeldGroupCreations', {}, () => adm.loadHeldGroupCreations(), { [CRE]: JSON.stringify([wish('r1'), { requestId: '', name: 'x', members: [] }, { requestId: 'r3', name: 5, members: [] }, { requestId: 'r4', name: 'x' }, null]) });
    await add('wish drop: the request', 'dropHeldGroupCreation', { requestId: 'r1' }, () => adm.dropHeldGroupCreation('r1'), { [CRE]: JSON.stringify([wish('r1'), wish('r2')]) });
    await add('wish drop: the last one', 'dropHeldGroupCreation', { requestId: 'r2' }, () => adm.dropHeldGroupCreation('r2'));
    await add('wish drop: nothing there', 'dropHeldGroupCreation', { requestId: 'r1' }, () => adm.dropHeldGroupCreation('r1'));

    // ── what a yes is signed over ──────────────────────────────────────────
    for (const [label, name, ids] of [['two members', 'Fußball', [B, A]], ['one twice', 'Fußball', [A, A, B]], ['none', 'Leer', []], ['a name with quotes', 'Die "Wilden"', [A]], ['an emoji name', 'Kochen 🍳', [B]]] as const) {
      await add(`creation digest: ${label}`, 'groupCreationDigest', { name, memberIds: ids }, () => adm.groupCreationDigest(name, ids));
      await add(`join digest: ${label}`, 'groupJoinRosterDigest', { groupId: G, name, memberIds: ids }, () => adm.groupJoinRosterDigest(G, name, ids));
    }
    await add('held roster digest: without me', 'heldInvitationRosterDigest', { inv: inv(G, 1), me: ME }, () => adm.heldInvitationRosterDigest(inv(G, 1) as never, ME));
    await add('held roster digest: I am not in it', 'heldInvitationRosterDigest', { inv: inv(G, 1), me: B }, () => adm.heldInvitationRosterDigest(inv(G, 1) as never, B));

    for (const k of STORES) ls.removeItem(k);
    return {
      note: 'Circle group admission (4010x): every case is one web function of group-guardian-admission.ts with its arguments (args, each JSON text), the stores before (seed) and after (stores) and its answer (ret).',
      cases,
    };
  } finally {
    g.Date = RealDate;
    win.dispatchEvent = realDispatch;
    win.CustomEvent = realCustomEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 80) problems.push('circle-group-admission: fewer cases than written');
  return problems;
}
