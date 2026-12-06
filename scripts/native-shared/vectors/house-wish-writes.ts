/**
 * The house's Wünsche, slice d (N2, 4016d; card 6 part 9d): the writers,
 * written by the web app's own functions in `space-wishes.ts` — a wish, a
 * sub-point, a comment (the category from the house's list, the text
 * trimmed), a vote (Ja/Nein in `votes`, „Egal" in its own list, taken back,
 * moved), the house's answers on several items with one reason, a hide, the
 * founder's rules, a house node's grant, a report, a moderator's decision
 * (with its hide and the lock the ladder gives), a lock with its private
 * reason, lifting it, taking points back — each through the one way an own
 * record leaves the device (the house, the area switched on, a member, not
 * locked, the form, the right to write, the store with its bound, the
 * signature, the change on the stored record); and what the screens read:
 * the house rules, my ballot, my lock notice, whether a house has Wünsche,
 * a node's grant, who hears of an answer.
 *
 * Every case names its function (`fn`), the device it ran on (`me`), its
 * arguments (`args`, each JSON text), the moment (`now`) and its answer
 * (`ret`); a writing case adds the stores it changed (`after`, `null` =
 * removed), how often the unsigned event fired (`unsigned`), the ids the
 * web drew (`ids`, `crypto.randomUUID` — the writer's own, `id-<case>-<n>`), what it read of the device
 * (`device`: signer as JSON text, cert) and the strings it signed
 * (`signed`). All cases start from the same stores (`store`); a case with
 * its own names them (`store` on the case).
 *
 * Since 4016d these functions are adapters over the core
 * (`core/src/cards/house/wishes_writes.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_wish_writes.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

const WISH_KEYS = [
  'aregoland_space_wishes', 'aregoland_space_wish_points', 'aregoland_space_wish_comments', 'aregoland_space_wish_ballots',
  'aregoland_space_wish_verdicts', 'aregoland_space_wish_hides', 'aregoland_space_wish_rules', 'aregoland_space_wish_reports',
  'aregoland_space_wish_decisions', 'aregoland_space_wish_locks', 'aregoland_space_wish_lock_notes', 'aregoland_space_wish_nodes',
];
const KEY_OF: Record<string, string> = {
  wish: WISH_KEYS[0], point: WISH_KEYS[1], comment: WISH_KEYS[2], ballot: WISH_KEYS[3], verdict: WISH_KEYS[4], hide: WISH_KEYS[5],
  rules: WISH_KEYS[6], report: WISH_KEYS[7], decision: WISH_KEYS[8], lock: WISH_KEYS[9], lockNote: WISH_KEYS[10], node: WISH_KEYS[11],
};

export async function build() {
  const env = installEnv('house-wish-writes-4016d');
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
  let unsigned = 0;
  win.dispatchEvent = (e: Event) => { if (e?.type === 'aregoland-space-wishes-unsigned') unsigned += 1; return true; };
  const realFetch = g.fetch;
  g.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  // The writer's own ids, per case: a shared random stream would let any
  // other draw of randomness shift every id after it.
  const envUuid = globalThis.crypto.randomUUID.bind(globalThis.crypto);
  const ids: string[] = [];
  let caseNo = 0;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, writable: true, value: () => { const id = `id-${caseNo}-${ids.length}`; ids.push(id); return id; } });
  const quiet = console.error;
  const quietWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const w = await import('../../../src/app/lib/space-wishes');
    const _sig = await import('../../../src/app/lib/space-wishes-signature');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
    const ls = globalThis.localStorage;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
    };
    const actAs = async (p: Person | null, withAccount = true) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k);
      if (!p) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      if (!withAccount) return;
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-wish-writes vectors: no cert');
    };
    const F = await person();   // founder
    const M = await person();   // moderator
    const A = await person();   // member
    const B = await person();   // member
    const L = await person();   // locked member
    const X = await person();   // stranger
    const S = 'space-4016-writes';
    const OFF = 'space-4016-aus';
    const NODE = 'node-Schreiben4016d';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const at = (d: number) => iso(NOW + d * DAY);

    const members = [
      { deviceId: F.deviceId, role: 'founder' }, { deviceId: M.deviceId, roles: ['Moderation'] },
      { deviceId: A.deviceId, role: 'member' }, { deviceId: B.deviceId, role: 'member' }, { deviceId: L.deviceId, role: 'member' },
    ];
    const house = (id: string, wishes: boolean) => ({
      id, name: id, description: '', template: 'verein', color: '#123456', founderId: F.deviceId, features: { wishes }, members,
      customRoles: [{ id: 'r1', name: 'Moderation', permissions: { moderateWishes: true } }],
    });
    ls.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true }));
    ls.setItem('aregoland_spaces', JSON.stringify([house(S, true), house(OFF, false)]));

    const B0 = { spaceId: S };
    const base: Record<string, unknown[]> = {
      wish: [{ ...B0, id: 'w-1', updatedAt: at(-3), text: 'Eine Bank', category: 'Idee', authorId: A.deviceId, createdAt: at(-3) }, { ...B0, id: 'w-2', updatedAt: at(-2), text: 'Neue Tore', category: 'Idee', authorId: B.deviceId, createdAt: at(-2) }],
      point: [{ ...B0, id: 'p-1', updatedAt: at(-2), wishId: 'w-1', text: 'Am Bach', authorId: B.deviceId, createdAt: at(-2) }],
      comment: [{ ...B0, id: 'c-1', updatedAt: at(-1), wishId: 'w-1', text: 'Ihr Spinner', authorId: B.deviceId, createdAt: at(-1) }],
      ballot: [{ ...B0, id: `ballot:${A.deviceId}`, updatedAt: at(-1), voterId: A.deviceId, votes: { 'w-1': 'ja', 'w-2': 'egal' } }],
      verdict: [{ ...B0, id: 'verdict:w-1', updatedAt: at(-1), itemId: 'w-1', itemKind: 'wish', status: 'neu', reason: 'Schauen wir', byId: M.deviceId }],
      report: [{ ...B0, id: 'r-1', updatedAt: at(-1), targetId: 'c-1', targetKind: 'comment', offence: 'insult', reporterId: A.deviceId, createdAt: at(-1) }],
      decision: [{ ...B0, id: 'decision:p-1', updatedAt: at(-2), targetId: 'p-1', targetKind: 'point', personId: B.deviceId, offence: 'spam', outcome: 'violation', points: 1, decidedAt: at(-2), expiresAt: at(88), revoked: false, byId: M.deviceId }],
      lock: [{ ...B0, id: `lock:${L.deviceId}`, updatedAt: at(-1), personId: L.deviceId, setAt: at(-1), until: at(2), lifted: false, byId: M.deviceId }],
      lockNote: [{ ...B0, id: `locknote:${L.deviceId}`, updatedAt: at(-1), personId: L.deviceId, lockSetAt: at(-1), reason: 'Beleidigung', byId: M.deviceId }],
    };
    const storeText: Record<string, string> = Object.fromEntries(Object.entries(base).map(([k, v]) => [KEY_OF[k], JSON.stringify(v)]));
    const reset = (own: Record<string, string> = {}) => {
      for (const k of WISH_KEYS) ls.removeItem(k);
      for (const [k, v] of Object.entries({ ...storeText, ...own })) ls.setItem(k, v);
    };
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
    const add = async (name: string, fn: string, me: Person | null, args: Record<string, unknown>, run: () => unknown, opts: { own?: Record<string, string>; withAccount?: boolean; now?: number } = {}) => {
      const own = opts.own ?? {};
      reset(own);
      clock = opts.now ?? NOW;
      await actAs(me, opts.withAccount ?? true);
      const identity = me ? hausIdentity(S) : null;
      const device = {
        signer: identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        cert: identity && (opts.withAccount ?? true) ? await ensureAccountKeyCert({ allowTouch: false }, identity.deviceId) : null,
      };
      unsigned = 0;
      ids.length = 0;
      caseNo = cases.length;
      const signed: Array<[string, string]> = [];
      Object.defineProperty(subtle, 'sign', {
        configurable: true, writable: true,
        value: async (algorithm: unknown, key: CryptoKey, data: BufferSource) => {
          const out = await (envSign as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, algorithm, key, data);
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          signed.push([new TextDecoder().decode(bytes), Buffer.from(new Uint8Array(out)).toString('base64')]);
          return out;
        },
      });
      const ret = await answer(run);
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      const c: Record<string, unknown> = { name, fn, me: me?.deviceId ?? null, args: argText(args), now: clock, ret, after: changed(own), unsigned, ids: [...ids], device, signed };
      if (Object.keys(own).length) c.store = own;
      cases.push(c);
    };

    // ── a wish, a sub-point, a comment ──────────────────────────────────────
    for (const [label, me, sid, input, o] of [
      ['a wish', A, S, { text: '  Ein Grill am See  ', category: 'Idee' }, {}],
      ['a category with spaces', A, S, { text: 'Grill', category: ' Idee ' }, {}],
      ['a category not in the list', A, S, { text: 'Grill', category: 'Wetter' }, {}],
      ['a blank text', A, S, { text: '   ', category: 'Idee' }, {}],
      ['a text of 2001', A, S, { text: 'x'.repeat(2001), category: 'Idee' }, {}],
      ['a locked person', L, S, { text: 'Grill', category: 'Idee' }, {}],
      ['a stranger', X, S, { text: 'Grill', category: 'Idee' }, {}],
      ['the area switched off', A, OFF, { text: 'Grill', category: 'Idee' }, {}],
      ['an unknown house', A, 'space-none', { text: 'Grill', category: 'Idee' }, {}],
      ['no account key: stays home unsigned', A, S, { text: 'Grill', category: 'Idee' }, { withAccount: false }],
      ['a house at the bound', A, S, { text: 'Grill', category: 'Idee' }, { own: { [KEY_OF.wish]: JSON.stringify(Array.from({ length: 1000 }, (_, i) => ({ id: `x${i}`, spaceId: S, updatedAt: at(-1) }))) } }],
      ['house rules with own categories', A, S, { text: 'Grill', category: 'Training' }, { own: { [KEY_OF.rules]: JSON.stringify([{ id: `rules:${S}`, spaceId: S, updatedAt: at(-1), byId: F.deviceId, spamPoints: 1, insultPoints: 2, windowDays: 90, ladder: [], banSuggestAt: null, categories: ['Training'] }]) } }],
    ] as Array<[string, Person, string, { text: string; category: string }, Record<string, unknown>]>) {
      await add(`post: ${label}`, 'postWish', me, { spaceId: sid, input }, () => w.postWish(sid, input), o);
    }
    await add('point: a sub-point', 'addWishPoint', B, { spaceId: S, wishId: 'w-1', text: ' Mit Dach ' }, () => w.addWishPoint(S, 'w-1', ' Mit Dach '));
    await add('point: a locked person', 'addWishPoint', L, { spaceId: S, wishId: 'w-1', text: 'x' }, () => w.addWishPoint(S, 'w-1', 'x'));
    await add('point: of 501', 'addWishPoint', B, { spaceId: S, wishId: 'w-1', text: 'x'.repeat(501) }, () => w.addWishPoint(S, 'w-1', 'x'.repeat(501)));
    await add('comment: a comment', 'addWishComment', A, { spaceId: S, wishId: 'w-1', text: 'Gute Idee 😀' }, () => w.addWishComment(S, 'w-1', 'Gute Idee 😀'));
    await add('comment: no wish id', 'addWishComment', A, { spaceId: S, wishId: '', text: 'x' }, () => w.addWishComment(S, '', 'x'));

    // ── votes ───────────────────────────────────────────────────────────────
    for (const [label, me, item, vote] of [
      ['a new ja', A, 'p-1', 'ja'], ['ja to nein', A, 'w-1', 'nein'], ['take ja back', A, 'w-1', null], ['egal', A, 'w-1', 'egal'],
      ['the old egal in votes moves out', A, 'p-1', 'nein'], ['take egal back', A, 'w-2', null], ['a first ballot', B, 'w-1', 'ja'],
      ['a first take-back', B, 'w-1', null], ['a locked person', L, 'w-1', 'ja'], ['a stranger', X, 'w-1', 'ja'],
    ] as Array<[string, Person, string, string | null]>) {
      await add(`vote: ${label}`, 'castWishVote', me, { spaceId: S, itemId: item, vote }, () => w.castWishVote(S, item, vote as never));
    }
    await add('vote: a ballot dated ahead', 'castWishVote', A, { spaceId: S, itemId: 'w-1', vote: 'nein' }, () => w.castWishVote(S, 'w-1', 'nein'), { own: { [KEY_OF.ballot]: JSON.stringify([{ ...(base.ballot[0] as object), updatedAt: at(1) }]) } });

    // ── answers, hides, rules, node ─────────────────────────────────────────
    const two = [{ itemId: 'w-1', itemKind: 'wish' }, { itemId: 'p-1', itemKind: 'point' }];
    await add('verdicts: two items, one reason', 'setWishVerdicts', M, { spaceId: S, items: two, status: 'geplant', reason: ' Ab Mai ' }, () => w.setWishVerdicts(S, two as never, 'geplant', ' Ab Mai '));
    await add('verdicts: no reason', 'setWishVerdicts', M, { spaceId: S, items: two, status: 'geplant', reason: '  ' }, () => w.setWishVerdicts(S, two as never, 'geplant', '  '));
    await add('verdicts: a member', 'setWishVerdicts', A, { spaceId: S, items: two, status: 'gebaut', reason: 'x' }, () => w.setWishVerdicts(S, two as never, 'gebaut', 'x'));
    await add('verdicts: an unknown status', 'setWishVerdicts', M, { spaceId: S, items: two, status: 'fertig', reason: 'x' }, () => w.setWishVerdicts(S, two as never, 'fertig' as never, 'x'));
    await add('verdicts: none', 'setWishVerdicts', M, { spaceId: S, items: [], status: 'geplant', reason: 'x' }, () => w.setWishVerdicts(S, [], 'geplant', 'x'));
    await add('hide: a comment', 'setWishHidden', M, { spaceId: S, targetId: 'c-1', targetKind: 'comment', hidden: true, reason: 'Beleidigung' }, () => w.setWishHidden(S, 'c-1', 'comment', true, 'Beleidigung'));
    await add('hide: by a member', 'setWishHidden', A, { spaceId: S, targetId: 'c-1', targetKind: 'comment', hidden: true, reason: 'x' }, () => w.setWishHidden(S, 'c-1', 'comment', true, 'x'));
    const rules = { spamPoints: 2, insultPoints: 3, windowDays: 30, ladder: [{ from: 3, days: 2 }, { from: 6, days: 14 }], banSuggestAt: 12, categories: [' Training ', 'Fest'] };
    await add('rules: the founder', 'setWishRules', F, { spaceId: S, values: rules }, () => w.setWishRules(S, rules));
    await add('rules: the moderator', 'setWishRules', M, { spaceId: S, values: rules }, () => w.setWishRules(S, rules));
    await add('rules: a falling ladder', 'setWishRules', F, { spaceId: S, values: { ...rules, ladder: [{ from: 3, days: 9 }, { from: 6, days: 1 }] } }, () => w.setWishRules(S, { ...rules, ladder: [{ from: 3, days: 9 }, { from: 6, days: 1 }] }));
    const node = { nodeId: NODE, nodeKeyJwk: { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0', ext: true, key_ops: ['verify'] }, label: '  Vereinsknoten  ', moderates: true };
    await add('node: the founder switches it on', 'setWishNode', F, { spaceId: S, input: node }, () => w.setWishNode(S, node));
    await add('node: off', 'setWishNode', F, { spaceId: S, input: { ...node, moderates: false } }, () => w.setWishNode(S, { ...node, moderates: false }));
    await add('node: a long label', 'setWishNode', F, { spaceId: S, input: { ...node, label: 'ä'.repeat(130) } }, () => w.setWishNode(S, { ...node, label: 'ä'.repeat(130) }));
    await add('node: by the moderator', 'setWishNode', M, { spaceId: S, input: node }, () => w.setWishNode(S, node));
    await add('node: a device id', 'setWishNode', F, { spaceId: S, input: { ...node, nodeId: A.deviceId } }, () => w.setWishNode(S, { ...node, nodeId: A.deviceId }));
    await add('node: on the switched-off area', 'setWishNode', F, { spaceId: OFF, input: node }, () => w.setWishNode(OFF, node));

    // ── reports, decisions, locks ───────────────────────────────────────────
    await add('report: a comment as insult', 'reportWishItem', A, { spaceId: S, targetId: 'c-1', targetKind: 'comment', offence: 'insult' }, () => w.reportWishItem(S, 'c-1', 'comment', 'insult'));
    await add('report: by a locked person', 'reportWishItem', L, { spaceId: S, targetId: 'w-2', targetKind: 'wish', offence: 'spam' }, () => w.reportWishItem(S, 'w-2', 'wish', 'spam'));
    await add('report: an unknown offence', 'reportWishItem', A, { spaceId: S, targetId: 'c-1', targetKind: 'comment', offence: 'threat' }, () => w.reportWishItem(S, 'c-1', 'comment', 'threat' as never));
    for (const [label, me, input, o] of [
      ['a violation: points, hide and the ladder\'s lock', M, { targetId: 'c-1', targetKind: 'comment', offence: 'insult', outcome: 'violation', hideReason: 'Beleidigung' }, {}],
      ['a spam violation below the ladder', M, { targetId: 'w-2', targetKind: 'wish', offence: 'spam', outcome: 'violation', hideReason: 'Werbung' }, { own: { [KEY_OF.decision]: '[]' } }],
      ['hide only', M, { targetId: 'c-1', targetKind: 'comment', offence: 'insult', outcome: 'hide-only', hideReason: 'Ton' }, {}],
      ['no violation', M, { targetId: 'c-1', targetKind: 'comment', offence: 'insult', outcome: 'no-violation', hideReason: '' }, {}],
      ['an unknown item', M, { targetId: 'c-9', targetKind: 'comment', offence: 'insult', outcome: 'violation', hideReason: 'x' }, {}],
      ['by a member', A, { targetId: 'c-1', targetKind: 'comment', offence: 'insult', outcome: 'violation', hideReason: 'x' }, {}],
      ['a violation while a longer lock runs', M, { targetId: 'c-1', targetKind: 'comment', offence: 'insult', outcome: 'violation', hideReason: 'x' }, { own: { [KEY_OF.lock]: JSON.stringify([{ ...B0, id: `lock:${B.deviceId}`, updatedAt: at(-1), personId: B.deviceId, setAt: at(-1), until: at(20), lifted: false, byId: M.deviceId }]) } }],
    ] as Array<[string, Person, Record<string, string>, Record<string, unknown>]>) {
      await add(`decide: ${label}`, 'decideWishReport', me, { spaceId: S, input }, () => w.decideWishReport(S, input as never), o);
    }
    for (const [label, me, person, days] of [
      ['3 days', M, B.deviceId, 3], ['0 days', M, B.deviceId, 0], ['3651 days', M, B.deviceId, 3651], ['1.5 days', M, B.deviceId, 1.5],
      ['by a member', A, B.deviceId, 3], ['replacing a running one', M, L.deviceId, 7],
    ] as Array<[string, Person, string, number]>) {
      await add(`lock: ${label}`, 'setWishLock', me, { spaceId: S, personId: person, days, reason: ' Ton ' }, () => w.setWishLock(S, person, days, ' Ton '));
    }
    await add('lift: the locked person', 'liftWishLock', M, { spaceId: S, personId: L.deviceId }, () => w.liftWishLock(S, L.deviceId));
    await add('lift: nobody locked', 'liftWishLock', M, { spaceId: S, personId: A.deviceId }, () => w.liftWishLock(S, A.deviceId));
    await add('lift: by a member', 'liftWishLock', A, { spaceId: S, personId: L.deviceId }, () => w.liftWishLock(S, L.deviceId));
    await add('revoke: a violation', 'revokeWishPoints', M, { spaceId: S, targetId: 'p-1' }, () => w.revokeWishPoints(S, 'p-1'));
    await add('revoke: nothing decided', 'revokeWishPoints', M, { spaceId: S, targetId: 'w-1' }, () => w.revokeWishPoints(S, 'w-1'));
    await add('revoke: already revoked', 'revokeWishPoints', M, { spaceId: S, targetId: 'p-1' }, () => w.revokeWishPoints(S, 'p-1'), { own: { [KEY_OF.decision]: JSON.stringify([{ ...(base.decision[0] as object), revoked: true }]) } });

    // ── what the screens read ───────────────────────────────────────────────
    await add('rules read: the defaults', 'readWishRules', null, { spaceId: S }, () => w.readWishRules(S));
    await add('rules read: the founder\'s', 'readWishRules', null, { spaceId: S }, () => w.readWishRules(S), { own: { [KEY_OF.rules]: JSON.stringify([{ id: `rules:${S}`, spaceId: S, updatedAt: at(-1), byId: F.deviceId, ...rules }]) } });
    await add('rules read: from before categories', 'readWishRules', null, { spaceId: S }, () => w.readWishRules(S), { own: { [KEY_OF.rules]: JSON.stringify([{ id: `rules:${S}`, spaceId: S, updatedAt: at(-1), byId: F.deviceId, spamPoints: 1, insultPoints: 2, windowDays: 90, ladder: [{ from: 2, days: 1 }], banSuggestAt: null }]) } });
    await add('ballot: mine', 'ownBallot', A, { spaceId: S }, () => w.ownBallot(S));
    await add('ballot: none yet', 'ownBallot', B, { spaceId: S }, () => w.ownBallot(S));
    await add('ballot: a stranger', 'ownBallot', X, { spaceId: S }, () => w.ownBallot(S));
    await add('lock notice: the locked person', 'ownWishLockNotice', L, { spaceId: S }, () => w.ownWishLockNotice(S));
    await add('lock notice: after its end', 'ownWishLockNotice', L, { spaceId: S, now: NOW + 3 * DAY }, () => w.ownWishLockNotice(S, NOW + 3 * DAY));
    await add('lock notice: with points', 'ownWishLockNotice', B, { spaceId: S }, () => w.ownWishLockNotice(S), { own: { [KEY_OF.lock]: JSON.stringify([{ ...B0, id: `lock:${B.deviceId}`, updatedAt: at(-1), personId: B.deviceId, setAt: at(-1), until: at(2), lifted: false, byId: M.deviceId }]) } });
    await add('lock notice: not locked', 'ownWishLockNotice', A, { spaceId: S }, () => w.ownWishLockNotice(S));
    await add('has wishes: yes', 'spaceHasWishes', null, { spaceId: S }, () => w.spaceHasWishes(S));
    await add('has wishes: no', 'spaceHasWishes', null, { spaceId: OFF }, () => w.spaceHasWishes(OFF));
    await add('node grant: none', 'wishNodeGrant', null, { spaceId: S, nodeId: NODE }, () => w.wishNodeGrant(S, NODE));
    await add('node grant: one', 'wishNodeGrant', null, { spaceId: S, nodeId: NODE }, () => w.wishNodeGrant(S, NODE), { own: { [KEY_OF.node]: JSON.stringify([{ ...B0, id: `node:${NODE}`, updatedAt: at(-1), nodeId: NODE, nodeKeyJwk: { kty: 'EC' }, label: 'K', moderates: false, byId: F.deviceId }]) } });
    for (const [label, items, except] of [['a wish and a point', ['w-1', 'p-1'], M.deviceId], ['without the one who answered', ['w-1'], A.deviceId], ['nobody', ['w-9'], null], ['an egal vote counts', ['w-2'], null]] as Array<[string, string[], string | null]>) {
      await add(`audience: ${label}`, 'verdictAudience', null, { spaceId: S, itemIds: items, exceptMemberId: except }, () => w.verdictAudience(S, items, except));
    }

    reset();
    await actAs(null);
    return {
      note: 'Card 6 Wünsche, slice d (4016d): every case is one web function of space-wishes.ts on the device `me` with its arguments (args, each JSON text), the moment (now), its answer (ret), the stores it changed (after), the unsigned events (unsigned), the ids it drew (ids), what it read of the device (device) and the strings it signed (signed). All start from `store`; the house store is `spaces`. Sending and waking fail quietly (no network).',
      store: storeText,
      spaces: ls.getItem('aregoland_spaces'),
      people: Object.fromEntries(Object.entries({ F, M, A, B, L, X }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, writable: true, value: envUuid });
    console.error = quiet;
    console.warn = quietWarn;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null; after?: Record<string, string>; unsigned?: number }>;
  const any = (what: string, ok: (c: (typeof cases)[number]) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-wish-writes: no case where ${what}`);
  };
  any('a record was written and signed', (c) => (c.ret ?? '').includes('"ok":true') && (c.ret ?? '').includes('writeProof'));
  any('a write was refused', (c) => (c.ret ?? '').includes('"ok":false'));
  any('a record stayed home unsigned', (c) => (c.unsigned ?? 0) > 0);
  any('a decision locked', (c) => c.fn === 'decideWishReport' && Object.keys(c.after ?? {}).includes('aregoland_space_wish_locks'));
  if (cases.length < 80) problems.push(`house-wish-writes: only ${cases.length} cases`);
  return problems;
}
