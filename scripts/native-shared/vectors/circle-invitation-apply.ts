/**
 * Circle invitation apply vectors (N2, 4012e; card 6 part 5, slice e — for
 * card 11): written by the web app's own functions in
 * `group-invitation-apply.ts` — whether my guardian's own invitation (3329ar)
 * or his group message (3005x) lets a group in, the parking of an invitation
 * that may not be taken in yet and the question to the guardians (1730/1950/
 * 2025), asking again about a held roster (2950x), what applying a held
 * invitation writes and in which order (meta, member mirror or the rejoin,
 * chat card, areas — 2950e/2950s/3509s/3382ap), and the drain over every held
 * invitation (3347q/2170).
 *
 * Every read and write these functions make of OTHER modules goes through
 * `GroupInvitationDeps`. The writer hands in a small world of its own
 * (`world`: the admission level, the groups let in, the guardians, the held
 * and dismissed invitations, metas, member lists, chats, a full storage …),
 * and each case records:
 *
 *  - `ret`: the answer (JSON text, or `throws <name>`);
 *  - `calls`: every call into the world in order — `fn`, its arguments as
 *    JSON text (absent = null) with the number of writes made before it as
 *    the last one (`turn`), and its answer as JSON text (null = undefined).
 *    A read repeated with the same arguments in the same turn is recorded
 *    once (the core asks it once);
 *  - `after`: the world after.
 *
 * Since 4012e these functions are adapters over the core
 * (`core/src/cards/house/invitation_apply.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_invitation_apply.rs` answers the core's asks
 * from `calls`).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

/** What a read or write of another module does — the writes move the turn. */
const WRITES = new Set(['markAdmitted', 'undismiss', 'askGuardian', 'hold', 'readmit', 'saveMeta', 'mirror', 'addMember', 'saveChat', 'areas', 'clearAdmission', 'retire']);

interface World {
  admission: string;
  admitted: string[];
  guardians: string[];
  proven: string[];
  held: any[];
  dismissed: string[];
  askOk: boolean;
  removed: string[];
  verdicts: Record<string, unknown>;
  ended: string[];
  meta: Record<string, any>;
  contacts: string[];
  members: Record<string, any[]>;
  chats: string[];
  full: boolean;
  chatFull: boolean;
  retireFails: boolean;
  markFails: boolean;
  rejections: number;
  asked: unknown[];
  areas: unknown[];
}

const W = (o: Partial<World> = {}): World => ({
  admission: 'guardian', admitted: [], guardians: ['par1'], proven: [], held: [], dismissed: [], askOk: true,
  removed: [], verdicts: {}, ended: [], meta: {}, contacts: ['inv1', 'par1'], members: {}, chats: [],
  full: false, chatFull: false, retireFails: false, markFails: false, rejections: 0, asked: [], areas: [],
  ...structuredClone(o),
});

