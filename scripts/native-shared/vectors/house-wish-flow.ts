/**
 * The house's Wünsche — the flow around the core's records (N2 follow-up
 * 5202e; card 6 6.135/6.136, 2702/4016/4356): written by the web app's own
 * `space-wishes.ts` and `space-wishes-rules.ts` for the rules that stayed in
 * the files after 4016a–e:
 *
 *   * what goes to which node: a record to the house's own nodes over the
 *     line (those that may hold it), then sealed to every granted node not
 *     reached that way — a new node grant to its own node too;
 *   * a request: to the nodes over the line with their snapshots, sealed to
 *     the granted nodes not reached, and the founder pushing the roster and
 *     snapshots to them;
 *   * the own records still unsigned, signed and sent again;
 *   * the roster a moderating node gets: which key a member's device is
 *     sealed to, which name a member carries;
 *   * which verdicts wake the members, what follows a report's decision and a
 *     moderating node switched on;
 *   * the rule defaults and limits the settings show.
 *
 * Every step records its answer, the house line's frames (node, op), the
 * sealed posts (node, op), the verdicts the wake was asked about and the
 * stores after. Since 5202e these rules run in the core
 * (`core/src/cards/house/wishes_flow.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_wish_flow.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = k === 'now' ? v : j(v);
  return out;
};
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const S = 'space-5202e';
const N1 = 'node-Garten5202e';
const N2 = 'node-Keller5202e';
const N3 = 'node-Dach5202e';
const WISH_KEYS = ['aregoland_space_wishes', 'aregoland_space_wish_points', 'aregoland_space_wish_comments', 'aregoland_space_wish_ballots',
  'aregoland_space_wish_verdicts', 'aregoland_space_wish_hides', 'aregoland_space_wish_rules', 'aregoland_space_wish_reports',
  'aregoland_space_wish_decisions', 'aregoland_space_wish_locks', 'aregoland_space_wish_lock_notes', 'aregoland_space_wish_nodes'];

const NODES: Scenario = {
  name: 'what goes to which node',
  steps: [
    step('as', { who: 'F' }), step('house'),
    step('post', { line: [], grants: [] }),
    step('post', { line: [], grants: [N1] }),
    step('post', { line: [N1], grants: [N1, N2] }),
    step('post', { line: [N1, N3], grants: [N1, N2], refuse: [N1] }),
    step('post', { line: [N3], grants: [N2], noSession: true }),
    step('grant', { line: [], grants: [N2], node: N1, moderates: true }),
    step('grant', { line: [N1], grants: [], node: N1, moderates: false }),
    step('grant', { line: [], grants: [N1], node: N1, moderates: false }),
  ],
};

const REQUEST: Scenario = {
  name: 'a request to the nodes',
  steps: [
    step('as', { who: 'F' }), step('house'),
    step('request', { line: [], grants: [N1, N2] }),
    step('request', { line: [N1], grants: [N1, N2] }),
    step('request', { line: [N1, N2], grants: [N1, N2], refuse: [N2] }),
    step('as', { who: 'A' }),
    step('request', { line: [], grants: [N1] }),
    step('request', { line: [N3], grants: [N1] }),
  ],
};

const UNSIGNED: Scenario = {
  name: 'the own records still unsigned',
  steps: [
    step('as', { who: 'A' }), step('house'),
    step('unsigned', { records: [] }),
    step('unsigned', { records: ['wishA', 'wishB-signed', 'ballotA', 'commentB'] }),
    step('unsigned', { records: ['wishA', 'pointA'], grants: [N1] }),
    step('house', { wishes: false }),
    step('unsigned', { records: ['wishA'] }),
    step('as', { who: 'X' }), step('house'),
    step('unsigned', { records: ['wishA'] }),
    step('as', { who: 'A', noAccount: true }), step('house'),
    step('unsigned', { records: ['wishA', 'pointA'] }),
  ],
};

const ROSTER: Scenario = {
  name: 'the roster a moderating node gets',
  steps: [
    step('as', { who: 'F' }), step('house'),
    step('roster', {}),
    step('roster', { learned: ['A'] }),
    step('roster', { names: { A: '  ', B: 'AC-12-34' } }),
    step('roster', { names: { A: 'Anna', B: '  Bert  ' }, contactNames: ['B'] }),
    step('roster', { sealCert: true }),
    step('as', { who: 'A' }),
    step('roster', {}),
  ],
};

const AFTER: Scenario = {
  name: 'verdicts, decisions and nodes switched on',
  steps: [
    step('as', { who: 'F' }), step('house'),
    step('verdicts', { items: ['w-1', 'w-2'] }),
    step('verdicts', { items: [] }),
    step('as', { who: 'F', noAccount: true }), step('house'),
    step('verdicts', { items: ['w-1'] }),
    step('as', { who: 'F' }), step('house'),
    ...(['violation', 'hide-only', 'no-violation'] as const).map((outcome) => step('decide', { outcome })),
    step('decide', { outcome: 'violation', points: 3 }),
    step('decide', { outcome: 'violation', points: 0 }),
    step('as', { who: 'A' }), step('house'),
    step('decide', { outcome: 'violation' }),
  ],
};

const RULES: Scenario = {
  name: 'the rule defaults and limits',
  steps: [step('ruleValues')],
};

export const SCENARIOS = [NODES, REQUEST, UNSIGNED, ROSTER, AFTER, RULES];

interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const w = await import('../../../src/app/lib/space-wishes');
  const rules = await import('../../../src/app/lib/space-wishes-rules');
  const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
  const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
  const session = await import('../../../src/app/auth/session-token');
  const ls = globalThis.localStorage;
  const g = globalThis as Record<string, unknown>;

  const person = async (): Promise<Person> => {
    const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
  };
  const people: Record<string, Person> = {};
  for (const k of ['F', 'M', 'A', 'B', 'X']) people[k] = await person();
  const nodeKeys: Record<string, JsonWebKey> = {};
  for (const n of [N1, N2, N3]) nodeKeys[n] = (await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk;
  const label = (s: string) => { for (const [k, p] of Object.entries(people)) if (s === p.deviceId) return `@${k}`; return s; };
  const T0 = '2026-10-01T10:00:00.000Z';

  // The house line to the nodes, the sealed posts, the wake's question: recorded.
  let line: string[] = [];
  let refuse = new Set<string>();
  const lineFrames: unknown[] = [];
  w.setHouseNodeLineForTest({
    nodes: () => line,
    send: async (_s, nodeId, message) => { lineFrames.push([nodeId, (message as { payload?: { op?: string } }).payload?.op ?? null]); return !refuse.has(nodeId); },
  });
  const sealedOps: unknown[] = [];
  const posts: unknown[] = [];
  const realFetch = g.fetch;
  g.fetch = async (url: unknown, init?: { body?: string }) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(init?.body ?? '{}'); } catch { /* none */ }
    if (path.includes('space-node-send')) posts.push(body.node_id ?? null);
    return { ok: true, status: 200, json: async () => ({}) } as Response;
  };
  const subtle = globalThis.crypto.subtle;
  const realEncrypt = subtle.encrypt;
  Object.defineProperty(subtle, 'encrypt', {
    configurable: true, writable: true,
    value: async (alg: unknown, key: CryptoKey, data: BufferSource) => {
      try {
        const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        const o = JSON.parse(new TextDecoder().decode(bytes)) as { kind?: string; op?: string; members?: unknown[]; records?: Record<string, unknown[]> };
        if (o?.kind === 'space-wishes') sealedOps.push(o.op === 'roster' ? ['roster', o.members] : o.op === 'snapshot' ? ['snapshot', Object.keys(o.records ?? {}).sort()] : [o.op ?? null]);
      } catch { /* not ours */ }
      return (realEncrypt as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, alg, key, data);
    },
  });
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
  const realQuery = proto.query;
  const woken: unknown[] = [];
  proto.query = function (card: unknown, q: string) {
    try {
      const o = JSON.parse(q) as { roles?: { q?: string; itemIds?: string } };
      if (o.roles?.q === 'verdictAudience') woken.push(JSON.parse(o.roles.itemIds ?? 'null'));
    } catch { /* not ours */ }
    return realQuery.call(this, card, q);
  };

  const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0)); };
  let me: Person | null = null;
  const actAs = async (who: string | null, withAccount = true) => {
    for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_device_seal_cert']) ls.removeItem(k);
    me = who ? people[who] : null;
    if (!me) return;
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: me.deviceId, publicKeyJwk: me.idPub, privateKeyJwk: me.idPriv, keyType: 'jwk', displayName: who, createdAt: '2026-01-01T00:00:00.000Z' }));
    if (!withAccount) return;
    ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: me.acctPub, privateKeyJwk: me.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
    await ensureAccountKeyCert({ allowTouch: false });
  };
  const memberRows = (names: Record<string, string> = {}) => [
    { deviceId: people.F.deviceId, role: 'founder', displayName: names.F ?? 'Fritz', signalBundle: { publicKeyJwk: people.F.idPub } },
    { deviceId: people.M.deviceId, roles: ['Moderation'], displayName: names.M ?? 'Mona', signalBundle: { publicKeyJwk: people.M.idPub } },
    { deviceId: people.A.deviceId, role: 'member', displayName: names.A ?? 'Anna', signalBundle: { publicKeyJwk: people.A.idPub } },
    { deviceId: people.B.deviceId, role: 'member', displayName: names.B ?? 'Bert' },
  ];
  let houseOpts: { wishes: boolean; names: Record<string, string> } = { wishes: true, names: {} };
  const writeHouse = () => ls.setItem('aregoland_spaces', JSON.stringify([{
    id: S, name: 'Garten', founderId: people.F.deviceId, features: { wishes: houseOpts.wishes }, members: memberRows(houseOpts.names),
    customRoles: [{ id: 'r1', name: 'Moderation', permissions: { moderateWishes: true } }],
  }]));
  const grantsOf = (ids: string[]) => ids.map((n, i) => ({ id: `node:${n}`, spaceId: S, updatedAt: T0, nodeId: n, nodeKeyJwk: nodeKeys[n], label: `Knoten ${i}`, moderates: true, byId: people.F.deviceId }));
  /** The founder's signed node grants (a grant counts only with its proof), made on the founder's device. */
  const setGrants = async (ids: string[]) => {
    const keep = ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert'].map((k) => [k, ls.getItem(k)] as const);
    const who = me;
    ls.removeItem('aregoland_space_wish_nodes');
    if (ids.length) {
      await actAs('F');
      for (const [i, n] of ids.entries()) await w.setWishNode(S, { nodeId: n, nodeKeyJwk: nodeKeys[n], label: `Knoten ${i}`, moderates: true });
    }
    for (const [k, v] of keep) { if (v === null) ls.removeItem(k); else ls.setItem(k, v); }
    me = who;
    await settle();
  };
  void grantsOf;
  const recordOf = (name: string) => {
    const A = people.A.deviceId; const B = people.B.deviceId;
    switch (name) {
      case 'wishA': return ['aregoland_space_wishes', { id: 'w-a', spaceId: S, updatedAt: T0, text: 'Eine Bank', category: 'Idee', authorId: A, createdAt: T0 }];
      case 'wishB-signed': return ['aregoland_space_wishes', { id: 'w-b', spaceId: S, updatedAt: T0, text: 'Tore', category: 'Idee', authorId: B, createdAt: T0, writeProof: { v: 1, stand: 'in' } }];
      case 'ballotA': return ['aregoland_space_wish_ballots', { id: `ballot:${A}`, spaceId: S, updatedAt: T0, voterId: A, votes: { 'w-b': 'ja' } }];
      case 'commentB': return ['aregoland_space_wish_comments', { id: 'c-b', spaceId: S, updatedAt: T0, wishId: 'w-a', text: 'Gut', authorId: B, createdAt: T0 }];
      case 'pointA': return ['aregoland_space_wish_points', { id: 'p-a', spaceId: S, updatedAt: T0, wishId: 'w-a', text: 'Am Bach', authorId: A, createdAt: T0 }];
      default: throw new Error(`house-wish-flow vectors: no record ${name}`);
    }
  };
  const wishStores = () => Object.fromEntries(WISH_KEYS.filter((k) => ls.getItem(k) !== null).map((k) => [k.replace('aregoland_space_wish', ''), (JSON.parse(ls.getItem(k)!) as Array<{ id: string; writeProof?: unknown; hidden?: boolean; until?: string }>).map((r) => [r.id, !!r.writeProof, r.hidden ?? null, r.until ?? null])]));

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    line = [];
    if (a.grants !== undefined && st.op !== 'unsigned') await setGrants(val(a.grants) as string[]);
    lineFrames.length = 0; sealedOps.length = 0; posts.length = 0; woken.length = 0;
    line = a.line !== undefined ? (val(a.line) as string[]) : [];
    refuse = new Set(a.refuse !== undefined ? (val(a.refuse) as string[]) : []);
    if (a.noSession !== undefined) session.clearSessionToken(); else session.setSessionToken('tok-5202e', 3_600_000);
    let ret: unknown = null;
    let stores = false;
    switch (st.op) {
      case 'as': await actAs(val(a.who) as string, a.noAccount === undefined); break;
      case 'house': houseOpts = { wishes: a.wishes === undefined ? true : (val(a.wishes) as boolean), names: {} }; writeHouse(); for (const k of WISH_KEYS) ls.removeItem(k); break;
      case 'post': {
        for (const k of WISH_KEYS.slice(0, 11)) ls.removeItem(k);
        ret = await w.postWish(S, { text: 'Ein Brunnen', category: 'Idee' });
        ret = (ret as { ok: boolean }).ok;
        break;
      }
      case 'grant': {
        ret = await w.setWishNode(S, { nodeId: val(a.node) as string, nodeKeyJwk: nodeKeys[val(a.node) as string], label: 'Neu', moderates: val(a.moderates) as boolean });
        ret = (ret as { ok: boolean }).ok;
        break;
      }
      case 'request': w.requestSpaceWishes(S); break;
      case 'unsigned': {
        for (const k of WISH_KEYS) ls.removeItem(k);
        if (a.grants !== undefined) { await setGrants(val(a.grants) as string[]); lineFrames.length = 0; sealedOps.length = 0; posts.length = 0; }
        const by: Record<string, unknown[]> = {};
        for (const name of val(a.records) as string[]) { const [k, r] = recordOf(name) as [string, unknown]; (by[k] ??= []).push(r); }
        for (const [k, list] of Object.entries(by)) ls.setItem(k, JSON.stringify(list));
        ret = await w.sendPendingOwnWishRecords(S);
        stores = true;
        break;
      }
      case 'roster': {
        houseOpts = { ...houseOpts, names: (val(a.names) as Record<string, string> | undefined) ?? {} };
        writeHouse();
        ls.removeItem('aregoland_learned_identity_keys');
        ls.removeItem('aregoland_contacts');
        for (const who of (val(a.learned) as string[] | undefined) ?? []) {
          ls.setItem('aregoland_learned_identity_keys', JSON.stringify({ [people[who].deviceId]: { jwk: people[who].idPub, learnedAt: T0 } }));
        }
        for (const who of (val(a.contactNames) as string[] | undefined) ?? []) {
          ls.setItem('aregoland_contacts', JSON.stringify([{ deviceId: people[who].deviceId, displayName: 'Bert Kontakt', publicKeyJwk: people[who].idPub, addedAt: T0 }]));
        }
        if (a.sealCert !== undefined) ls.setItem('aregoland_identity', JSON.stringify({ deviceId: me!.deviceId, publicKeyJwk: me!.idPub, keyType: 'jwk', displayName: 'x', createdAt: '2026-01-01T00:00:00.000Z' }));
        const r = w.wishNodeRoster(JSON.parse(ls.getItem('aregoland_spaces')!)[0]);
        ret = r.map((m) => [label(m.member_id), m.name, m.founder, m.moderator, m.devices.map((d) => [label(d.device_id), d.key_jwk ? (Object.entries(people).find(([, p]) => JSON.stringify(p.idPub) === JSON.stringify(d.key_jwk))?.[0] ?? 'derived') : null])]);
        if (a.sealCert !== undefined) await actAs('F');
        break;
      }
      case 'verdicts': {
        ls.setItem('aregoland_space_wishes', JSON.stringify([
          { id: 'w-1', spaceId: S, updatedAt: T0, text: 'Eins', category: 'Idee', authorId: people.A.deviceId, createdAt: T0 },
          { id: 'w-2', spaceId: S, updatedAt: T0, text: 'Zwei', category: 'Idee', authorId: people.B.deviceId, createdAt: T0 },
        ]));
        const items = (val(a.items) as string[]).map((itemId) => ({ itemId, itemKind: 'wish' as const }));
        const out = await w.setWishVerdicts(S, items, 'geplant', 'Ab Mai');
        ret = out.map((r) => (r.ok ? !!r.record.writeProof : r.reason));
        stores = true;
        break;
      }
      case 'decide': {
        const points = a.points !== undefined ? (val(a.points) as number) : null;
        for (const k of WISH_KEYS) ls.removeItem(k);
        ls.setItem('aregoland_space_wish_comments', JSON.stringify([{ id: 'c-1', spaceId: S, updatedAt: T0, wishId: 'w-1', text: 'Spinner', authorId: people.B.deviceId, createdAt: T0 }]));
        ls.setItem('aregoland_space_wish_reports', JSON.stringify([{ id: 'r-1', spaceId: S, updatedAt: T0, targetId: 'c-1', targetKind: 'comment', offence: 'insult', reporterId: people.A.deviceId, createdAt: T0 }]));
        if (points !== null) {
          ls.setItem('aregoland_space_wish_rules', JSON.stringify([{ id: `rules:${S}`, spaceId: S, updatedAt: T0, byId: people.F.deviceId, spamPoints: 1, insultPoints: points, windowDays: 90, ladder: [{ from: 2, days: 1 }, { from: 4, days: 7 }], banSuggestAt: null, categories: ['Idee'] }]));
        }
        const out = await w.decideWishReport(S, { targetId: 'c-1', targetKind: 'comment', offence: 'insult', outcome: val(a.outcome) as never, hideReason: 'Beleidigung' });
        ret = out.ok ? 'ok' : out.reason;
        stores = true;
        break;
      }
      case 'ruleValues': ret = { defaults: rules.WISH_RULE_DEFAULTS, limits: rules.WISH_RULE_LIMITS, spread: { ...rules.WISH_RULE_DEFAULTS, ladder: [] }, keys: Object.keys(rules.WISH_RULE_LIMITS) }; break;
      default: throw new Error(`house-wish-flow vectors: no op ${st.op}`);
    }
    await settle();
    const back = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'string' ? label(x) : x)));
    // Concurrent sealed posts finish in any order: their nodes are recorded sorted.
    return { ret: text(back({ ret, line: lineFrames, sealed: sealedOps, posts: [...posts].sort(), woken, ...(stores ? { stores: wishStores() } : {}) })) };
  };
  return {
    run,
    restore: () => {
      proto.query = realQuery;
      g.fetch = realFetch;
      Object.defineProperty(subtle, 'encrypt', { configurable: true, writable: true, value: realEncrypt });
      w.setHouseNodeLineForTest(null);
      session.clearSessionToken();
    },
  };
}

