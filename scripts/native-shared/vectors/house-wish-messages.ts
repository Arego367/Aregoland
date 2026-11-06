/**
 * The house's Wünsche, slice c (N2, 4016c; card 6 part 9c): the messages,
 * written by the web app's own functions in `space-wishes.ts` — whether a
 * payload is a Wünsche message, the snapshot pieces a device hands another
 * (private kinds only as far as that one may hold them, unsigned own records
 * at home, only what one signer signed, about 300 kB a piece), the member list
 * a moderating node gets, and the receive path of a message from the house
 * sync: the house from the envelope, the sender a member (or a house node),
 * every record checked against ITS signer — form, proof (a member's account
 * chain or the founder's node), right to write, right to hold, a running lock
 * of its person — newest wins, and a fresh live answer as a notice.
 *
 * Every case names its function (`fn`), the device it ran on (`me`, the
 * identity it read), its arguments (`args`, each JSON text), the moment it ran
 * (`now`) and its answer (`ret`); a receive case adds the stores it changed
 * (`after`, `null` = removed) and the notices it showed (`notices`, their
 * tags). All cases start from the same stores (`store`); a case with its own
 * names them (`store` on the case). The roster case adds what it read of each
 * device (`sealKeys`) and of each member's name (`names`).
 *
 * Since 4016c these functions are adapters over the core
 * (`core/src/cards/house/wishes_messages.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_wish_messages.rs`). The ECDSA signatures come
 * from the writer's deterministic nonce (`env.ts`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export const WISH_KEYS = [
  'aregoland_space_wishes', 'aregoland_space_wish_points', 'aregoland_space_wish_comments', 'aregoland_space_wish_ballots',
  'aregoland_space_wish_verdicts', 'aregoland_space_wish_hides', 'aregoland_space_wish_rules', 'aregoland_space_wish_reports',
  'aregoland_space_wish_decisions', 'aregoland_space_wish_locks', 'aregoland_space_wish_lock_notes', 'aregoland_space_wish_nodes',
];
const KEY_OF: Record<string, string> = {
  wish: WISH_KEYS[0], point: WISH_KEYS[1], comment: WISH_KEYS[2], ballot: WISH_KEYS[3], verdict: WISH_KEYS[4], hide: WISH_KEYS[5],
  rules: WISH_KEYS[6], report: WISH_KEYS[7], decision: WISH_KEYS[8], lock: WISH_KEYS[9], lockNote: WISH_KEYS[10], node: WISH_KEYS[11],
};

export async function build() {
  const env = installEnv('house-wish-messages-4016c');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  let clock = FIXED_NOW;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  g.Date = PinnedDate;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const realFetch = g.fetch;
  g.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const notices: string[] = [];
  const realNotification = g.Notification;
  g.Notification = class { constructor(_t: string, o?: { tag?: string }) { notices.push(o?.tag ?? ''); } static permission = 'granted'; static requestPermission = async () => 'granted'; };
  const quiet = console.error;
  const quietWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const w = await import('../../../src/app/lib/space-wishes');
    const sig = await import('../../../src/app/lib/space-wishes-signature');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const ls = globalThis.localStorage;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
    };
    const actAs = async (p: Person | null) => {
      if (!p) { for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k); return; }
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.removeItem('aregoland_account_key_cert');
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-wish-messages vectors: no cert');
    };
    const F = await person();   // founder
    const M = await person();   // moderator (role right)
    const A = await person();   // member
    const B = await person();   // member
    const L = await person();   // member with a running lock
    const X = await person();   // stranger
    const nodeKey = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const offKey = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const S = 'space-4016-messages';
    const S2 = 'space-4016-nebenan';
    const NODE = 'node-Wuensche4016a';
    const NODE_OFF = 'node-Abgeschaltet16';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();

    const space = {
      id: S, name: 'Verein', description: '', template: 'verein', color: '#123456', founderId: F.deviceId, features: { wishes: true },
      members: [
        { deviceId: F.deviceId, role: 'founder', displayName: 'Frieda' },
        { deviceId: M.deviceId, roles: ['Moderation'], displayName: 'Moritz' },
        { deviceId: A.deviceId, role: 'member', displayName: 'Anna', memberDevices: { devices: [{ deviceId: 'a2000000000000000000a2a2' }] } },
        { deviceId: B.deviceId, role: 'member', displayName: 'Ben' },
        { deviceId: L.deviceId, role: 'member', displayName: 'Lars' },
      ],
      customRoles: [{ id: 'r1', name: 'Moderation', permissions: { moderateWishes: true } }],
    };
    ls.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true }));
    ls.setItem('aregoland_spaces', JSON.stringify([space, { ...space, id: S2, name: 'Nebenan', members: [{ deviceId: X.deviceId, role: 'founder' }], founderId: X.deviceId }]));

    // ── signed records ──────────────────────────────────────────────────────
    const signAs = async (p: Person, kind: string, rec: Record<string, unknown>) => {
      await actAs(p);
      const proof = await sig.createWishWriteProof(kind as never, rec as never);
      if (!proof) throw new Error(`house-wish-messages vectors: ${kind} unsigned`);
      return { ...rec, writeProof: proof };
    };
    const nodeSigned = async (key: JsonWebKey, nodeId: string, kind: string, rec: Record<string, unknown>) => {
      const p0 = { v: 1, signer_kind: 'node', space_id: S, record_kind: kind, record_id: rec.id, signer_id: nodeId };
      const node_signature = await signData({ keyType: 'jwk', privateKeyJwk: key } as never, sig.wishWriteCanonical(p0 as never, rec as never));
      return { ...rec, writeProof: { ...p0, node_signature } };
    };
    const B0 = { spaceId: S };
    const at = (d: number) => iso(NOW + d * DAY);
    const wishA = await signAs(A, 'wish', { ...B0, id: 'w-a', updatedAt: at(-2), text: 'Eine Bank am Bach', category: 'Idee', authorId: A.deviceId, createdAt: at(-2) });
    const wishB = await signAs(B, 'wish', { ...B0, id: 'w-b', updatedAt: at(-1), text: 'Längere Öffnungszeiten 😀', category: 'Idee', authorId: B.deviceId, createdAt: at(-1) });
    const ballotB = await signAs(B, 'ballot', { ...B0, id: `ballot:${B.deviceId}`, updatedAt: at(-1), voterId: B.deviceId, votes: { 'w-a': 'ja' } });
    const verdictLive = await signAs(M, 'verdict', { ...B0, id: 'verdict:w-a', updatedAt: iso(NOW - 3600_000), itemId: 'w-a', itemKind: 'wish', status: 'geplant', reason: 'Ab Mai', byId: M.deviceId });
    const verdictOld = await signAs(M, 'verdict', { ...B0, id: 'verdict:w-b', updatedAt: at(-3), itemId: 'w-b', itemKind: 'wish', status: 'abgelehnt', reason: 'Zu teuer', byId: M.deviceId });
    const verdictByA = await signAs(A, 'verdict', { ...B0, id: 'verdict:w-b', updatedAt: iso(NOW - 60_000), itemId: 'w-b', itemKind: 'wish', status: 'gebaut', reason: 'Selbst', byId: A.deviceId });
    const reportA2 = await signAs(A, 'report', { ...B0, id: 'r-2', updatedAt: at(-1), targetId: 'w-a', targetKind: 'wish', offence: 'insult', reporterId: A.deviceId, createdAt: at(-1) });
    const reportA = await signAs(A, 'report', { ...B0, id: 'r-1', updatedAt: at(-1), targetId: 'w-b', targetKind: 'wish', offence: 'spam', reporterId: A.deviceId, createdAt: at(-1) });
    const lockL = await signAs(M, 'lock', { ...B0, id: `lock:${L.deviceId}`, updatedAt: at(-1), personId: L.deviceId, setAt: at(-1), until: at(5), lifted: false, byId: M.deviceId });
    const wishL = await signAs(L, 'wish', { ...B0, id: 'w-l', updatedAt: iso(NOW - 1000), text: 'Trotz Sperre', category: 'Idee', authorId: L.deviceId, createdAt: iso(NOW - 1000) });
    const wishLOld = await signAs(L, 'wish', { ...B0, id: 'w-l-alt', updatedAt: at(-4), text: 'Vor der Sperre', category: 'Idee', authorId: L.deviceId, createdAt: at(-4) });
    const ahead = await signAs(A, 'wish', { ...B0, id: 'w-ahead', updatedAt: iso(NOW + 10 * 60_000), text: 'Aus der Zukunft', category: 'Idee', authorId: A.deviceId, createdAt: iso(NOW) });
    const nodeGrant = await signAs(F, 'node', { ...B0, id: `node:${NODE}`, updatedAt: at(-5), nodeId: NODE, nodeKeyJwk: nodeKey.publicKeyJwk, label: 'Vereinsknoten', moderates: true, byId: F.deviceId });
    const offGrant = await signAs(F, 'node', { ...B0, id: `node:${NODE_OFF}`, updatedAt: at(-5), nodeId: NODE_OFF, nodeKeyJwk: offKey.publicKeyJwk, label: 'Aus', moderates: false, byId: F.deviceId });
    const nodeVerdict = await nodeSigned(nodeKey.privateKeyJwk!, NODE, 'verdict', { ...B0, id: 'verdict:w-b', updatedAt: iso(NOW - 120_000), itemId: 'w-b', itemKind: 'wish', status: 'angenommen', reason: 'Machen wir', byId: NODE });
    const offVerdict = await nodeSigned(offKey.privateKeyJwk!, NODE_OFF, 'verdict', { ...B0, id: 'verdict:w-b', updatedAt: iso(NOW - 120_000), itemId: 'w-b', itemKind: 'wish', status: 'angenommen', reason: 'Machen wir', byId: NODE_OFF });
    const unsignedA = { ...B0, id: 'w-unsigned', updatedAt: at(-1), text: 'Noch nicht unterschrieben', category: 'Idee', authorId: A.deviceId, createdAt: at(-1) };
    const big = await signAs(A, 'comment', { ...B0, id: 'c-big', updatedAt: at(-1), wishId: 'w-a', text: 'x'.repeat(1990), authorId: A.deviceId, createdAt: at(-1) });

    // The stores every case starts from.
    const base: Record<string, unknown[]> = {
      wish: [wishA, wishLOld, unsignedA], ballot: [ballotB], lock: [lockL], node: [nodeGrant, offGrant], report: [reportA], comment: [big],
    };
    /** The store of the one case that needs more than one piece (about 414 kB of comments). */
    const bigComments = JSON.stringify(Array.from({ length: 180 }, (_, i) => ({ ...big, id: `c-big-${i}` })));
    const storeText: Record<string, string> = Object.fromEntries(Object.entries(base).map(([k, v]) => [KEY_OF[k], JSON.stringify(v)]));
    const reset = (own: Record<string, string> = {}) => {
      for (const k of WISH_KEYS) ls.removeItem(k);
      for (const [k, v] of Object.entries({ ...storeText, ...own })) ls.setItem(k, v);
    };
    /** The stores that differ from the start (`null` = removed). */
    const changed = (own: Record<string, string>) => {
      const start = { ...storeText, ...own };
      return Object.fromEntries(WISH_KEYS.map((k) => [k, ls.getItem(k)]).filter(([k, v]) => v !== (start[k as string] ?? null)));
    };

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };
    const add = async (name: string, fn: string, me: Person | null, args: Record<string, unknown>, run: () => unknown, extra: Record<string, unknown> = {}, own: Record<string, string> = {}) => {
      reset(own);
      clock = NOW;
      await actAs(me);
      notices.length = 0;
      const ret = await answer(run);
      const c: Record<string, unknown> = { name, fn, me: me?.deviceId ?? null, args: argText(args), now: clock, ret, ...extra };
      if (Object.keys(own).length) c.store = own;
      if (fn === 'applyIncomingSpaceWishes') { c.after = changed(own); c.notices = [...notices]; }
      cases.push(c);
    };

    // ── is it a Wünsche message ─────────────────────────────────────────────
    for (const [label, p] of [['add', { kind: 'space-wishes', op: 'add' }], ['any op', { kind: 'space-wishes' }], ['another kind', { kind: 'space-cloud-index' }], ['null', null], ['a text', 'space-wishes'], ['a list', [{ kind: 'space-wishes' }]], ['kind as number', { kind: 1 }]] as Array<[string, unknown]>) {
      await add(`message?: ${label}`, 'isSpaceWishesMessage', null, { payload: p }, () => w.isSpaceWishesMessage(p));
    }

    // ── snapshots ───────────────────────────────────────────────────────────
    for (const [label, me, forId, only] of [
      ['for the moderator', F, M.deviceId, undefined], ['for a member (no reports)', F, B.deviceId, undefined], ['for the reporter', F, A.deviceId, undefined],
      ['for the node', F, NODE, undefined], ['for a stranger', F, X.deviceId, undefined], ['only what A signed', A, NODE, A.deviceId], ['only what nobody signed', A, NODE, 'nobody'],
    ] as Array<[string, Person, string, string | undefined]>) {
      await add(`snapshots: ${label}`, 'buildWishSnapshots', me, { spaceId: S, forDeviceId: forId, onlySignedBy: only }, () => w.buildWishSnapshots(S, forId, only));
    }
    await add('snapshots: past one piece', 'buildWishSnapshots', F, { spaceId: S, forDeviceId: M.deviceId }, () => w.buildWishSnapshots(S, M.deviceId), {}, { [KEY_OF.comment]: bigComments });
    await add('snapshots: an unknown house', 'buildWishSnapshots', F, { spaceId: 'space-none', forDeviceId: M.deviceId }, () => w.buildWishSnapshots('space-none', M.deviceId));

    // ── the node's member list ──────────────────────────────────────────────
    {
      reset();
      await actAs(F);
      const { getLearnedIdentityKey, getSealingKey } = await import('../../../src/app/lib/learned-identity-keys');
      const { ownIdentityForDevice } = await import('../../../src/app/lib/identities/haus-identity');
      const { getOwnSealCert } = await import('../../../src/app/lib/device-seal-key');
      const { memberDisplayName } = await import('../../../src/app/lib/spaces-domain');
      const sealKey = (deviceId: string, proven: JsonWebKey | null | undefined) => {
        const me = ownIdentityForDevice(deviceId);
        if (me?.deviceId === deviceId) return me.privateKeyJwk && me.publicKeyJwk ? me.publicKeyJwk : getOwnSealCert()?.jwk ?? null;
        const k = getLearnedIdentityKey(deviceId) ?? proven ?? null;
        return k ? getSealingKey(deviceId, k) : null;
      };
      const ids = [...space.members.map((m) => m.deviceId), 'a2000000000000000000a2a2'];
      const sealKeys = Object.fromEntries(ids.map((d) => [d, J(sealKey(d, null))]));
      const names = Object.fromEntries(space.members.map((m) => [m.deviceId, memberDisplayName(m)]));
      await add('roster: the house', 'wishNodeRoster', F, { space }, () => w.wishNodeRoster(space as never), { sealKeys, names });
    }

    // ── receiving ───────────────────────────────────────────────────────────
    const env0 = (sender: Person | string, extra: Record<string, unknown> = {}) => ({ spaceId: S, senderDeviceId: typeof sender === 'string' ? sender : sender.deviceId, ...extra });
    const addMsg = (kind: string, record: unknown, extra: Record<string, unknown> = {}) => ({ kind: 'space-wishes', op: 'add', space_id: S, record_kind: kind, record, ts: iso(NOW), ...extra });
    const snapMsg = (records: unknown, extra: Record<string, unknown> = {}) => ({ kind: 'space-wishes', op: 'snapshot', space_id: S, records, ts: iso(NOW), ...extra });
    const forged = (r: Record<string, unknown>, k: string, v: unknown) => ({ ...r, [k]: v });
    const recv: Array<[string, Person, unknown, unknown]> = [
      ['a new wish from its author', F, addMsg('wish', wishB), env0(B)],
      ['a wish handed on by another member', F, addMsg('wish', wishB), env0(A)],
      ['a wish already here', F, addMsg('wish', wishA), env0(A)],
      ['a changed text', F, addMsg('wish', forged(wishB, 'text', 'Gefälscht')), env0(B)],
      ['a wish from a stranger\'s device', F, addMsg('wish', wishB), env0(X)],
      ['the envelope of another house', F, addMsg('wish', wishB), { ...env0(B), spaceId: S2 }],
      ['the message names another house', F, addMsg('wish', wishB, { space_id: S2 }), env0(B)],
      ['no envelope house', F, addMsg('wish', wishB), { senderDeviceId: B.deviceId }],
      ['an unknown kind', F, addMsg('wishes', wishB), env0(B)],
      ['a kind that does not fit the record', F, addMsg('ballot', wishB), env0(B)],
      ['dated ten minutes ahead', F, addMsg('wish', ahead), env0(A)],
      ['a live fresh answer on my wish', A, addMsg('verdict', verdictLive), env0(M)],
      ['a live fresh answer on a wish I voted', B, addMsg('verdict', verdictLive), env0(M)],
      ['a live fresh answer on nothing of mine', L, addMsg('verdict', verdictLive), env0(M)],
      ['my own answer comes back', M, addMsg('verdict', verdictLive), env0(F)],
      ['an old answer, live', B, addMsg('verdict', verdictOld), env0(M)],
      ['an answer in a snapshot', A, snapMsg({ verdict: [verdictLive] }), env0(M)],
      ['an answer by a member who may not', F, addMsg('verdict', verdictByA), env0(A)],
      ['the moderating node\'s answer', B, addMsg('verdict', nodeVerdict), env0(NODE)],
      ['the moderating node\'s answer handed on', B, addMsg('verdict', nodeVerdict), env0(M)],
      ['a switched-off node\'s answer', B, addMsg('verdict', offVerdict), env0(M)],
      ['a report on a member\'s device', B, addMsg('report', reportA2), env0(A)],
      ['a report on the moderator\'s device', M, addMsg('report', reportA2), env0(A)],
      ['a locked person\'s new wish from himself', F, addMsg('wish', wishL), env0(L)],
      ['a locked person\'s new wish handed on', F, addMsg('wish', wishL), env0(A)],
      ['a snapshot of every kind', M, snapMsg({ wish: [wishB, wishA, 'junk', null], ballot: [ballotB], report: [reportA2], verdict: [verdictLive, verdictByA], node: [nodeGrant] }), env0(F)],
      ['a snapshot that is no object', F, snapMsg('x'), env0(B)],
      ['a snapshot kind that is no list', F, snapMsg({ wish: wishB }), env0(B)],
      ['a snapshot with an unknown kind', F, snapMsg({ wishes: [wishB], wish: [wishB] }), env0(B)],
      ['a house node\'s message (house grant)', F, addMsg('wish', wishB), env0(NODE, { houseNode: true })],
      ['a device dressed as house node', F, addMsg('wish', wishB), env0(X, { houseNode: true })],
      ['an unknown op', F, { kind: 'space-wishes', op: 'delete', space_id: S }, env0(B)],
      ['no message', F, null, env0(B)],
    ];
    for (const [label, me, msg, e] of recv) {
      await add(`receive: ${label}`, 'applyIncomingSpaceWishes', me, { message: msg, envelope: e }, () => w.applyIncomingSpaceWishes(msg as never, e as never));
    }

    reset();
    await actAs(null);
    return {
      note: 'Card 6 Wünsche, slice c (4016c): every case is one web function of space-wishes.ts on the device `me` with its arguments (args, each JSON text), the moment (now) and its answer (ret); receive cases add the stores they changed (after) and the notices they showed (notices: tags). All start from `store`; the house store is `spaces`. Account-key checks are card 2\'s, node signatures verifyData\'s.',
      store: storeText,
      spaces: ls.getItem('aregoland_spaces'),
      people: Object.fromEntries(Object.entries({ F, M, A, B, L, X }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    g.Notification = realNotification;
    console.error = quiet;
    console.warn = quietWarn;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null; after?: Record<string, string>; notices?: string[] }>;
  const any = (what: string, ok: (c: (typeof cases)[number]) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-wish-messages: no case where ${what}`);
  };
  any('a record was taken', (c) => c.fn === 'applyIncomingSpaceWishes' && Object.keys(c.after ?? {}).length > 0);
  any('a notice was shown', (c) => (c.notices ?? []).length > 0);
  any('a snapshot came in two pieces', (c) => c.fn === 'buildWishSnapshots' && (JSON.parse(c.ret ?? '[]') as unknown[]).length > 6);
  if (cases.length < 50) problems.push(`house-wish-messages: only ${cases.length} cases`);
  return problems;
}
