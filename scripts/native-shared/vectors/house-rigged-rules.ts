/**
 * The house's rigged rules (N2 follow-up 5202az; card 6 6.59/6.102/6.130/
 * 6.99): written by the web app's own `space-acl.ts`, `space-site-node.ts`,
 * `space-bundle-exchange.ts` and `space-farewell.ts` over a real founder
 * (keys, account key, signed node grants), real node keys and real v2
 * bundles, with the server stood in at `fetch`:
 *
 *   * whether the house's node keeps the founder's lists (a granted node that
 *     the server's list says is online; without a granted node the list is
 *     not even fetched);
 *   * which nodes get the house page's packets (house-wide: active and
 *     without rooms of their own; a key that does not read is skipped);
 *   * whether a verified bundle is news (none known, the known one not v2,
 *     its signed form or its account signature differs);
 *   * the role a farewell bumps the house's version as (the own row's role,
 *     `guest` when it has none).
 *
 * The own member-device proof's cluster rule is held by
 * `house-member-devices.json` (its writer drives `buildOwnMemberDevices`).
 * Since 5202az these rules run in the core (`core/src/cards/house/
 * rigged_rules.rs`), so writing this file runs the core — the committed file
 * is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_rigged_rules.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const S = 'space-5202az';
const N1 = 'node-AAAAAAAAAAAAAAAAAAAAAA';
const N2 = 'node-BBBBBBBBBBBBBBBBBBBBBB';
const node = (id: string, o: Record<string, unknown> = {}) => ({ id, space_id: S, status: 'active', kind: 'main', scoped_rooms: [], is_online: true, ...o });

const LISTS: Scenario = {
  name: 'the node keeps the founder lists',
  steps: [
    step('lists', { grants: 'granted', nodes: [node(N1)] }),
    step('lists', { grants: 'granted', nodes: [node(N1, { is_online: false })] }),
    step('lists', { grants: 'granted', nodes: [node(N1, { is_online: 'true' })] }),
    step('lists', { grants: 'granted', nodes: [node(N2)] }),
    step('lists', { grants: 'granted', nodes: [node(N2, { is_online: false }), node(N1)] }),
    step('lists', { grants: 'granted', nodes: [] }),
    step('lists', { grants: 'granted', nodes: 'fails' }),
    step('lists', { grants: 'none', nodes: [node(N1)] }),
    step('lists', { grants: 'withdrawn', nodes: [node(N1)] }),
  ],
};
const PAGE: Scenario = {
  name: 'which nodes get the page',
  steps: [
    step('page', { nodes: [node(N1), node(N2)] }),
    step('page', { nodes: [node(N1, { status: 'pending' }), node(N2)] }),
    step('page', { nodes: [node(N1, { scoped_rooms: ['r1'] }), node(N2)] }),
    step('page', { nodes: [node(N1, { public_key: 'not json' }), node(N2)] }),
    step('page', { nodes: [node(N1, { is_online: false })] }),
    step('page', { nodes: [] }),
  ],
};
const BUNDLES: Scenario = {
  name: 'whether a learned bundle is news',
  steps: [
    step('bundle', { offer: 'first' }), step('bundle', { offer: 'same' }), step('bundle', { offer: 'resigned' }),
    step('bundle', { offer: 'rotated' }), step('bundle', { offer: 'same' }), step('bundle', { offer: 'nobody' }),
  ],
};
const FAREWELL: Scenario = {
  name: 'the role a farewell bumps the version as',
  steps: ['founder', 'admin', 'member', null, '', 'absent', 'device'].map((role) => step('farewell', { role })),
};

export const SCENARIOS = [LISTS, PAGE, BUNDLES, FAREWELL];

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
  const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
  const { createNodeGrant } = await import('../../../src/app/lib/node-grant');
  const { setSessionToken } = await import('../../../src/app/auth/session-token');
  const acl = await import('../../../src/app/lib/space-acl');
  const nsk = await import('../../../src/app/lib/node-sender-keys');
  const siteNode = await import('../../../src/app/lib/space-site-node');
  const bx = await import('../../../src/app/lib/space-bundle-exchange');
  const farewell = await import('../../../src/app/lib/space-farewell');
  const { canonicalBundleString } = await import('../../../src/app/lib/signal/key-manager');
  const peerStore = await import('../../../src/app/lib/signal/peer-bundle-store');
  const ls = globalThis.localStorage;
  const T0 = '2026-10-01T09:00:00.000Z';

  const ecdsa = async () => exportKeyPairAsJWK(await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']));
  const F = await ecdsa();
  const FID = await deriveDeviceIdFromJwk(F.publicKeyJwk);
  const ACC = await ecdsa();
  const nodeKeys: Record<string, JsonWebKey> = {};
  for (const n of [N1, N2]) {
    const k = (await ecdsa()).publicKeyJwk as JsonWebKey;
    nodeKeys[n] = { kty: 'EC', crv: 'P-256', x: k.x, y: k.y };
  }
  const identity = { deviceId: FID, displayName: 'Fritz', publicKeyJwk: F.publicKeyJwk, privateKeyJwk: F.privateKeyJwk, createdAt: T0, keyType: 'jwk' };
  const seedFounder = async () => {
    ls.setItem('aregoland_identity', JSON.stringify(identity));
    ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: ACC.publicKeyJwk, privateKeyJwk: ACC.privateKeyJwk, createdAt: T0 }));
    await ensureAccountKeyCert({ allowTouch: false });
    setSessionToken('token-5202az');
  };
  await seedFounder();
  const grant = await createNodeGrant({ spaceId: S, founderId: FID, nodeId: N1, nodeKeyJwk: nodeKeys[N1], active: true });
  const withdrawn = await createNodeGrant({ spaceId: S, founderId: FID, nodeId: N1, nodeKeyJwk: nodeKeys[N1], active: false, previousIssuedAt: (grant as { issued_at: number }).issued_at });
  const house = (grants: unknown[], members?: unknown[]) => ({
    id: S, name: 'Haus', shortName: 'haus', founderId: FID, rooms: [], channels: [], removedMembers: [], nodeGrants: grants,
    members: members ?? [{ deviceId: FID, displayName: 'Fritz', role: 'founder', roles: ['founder'], joinedAt: T0 }],
  });

  // The server, stood in at fetch: its node list and what went to a node.
  let nodesAnswer: unknown = [];
  let listFetched = 0;
  const posted: string[] = [];
  const realFetch = globalThis.fetch;
  // The node list's URL is built on the page's origin; the rig has no page.
  const g = globalThis as unknown as { window?: { location?: { origin: string } } };
  const hadWindow = 'window' in g;
  const realLocation = g.window?.location;
  if (!g.window) g.window = {} as never;
  if (!g.window!.location) Object.defineProperty(g.window!, 'location', { configurable: true, value: { origin: 'https://app.test' } });
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const u = String(url);
    if (u.includes('/space-nodes')) {
      listFetched++;
      if (nodesAnswer === 'fails') return { ok: false, status: 500, json: async () => ({}) };
      const keyed = (nodesAnswer as Array<Record<string, unknown>>).map((n) => ({ public_key: JSON.stringify(nodeKeys[n.id as string]), ...n }));
      return { ok: true, status: 200, json: async () => ({ nodes: keyed }) };
    }
    if (u.includes('/space-node-send')) {
      try { posted.push(String((JSON.parse(String(init?.body)) as { node_id?: string; nodeId?: string }).node_id ?? JSON.parse(String(init?.body)).nodeId)); } catch { posted.push('?'); }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  }) as typeof fetch;

  // A real v2 bundle of a peer (3534g) — and its rotation, its second signature, an old v1 record.
  const P = await ecdsa();
  const PID = await deriveDeviceIdFromJwk(P.publicKeyJwk);
  const olmKey = (seed: number) => Buffer.from(new Uint8Array(32).map((_, i) => (i * 7 + seed) & 255)).toString('base64').replace(/=+$/, '');
  const unsigned = (fallback: number) => ({ v: 2, deviceId: PID, registrationId: 4242, olm: { identityKey: olmKey(1), fallbackKey: olmKey(fallback) } });
  const signed = async (fallback: number) => ({ ...unsigned(fallback), accountSig: await signData({ privateKeyJwk: P.privateKeyJwk } as never, canonicalBundleString(unsigned(fallback) as never)) });
  const first = await signed(2);
  const offers: Record<string, unknown> = {
    first: bx.ownBundleOffer({ deviceId: PID, publicKeyJwk: P.publicKeyJwk } as never, first as never),
    same: bx.ownBundleOffer({ deviceId: PID, publicKeyJwk: P.publicKeyJwk } as never, first as never),
    resigned: bx.ownBundleOffer({ deviceId: PID, publicKeyJwk: P.publicKeyJwk } as never, (await signed(2)) as never),
    nobody: { bundle: first },
    rotated: bx.ownBundleOffer({ deviceId: PID, publicKeyJwk: P.publicKeyJwk } as never, (await signed(3)) as never),
  };

  // The farewell's version bump, seen at the core's door (part `gossip`, `versionIncrement`).
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { act: (c: unknown, q: string) => string } } }).AppCore.prototype;
  const realAct = proto.act;
  const bumps: unknown[] = [];
  proto.act = function (card: unknown, q: string) {
    try {
      const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
      for (const part of Object.values(o)) {
        if (part && typeof part === 'object' && part.op === 'versionIncrement') bumps.push((JSON.parse(String(part.a)) as { role?: unknown }).role ?? null);
      }
    } catch { /* not ours */ }
    return realAct.call(this, card, q);
  };

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    await seedFounder();
    let ret: unknown;
    switch (st.op) {
      case 'lists': {
        const g = val(a.grants);
        nodesAnswer = val(a.nodes);
        listFetched = 0;
        nsk.forgetNodeLists();
        const space = house(g === 'granted' ? [grant] : g === 'withdrawn' ? [grant, withdrawn] : []);
        let keeps: unknown;
        try { keeps = await acl.nodeKeepsHouseLists(space as never, FID); } catch (e) { keeps = { threw: (e as Error).name }; }
        ret = { keeps, listFetched: listFetched > 0 };
        break;
      }
      case 'page': {
        nodesAnswer = val(a.nodes);
        posted.length = 0;
        ls.setItem('aregoland_spaces', JSON.stringify([house([grant])]));
        await siteNode.askNodesForPageReports(S);
        ret = { posted: [...posted] };
        break;
      }
      case 'bundle': {
        const which = val(a.offer) as string;
        if (which === 'first') await peerStore.forgetLearnedBundle(PID);
        ret = await bx.learnPeerBundleOffer(PID, offers[which]);
        break;
      }
      case 'farewell': {
        const role = val(a.role);
        const me = role === 'device'
          ? { deviceId: 'main-of-me', displayName: 'Ich', role: 'admin', roles: ['admin'], joinedAt: T0, memberDevices: { devices: [{ deviceId: FID }] } }
          : role === 'absent'
            ? { deviceId: FID, displayName: 'Ich', roles: ['member'], joinedAt: T0 }
            : { deviceId: FID, displayName: 'Ich', role, roles: [role ?? 'member'], joinedAt: T0 };
        const other = { deviceId: 'b2b2b2b2b2b2b2b2b2b2b2b2', displayName: 'B', role: 'member', roles: ['member'], joinedAt: T0 };
        ls.setItem('aregoland_spaces', JSON.stringify([{ ...house([], [me, other]), founderId: role === 'founder' ? FID : 'b2b2b2b2b2b2b2b2b2b2b2b2' }]));
        bumps.length = 0;
        await farewell.saySpaceFarewell(FID).catch(() => {});
        ret = { bumps: [...bumps] };
        break;
      }
      default: throw new Error(`house-rigged-rules vectors: no op ${st.op}`);
    }
    return { ret: text(ret) };
  };
  const restore = () => {
    globalThis.fetch = realFetch;
    proto.act = realAct;
    if (!hadWindow) delete g.window;
    else if (!realLocation && g.window) delete (g.window as { location?: unknown }).location;
  };
  return { run, restore };
}