/** The world's own answers — a stand-in for the modules the functions call. */
function deps(w: World) {
  const refuse = () => { w.rejections++; };
  return {
    mayJoin: (g: string) => w.admission === 'self' || w.admitted.includes(g),
    admission: () => w.admission,
    myGuardian: (s: string, p: string | null) => w.guardians.includes(s) && p !== 'forged-peer',
    markAdmitted: (g: string) => {
      if (w.markFails) return false;
      if (!w.admitted.includes(g)) w.admitted.push(g);
      return true;
    },
    held: (g: string) => w.held.find((h) => h?.groupId === g) ?? null,
    accountProven: (c: string, p: string) => c === p || w.proven.includes(`${c}|${p}`),
    undismiss: (g: string) => { w.dismissed = w.dismissed.filter((x) => x !== g); },
    dismissed: (g: string) => w.dismissed.includes(g),
    askGuardian: (req: unknown) => { w.asked.push(req); return w.askOk; },
    digest: (inv: any, me: string) => `rd:${inv?.groupId}:${(inv?.members ?? []).map((m: any) => m?.deviceId).filter((x: unknown) => x !== me).sort().join(',')}`,
    hold: (inv: any) => {
      w.held = w.held.filter((h) => h?.groupId !== inv?.groupId);
      w.held.push(inv);
    },
    removedByMe: (g: string) => w.removed.includes(g),
    binding: async (args: any) => (w.verdicts[args?.groupId] ?? { kind: 'unbound' }) as never,
    rejections: () => w.rejections,
    ended: (g: string) => w.ended.includes(g),
    readmit: (g: string) => { w.removed = w.removed.filter((x) => x !== g); w.ended = w.ended.filter((x) => x !== g); },
    meta: (g: string) => w.meta[g] ?? null,
    saveMeta: (m: any) => { if (w.full) refuse(); else w.meta[m.id] = m; },
    avatar: (a: unknown) => (typeof a === 'string' && a.startsWith('data:image/') && a.length <= 200 ? a : undefined),
    unknown: (s: string) => !w.contacts.includes(s),
    arrival: (by: string, byContact: boolean) => ({ by, byContact, at: 1793700000000 }) as never,
    iso: () => '2026-11-03T12:00:00.000Z',
    members: (g: string) => w.members[g] ?? [],
    mirror: (a: any) => {
      if (w.full) { refuse(); return; }
      const list = (Array.isArray(a.members) ? a.members : []).filter((m: any) => typeof m?.deviceId === 'string')
        .map((m: any) => ({ deviceId: m.deviceId, displayName: m.displayName ?? '', role: m.role === 'owner' && (m.deviceId === a.sender) ? 'owner' : 'member' }));
      w.members[a.groupId] = list.length ? [...list, { deviceId: a.me.deviceId, displayName: a.me.displayName, role: 'member', verdict: a.verdict?.kind }] : [];
    },
    addMember: (g: string, m: any) => {
      if (w.full) { refuse(); return; }
      const list = w.members[g] ?? [];
      if (!list.some((x) => x.deviceId === m.deviceId)) list.push(m);
      w.members[g] = list;
    },
    hasChat: (g: string) => w.chats.includes(g),
    saveChat: (c: any) => {
      if (w.chatFull) { refuse(); return false; }
      if (!w.chats.includes(c.id)) w.chats.push(c.id);
      return true;
    },
    clock: () => '12:00',
    now: () => 1793700000000,
    areas: (g: string, a: unknown, s: string) => { w.areas.push({ g, a, s }); },
    heldAll: () => [...w.held],
    clearAdmission: (g: string) => { w.admitted = w.admitted.filter((x) => x !== g); },
    retire: (g: string) => {
      if (w.retireFails) return false;
      w.held = w.held.filter((h) => h?.groupId !== g);
      return true;
    },
  };
}

type Call = { fn: string; args: Array<string | null>; answer: string | null };

/** The world's deps behind a recorder: every call, its arguments, its turn, its answer. */
function recorded(w: World) {
  const real = deps(w) as Record<string, (...a: unknown[]) => unknown>;
  const calls: Call[] = [];
  const seen = new Set<string>();
  let turn = 0;
  const out: Record<string, (...a: unknown[]) => unknown> = {};
  for (const [fn, f] of Object.entries(real)) {
    out[fn] = (...a: unknown[]) => {
      const args = [...a.map(J), J(turn)];
      const key = JSON.stringify([fn, ...args]);
      const write = WRITES.has(fn);
      const fresh = write || !seen.has(key);
      seen.add(key);
      const entry: Call = { fn, args, answer: null };
      if (fresh) calls.push(entry);
      if (write) turn++;
      const r = f(...a);
      if (r instanceof Promise) return r.then((v) => { entry.answer = J(v); return v; });
      entry.answer = J(r);
      return r;
    };
  }
  return { d: out, calls };
}

const inv = (o: Record<string, unknown> = {}) => ({
  groupId: 'g1', name: 'Kreis', members: [{ deviceId: 'inv1', displayName: 'Ina', role: 'owner' }, { deviceId: 'me1', displayName: 'Ich' }, { deviceId: 'm2', displayName: 'Max' }],
  senderDeviceId: 'inv1', fromInvitation: true, heldAt: 1793600000000, ...o,
});
const ME = { deviceId: 'me1', displayName: 'Ich' };
const ACCEPT = { kind: 'accept', ownerMemberId: 'inv1', attested: true, heals: false, proof: { v: 1 } };

type Case = { name: string; fn: string; world: World; args: Record<string, unknown> };

const CASES: Case[] = [];
const c = (name: string, fn: string, world: World, args: Record<string, unknown>) => CASES.push({ name, fn, world, args });

