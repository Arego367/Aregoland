/**
 * Circle group move vectors (N2, 4012f; card 6 part 5, slice f — for card 11
 * 11.36): written by the web app's own functions in `group-move.ts` — moving
 * an old group of mine onto a bound id (the book first, the stamm data, the
 * founder proof, every content pot, the old id taken down — 1414/1450), a
 * member's or second device's following of such a move (1414f/2950e), the
 * start run (resume, then my own unbound groups — account-wide, never a
 * profile's, never one with a foreign owner from the wire), the
 * announcements still owed and their hook, the question whether a sender may
 * tell me of a move (three grounds — 1414bb/bn) and the proof an announcement
 * carries, and the redirect of a remembered id.
 *
 * Every read and write of OTHER modules goes through `GroupMoveDeps`. The
 * writer hands in a small world of its own (`world`) and each case records
 * `ret` (JSON text, or `throws <name>`), `calls` (every call in order: `fn`,
 * arguments as JSON text with the number of writes before as the last one,
 * answer as JSON text; a read repeated in the same turn once) and `after`.
 *
 * Since 4012f these functions are adapters over the core
 * (`core/src/cards/house/group_move.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_circle_group_move.rs` answers the core's asks from
 * `calls`).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

const WRITES = new Set([
  'moments', 'pinboard', 'polls', 'bring', 'food', 'timetable', 'costs', 'budget', 'areaState', 'settings', 'attachments',
  'chatMove', 'pendingFiles', 'setMuted', 'writeDraft', 'clearDraft', 'begin', 'saveMeta', 'saveMembers', 'refreshProof',
  'deleteMembers', 'deleteMeta', 'removePending', 'purge', 'finish', 'saveChat', 'finishAnnounce',
]);

interface World {
  metas: Record<string, any>;
  members: Record<string, any[]>;
  memberKeys: string[] | null;
  moves: Record<string, { to: string; done: boolean; announced: boolean }>;
  chats: Record<string, any>;
  muted: string[];
  drafts: Record<string, string>;
  derived: Record<string, string | null>;
  profiles: string[];
  noDevice: string[];
  mine: string[];
  foreign: string[];
  linked: string[];
  roster: Record<string, any>;
  noSign: boolean;
  certs: string[];
  proofs: string[];
  content: Record<string, string[]>;
}

const W = (o: Partial<World> = {}): World => ({
  metas: {}, members: {}, memberKeys: null, moves: {}, chats: {}, muted: [], drafts: {}, derived: {}, profiles: [], noDevice: [],
  mine: [], foreign: [], linked: [], roster: {}, noSign: false, certs: [], proofs: [], content: {}, ...structuredClone(o),
});

const isRoom = (id: string) => typeof id === 'string' && (id.startsWith('group-') || id.startsWith('fg-'));
const isBound = (id: string) => typeof id === 'string' && id.startsWith('group-g');

function deps(w: World) {
  const pot = (name: string) => (f: string, t: string) => {
    const list = w.content[name] ?? [];
    w.content[name] = list.map((x) => (x === f ? t : x));
  };
  return {
    moments: pot('moments'), pinboard: pot('pinboard'), polls: pot('polls'), bring: pot('bring'), food: pot('food'),
    timetable: pot('timetable'), costs: pot('costs'), budget: pot('budget'), areaState: pot('areas'), settings: pot('settings'),
    attachments: pot('attachments'), chatMove: (f: string, t: string) => {
      if (w.chats[f]) { w.chats[t] = { ...w.chats[f], id: t, roomId: t }; delete w.chats[f]; }
    },
    pendingFiles: pot('files'),
    muted: (id: string) => w.muted.includes(id),
    setMuted: (id: string, on: boolean) => { w.muted = on ? [...new Set([...w.muted, id])] : w.muted.filter((x) => x !== id); },
    readDraft: (k: string) => w.drafts[k] ?? null,
    writeDraft: (k: string, t: string) => { w.drafts[k] = t; },
    clearDraft: (k: string) => { delete w.drafts[k]; },
    derive: async (id: string) => (id in w.derived ? w.derived[id] : `group-g${id.slice(6, 14)}`),
    begin: (f: string, t: string) => {
      if (!f || !t || f === t) return '';
      if (w.moves[f]) return w.moves[f].to;
      w.moves[f] = { to: t, done: false, announced: false };
      return t;
    },
    meta: (id: string) => w.metas[id] ?? null,
    saveMeta: (m: any) => { w.metas[m.id] = m; },
    members: (id: string) => w.members[id] ?? [],
    saveMembers: (id: string, m: any[]) => { w.members[id] = m; },
    refreshProof: async (id: string) => { w.proofs.push(id); },
    deleteMembers: (id: string) => { delete w.members[id]; },
    deleteMeta: (id: string) => { delete w.metas[id]; },
    removePending: pot('pending'),
    purge: (id: string) => { for (const k of Object.keys(w.content)) w.content[k] = w.content[k].filter((x) => x !== id); },
    finish: (f: string) => { if (w.moves[f]) w.moves[f].done = true; },
    isRoom, isBound,
    allMoves: () => Object.entries(w.moves).map(([from, r]) => ({ from, to: r.to, done: r.done, announced: r.announced })),
    chat: (id: string) => w.chats[id] ?? null,
    saveChat: (c: any) => { w.chats[c.id] = c; },
    openMoves: () => Object.entries(w.moves).filter(([, r]) => !r.done).map(([from, r]) => ({ from, to: r.to })),
    memberGroupIds: () => w.memberKeys ?? Object.keys(w.members),
    kreisIdentity: (id: string) => (w.profiles.includes(id) ? 'profile-1' : null),
    kreisDevice: (id: string) => (w.noDevice.includes(id) ? null : 'dev-me'),
    mine: async (id: string) => w.mine.includes(id),
    foreignOwner: (id: string) => w.foreign.includes(id),
    unannounced: () => Object.entries(w.moves).filter(([, r]) => r.done && !r.announced).map(([from, r]) => ({ from, to: r.to })),
    ownLinked: () => [...w.linked],
    finishAnnounce: (f: string) => { if (w.moves[f]) w.moves[f].announced = true; },
    movedTo: (id: string) => w.moves[id]?.to ?? '',
    verifySignature: async (_jwk: unknown, sig: string, text: string) => sig === `sig:${text}`,
    verifyCert: async (a: any) => w.certs.includes(`${a?.deviceId}:${a?.accountKeyCert}`),
    rosterEntry: (id: string) => w.roster[id] ?? null,
    sign: async (text: string) => (w.noSign ? null : `sig:${text}`),
  };
}

type Call = { fn: string; args: Array<string | null>; answer: string | null };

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

const OLD = 'group-old11111111';
const NEW = 'group-gold11111';
const meta = (id: string, o: Record<string, unknown> = {}) => ({ id, name: 'Kreis', avatar: 'data:image/png;base64,AA', createdAt: '2026-01-01T00:00:00.000Z', arrival: { by: 'x', byContact: true }, ...o });
const mem = (owner = 'me1') => [{ deviceId: owner, displayName: 'Ich', role: 'owner' }, { deviceId: 'm2', displayName: 'Max', role: 'member' }];
const content = (id: string) => Object.fromEntries(['moments', 'pinboard', 'polls', 'bring', 'food', 'timetable', 'costs', 'budget', 'areas', 'settings', 'attachments', 'files', 'pending'].map((k) => [k, [id, 'group-other']]));

type Case = { name: string; fn: string; world: World; args: Record<string, unknown> };
const CASES: Case[] = [];
const c = (name: string, fn: string, world: World, args: Record<string, unknown>) => CASES.push({ name, fn, world, args });

// ── moving the content ───────────────────────────────────────────────────────
const content2 = (n: string, w: World, from: unknown, to: unknown) => c(n, 'moveGroupContentLocal', w, { from, to });
content2('nothing to do: the same id', W(), OLD, OLD);
content2('nothing to do: no target', W(), OLD, '');
content2('every pot, muted and drafts along', W({ content: content(OLD), muted: [OLD], chats: { [OLD]: { id: OLD, name: 'Kreis' } },
  drafts: { [`chat:${OLD}`]: 'hallo', [`kreis-moment:${OLD}`]: 'm', [`chat-editing:${OLD}`]: '' } }), OLD, NEW);
content2('not muted, no drafts', W({ content: content(OLD) }), OLD, NEW);

// ── following a move ─────────────────────────────────────────────────────────
const follow = (n: string, w: World, from: unknown = OLD, to: unknown = NEW) => c(n, 'followGroupMove', w, { from, to });
follow('the same id', W(), OLD, OLD);
follow('from is no group', W(), 'room-x', NEW);
follow('from is bound already', W(), 'group-gabc', 'group-gdef');
follow('to is not bound', W(), OLD, 'group-new');
follow('the book sends it elsewhere', W({ moves: { [OLD]: { to: 'group-gother', done: true, announced: true } } }));
follow('already followed, nothing left', W({ moves: { [OLD]: { to: NEW, done: true, announced: false } } }));
follow('already followed, something still under the old id', W({ moves: { [OLD]: { to: NEW, done: true, announced: false } }, metas: { [OLD]: meta(OLD) } }));
follow('a member follows: stamm data moves, the card renamed', W({ metas: { [OLD]: meta(OLD), [NEW]: meta(NEW, { name: 'Neu' }) }, members: { [OLD]: mem('inv1') },
  chats: { [NEW]: { id: NEW, name: 'Kreis (umgezogen)', avatarUrl: 'x' } }, content: content(OLD) }));
follow('nothing at the target yet', W({ metas: { [OLD]: meta(OLD) }, members: { [OLD]: mem('inv1') }, content: content(OLD) }));
follow('the target holds members', W({ metas: { [OLD]: meta(OLD), [NEW]: meta(NEW, { movedFrom: OLD }) }, members: { [OLD]: mem('inv1'), [NEW]: mem('inv1') } }));
follow('the card matches the meta', W({ metas: { [NEW]: meta(NEW, { movedFrom: OLD }) }, chats: { [NEW]: { id: NEW, name: 'Kreis', avatarUrl: 'data:image/png;base64,AA' } } }));
follow('no meta anywhere', W({ members: { [OLD]: mem('inv1') } }));
follow('a meta without a picture keeps the card picture', W({ metas: { [NEW]: meta(NEW, { avatar: undefined }) }, chats: { [NEW]: { id: NEW, name: 'Alt', avatarUrl: 'pic' } } }));

// ── the start run ────────────────────────────────────────────────────────────
const migrate = (n: string, w: World, me: unknown = 'me1') => c(n, 'migrateGroupsToBoundIds', w, { myDeviceId: me });
migrate('no device', W({ members: { [OLD]: mem() }, mine: [OLD] }), '');
migrate('nothing of mine', W({ members: { [OLD]: mem('x') } }));
migrate('my old group moves', W({ metas: { [OLD]: meta(OLD) }, members: { [OLD]: mem() }, mine: [OLD], content: content(OLD) }));
migrate('a broken-off move resumes on its target', W({ moves: { [OLD]: { to: 'group-gresume', done: false, announced: false } }, metas: { [OLD]: meta(OLD) }, members: { [OLD]: mem() }, mine: [OLD] }));
migrate('skipped: bound, moved, system, profile, no device, foreign owner', W({
  members: { 'group-gbound': mem(), 'group-moved': mem(), 'group-sys': mem(), 'group-prof': mem(), 'group-nodev': mem(), 'group-foreign': mem(), 'room-x': mem() },
  moves: { 'group-moved': { to: 'group-gm', done: true, announced: true } }, metas: { 'group-sys': meta('group-sys', { system: true }) },
  profiles: ['group-prof'], noDevice: ['group-nodev'], foreign: ['group-foreign'],
  mine: ['group-gbound', 'group-moved', 'group-sys', 'group-prof', 'group-nodev', 'group-foreign', 'room-x'] }));
migrate('no account key yet: nothing moves', W({ metas: { [OLD]: meta(OLD) }, members: { [OLD]: mem() }, mine: [OLD], derived: { [OLD]: null } }));
migrate('the target holds a meta already', W({ metas: { [OLD]: meta(OLD), [NEW]: meta(NEW, { name: 'Da' }) }, members: { [OLD]: mem() }, mine: [OLD] }));
migrate('no members stored', W({ metas: { [OLD]: meta(OLD) }, members: { [OLD]: [] }, mine: [OLD] }));
migrate('a broken member store', W({ memberKeys: [] }));
migrate('two groups', W({ metas: { [OLD]: meta(OLD), 'fg-two22222222': meta('fg-two22222222', { name: 'Zwei' }) }, members: { [OLD]: mem(), 'fg-two22222222': mem() }, mine: [OLD, 'fg-two22222222'] }));

// ── announcements owed ───────────────────────────────────────────────────────
const pending = (n: string, w: World, me: unknown = 'me1') => c(n, 'pendingGroupMoveAnnouncements', w, { myDeviceId: me });
const doneMove = { [OLD]: { to: NEW, done: true, announced: false } };
pending('no device', W({ moves: doneMove }), '');
pending('mine to announce', W({ moves: doneMove, metas: { [NEW]: meta(NEW, { name: 'Jetzt' }) }, members: { [NEW]: mem() } }));
pending('founded by my other device', W({ moves: doneMove, metas: { [NEW]: meta(NEW) }, members: { [NEW]: mem('me2') }, linked: ['me2'] }));
pending('a foreign founder', W({ moves: doneMove, metas: { [NEW]: meta(NEW) }, members: { [NEW]: mem('x') } }));
pending('no owner entry', W({ moves: doneMove, metas: { [NEW]: meta(NEW) }, members: { [NEW]: [{ deviceId: 'me1', role: 'member' }] } }));
pending('the group is gone here', W({ moves: doneMove, members: { [NEW]: mem() } }));
pending('announced already', W({ moves: { [OLD]: { to: NEW, done: true, announced: true } }, metas: { [NEW]: meta(NEW) }, members: { [NEW]: mem() } }));
c('the announcement is out', 'markGroupMoveAnnounced', W({ moves: doneMove }), { from: OLD });
c('a redirect: moved', 'currentGroupId', W({ moves: doneMove }), { id: OLD });
c('a redirect: never moved', 'currentGroupId', W(), { id: 'group-x' });
c('a redirect: empty', 'currentGroupId', W(), { id: '' });

// ── may this sender tell me of a move ────────────────────────────────────────
const JWK = { kty: 'EC', crv: 'P-256', x: 'a', y: 'b' };
const canon = (g: string, f: string, a: string) => JSON.stringify({ v: 1, t: 'group_move', group_id: g, moved_from: f, announcer: a });
const proof = (o: Record<string, unknown> = {}) => ({ movedFrom: OLD, announcer: 'snd', signature: `sig:${canon(NEW, OLD, 'snd')}`, owner: { deviceId: 'own1', publicKeyJwk: JWK, accountKeyCert: 'cert1' }, ...o });
const may = (n: string, w: World, o: Record<string, unknown>) => c(n, 'mayAnnounceGroupMove', w, { args: { movedFrom: OLD, newGroupId: NEW, senderDeviceId: 'snd', ownerDeviceIds: ['own1'], proof: proof(), founderAccountKeyJwk: JWK, ...o } });
may('missing the old id', W(), { movedFrom: '' });
may('no owner known', W(), { ownerDeviceIds: [] });
may('(1) the sender is the owner entry', W(), { ownerDeviceIds: ['snd'], proof: undefined });
may('(2) both my own devices', W({ linked: ['own1', 'snd'] }), { proof: undefined });
may('(2) only one of them mine', W({ linked: ['own1'] }), { proof: undefined });
may('(3) no proof', W(), { proof: undefined });
may('(3) no key from the checked proof', W(), { founderAccountKeyJwk: undefined });
may('(3) a proof of another move', W(), { proof: proof({ movedFrom: 'group-else' }) });
may('(3) a proof for another announcer', W(), { proof: proof({ announcer: 'other' }) });
may('(3) a forged signature', W(), { proof: proof({ signature: 'sig:forged' }) });
may('(3) a replayed signature over another target', W(), { proof: proof({ signature: `sig:${canon('group-gother', OLD, 'snd')}` }) });
may('(3) the owner device not in my mirror', W({ certs: ['own1:cert1'] }), { ownerDeviceIds: ['own2'] });
may('(3) the owner device not certified', W(), {});
may('(3) all good', W({ certs: ['own1:cert1'] }), {});
may('(3) no owner in the proof', W(), { proof: proof({ owner: undefined }) });
may('junk owner list', W(), { ownerDeviceIds: 'own1' });

// ── the proof an announcement carries ────────────────────────────────────────
const proofCase = (n: string, w: World, o: Record<string, unknown> = {}) => c(n, 'buildGroupMoveProof', w, { args: { movedFrom: OLD, newGroupId: NEW, announcer: 'snd', ownerDeviceId: 'own1', ...o } });
const ROSTER = { own1: { deviceId: 'own1', publicKeyJwk: JWK, accountKeyCert: 'cert1' } };
proofCase('missing the announcer', W({ roster: ROSTER }), { announcer: '' });
proofCase('the owner not in my roster', W());
proofCase('no certificate', W({ roster: { own1: { deviceId: 'own1', publicKeyJwk: JWK } } }));
proofCase('no account key to sign', W({ roster: ROSTER, noSign: true }));
proofCase('built', W({ roster: ROSTER }));
proofCase('an over-long id', W({ roster: ROSTER }), { newGroupId: `group-g${'x'.repeat(4000)}` });


export async function build() {
  const env = installEnv('circle-group-move-4012f');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const M = await import('../../../src/app/lib/group-move');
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
            case 'moveGroupContentLocal': return M.moveGroupContentLocalFrom(D, a.from, a.to);
            case 'followGroupMove': return M.followGroupMoveFrom(D, a.from, a.to);
            case 'migrateGroupsToBoundIds': return M.migrateGroupsToBoundIdsFrom(D, a.myDeviceId);
            case 'pendingGroupMoveAnnouncements': return M.pendingGroupMoveAnnouncementsFrom(D, a.myDeviceId);
            case 'markGroupMoveAnnounced': return M.markGroupMoveAnnouncedFrom(D, a.from);
            case 'currentGroupId': return M.currentGroupIdFrom(D, a.id);
            case 'mayAnnounceGroupMove': return M.mayAnnounceGroupMoveFrom(D, a.args);
            case 'buildGroupMoveProof': return M.buildGroupMoveProofFrom(D, a.args);
            default: throw new Error(`unknown ${k.fn}`);
          }
        })();
        ret = J(r);
      } catch (e) {
        ret = `throws ${(e as Error)?.name ?? 'Error'}`;
      }
      out.push({ name: k.name, fn: k.fn, args: Object.fromEntries(Object.entries(k.args).map(([n, v]) => [n, J(v)])), world: J(k.world), ret, calls, after: J(w) });
    }
    return {
      note: 'Card 11 circle group move (4012f, card 6 part 5f). cases: each is one web function (fn) with its arguments as JSON text (absent = null) over a world of its own (world); ret = its answer (JSON text, or the error it threw); calls = every read and write of other modules in order (fn, arguments as JSON text with the writes made before as the last one, answer as JSON text; a read repeated in the same turn once); after = the world after.',
      sources: ['src/app/lib/group-move.ts'],
      cases: out,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const p: string[] = [];
  const cs = doc.cases as Array<{ fn: string; ret: string | null; calls: Call[] }>;
  if (cs.length < 60) p.push('circle-group-move: fewer cases than written');
  if (!cs.some((x) => x.fn === 'mayAnnounceGroupMove' && x.ret === 'true' && x.calls.some((k) => k.fn === 'verifyCert'))) p.push('circle-group-move: no proven announcement');
  if (!cs.some((x) => x.fn === 'migrateGroupsToBoundIds' && x.calls.some((k) => k.fn === 'refreshProof'))) p.push('circle-group-move: no own move');
  if (!cs.some((x) => x.fn === 'followGroupMove' && x.calls.some((k) => k.fn === 'saveChat'))) p.push('circle-group-move: no card renamed');
  if (!cs.some((x) => x.ret?.startsWith('throws '))) p.push('circle-group-move: no junk that throws');
  return p;
}
