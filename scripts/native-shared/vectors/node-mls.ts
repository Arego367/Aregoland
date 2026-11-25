/**
 * The house's node in its MLS group, the app's side (4930e;
 * `src/app/lib/node-mls.ts`): which KeyPackage of the node is taken (only for
 * a node that reads the house, from the server's cached node list first and a
 * fresh one after, each package once, only one the grant's key signed and
 * whose credential names the node) and when this device offers its own
 * KeyPackage to the house's nodes (only in an MLS house with nodes, at most
 * every 30 minutes per house, never with group state of its own).
 *
 * Real pieces as in `tests/node-mls.smoke.mjs`: the founder's identity and
 * account key, a grant the founder signed, and the node's bundle as a node
 * publishes it — its Olm keys from the core's Olm, its KeyPackages (named
 * for the node) from the core's MLS module, both lists signed with the node
 * key in the canonical forms the members check; only the server is played
 * (its node list, the Olm relay). No daemon module is loaded: the gate holds
 * only the root's packages (4930y). Keys are fresh per run, so each step
 * records what was DECIDED —
 * which package of the node's list (its position), how many nodes were
 * reached, what went over the line by kind — never key bytes. Written from
 * HEAD's web file and through the adapter over the core, the same; the
 * decisions are replayed by the core in `core/tests/vectors_node_mls.rs`
 * from each step's `situation` (the house as stored, the node's readers, the
 * clock, the last offer, the packages on offer and the ones used before).
 */