// ── my guardian's invitation is his yes (3329ar) ─────────────────────────────
const admit = (name: string, w: World, g: unknown, s: unknown, p: unknown) => c(name, 'admitIfInvitedByGuardian', w, { groupId: g, senderDeviceId: s, transportPeer: p });
admit('self may join', W({ admission: 'self' }), 'g1', 'x', 'x');
admit('already let in', W({ admitted: ['g1'] }), 'g1', 'x', 'x');
admit('guardian, no sender', W(), 'g1', '', 'par1');
admit('guardian, a stranger', W(), 'g1', 'x', 'x');
admit('guardian, my guardian', W(), 'g1', 'par1', 'par1');
admit('my guardian, no peer', W(), 'g1', 'par1', null);
admit('my guardian, forged peer', W(), 'g1', 'par1', 'forged-peer');
admit('my guardian, the yes not stored', W({ markFails: true }), 'g1', 'par1', 'par1');
admit('none: nobody lets in', W({ admission: 'none' }), 'g1', 'par1', 'par1');
admit('another group let in', W({ admitted: ['g2'] }), 'g1', 'par1', 'par1');
admit('a long id', W(), 'g'.repeat(5000), 'par1', 'par1');

// ── his group message only when he invited (3005x) ───────────────────────────
const msg = (name: string, w: World, s: unknown, p: unknown, brought: unknown, g: unknown = 'g1') =>
  c(name, 'admitIfGroupMessageFromInvitingGuardian', w, { groupId: g, senderDeviceId: s, transportPeer: p, broughtMembers: brought });
const OWNER = [{ deviceId: 'par1', role: 'owner' }, { deviceId: 'me1', role: 'member' }];
msg('already let in', W({ admitted: ['g1'] }), 'par1', 'par1', OWNER);
msg('nothing held, the owner of the roster', W(), 'par1', 'par1', OWNER);
msg('nothing held, the owner is somebody else', W(), 'par1', 'par1', [{ deviceId: 'x', role: 'owner' }]);
msg('nothing held, no owner', W(), 'par1', 'par1', [{ deviceId: 'par1', role: 'member' }]);
msg('nothing held, no roster', W(), 'par1', 'par1', undefined);
msg('nothing held, a roster that is no list', W(), 'par1', 'par1', { 0: { deviceId: 'par1', role: 'owner' } });
msg('an owner with a non-text id', W(), 'par1', 'par1', [{ deviceId: 7, role: 'owner' }, { deviceId: 'par1', role: 'owner' }]);
msg('held from another inviter', W({ held: [inv({ senderDeviceId: 'x' })] }), 'par1', 'par1', OWNER);
msg('held from him', W({ held: [inv({ senderDeviceId: 'par1' })] }), 'par1', 'par1', [{ deviceId: 'x', role: 'owner' }]);
msg('held from his other device', W({ held: [inv({ senderDeviceId: 'par2' })], proven: ['par2|par1'] }), 'par1', 'par1', undefined);
msg('no transport peer', W({ held: [inv({ senderDeviceId: 'par1' })] }), 'par1', null, OWNER);
msg('the claimed sender is not the peer', W(), 'par1', 'x', OWNER);
msg('a stranger owns and writes', W({ guardians: [] }), 'x', 'x', [{ deviceId: 'x', role: 'owner' }]);
msg('null entries in the roster', W(), 'par1', 'par1', [null, 5, { deviceId: 'par1', role: 'owner' }]);

// ── parking and asking (1730/1950/2025) ──────────────────────────────────────
const park = (name: string, w: World, i: unknown, me = 'me1', inviterName: unknown = 'Ina') => c(name, 'parkGroupInvitation', w, { inv: i, opts: { me, inviterName } });
park('an invitation, guardian asked', W(), inv());
park('an invitation, the question did not get out', W({ askOk: false }), inv());
park('an invitation lifts a dismissal', W({ dismissed: ['g1'] }), inv());
park('a group message after a dismissal', W({ dismissed: ['g1'] }), inv({ fromInvitation: false }));
park('a group message, nothing dismissed', W(), inv({ fromInvitation: false }));
park('none: held, nobody asked', W({ admission: 'none' }), inv());
park('self: held, nobody asked', W({ admission: 'self' }), inv());
park('a second invitation replaces the held one', W({ held: [inv({ name: 'Alt', guardianAsked: true })] }), inv({ name: 'Neu' }));
park('carried fields travel along', W(), inv({ avatar: 'data:image/png;base64,AA', founderProof: { p: 1 }, areas: { kochen: true }, reaskedFor: 'old' }));
park('a member list that is no list', W(), inv({ members: 'x' }));
park('a member list with junk', W(), inv({ members: [null, { deviceId: 'me1' }, { deviceId: 'm2' }] }));
park('an over-long roster', W(), inv({ members: Array.from({ length: 400 }, (_, i) => ({ deviceId: `d${i}`, displayName: 'N'.repeat(64) })) }));
park('no inviter name', W(), inv(), 'me1', undefined);

