/**
 * The house's Wünsche, slice b (N2, 4016b; card 6 part 9b): the records,
 * written by the web app's own functions in `space-wishes.ts` — one house's
 * records of a kind from this device's twelve stores, the one way a record
 * goes in (newest stamp wins, write-once kinds stay, another house's id is
 * never overwritten, the bound per house and kind), the form of every kind,
 * the ids, a ballot's vote on one item, a person's running lock, an item's
 * author, the node the current founder lets moderate, the member a device
 * writes for, who moderates, who may write a record and who may hold a
 * private one.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`), the moment it ran (`now`) and its answer
 * (`ret`, JSON text, or `throws <name>`). All cases read the same stores
 * (`store`: each key's text, absent = no entry), except a case that names
 * its own (`store` on the case); a writing case adds the stores after it
 * (`after`).
 *
 * Since 4016b these functions are adapters over the core
 * (`core/src/cards/house/wishes.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_wish_records.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

const KEYS: Record<string, string> = {
  wish: 'aregoland_space_wishes', point: 'aregoland_space_wish_points', comment: 'aregoland_space_wish_comments',
  ballot: 'aregoland_space_wish_ballots', verdict: 'aregoland_space_wish_verdicts', hide: 'aregoland_space_wish_hides',
  rules: 'aregoland_space_wish_rules', report: 'aregoland_space_wish_reports', decision: 'aregoland_space_wish_decisions',
  lock: 'aregoland_space_wish_locks', lockNote: 'aregoland_space_wish_lock_notes', node: 'aregoland_space_wish_nodes',
};

export async function build() {
  const env = installEnv('house-wish-records-4016b');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  const clock = FIXED_NOW;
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
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const w = await import('../../../src/app/lib/space-wishes');
    const ls = globalThis.localStorage;

    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const S = 'space-4016-records';
    const S2 = 'space-4016-nebenan';
    const F = 'f0000000000000000000aaaa'; // founder
    const F2 = 'f2000000000000000000aaaa'; // the founder's second device (proven sibling)
    const MOD = 'm0000000000000000000bbbb'; // custom role „Moderation“ with moderateWishes
    const DEL = 'd0000000000000000000cccc'; // the same role, but from a delegate-signed grant
    const ADM = 'a0000000000000000000dddd'; // admin, no moderateWishes
    const MEM = 'e0000000000000000000eeee'; // plain member
    const FAKE = 'c0000000000000000000ffff'; // custom role „Fake“: moderateWishes is "yes", not true
    const X = 'x0000000000000000000abcd'; // a stranger
    const NODE = 'node-AbCdEfGh_123';
    const NODE2 = 'node-ZyXwVuTs-987';
    const NODE_OLD = 'node-OldFounder0001';
    const KEY = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' };
    const space = {
      id: S, name: 'Verein', founderId: F,
      members: [
        { deviceId: F, role: 'founder', memberDevices: { devices: [{ deviceId: F2 }] } },
        { deviceId: MOD, roles: ['Moderation'] },
        { deviceId: DEL, roles: ['Moderation'], roleGrant: { issuer_id: MOD } },
        { deviceId: ADM, role: 'admin' },
        { deviceId: MEM, role: 'member' },
        { deviceId: FAKE, roles: ['Fake'] },
      ],
      customRoles: [
        { name: 'Moderation', permissions: { moderateWishes: true } },
        { name: 'admin', permissions: { moderateWishes: true } },
        { name: 'Fake', permissions: { moderateWishes: 'yes' } },
      ],
    };
    const noFounder = { ...space, founderId: undefined };
    const proof = { v: 1, signer_id: 'x' };
    const at = (d: number) => iso(NOW + d * DAY);

    // ── the stores every case reads ─────────────────────────────────────────
    const base = { spaceId: S, updatedAt: at(-1) };
    const stores: Record<string, unknown[]> = {
      wish: [{ ...base, id: 'w1', text: 'Mehr Bänke', category: 'Idee', authorId: MEM, createdAt: at(-2) }, { ...base, id: 'w2', text: 'Neue Tore', category: 'Idee', authorId: MOD, createdAt: at(-2) }, { ...base, spaceId: S2, id: 'w9', text: 'Nebenan', category: 'Idee', authorId: X, createdAt: at(-2) }],
      point: [{ ...base, id: 'p1', wishId: 'w1', text: 'Am Bach', authorId: ADM, createdAt: at(-1) }],
      comment: [{ ...base, id: 'c1', wishId: 'w1', text: 'Ihr Spinner', authorId: MEM, createdAt: at(-1) }],
      ballot: [{ ...base, id: `ballot:${MEM}`, voterId: MEM, votes: { w1: 'ja', w2: 'nein' }, egal: ['p1'] }],
      verdict: [], hide: [], rules: [],
      report: [{ ...base, id: 'r1', targetId: 'c1', targetKind: 'comment', offence: 'insult', reporterId: ADM, createdAt: at(-1) }],
      decision: [],
      lock: [
        { ...base, id: `lock:${MEM}`, personId: MEM, setAt: at(-1), until: at(3), lifted: false, byId: F },
        { ...base, id: `lock:${ADM}`, personId: ADM, setAt: at(-5), until: at(-1), lifted: false, byId: F },
        { ...base, id: `lock:${MOD}`, personId: MOD, setAt: at(-1), until: at(3), lifted: true, byId: F },
        { ...base, spaceId: S2, id: `lock:${X}`, personId: X, setAt: at(-1), until: at(3), lifted: false, byId: F },
        { ...base, id: 'lock:bad', personId: 'bad', setAt: at(-1), until: 'bald', lifted: false, byId: F },
      ],
      lockNote: [],
      node: [
        { ...base, id: `node:${NODE}`, nodeId: NODE, nodeKeyJwk: KEY, label: 'Vereinsknoten', moderates: true, byId: F, writeProof: proof },
        { ...base, id: `node:${NODE2}`, nodeId: NODE2, nodeKeyJwk: KEY, label: 'Aus', moderates: false, byId: F, writeProof: proof },
        { ...base, id: `node:${NODE_OLD}`, nodeId: NODE_OLD, nodeKeyJwk: KEY, label: 'Alter Gründer', moderates: true, byId: X, writeProof: proof },
        { ...base, id: 'node:node-NoProof00001', nodeId: 'node-NoProof00001', nodeKeyJwk: KEY, label: 'Ohne Nachweis', moderates: true, byId: F },
        { ...base, id: `node:${NODE}`, nodeId: NODE, nodeKeyJwk: KEY, label: 'Doppelt', moderates: false, byId: F, writeProof: proof },
      ],
    };
    const storeText: Record<string, string> = Object.fromEntries(Object.entries(stores).map(([k, v]) => [KEYS[k], JSON.stringify(v)]));
    const reset = (extra: Record<string, string | null> = {}) => {
      for (const k of Object.values(KEYS)) ls.removeItem(k);
      for (const [k, v] of Object.entries({ ...storeText, ...extra })) if (v !== null) ls.setItem(k, v);
    };
    const snapshot = () => Object.fromEntries(Object.values(KEYS).map((k) => [k, ls.getItem(k)]).filter(([, v]) => v !== null));

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const answer = (run: () => unknown): string | null => {
      try {
        return J(run());
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };
    /** One web function on the common stores (or `own` ones, then `after` too). */
    const add = (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, own?: Record<string, string | null>) => {
      reset(own);
      const ret = answer(run);
      const c: Record<string, unknown> = { name, fn, args: argText(args), now: clock, ret };
      if (own || fn === 'storeWishRecord') {
        c.store = Object.fromEntries(Object.entries({ ...storeText, ...own }).filter(([, v]) => v !== null));
        c.after = snapshot();
      }
      cases.push(c);
    };

    // ── the reader ──────────────────────────────────────────────────────────
    for (const kind of [...w.WISH_KINDS, 'toString', 'nope', 5, undefined] as unknown[]) {
      add(`read: ${String(kind)}`, 'readWishRecords', { kind, spaceId: S }, () => w.readWishRecords(kind as never, S));
    }
    add('read: the neighbour house', 'readWishRecords', { kind: 'wish', spaceId: S2 }, () => w.readWishRecords('wish', S2));
    add('read: no house', 'readWishRecords', { kind: 'wish' }, () => w.readWishRecords('wish', undefined as never));
    for (const [label, text] of [['no list', '{"a":1}'], ['unreadable', '[{'], ['nulls inside', `[null,5,${JSON.stringify(stores.wish[0])}]`], ['empty', '']] as Array<[string, string]>) {
      add(`read: a store that is ${label}`, 'readWishRecords', { kind: 'wish', spaceId: S }, () => w.readWishRecords('wish', S), { [KEYS.wish]: text });
    }

    // ── the one way in ──────────────────────────────────────────────────────
    const wish = (extra: Record<string, unknown> = {}) => ({ id: 'w3', spaceId: S, updatedAt: at(0), text: 'Ein Grill', category: 'Idee', authorId: MEM, createdAt: at(0), ...extra });
    const lockRec = (extra: Record<string, unknown> = {}) => ({ ...stores.lock[0] as Record<string, unknown>, ...extra });
    for (const [label, kind, rec, own] of [
      ['a new wish', 'wish', wish(), undefined], ['a wish that is already here (write-once)', 'wish', { ...stores.wish[0] as object, text: 'Anders', updatedAt: at(1) }, undefined],
      ['an id of the neighbour house', 'wish', { ...wish({ id: 'w9' }) }, undefined], ['a newer lock', 'lock', lockRec({ updatedAt: at(0), until: at(9) }), undefined],
      ['an older lock', 'lock', lockRec({ updatedAt: at(-2) }), undefined], ['the same lock, same stamp', 'lock', lockRec(), undefined],
      ['a lock with an unreadable stamp over a readable one', 'lock', lockRec({ updatedAt: 'gestern' }), undefined],
      ['a readable stamp over an unreadable one', 'lock', lockRec({ id: 'lock:bad', personId: 'bad', updatedAt: at(0) }), { [KEYS.lock]: JSON.stringify([{ ...stores.lock[4] as object, updatedAt: 'nie' }]) }],
      ['the first rules of a house', 'rules', { id: `rules:${S}`, spaceId: S, updatedAt: at(0), byId: F, ...w.readWishRules(S) }, undefined],
      ['a second rules record in a house (bound 1)', 'rules', { id: 'rules:other', spaceId: S, updatedAt: at(0), byId: F }, { [KEYS.rules]: JSON.stringify([{ id: `rules:${S}`, spaceId: S, updatedAt: at(-1) }]) }],
      ['a node at the bound of 50', 'node', { id: 'node:new', spaceId: S, updatedAt: at(0), nodeId: 'node-New000000001' }, { [KEYS.node]: JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ id: `node:${i}`, spaceId: S, updatedAt: at(-1) }))) }],
      ['a node at the bound, another house', 'node', { id: 'node:new', spaceId: S2, updatedAt: at(0) }, { [KEYS.node]: JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ id: `node:${i}`, spaceId: S, updatedAt: at(-1) }))) }],
      ['into a store that is no list', 'wish', wish(), { [KEYS.wish]: '{"x":1}' }], ['into an empty store', 'comment', { id: 'c9', spaceId: S, updatedAt: at(0) }, { [KEYS.comment]: null }],
      ['a record with a null beside it', 'wish', wish(), { [KEYS.wish]: '[null]' }],
    ] as Array<[string, string, unknown, Record<string, string | null> | undefined]>) {
      add(`store: ${label}`, 'storeWishRecord', { kind, record: rec }, () => w.storeWishRecord(kind as never, rec as never), own);
    }

    // ── the form ────────────────────────────────────────────────────────────
    const B = { spaceId: S, updatedAt: at(0) };
    const ok: Record<string, Record<string, unknown>> = {
      wish: { ...B, id: 'w5', text: 'Text', category: 'Idee', authorId: MEM, createdAt: at(0) },
      point: { ...B, id: 'p5', wishId: 'w1', text: 'Punkt', authorId: MEM, createdAt: at(0) },
      comment: { ...B, id: 'c5', wishId: 'w1', text: 'Kommentar', authorId: MEM, createdAt: at(0) },
      ballot: { ...B, id: `ballot:${MEM}`, voterId: MEM, votes: { w1: 'ja', w2: 'nein' }, egal: ['p1'] },
      verdict: { ...B, id: 'verdict:w1', itemId: 'w1', itemKind: 'wish', status: 'geplant', reason: 'Ab Mai', byId: MOD },
      hide: { ...B, id: 'hide:c1', targetId: 'c1', targetKind: 'comment', hidden: true, reason: 'Beleidigung', byId: MOD },
      rules: { ...B, id: `rules:${S}`, byId: F, ...JSON.parse(JSON.stringify(w.readWishRules(S))) },
      report: { ...B, id: 'r5', targetId: 'c1', targetKind: 'comment', offence: 'insult', reporterId: ADM, createdAt: at(0) },
      decision: { ...B, id: 'decision:c1', targetId: 'c1', targetKind: 'comment', personId: MEM, offence: 'insult', outcome: 'violation', points: 2, decidedAt: at(0), expiresAt: at(90), revoked: false, byId: MOD },
      lock: { ...B, id: `lock:${MEM}`, personId: MEM, setAt: at(0), until: at(7), lifted: false, byId: MOD },
      lockNote: { ...B, id: `locknote:${MEM}`, personId: MEM, lockSetAt: at(0), reason: 'Beleidigung', byId: MOD },
      node: { ...B, id: `node:${NODE}`, nodeId: NODE, nodeKeyJwk: KEY, label: 'Knoten', moderates: true, byId: F },
    };
    const form: Array<[string, unknown, unknown]> = [];
    for (const [k, r] of Object.entries(ok)) form.push([`a good ${k}`, k, r]);
    const bad = (k: string, patch: Record<string, unknown>) => ({ ...ok[k], ...patch });
    const long = (n: number) => 'x'.repeat(n);
    form.push(
      ['an id of 128', 'wish', bad('wish', { id: long(128) })], ['an id of 129', 'wish', bad('wish', { id: long(129) })], ['a blank id', 'wish', bad('wish', { id: '  ' })],
      ['no house', 'wish', bad('wish', { spaceId: undefined })], ['an unreadable stamp', 'wish', bad('wish', { updatedAt: 'gestern' })], ['a stamp as number', 'wish', bad('wish', { updatedAt: NOW })],
      ['a text of 2000', 'wish', bad('wish', { text: long(2000) })], ['a text of 2001', 'wish', bad('wish', { text: long(2001) })], ['a blank text', 'wish', bad('wish', { text: ' \n\t' })],
      ['an emoji text of 2000 units', 'wish', bad('wish', { text: '😀'.repeat(1000) })], ['a category of 41', 'wish', bad('wish', { category: long(41) })], ['no creation stamp', 'wish', bad('wish', { createdAt: undefined })],
      ['a point of 501', 'point', bad('point', { text: long(501) })], ['a point without its wish', 'point', bad('point', { wishId: '' })], ['a comment of 2001', 'comment', bad('comment', { text: long(2001) })],
      ['a ballot under another id', 'ballot', bad('ballot', { id: 'ballot:other' })], ['a ballot with an unknown vote', 'ballot', bad('ballot', { votes: { w1: 'vielleicht' } })],
      ['an egal inside votes (dev apps 2702dl)', 'ballot', bad('ballot', { votes: { w1: 'egal' }, egal: undefined })], ['votes as list', 'ballot', bad('ballot', { votes: ['ja'] })], ['no votes', 'ballot', bad('ballot', { votes: null })],
      ['an empty item id', 'ballot', bad('ballot', { votes: { '': 'ja' } })], ['an item id of 129', 'ballot', bad('ballot', { votes: { [long(129)]: 'ja' } })],
      ['egal also in votes', 'ballot', bad('ballot', { egal: ['w1'] })], ['egal twice', 'ballot', bad('ballot', { egal: ['p1', 'p1'] })], ['egal not a list', 'ballot', bad('ballot', { egal: 'p1' })],
      ['egal null', 'ballot', bad('ballot', { egal: null })], ['egal with a number', 'ballot', bad('ballot', { egal: [5] })], ['egal empty', 'ballot', bad('ballot', { egal: [] })],
      ['10,000 entries', 'ballot', bad('ballot', { votes: Object.fromEntries(Array.from({ length: 9_999 }, (_, i) => [`i${i}`, 'ja'])), egal: ['p1'] })],
      ['10,001 entries', 'ballot', bad('ballot', { votes: Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`i${i}`, 'ja'])), egal: ['p1'] })],
      ['10,001 votes without egal', 'ballot', bad('ballot', { votes: Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`i${i}`, 'nein'])), egal: undefined })],
      ['numeric item ids', 'ballot', bad('ballot', { votes: { 10: 'ja', 2: 'nein' } })],
      ['a verdict under another id', 'verdict', bad('verdict', { id: 'verdict:w2' })], ['a verdict on a comment', 'verdict', bad('verdict', { itemKind: 'comment' })], ['an unknown status', 'verdict', bad('verdict', { status: 'fertig' })],
      ['a verdict without reason', 'verdict', bad('verdict', { reason: ' ' })], ['a reason of 1001', 'verdict', bad('verdict', { reason: long(1001) })],
      ['a hide without its switch', 'hide', bad('hide', { hidden: 'ja' })], ['a hide of an unknown kind', 'hide', bad('hide', { targetKind: 'ballot' })],
      ['rules under another id', 'rules', bad('rules', { id: 'rules:x' })], ['rules with a falling ladder', 'rules', bad('rules', { ladder: [{ from: 2, days: 7 }, { from: 4, days: 1 }] })], ['rules without author', 'rules', bad('rules', { byId: '' })],
      ['a report of an unknown offence', 'report', bad('report', { offence: 'threat' })], ['a report of a ballot', 'report', bad('report', { targetKind: 'ballot' })],
      ['a violation of 0 points', 'decision', bad('decision', { points: 0 })], ['a violation of 21 points', 'decision', bad('decision', { points: 21 })], ['a violation of 1.5 points', 'decision', bad('decision', { points: 1.5 })],
      ['a violation that expires at once', 'decision', bad('decision', { expiresAt: at(0) })], ['a violation without expiry', 'decision', bad('decision', { expiresAt: null })],
      ['hide-only without points', 'decision', bad('decision', { outcome: 'hide-only', points: 0, expiresAt: null })], ['hide-only with a point', 'decision', bad('decision', { outcome: 'hide-only', points: 1, expiresAt: null })],
      ['no violation with an expiry', 'decision', bad('decision', { outcome: 'no-violation', points: 0, expiresAt: at(9) })], ['an unknown outcome', 'decision', bad('decision', { outcome: 'maybe', points: 0, expiresAt: null })],
      ['points as text', 'decision', bad('decision', { points: '2' })], ['revoked as text', 'decision', bad('decision', { revoked: 'nein' })], ['a decision under another id', 'decision', bad('decision', { id: 'decision:c2' })],
      ['a lock that ends before it began', 'lock', bad('lock', { until: at(-1) })], ['a lock that ends as it begins', 'lock', bad('lock', { until: at(0) })], ['a lock with an unreadable end', 'lock', bad('lock', { until: 'bald' })],
      ['a lock without its switch', 'lock', bad('lock', { lifted: undefined })], ['a lock note under another id', 'lockNote', bad('lockNote', { id: `lock:${MEM}` })],
      ['a node with a private key', 'node', bad('node', { nodeKeyJwk: { ...KEY, d: 'secret' } })],
      ['a node on another curve', 'node', bad('node', { nodeKeyJwk: { ...KEY, crv: 'P-384' } })], ['a node with a long x', 'node', bad('node', { nodeKeyJwk: { ...KEY, x: long(65) } })],
      ['a node with a device id', 'node', bad('node', { nodeId: MEM, id: `node:${MEM}` })], ['a node label of 121', 'node', bad('node', { label: long(121) })], ['a node without switch', 'node', bad('node', { moderates: 1 })],
      ['an unknown kind', 'nope', ok.wish], ['an unknown kind, bad base', 'nope', bad('wish', { id: '' })], ['null', 'wish', null], ['a list', 'wish', [ok.wish]], ['a text', 'wish', 'w'],
    );
    for (const [label, kind, rec] of form) add(`form: ${label}`, 'wishRecordIsWellFormed', { kind, rec }, () => w.wishRecordIsWellFormed(kind as never, rec));

    // ── ids, votes ──────────────────────────────────────────────────────────
    for (const v of ['node-AbCdEfGh', 'node-AbCdEfG', `node-${long(64)}`, `node-${long(65)}`, 'node-ab.cdefgh', 'Node-AbCdEfGh', MEM, 5, null, undefined, 'node-äöüäöüäö']) {
      add(`node id: ${JSON.stringify(v)}`, 'isNodeId', { v }, () => w.isNodeId(v));
    }
    for (const [fn, f] of [['ballotId', w.ballotId], ['verdictId', w.verdictId], ['hideId', w.hideId], ['rulesId', w.rulesId], ['decisionId', w.decisionId], ['lockId', w.lockId], ['lockNoteId', w.lockNoteId], ['nodeGrantId', w.nodeGrantId]] as Array<[string, (x: string) => string]>) {
      const arg = { ballotId: 'voterId', verdictId: 'itemId', hideId: 'targetId', rulesId: 'spaceId', decisionId: 'targetId', lockId: 'personId', lockNoteId: 'personId', nodeGrantId: 'nodeId' }[fn]!;
      for (const v of ['abc', '', null, 5, { a: 1 }]) add(`${fn}: ${JSON.stringify(v)}`, fn, { [arg]: v }, () => f(v as never));
    }
    const ballot = stores.ballot[0] as Record<string, unknown>;
    for (const [label, b, item] of [
      ['ja', ballot, 'w1'], ['nein', ballot, 'w2'], ['egal from the list', ballot, 'p1'], ['none', ballot, 'w9'], ['egal inside votes', { ...ballot, votes: { w1: 'egal' } }, 'w1'],
      ['an empty vote', { ...ballot, votes: { w1: '' }, egal: ['w1'] }, 'w1'], ['no egal', { ...ballot, egal: undefined }, 'p1'], ['an inherited name', ballot, 'toString'],
      ['a numeric item', { ...ballot, votes: { 5: 'ja' } }, 5], ['null ballot', null, 'w1'], ['no votes', { voterId: MEM }, 'w1'], ['egal as text', { ...ballot, votes: {}, egal: 'p1' }, 'p'],
    ] as Array<[string, unknown, unknown]>) {
      add(`vote: ${label}`, 'ballotVote', { b, itemId: item }, () => w.ballotVote(b as never, item as never));
    }

    // ── locks, authors ──────────────────────────────────────────────────────
    for (const [label, person, now] of [
      ['a running lock', MEM, undefined], ['an ended lock', ADM, undefined], ['a lifted lock', MOD, undefined], ['no lock', F, undefined], ['the neighbour house\'s', X, undefined],
      ['an unreadable end', 'bad', undefined], ['at its end', MEM, NOW + 3 * DAY], ['just before', MEM, NOW + 3 * DAY - 1], ['a moment as text', MEM, String(NOW)], ['a moment null', MEM, null],
    ] as Array<[string, unknown, unknown]>) {
      add(`lock: ${label}`, 'activeWishLock', { spaceId: S, personId: person, now }, () => w.activeWishLock(S, person as never, now as never));
    }
    for (const [label, target, kind] of [['a wish', 'w1', 'wish'], ['a point', 'p1', 'point'], ['a comment', 'c1', 'comment'], ['the neighbour\'s wish', 'w9', 'wish'], ['none', 'w7', 'wish'], ['the wrong kind', 'w1', 'point'], ['an unknown kind', 'w1', 'ballots']] as Array<[string, string, string]>) {
      add(`author: ${label}`, 'wishTargetAuthor', { spaceId: S, targetId: target, targetKind: kind }, () => w.wishTargetAuthor(S, target, kind as never));
    }

    // ── who may ─────────────────────────────────────────────────────────────
    for (const [label, sp, node] of [
      ['the founder\'s node', space, NODE], ['switched off', space, NODE2], ['an earlier founder\'s', space, NODE_OLD], ['without proof', space, 'node-NoProof00001'], ['unknown', space, 'node-Unknown00001'],
      ['a device id', space, MEM], ['no founder', noFounder, NODE], ['the neighbour house', { ...space, id: S2 }, NODE],
    ] as Array<[string, unknown, unknown]>) {
      add(`node: ${label}`, 'activeWishNode', { space: sp, nodeId: node }, () => w.activeWishNode(sp as never, node as never));
    }
    add('nodes: this house', 'activeWishNodes', { space }, () => w.activeWishNodes(space as never));
    add('nodes: no founder', 'activeWishNodes', { space: noFounder }, () => w.activeWishNodes(noFounder as never));
    add('nodes: a junk node id', 'activeWishNodes', { space }, () => w.activeWishNodes(space as never), { [KEYS.node]: JSON.stringify([{ id: 'n', spaceId: S, nodeId: 5 }, stores.node[0]]) });
    const devices = [F, F2, MOD, DEL, ADM, MEM, FAKE, X, NODE, NODE2, '', null, undefined];
    for (const d of devices) {
      add(`member id: ${String(d)}`, 'wishMemberIdOf', { space, deviceId: d }, () => w.wishMemberIdOf(space as never, d as never));
      add(`moderates: ${String(d)}`, 'mayModerateWishes', { space, deviceId: d }, () => w.mayModerateWishes(space as never, d as never));
    }
    add('member id: the founder, no members', 'wishMemberIdOf', { space: { ...space, members: undefined }, deviceId: F }, () => w.wishMemberIdOf({ ...space, members: undefined } as never, F));
    add('moderates: no custom roles', 'mayModerateWishes', { space: { ...space, customRoles: undefined }, deviceId: MOD }, () => w.mayModerateWishes({ ...space, customRoles: undefined } as never, MOD));
    add('moderates: a role without permissions', 'mayModerateWishes', { space: { ...space, customRoles: [{ name: 'Moderation' }] }, deviceId: MOD }, () => w.mayModerateWishes({ ...space, customRoles: [{ name: 'Moderation' }] } as never, MOD));
    add('moderates: no founder, the founder\'s device', 'mayModerateWishes', { space: noFounder, deviceId: F }, () => w.mayModerateWishes(noFounder as never, F));

    const writes: Array<[string, string, unknown, string]> = [
      ['own wish', 'wish', ok.wish, MEM], ['someone else\'s wish', 'wish', ok.wish, ADM], ['own wish from the founder\'s second device', 'wish', { ...ok.wish, authorId: F }, F2],
      ['a stranger\'s wish', 'wish', { ...ok.wish, authorId: X }, X], ['a node posts', 'wish', { ...ok.wish, authorId: NODE }, NODE],
      ['own ballot', 'ballot', ok.ballot, MEM], ['another\'s ballot', 'ballot', ok.ballot, MOD],
      ['a verdict by the moderator', 'verdict', ok.verdict, MOD], ['a verdict by the delegate-made moderator', 'verdict', { ...ok.verdict, byId: DEL }, DEL], ['a verdict by the admin', 'verdict', { ...ok.verdict, byId: ADM }, ADM],
      ['a verdict in another\'s name', 'verdict', ok.verdict, F], ['a verdict by the founder', 'verdict', { ...ok.verdict, byId: F }, F], ['a verdict by the node', 'verdict', { ...ok.verdict, byId: NODE }, NODE],
      ['a verdict by a switched-off node', 'verdict', { ...ok.verdict, byId: NODE2 }, NODE2], ['a verdict by „Fake“', 'verdict', { ...ok.verdict, byId: FAKE }, FAKE],
      ['a hide by the moderator', 'hide', ok.hide, MOD], ['rules by the founder', 'rules', ok.rules, F], ['rules by the moderator', 'rules', { ...ok.rules, byId: MOD }, MOD],
      ['rules by the founder\'s second device', 'rules', ok.rules, F2], ['rules without founder', 'rules', ok.rules, F],
      ['a report in own name', 'report', ok.report, ADM], ['a report in another\'s name', 'report', ok.report, MEM],
      ['a decision about the real author', 'decision', ok.decision, MOD], ['a decision about someone else', 'decision', { ...ok.decision, personId: ADM }, MOD],
      ['a decision on an unknown item', 'decision', { ...ok.decision, targetId: 'c7', id: 'decision:c7' }, MOD], ['a decision by a member', 'decision', { ...ok.decision, byId: MEM }, MEM],
      ['a decision by the node', 'decision', { ...ok.decision, byId: NODE }, NODE], ['a lock by the moderator', 'lock', ok.lock, MOD], ['a lock note by the node', 'lockNote', { ...ok.lockNote, byId: NODE }, NODE],
      ['a node grant by the founder', 'node', ok.node, F], ['a node grant by the moderator', 'node', { ...ok.node, byId: MOD }, MOD], ['a node grants itself', 'node', { ...ok.node, byId: NODE }, NODE],
      ['an unknown kind', 'nope', ok.wish, MEM], ['an unknown kind by a node', 'nope', ok.wish, NODE], ['no signer', 'wish', ok.wish, ''], ['a null record', 'wish', null, MEM],
    ];
    for (const [label, kind, rec, signer] of writes) {
      const sp = label === 'rules without founder' ? noFounder : space;
      add(`write: ${label}`, 'mayWriteWishRecord', { space: sp, kind, record: rec, signerDeviceId: signer }, () => w.mayWriteWishRecord(sp as never, kind as never, rec as never, signer));
    }
    const holds: Array<[string, string, unknown, unknown]> = [
      ['a wish, anybody', 'wish', ok.wish, X], ['a report, the moderator', 'report', ok.report, MOD], ['a report, its reporter', 'report', ok.report, ADM], ['a report, the node', 'report', ok.report, NODE],
      ['a decision, its person', 'decision', ok.decision, MEM], ['a decision, someone else', 'decision', ok.decision, ADM], ['a lock note, its person', 'lockNote', ok.lockNote, MEM],
      ['a lock note, a stranger', 'lockNote', ok.lockNote, X], ['a decision about nobody, a stranger', 'decision', { ...ok.decision, personId: null }, X],
      ['a decision without person, a stranger', 'decision', { ...ok.decision, personId: undefined }, X], ['an unknown kind', 'nope', ok.wish, X], ['a null record of a public kind', 'wish', null, X],
    ];
    for (const [label, kind, rec, device] of holds) {
      add(`hold: ${label}`, 'mayHoldWishRecord', { space, kind, record: rec, deviceId: device }, () => w.mayHoldWishRecord(space as never, kind as never, rec as never, device as never));
    }

    reset({});
    for (const k of Object.values(KEYS)) ls.removeItem(k);
    return {
      note: 'Card 6 Wünsche, slice b (4016b): every case is one web function of space-wishes.ts with its arguments (args, each JSON text), the moment it ran (now) and its answer (ret, JSON text or "throws <name>"). The stores every case reads stand in `store`; a case with its own stores names them, and a writing case adds the stores after it (`after`).',
      store: storeText,
      cases,
    };
  } finally {
    g.Date = RealDate;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: (c: { fn: string; ret: string | null }) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-wish-records: no case where ${what}`);
  };
  any('a record went in', (c) => c.fn === 'storeWishRecord' && c.ret === 'true');
  any('a record was refused', (c) => c.fn === 'storeWishRecord' && c.ret === 'false');
  any('a form held', (c) => c.fn === 'wishRecordIsWellFormed' && c.ret === 'true');
  any('a form was refused', (c) => c.fn === 'wishRecordIsWellFormed' && c.ret === 'false');
  any('a moderator moderates', (c) => c.fn === 'mayModerateWishes' && c.ret === 'true');
  any('someone may write', (c) => c.fn === 'mayWriteWishRecord' && c.ret === 'true');
  any('someone may not write', (c) => c.fn === 'mayWriteWishRecord' && c.ret === 'false');
  if (cases.length < 250) problems.push(`house-wish-records: only ${cases.length} cases`);
  return problems;
}