export async function build() {
  await import('../../../tests/olm-test-env.mjs');
  // The MLS group store keeps in-line keys; the shared stand-in only out-of-line ones.
  {
    const dbs = new Map<string, { stores: Map<string, { rows: Map<unknown, unknown>; keyPath: string | null }> }>();
    const later = (fn: () => void) => queueMicrotask(fn);
    const request = (fn: () => unknown) => { const r: Record<string, unknown> = {}; later(() => { r.result = fn(); (r.onsuccess as (() => void) | undefined)?.(); }); return r; };
    (globalThis as Record<string, unknown>).indexedDB = {
      open(name: string) {
        const req: Record<string, unknown> = {};
        later(() => {
          let db = dbs.get(name);
          const fresh = !db;
          if (!db) { db = { stores: new Map() }; dbs.set(name, db); }
          const d = db;
          const storeApi = (s: { rows: Map<unknown, unknown>; keyPath: string | null }) => ({
            put: (value: Record<string, unknown>, key?: unknown) => request(() => { s.rows.set(s.keyPath ? value[s.keyPath] : key, value); }),
            get: (key: unknown) => request(() => s.rows.get(key)),
            delete: (key: unknown) => request(() => { s.rows.delete(key); }),
            getAll: () => request(() => [...s.rows.values()]),
            createIndex: () => {},
          });
          const ensure = (n: string, opts?: { keyPath?: string }) => { if (!d.stores.has(n)) d.stores.set(n, { rows: new Map(), keyPath: opts?.keyPath ?? null }); return d.stores.get(n)!; };
          req.result = {
            objectStoreNames: { contains: (n: string) => d.stores.has(n) },
            createObjectStore: (n: string, opts?: { keyPath?: string }) => storeApi(ensure(n, opts)),
            transaction: (n: string | string[]) => {
              const tx: Record<string, unknown> = { objectStore: (m?: string) => storeApi(ensure(m ?? (Array.isArray(n) ? n[0] : n))) };
              setTimeout(() => (tx.oncomplete as (() => void) | undefined)?.(), 0);
              return tx;
            },
            close() {},
          };
          if (fresh) (req.onupgradeneeded as (() => void) | undefined)?.();
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
      deleteDatabase: (name: string) => request(() => { dbs.delete(name); }),
      databases: async () => [...dbs.keys()].map((name) => ({ name, version: 1 })),
    };
  }
  const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import('../../../src/app/auth/crypto');
  const { initializeKeyManager } = await import('../../../src/app/lib/signal/key-manager');
  const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
  const { createNodeGrant } = await import('../../../src/app/lib/node-grant');
  const { forgetNodeLists, houseNodeReaders } = await import('../../../src/app/lib/node-sender-keys');
  const N = await import('../../../src/app/lib/node-mls');
  const { saveLocalSignalBundle } = await import('../../../src/app/lib/signal/local-bundle-mirror');
  const gm = await import('../../../src/app/lib/mls/group-manager');
  const kpm = await import('../../../src/app/lib/mls/key-package');
  const signal = await import('../../../src/app/lib/signal');
  const { hausSignalScope } = await import('../../../src/app/lib/identities/haus-identity');
  const { signData } = await import('../../../src/app/auth/crypto');
  const { loadOlm } = await import('../../../src/app/lib/olm/index');
  const steps: Array<Record<string, unknown>> = [];
  try {
    // ── the founder ────────────────────────────────────────────────────────
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair as CryptoKeyPair);
    const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: 'Fritz', publicKeyJwk, privateKeyJwk, createdAt: '2026-10-22T00:00:00Z', keyType: 'jwk' };
    localStorage.setItem('aregoland_identity', JSON.stringify(F));
    const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    localStorage.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: '2026-01-01T00:00:00.000Z' }));
    await ensureAccountKeyCert({ allowTouch: false });
    const fKm = await initializeKeyManager(F.deviceId, { privateKeyJwk } as never, null);
    saveLocalSignalBundle(fKm.bundle);

    // ── the node ───────────────────────────────────────────────────────────
    const NODE = 'node-MMMMMMMMMMMMMMMMMMMMMM';
    const SPACE = 'space-4930e';
    // The node as it publishes itself: its key, its Olm account, its KeyPackages.
    const nodePair = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const nodeKey = { kty: 'EC', crv: 'P-256', x: nodePair.publicKeyJwk.x, y: nodePair.publicKeyJwk.y };
    const olm = await loadOlm();
    const nodeAccount = new olm.OlmAccount();
    nodeAccount.generateFallbackKey();
    const identityKey = nodeAccount.curve25519Key();
    const fallbackKey = nodeAccount.fallbackKey()!;
    const nodeOlm = { bundle: async () => ({ v: 1, node_id: NODE, olm: { identityKey, fallbackKey, sig: await signData({ privateKeyJwk: nodePair.privateKeyJwk } as never, [NODE, 'node-olm-bundle:v1', identityKey, fallbackKey].join(':')) } }) };
    const signedList = async (privateKeyJwk: JsonWebKey, keyPackages: string[]) => ({ keyPackages, sig: await signData({ privateKeyJwk } as never, [NODE, 'node-mls-keypackages:v1', ...keyPackages].join(':')) });
    const ownList = (await kpm.generateKeyPackageBatch(NODE, 8)).map((k) => k.encodedPublic);
    const nodeMls = { signedKeyPackages: () => signedList(nodePair.privateKeyJwk, ownList) };
    const otherPair = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const fakeMls = { signedKeyPackages: () => signedList(otherPair.privateKeyJwk, ownList) };

    let served: 'node' | 'fake' | 'none' = 'node';
    let listReads = 0;
    const posted: string[] = [];
    const g = globalThis as Record<string, unknown>;
    g.fetch = async (url: string, init?: { body?: string }) => {
      const u = String(url);
      if (u.includes('/space-nodes')) {
        listReads++;
        const mls = served === 'node' ? await nodeMls.signedKeyPackages() : served === 'fake' ? await fakeMls.signedKeyPackages() : undefined;
        return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: 'active', kind: 'main', scoped_rooms: [], olm_bundle: { ...(await nodeOlm.bundle()), ...(mls ? { mls } : {}) } }] }) };
      }
      if (u.endsWith('/space-node/olm')) {
        const b = JSON.parse(init?.body ?? '{}');
        posted.push(String(b.kind ?? b.message_kind ?? 'olm'));
        return { ok: true, status: 200, json: async () => ({ ok: true, delivered: true }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    localStorage.setItem('aregoland_spaces', JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: 'founder' }] }]));
    const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
    const members = [{ deviceId: F.deviceId, displayName: 'Fritz', role: 'founder', roles: ['founder'], joinedAt: '2026-10-22T00:00:00.000Z' }];
    const house = (over: Record<string, unknown>) => ({ id: SPACE, founderId: F.deviceId, name: 'Haus', members, channels: [], rooms: [], removedMembers: [], nodeGrants: [grant], encryptionProtocol: 'mls', ...over });
    const setHouses = (list: unknown[]) => localStorage.setItem('aregoland_spaces', JSON.stringify(list));
    setHouses([house({})]);

    const ownPackages = async (): Promise<string[]> => {
      const signed = await nodeMls.signedKeyPackages();
      return signed.keyPackages;
    };
    const positionOf = async (kp: string | null) => {
      if (kp === null) return null;
      const i = (await ownPackages()).indexOf(kp);
      if (i >= 0) used.push(i);
      return i >= 0 ? `node package ${i}` : 'another package';
    };
    // What the module sees: the packages the grant's key signed (by position; a
    // foreign key's list or none is no package), and the ones it used before.
    const fetchSit = (spaceId: string, nodeId: string) => situation({ spaceId, nodeId, offered: served === 'node' ? 'node' : 'none', used: [...used] });
    let used: number[] = [];
    let lastOffer: number | null = null;
    let hasGroup = false;
    const situation = (o: Record<string, unknown>) => {
      const houses = JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as Array<Record<string, unknown>>;
      const sp = houses.find((h) => h.id === o.spaceId) ?? null;
      return { space: sp ? { encryptionProtocol: sp.encryptionProtocol ?? null } : null, readers: sp ? houseNodeReaders(sp as never) : [], ...o };
    };
    const step = async (name: string, run: () => Promise<unknown>, sit?: Record<string, unknown>) => {
      const reads = listReads;
      posted.length = 0;
      let ret: unknown;
      try {
        ret = await run();
      } catch (e) {
        ret = `threw ${(e as Error).name}`;
      }
      steps.push({ name, ret: JSON.stringify(ret ?? null), listReads: listReads - reads, posted: [...posted], ...(sit ? { situation: sit } : {}) });
    };

    // ── the node's KeyPackage ──────────────────────────────────────────────
    await step('a house this device does not hold', async () => positionOf(await N.fetchNodeKeyPackage({ myDeviceId: F.deviceId, spaceId: 'space-unknown', nodeId: NODE })), fetchSit('space-unknown', NODE));
    await step('a node that does not read the house', async () => positionOf(await N.fetchNodeKeyPackage({ myDeviceId: F.deviceId, spaceId: SPACE, nodeId: 'node-other-00000000000000' })), fetchSit(SPACE, 'node-other-00000000000000'));
    setHouses([house({ nodeGrants: [] })]);
    await step('a house without the grant', async () => positionOf(await N.fetchNodeKeyPackage({ myDeviceId: F.deviceId, spaceId: SPACE, nodeId: NODE })), fetchSit(SPACE, NODE));
    setHouses([house({})]);
    served = 'fake';
    await step('packages under a key the grant does not name', async () => positionOf(await N.fetchNodeKeyPackage({ myDeviceId: F.deviceId, spaceId: SPACE, nodeId: NODE })), fetchSit(SPACE, NODE));
    served = 'none';
    forgetNodeLists();
    await step('a bundle without packages', async () => positionOf(await N.fetchNodeKeyPackage({ myDeviceId: F.deviceId, spaceId: SPACE, nodeId: NODE })), fetchSit(SPACE, NODE));
    served = 'node';
    forgetNodeLists();
    for (let i = 1; i <= 3; i++) {
      await step(`the node's package, take ${i}`, async () => positionOf(await N.fetchNodeKeyPackage({ myDeviceId: F.deviceId, spaceId: SPACE, nodeId: NODE })), fetchSit(SPACE, NODE));
    }
    N.forgetUsedNodeKeyPackages();
    used = [];
    await step('after forgetting the used ones', async () => positionOf(await N.fetchNodeKeyPackage({ myDeviceId: F.deviceId, spaceId: SPACE, nodeId: NODE })), fetchSit(SPACE, NODE));
    await step('the Welcome to the node', async () => N.sendMlsWelcomeToNode({ myDeviceId: F.deviceId, nodeId: NODE, inner: { v: 1, spaceId: SPACE, welcome: 'AA', ownKeyPackage: 'AB', epoch: 1 } as never }));

    // ── offering an own KeyPackage ─────────────────────────────────────────
    N.forgetKeyPackageOffers();
    const offerSit = (spaceId: string, now: number) => situation({ spaceId, now, last: lastOffer, hasGroup });
    const T0 = Date.parse('2026-11-25T08:00:00Z');
    setHouses([house({ encryptionProtocol: undefined })]);
    await step('offer: a house on sender keys', async () => { const n = await N.offerKeyPackageToHouseNodes(SPACE, F.deviceId, T0); if (n > 0 || false) lastOffer = T0; return n; }, offerSit(SPACE, T0));
    setHouses([house({ nodeGrants: [] })]);
    await step('offer: a house without nodes', async () => { const n = await N.offerKeyPackageToHouseNodes(SPACE, F.deviceId, T0); if (n > 0 || false) lastOffer = T0; return n; }, offerSit(SPACE, T0));
    await step('offer: a house this device does not hold', async () => { const n = await N.offerKeyPackageToHouseNodes('space-unknown', F.deviceId, T0); if (n > 0 || false) lastOffer = T0; return n; }, offerSit('space-unknown', T0));
    setHouses([house({})]);
    await step('offer: an MLS house with its node, no group state', async () => { const n = await N.offerKeyPackageToHouseNodes(SPACE, F.deviceId, T0); if (n > 0 || false) lastOffer = T0; return n; }, offerSit(SPACE, T0));
    await step('offer: again a minute later', async () => { const n = await N.offerKeyPackageToHouseNodes(SPACE, F.deviceId, T0 + 60_000); if (n > 0 || false) lastOffer = T0 + 60_000; return n; }, offerSit(SPACE, T0 + 60_000));
    await step('offer: 29:59 later', async () => { const n = await N.offerKeyPackageToHouseNodes(SPACE, F.deviceId, T0 + 30 * 60_000 - 1); if (n > 0 || false) lastOffer = T0 + 30 * 60_000 - 1; return n; }, offerSit(SPACE, T0 + 30 * 60_000 - 1));
    await step('offer: 30 minutes later', async () => { const n = await N.offerKeyPackageToHouseNodes(SPACE, F.deviceId, T0 + 30 * 60_000); if (n > 0 || false) lastOffer = T0 + 30 * 60_000; return n; }, offerSit(SPACE, T0 + 30 * 60_000));
    await step('offer: a clock gone back', async () => { const n = await N.offerKeyPackageToHouseNodes(SPACE, F.deviceId, T0 - 60 * 60_000); if (n > 0 || false) lastOffer = T0 - 60 * 60_000; return n; }, offerSit(SPACE, T0 - 60 * 60_000));
    const reg = (await signal.initializeSignal(hausSignalScope(SPACE))).registrationId;
    const [own] = await kpm.generateKeyPackageBatch(F.deviceId, 1);
    kpm.storePrivatePackages([own]);
    await gm.bootstrapGroup({ myDeviceId: F.deviceId, registrationId: reg, spaceId: SPACE, encodedKeyPackage: own.encodedPublic });
    hasGroup = true;
    await step('offer: with group state of its own', async () => { const n = await N.offerKeyPackageToHouseNodes(SPACE, F.deviceId, T0 + 120 * 60_000); if (n > 0 || false) lastOffer = T0 + 120 * 60_000; return n; }, offerSit(SPACE, T0 + 120 * 60_000));
    N.forgetKeyPackageOffers();
    lastOffer = null;
    await step('offer: forgotten, with group state', async () => { const n = await N.offerKeyPackageToHouseNodes(SPACE, F.deviceId, T0 + 121 * 60_000); if (n > 0 || false) lastOffer = T0 + 121 * 60_000; return n; }, offerSit(SPACE, T0 + 121 * 60_000));
    await step('take a Welcome from the node (not for this device)', async () => N.takeNodeWelcome({ inner: { v: 1, spaceId: SPACE, welcome: 'AA', ownKeyPackage: 'AB', epoch: 1 } }, { spaceId: SPACE, myDeviceId: F.deviceId }));
    return {
      note: 'node-mls (4930e): end-to-end steps of src/app/lib/node-mls.ts on real founder and grant pieces and a node bundle built from the core\'s Olm and MLS (server played); each step records what was decided — the node package taken by its position, the nodes reached, the node-list reads and the Olm posts by kind.',
      steps,
    };
  } finally {
    /* nothing on disk */
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; ret: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`node-mls: no step where ${what}`); };
  any('a node package was taken', steps.some((s) => s.ret.includes('node package')));
  any('an offer reached the node', steps.some((s) => s.name.startsWith('offer') && s.ret === '1'));
  if (steps.length < 15) problems.push(`node-mls: only ${steps.length} steps`);
  return problems;
}
