/**
 * The founder's grant duty for a house's nodes (4930p;
 * `src/app/lib/node-grant-duty.ts`): at most one run per house at a time, a
 * run at most every 2 minutes unless forced, only on the device acting for
 * the founder of a house that lives, a node list the server did not answer is
 * no run (the next may come at once), a grant signed for every main
 * house-wide node that lacks one and a withdrawal for every one gone, the new
 * grants sent to every member but this device, a house whose founder changed
 * meanwhile left alone, and what the server does not hold posted.
 *
 * Real pieces: the founder's identity, account key and certificate, the
 * grants it signs (`createNodeGrant`), the house store; only the server is
 * played — its node list (`/space-nodes`) and the grant post
 * (`/space-node/grant`). Keys are fresh per run, so each step records what
 * was DECIDED (the duty's answer, the list reads, the posts, the members the
 * house went to) and the situation it was decided in; the decisions are
 * replayed by the core in `core/tests/vectors_node_grant_duty.rs`. Written
 * from HEAD's web file and through the adapter over the core, the same.
 */
export async function build() {
  // The house sends retry later; once the steps are written, no timer they left may keep this
  // writer's own process from ending (`isolatedBuild` waits for its exit).
  const timers: Array<{ unref?: () => void }> = [];
  const g = globalThis as unknown as Record<string, (...a: unknown[]) => { unref?: () => void }>;
  for (const name of ['setTimeout', 'setInterval']) {
    const real = g[name];
    g[name] = (...a: unknown[]) => { const h = real(...a); timers.push(h); return h; };
  }
  const letGo = () => { for (const h of timers) h?.unref?.(); };
  await import('../../../tests/olm-test-env.mjs');
  const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import('../../../src/app/auth/crypto');
  const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
  const D = await import('../../../src/app/lib/node-grant-duty');
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');

  const realNow = Date.now;
  let now = Date.parse('2026-11-25T09:00:00Z');
  Date.now = () => now;
  try {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair as CryptoKeyPair);
    const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: 'Fritz', publicKeyJwk, privateKeyJwk, createdAt: '2026-10-22T00:00:00Z', keyType: 'jwk' };
    localStorage.setItem('aregoland_identity', JSON.stringify(F));
    const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    localStorage.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: '2026-01-01T00:00:00.000Z' }));
    await ensureAccountKeyCert({ allowTouch: false });

    const SPACE = 'space-4930p';
    const NODE = 'node-GGGGGGGGGGGGGGGGGGGGGG';
    const NODE2 = 'node-HHHHHHHHHHHHHHHHHHHHHH';
    const nodeKey = async () => { const k = (await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk; return { kty: 'EC', crv: 'P-256', x: k.x, y: k.y }; };
    const keys = { [NODE]: await nodeKey(), [NODE2]: await nodeKey() };
    const M1 = 'AC-MEMBER-ONE-000000000';
    const M2 = 'AC-MEMBER-TWO-000000000';
    const members = [{ deviceId: F.deviceId, role: 'founder' }, { deviceId: M1, role: 'guest' }, { deviceId: M2, role: 'guest' }];
    const house = (over: Record<string, unknown> = {}) => ({ id: SPACE, founderId: F.deviceId, name: 'Haus', members, channels: [], rooms: [], removedMembers: [], ...over });
    const houses = () => JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as Array<Record<string, unknown>>;
    const setHouses = (l: unknown[]) => localStorage.setItem('aregoland_spaces', JSON.stringify(l));

    // ── the server ─────────────────────────────────────────────────────────
    let listed: string[] = [NODE];
    let held: Record<string, number> = {};
    let listAnswer: 'ok' | 'fail' = 'ok';
    let postAnswer: 'ok' | 'refused' = 'ok';
    let onList: (() => void) | null = null;
    let reads = 0;
    const posts: string[] = [];
    (globalThis as Record<string, unknown>).fetch = async (url: string, init?: { body?: string; method?: string }) => {
      const u = String(url);
      if (u.includes('/space-nodes')) {
        reads++;
        onList?.();
        if (listAnswer === 'fail') return { ok: false, status: 503, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => ({ nodes: listed.map((id) => ({ id, space_id: SPACE, status: 'active', kind: 'main', scoped_rooms: [], public_key: JSON.stringify(keys[id]), ...(held[id] ? { grant_issued_at: held[id] } : {}) })) }) };
      }
      if (u.endsWith('/space-node/grant')) {
        const b = JSON.parse(init?.body ?? '{}');
        posts.push(`${b.grant?.active ? 'grant' : 'withdraw'} ${String(b.grant?.node_id ?? '').slice(0, 6)}`);
        if (postAnswer === 'refused') return { ok: false, status: 403, json: async () => ({ error: 'forbidden' }) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    // The members a house state went to: each send builds its payload for one recipient.
    const sentTo: string[] = [];
    const proto = (wasm as unknown as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
    const realQuery = proto.query;
    proto.query = function (this: unknown, c: unknown, q: string) {
      const m = /"buildSyncPayload"[^]*?"recipientId":"\\"([^"\\]+)\\""/.exec(q) ?? /"recipientId":"\\"([^"\\]+)\\""[^]*?"buildSyncPayload"/.exec(q);
      if (m && !sentTo.includes(m[1])) sentTo.push(m[1]);
      return realQuery.call(this, c, q);
    };

    const steps: Array<Record<string, unknown>> = [];
    const short = (id: string) => (id === F.deviceId ? 'me' : id === M1 ? 'M1' : id === M2 ? 'M2' : id);
    const step = async (name: string, run: () => Promise<unknown>, sit: Record<string, unknown>) => {
      const r0 = reads;
      posts.length = 0;
      sentTo.length = 0;
      let ret: unknown;
      try {
        ret = await run();
      } catch (e) {
        ret = `threw ${(e as Error).name}`;
      }
      await new Promise((r) => setTimeout(r, 0));
      steps.push({ name, ret: JSON.stringify(ret), listReads: reads - r0, posts: [...posts], sentTo: sentTo.map(short).sort(), situation: sit });
    };
    const ident = F as never;
    let last: number | null = null;
    const run = (spaceId: string, force = false) => async () => {
      const out = await D.maintainNodeGrants(spaceId, ident, force ? { force: true } : {});
      return out;
    };
    const sit = (spaceId: string, force: boolean, over: Record<string, unknown> = {}) => {
      const sp = houses().find((h) => h.id === spaceId) ?? null;
      return { busy: false, force, now, last, space: sp ? { founderId: typeof sp.founderId === 'string' ? short(sp.founderId) : null } : null, acts: !!sp && sp.founderId === F.deviceId, members: (sp?.members as Array<{ deviceId: string }> | undefined)?.map((m) => short(m.deviceId)) ?? [], ...over };
    };
    const ran = () => { last = now; };

    setHouses([house()]);
    await step('a house this device does not hold', run('space-unknown'), sit('space-unknown', false));
    setHouses([house({ founderId: undefined })]);
    await step('a house without its founder', run(SPACE), sit(SPACE, false));
    setHouses([house({ founderId: 'AC-SOMEONE-ELSE-0000000' })]);
    await step('a house this device does not found', run(SPACE), sit(SPACE, false));
    setHouses([house()]);
    listAnswer = 'fail';
    await step('the server does not answer the list', run(SPACE), sit(SPACE, false, { listed: false }));
    await step('… and the next run comes at once', run(SPACE), sit(SPACE, false, { listed: false }));
    listAnswer = 'ok';
    await step('a node without a grant', async () => { const o = await run(SPACE)(); ran(); return o; }, sit(SPACE, false, { listed: true }));
    now += 60_000;
    await step('a minute later', run(SPACE), sit(SPACE, false));
    await step('forced a minute later (the server holds none yet)', async () => { const o = await run(SPACE, true)(); ran(); return o; }, sit(SPACE, true, { listed: true }));
    const g1 = (houses()[0].nodeGrants as Array<{ node_id: string; issued_at: number }> | undefined)?.find((g) => g.node_id === NODE);
    if (g1) held = { [NODE]: g1.issued_at };
    now += 119_999;
    await step('1:59.999 later', run(SPACE), sit(SPACE, false));
    now += 1;
    await step('two minutes later, the server holds it', async () => { const o = await run(SPACE)(); ran(); return o; }, sit(SPACE, false, { listed: true }));
    now += 120_000;
    listed = [NODE, NODE2];
    postAnswer = 'refused';
    await step('a second node, the post refused', async () => { const o = await run(SPACE)(); ran(); return o; }, sit(SPACE, false, { listed: true }));
    postAnswer = 'ok';
    now += 120_000;
    listed = [NODE2];
    await step('the first node gone', async () => { const o = await run(SPACE)(); ran(); return o; }, sit(SPACE, false, { listed: true }));
    now += 120_000;
    listed = [NODE, NODE2];
    held = {};
    onList = () => { onList = null; setHouses([house({ ...houses()[0], founderId: 'AC-NEW-FOUNDER-00000000' })]); };
    await step('the founder changed while the list was read', async () => { const o = await run(SPACE)(); ran(); return o; }, sit(SPACE, false, { listed: true, still: false }));
    setHouses([house({ nodeGrants: houses()[0].nodeGrants })]);
    now += 120_000;
    await step('two runs at once: the second', async () => {
      const a = D.maintainNodeGrants(SPACE, ident);
      const b = await D.maintainNodeGrants(SPACE, ident, { force: true });
      await a;
      ran();
      return b;
    }, sit(SPACE, true, { busy: true }));
    Date.now = realNow;
    return {
      note: 'node-grant-duty (4930p): each step one maintainNodeGrants call on real founder pieces with the server played; it records the answer, the node-list reads, the grant posts, the members the house went to, and the situation it was decided in.',
      steps,
    };
  } finally {
    Date.now = realNow;
    letGo();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; ret: string; posts: string[] }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`node-grant-duty: no step where ${what}`); };
  any('a grant was signed', steps.some((s) => s.ret.includes('"signed":1')));
  any('the list was unread', steps.some((s) => s.ret.includes('"unread":true')));
  if (steps.length < 12) problems.push(`node-grant-duty: only ${steps.length} steps`);
  return problems;
}
