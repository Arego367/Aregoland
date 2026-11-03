/**
 * Circle join and creation request vectors (N2, 4012d; card 6 part 5, slice d
 * — for card 11): written by the web app's own functions in
 * `group-join-approval.ts` (which roster digest a guardian's yes to a child's
 * group invitation covers, 2950e; what each of the three guardian yeses sends
 * — group join, group creation, calendar invitation) and
 * `group-create-request.ts` (whether a group may come into being here, 1730o/
 * 2950f; the chat card a new group gets; the wish and the request of a
 * child's group creation).
 *
 * `cases`: each names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`) and its answer (`ret`, JSON text, or `throws
 * <name>`). The digest is the core's (`groupJoinRosterDigest`, 4010x); the
 * random bytes of a wish are part of the case.
 *
 * Since 4012d these functions are adapters over the core
 * (`core/src/cards/house/join_request.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_join_request.rs`).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('circle-join-request-4012d');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const GJ = await import('../../../src/app/lib/group-join-approval');
    const GC = await import('../../../src/app/lib/group-create-request');
    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = (fn: string, args: Record<string, unknown>, run: () => unknown) => {
      let ret: string | null;
      try { ret = J(run()); } catch (e) { ret = `throws ${(e as Error).name}`; }
      cases.push({ fn, args: argText(args), ret });
    };

    // ── which roster digest the guardian's yes covers ──────────────────────
    const m = (...ids: unknown[]) => ids.map((deviceId) => ({ deviceId }));
    const digest = (a: Record<string, unknown>) => add('groupJoinApprovalDigest', { a }, () => GJ.groupJoinApprovalDigest(a as never));
    const base = { groupId: 'grp-1', groupName: 'Klasse 3b' };
    digest({ ...base, members: m('a', 'b'), memberCount: 2 });
    digest({ ...base, members: m('a', 'b'), memberCount: 2, rosterDigest: 'child-digest' });
    digest({ ...base, members: m('a'), memberCount: 2, rosterDigest: 'child-digest' });
    digest({ ...base, members: m('a'), memberCount: 2 });
    digest({ ...base, members: m('a'), memberCount: 2, rosterDigest: '' });
    digest({ ...base, members: m('b', 'a', 'a'), memberCount: 3 });
    digest({ ...base, members: m('a', 'b', 'c'), memberCount: 2, rosterDigest: 'x' });
    digest({ ...base, members: [], memberCount: 0 });
    digest({ ...base, members: [], memberCount: 0, rosterDigest: 'x' });
    digest({ ...base, members: m('a'), memberCount: '2', rosterDigest: 'x' });
    digest({ ...base, members: m('a'), memberCount: undefined, rosterDigest: 'x' });
    digest({ ...base, groupName: '', members: m('a'), memberCount: 1 });
    digest({ groupId: 'grp-2', groupName: 'Ä Ö ß 😀', members: m('z', 'y'), memberCount: 2 });
    digest({ ...base, members: m(5, null), memberCount: 2 });
    digest({ ...base, members: [null], memberCount: 1 });
    digest({ ...base, members: 'ab', memberCount: 1 });
    digest({ ...base, members: m('a'), memberCount: 1, rosterDigest: 7 });

    // ── what each guardian yes sends ───────────────────────────────────────
    const yes = { parentId: 'grd-1', childId: 'kid-1', id: 'grp-1', digest: 'dg', parentPublicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' }, signature: 'sig', timestamp: '2026-11-03T10:00:00.000Z' };
    for (const kind of ['group_join', 'group_create', 'calendar_invite', 'other', '']) {
      add('guardianYesDelivery', { kind, args: yes }, () => GJ.guardianYesDelivery(kind as never, yes));
    }
    add('guardianYesDelivery', { kind: 'group_join', args: { childId: 'k' } }, () => GJ.guardianYesDelivery('group_join', { childId: 'k' } as never));
    add('guardianYesDelivery', { kind: 'group_create', args: { ...yes, extra: 1, signature: undefined } }, () => GJ.guardianYesDelivery('group_create', { ...yes, extra: 1, signature: undefined } as never));
    add('guardianYesDelivery', { kind: 'group_join', args: null }, () => GJ.guardianYesDelivery('group_join', null as never));

    // ── may the group come into being here ─────────────────────────────────
    for (const admission of ['self', 'guardian', 'none', '', 'Self']) {
      for (const guardianYes of [undefined, true, false, 1]) {
        for (const n of [0, 30, 31]) {
          add('groupCreateGate', { admission, guardianYes, memberCount: n }, () => GC.groupCreateGate(admission, guardianYes as never, n));
        }
      }
    }
    add('groupCreateGate', { admission: 'guardian', guardianYes: true, memberCount: '31' }, () => GC.groupCreateGate('guardian', true, '31' as never));

    // ── the chat card ──────────────────────────────────────────────────────
    for (const meta of [{ id: 'g1', name: 'Gruppe' }, { id: 'g2', name: 'Bild', avatar: 'data:x' }, { id: 'g3', name: '', avatar: null }, { id: 'g4', name: 'N', avatar: '' }, {}]) {
      add('groupChatCard', { meta, time: '10:00', now: 1792584000000 }, () => GC.groupChatCard(meta as never, '10:00', 1792584000000));
    }

    // ── the wish of a child's group creation ───────────────────────────────
    const bytes = (seed: number) => Array.from({ length: 12 }, (_, i) => (seed * 37 + i * 101) % 256);
    const wish = (name: unknown, members: unknown, seed: number) =>
      add('groupCreationWish', { args: { name, members }, random: bytes(seed), now: 1792584000000 },
        () => GC.groupCreationWish({ name, members } as never, new Uint8Array(bytes(seed)), 1792584000000));
    const mem = (n: number) => Array.from({ length: n }, (_, i) => ({ deviceId: `d${i}`, displayName: `M${i}` }));
    wish('Kreis', mem(2), 1);
    wish('Kreis', mem(30), 2);
    wish('Kreis', mem(31), 3);
    wish('', [], 4);
    wish('Ä 😀', mem(1), 0);
    wish('Kreis', 'ab', 5);
    wish(undefined, mem(1), 6);
    return {
      note: 'Card 11 circle join and creation requests (4012d, card 6 part 5d). cases: each is one web function with its arguments as JSON text (absent = undefined) and its answer ret (JSON text, or the error it threw).',
      sources: ['src/app/lib/group-join-approval.ts', 'src/app/lib/group-create-request.ts'],
      cases,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const p: string[] = [];
  const c = doc.cases as Array<{ fn: string; ret: string | null; args: Record<string, string> }>;
  if (c.length < 90) p.push('circle-join-request: fewer cases than written');
  if (!c.some((x) => x.fn === 'groupJoinApprovalDigest' && x.ret === '"child-digest"')) p.push('circle-join-request: no shortened list covered by the child\'s digest');
  if (!c.some((x) => x.fn === 'groupCreateGate' && x.ret === '"too_many"')) p.push('circle-join-request: no cap');
  if (!c.some((x) => x.fn === 'groupCreationWish' && typeof x.ret === 'string' && x.ret.includes('"wish"'))) p.push('circle-join-request: no wish');
  return p;
}