// ── asking again about a held roster (2950x) ─────────────────────────────────
const reask = (name: string, w: World, g: unknown = 'g1', me: unknown = 'me1') => c(name, 'reaskGuardianForHeldInvitation', w, { groupId: g, me });
reask('nothing held', W());
reask('not the guardian level', W({ admission: 'self', held: [inv()] }));
reask('asked again', W({ held: [inv({ guardianAsked: true })] }));
reask('already asked about this roster', W({ held: [inv({ reaskedFor: 'rd:g1:inv1,m2' })] }));
reask('asked about another roster before', W({ held: [inv({ reaskedFor: 'rd:g1:inv1' })] }));
reask('the question did not get out', W({ askOk: false, held: [inv()] }));
reask('the inviter not in the list', W({ held: [inv({ senderDeviceId: 'z' })] }));
reask('the inviter without a name', W({ held: [inv({ members: [{ deviceId: 'inv1' }, { deviceId: 'me1' }] })] }));

// ── applying a held invitation (2950e/2950s/3509s/3382ap) ────────────────────
const apply = (name: string, w: World, i: unknown, me: unknown = ME) => c(name, 'applyHeldGroupInvitation', w, { inv: i, me });
apply('a new group, unbound', W(), inv());
apply('a new group, accepted founder', W({ verdicts: { g1: ACCEPT } }), inv());
apply('the founder proof no longer holds', W({ verdicts: { g1: { kind: 'reject' } } }), inv());
apply('removed by me, a group message', W({ removed: ['g1'] }), inv({ fromInvitation: false }));
apply('removed by me, an invitation brings it back', W({ removed: ['g1'] }), inv());
apply('a meta stands, with a proof stamp', W({ meta: { g1: { id: 'g1', name: 'Hier', avatar: 'data:image/png;base64,BB', founderProofAt: 5, founderProof: { owner_handover: [{ h: 1 }] } } } }), inv());
apply('members stand, no rejoin', W({ meta: { g1: { id: 'g1', name: 'Hier' } }, members: { g1: [{ deviceId: 'inv1', role: 'owner' }] } }), inv());
apply('taken out before, the invitation brings me back', W({ meta: { g1: { id: 'g1', name: 'Hier' } }, members: { g1: [{ deviceId: 'inv1', role: 'owner' }] }, ended: ['g1'] }), inv());
apply('taken out before, a message does not', W({ meta: { g1: { id: 'g1', name: 'Hier' } }, members: { g1: [{ deviceId: 'inv1', role: 'owner' }] }, ended: ['g1'] }), inv({ fromInvitation: false }));
apply('the rejoin with names missing', W({ meta: { g1: { id: 'g1', name: 'Hier' } }, members: { g1: [{ deviceId: 'inv1' }] }, ended: ['g1'] }), inv({ members: [{ deviceId: 'a', avatar: 'data:image/png;base64,CC' }, { deviceId: 'b', displayName: 'B' }] }));
apply('the rejoin over a list that is no list', W({ meta: { g1: { id: 'g1' } }, members: { g1: [{ deviceId: 'inv1' }] }, ended: ['g1'] }), inv({ members: 5 }));
apply('a full storage', W({ full: true }), inv());
apply('the chat card refused', W({ chatFull: true }), inv());
apply('the chat stands already', W({ chats: ['g1'] }), inv());
apply('a stranger brought it', W({ contacts: [] }), inv());
apply('a picture that is not one', W(), inv({ avatar: 'https://x/y.png' }));
apply('a picture that is one', W(), inv({ avatar: 'data:image/png;base64,DD' }));
apply('an empty member list', W(), inv({ members: [] }));
apply('areas along', W(), inv({ areas: { kochen: true, abwesenheit: false } }));
apply('a meta without a name', W({ meta: { g1: { id: 'g1' } } }), inv());
apply('an over-long name', W(), inv({ name: 'K'.repeat(10000) }));