export async function build() {
  return withRig('house-rigged-rules-5202az', [], async (rig) => {
    const { run, restore } = await rigOps();
    try {
      const played = await play(rig, SCENARIOS, () => false, async (st) => run(st));
      return {
        note: "Card 6 rigged house rules (5202az): whether the house's node keeps the founder's lists (a granted node online in the server's list; without one the list is not fetched); which nodes get the page's packets (active, house-wide, a readable key); whether a verified bundle is news; the role a farewell bumps the version as. Each step: its answer, the node list fetched, the nodes posted to, the version bumps. The server stood in at fetch.",
        sources: ['src/app/lib/space-acl.ts', 'src/app/lib/space-site-node.ts', 'src/app/lib/space-bundle-exchange.ts', 'src/app/lib/space-farewell.ts'],
        scenarios: played,
      };
    } finally {
      restore();
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-rigged-rules', [
    ['a node kept the lists', (s) => s.op === 'lists' && typeof s.ret === 'string' && s.ret.includes('"keeps":true')],
    ['a node did not', (s) => s.op === 'lists' && typeof s.ret === 'string' && s.ret.includes('"keeps":false')],
    ['a page went to a node', (s) => s.op === 'page' && typeof s.ret === 'string' && s.ret.includes(N2)],
    ['a bundle was news', (s) => s.op === 'bundle' && typeof s.ret === 'string' && s.ret.includes('"learned":true')],
    ['a bundle was not', (s) => s.op === 'bundle' && typeof s.ret === 'string' && s.ret.includes('"learned":false')],
    ['a farewell bumped as guest', (s) => s.op === 'farewell' && typeof s.ret === 'string' && s.ret.includes('"guest"')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