export async function build() {
  return withRig('house-wish-flow-5202e', [], async (rig) => {
    const env = globalThis as Record<string, unknown>;
    const realUuid = globalThis.crypto.randomUUID;
    let n = 0;
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, writable: true, value: () => `id-${n++}` });
    const realLocation = env.location;
    env.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
    const { run, restore } = await rigOps();
    try {
      const played = await play(rig, SCENARIOS, () => false, async (st) => run(st));
      return {
        note: "Card 6 Wünsche flow (5202e): the rules of space-wishes.ts and space-wishes-rules.ts beside the core's records — what goes to which node (the house line, then sealed to the granted nodes not reached), a request to the nodes, the own unsigned records signed and sent again, the roster a moderating node gets (seal keys, names), which verdicts wake the members, what follows a decision and a node switched on, the rule defaults and limits. Each step: its answer, the line's frames [node, op], the sealed messages' ops, the sealed posts' nodes, the verdicts the wake was asked about, the stores after ([id, signed, hidden, until]). Device ids as @<letter>.",
        sources: ['src/app/lib/space-wishes.ts', 'src/app/lib/space-wishes-rules.ts'],
        scenarios: played,
      };
    } finally {
      restore();
      env.location = realLocation;
      Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, writable: true, value: realUuid });
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-wish-flow', [
    ['nothing was sealed to a node', (s) => s.op === 'post' && typeof s.ret === 'string' && s.ret.includes('"posts":["node-')],
    ['nothing was signed again', (s) => s.op === 'unsigned' && typeof s.ret === 'string' && /^\{"ret":[1-9]/.test(s.ret)],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