// ── the drain (3347q/2170) ───────────────────────────────────────────────────
const drain = (name: string, w: World, me: unknown = ME) => c(name, 'drainHeldGroupInvitations', w, { me });
drain('nothing held', W());
drain('one let in', W({ admitted: ['g1'], held: [inv()] }));
drain('my guardian invited', W({ held: [inv({ senderDeviceId: 'par1' })] }));
drain('not asked yet: asked now', W({ held: [inv()] }));
drain('asked already: left alone', W({ held: [inv({ guardianAsked: true })] }));
drain('none: left alone', W({ admission: 'none', held: [inv()] }));
drain('the proof no longer holds, the yes was stored now', W({ held: [inv({ senderDeviceId: 'par1' })], verdicts: { g1: { kind: 'reject' } } }));
drain('the proof no longer holds, the yes was here before', W({ admitted: ['g1'], held: [inv()], verdicts: { g1: { kind: 'reject' } } }));
drain('not stored: it stays', W({ admitted: ['g1'], held: [inv()], chatFull: true }));
drain('the retire refused', W({ admitted: ['g1'], held: [inv()], retireFails: true }));
drain('three at once', W({ admitted: ['g1', 'g3'], held: [inv(), inv({ groupId: 'g2' }), inv({ groupId: 'g3', name: 'Drei' })] }));
drain('a dismissed one let in', W({ admitted: ['g1'], held: [inv()], dismissed: ['g1'] }));
drain('self: all in', W({ admission: 'self', held: [inv(), inv({ groupId: 'g2', fromInvitation: false })] }));

export const NAMES = CASES.map((x) => x.name);

export async function build() {
  const env = installEnv('circle-invitation-apply-4012e');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const A = await import('../../../src/app/lib/group-invitation-apply');
    const out: Array<Record<string, unknown>> = [];
    for (const k of CASES) {
      const w = structuredClone(k.world);
      const { d, calls } = recorded(w);
      const D = d as never;
      const a = k.args as Record<string, any>;
      let ret: string | null;
      try {
        const r = await (async () => {
          switch (k.fn) {
            case 'admitIfInvitedByGuardian': return A.admitIfInvitedByGuardianFrom(D, a.groupId, a.senderDeviceId, a.transportPeer);
            case 'admitIfGroupMessageFromInvitingGuardian': return A.admitIfGroupMessageFromInvitingGuardianFrom(D, a.groupId, a.senderDeviceId, a.transportPeer, a.broughtMembers);
            case 'parkGroupInvitation': return A.parkGroupInvitationFrom(D, a.inv, a.opts);
            case 'reaskGuardianForHeldInvitation': return A.reaskGuardianForHeldInvitationFrom(D, a.groupId, a.me);
            case 'applyHeldGroupInvitation': return A.applyHeldGroupInvitationFrom(D, a.inv, a.me);
            case 'drainHeldGroupInvitations': return A.drainOnceFrom(D, a.me);
            default: throw new Error(`unknown ${k.fn}`);
          }
        })();
        ret = J(r);
      } catch (e) {
        ret = `throws ${(e as Error)?.name ?? 'Error'}`;
      }
      out.push({
        name: k.name, fn: k.fn,
        args: Object.fromEntries(Object.entries(k.args).map(([n, v]) => [n, J(v)])),
        world: J(k.world), ret, calls, after: J(w),
      });
    }
    return {
      note: 'Card 11 circle invitation apply (4012e, card 6 part 5e). cases: each is one web function (fn) with its arguments as JSON text (absent = null) over a world of its own (world); ret = its answer (JSON text, or the error it threw); calls = every read and write of other modules in order (fn, arguments as JSON text with the writes made before as the last one, answer as JSON text; a read repeated in the same turn once); after = the world after.',
      sources: ['src/app/lib/group-invitation-apply.ts'],
      cases: out,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const p: string[] = [];
  const cs = doc.cases as Array<{ fn: string; ret: string | null; calls: Call[] }>;
  if (cs.length < 70) p.push('circle-invitation-apply: fewer cases than written');
  if (!cs.some((x) => x.fn === 'applyHeldGroupInvitation' && x.ret === '"not_stored"')) p.push('circle-invitation-apply: no refused storage');
  if (!cs.some((x) => x.fn === 'applyHeldGroupInvitation' && x.calls.some((k) => k.fn === 'addMember'))) p.push('circle-invitation-apply: no rejoin');
  if (!cs.some((x) => x.fn === 'drainHeldGroupInvitations' && x.calls.some((k) => k.fn === 'clearAdmission'))) p.push('circle-invitation-apply: no yes taken back');
  if (!cs.some((x) => x.ret?.startsWith('throws '))) p.push('circle-invitation-apply: no junk that throws');
  return p;
}
