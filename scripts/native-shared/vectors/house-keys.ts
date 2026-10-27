/**
 * House cloud folder key and delegation vectors (N2, 3835cr, card 10), written
 * by the web app's own
 *
 *   * `space-cloud-folder-key-cache.ts` — whether an arriving generation is
 *     laid down, and which generation is the latest (an authority key before a
 *     member key, then the newest); the real cache in the env's IndexedDB;
 *   * `space-cloud-folder-key-sync.ts` — what an arriving key message is
 *     (dropped, a request, a key to take with its stamp, setter and trust),
 *     who receives a distribution, which folders a new member does not get,
 *     whom a catch-up request asks; real keys wrapped for this device by the
 *     founder, a member and a stranger;
 *   * `space-cloud-delegation-cache.ts` / `-policy.ts` / `-sync.ts` — which
 *     grant is kept, the founder's delegation marker (its store family), what
 *     an arriving delegation message is, whether a grant fits its message,
 *     whether the founder's choice admits a requester; a real grant wrapped
 *     for this device.
 *
 * Since 3835cr the rules are the core's (`core/src/cards/cloud/house_keys.rs`);
 * the committed file is the web app's behaviour from before
 * (`core/tests/vectors_house_keys.rs`).
 */
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const SPACE = 'sp-haus-1';
const KEYS = { me: p256FromScalar(pattern(32, 90)), f: p256FromScalar(pattern(32, 91)), a: p256FromScalar(pattern(32, 92)), m: p256FromScalar(pattern(32, 93)), x: p256FromScalar(pattern(32, 94)) };
const iso = (ms: number) => new Date(ms).toISOString();
const pub = (jwk: JsonWebKey): JsonWebKey => ({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });

export async function build() {
  const env = installEnv('house-keys-vectors-3835');
  const RealDate = Date;
  class PinnedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now());
      else super(...(args as [number]));
    }
  }
  globalThis.Date = PinnedDate as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/device-id');
    const id = Object.fromEntries(await Promise.all(Object.entries(KEYS).map(async ([k, v]) => [k, await deriveDeviceIdFromJwk(v.publicJwk)]))) as Record<keyof typeof KEYS, string>;
    const ls = globalThis.localStorage;
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: id.me, publicKeyJwk: KEYS.me.publicJwk, privateKeyJwk: KEYS.me.privateJwk, keyType: 'jwk' }));
    ls.setItem('aregoland_spaces', JSON.stringify([{ id: SPACE, name: 'Haus', founderId: id.f, members: [
      { deviceId: id.f, role: 'founder' }, { deviceId: id.a, role: 'admin' }, { deviceId: id.me, role: 'member' }, { deviceId: id.m, role: 'member' },
    ] }]));
    const cache = await import('../../../src/app/lib/space-cloud-folder-key-cache');
    const fk = await import('../../../src/app/lib/space-cloud-folder-key');
    const sync = await import('../../../src/app/lib/space-cloud-folder-key-sync');
    const dcache = await import('../../../src/app/lib/space-cloud-delegation-cache');
    const dpolicy = await import('../../../src/app/lib/space-cloud-delegation-policy');
    const dsync = await import('../../../src/app/lib/space-cloud-delegation-sync');
    const deleg = await import('../../../src/app/lib/space-cloud-delegation');
    const xo = await import('../../../src/app/lib/cross-owner-crypto');
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    const C = cache.folderKeyCacheRules;
    const S = sync.folderKeySyncRules;
    const DC = dcache.delegationCacheRules;
    const DS = dsync.delegationSyncRules;

    // ── A. the folder key cache ──
    const decisions = ([
      ['nothing there', null, 'member'], ['nothing there, authority', null, 'authority'],
      ['same bytes, member → authority', { sameBytes: true, trust: 'member' }, 'authority'],
      ['same bytes, member → member', { sameBytes: true, trust: 'member' }, 'member'],
      ['same bytes, authority → member', { sameBytes: true, trust: 'authority' }, 'member'],
      ['same bytes, old row without trust → authority', { sameBytes: true }, 'authority'],
      ['other bytes, member → authority', { sameBytes: false, trust: 'member' }, 'authority'],
      ['same bytes, odd trust', { sameBytes: true, trust: 'odd' }, 'authority'],
    ] as Array<[string, { sameBytes: boolean; trust?: string } | null, string]>).map(([name, ex, trust]) =>
      ({ name, existing: J(ex), trust, ret: C.cacheDecision(ex as never, trust as never) }));
    const row = (setAt: string, trust?: string) => ({ setAt, ...(trust === undefined ? {} : { trust }) });
    const latest = ([
      ['empty', []],
      ['one', [row('2026-10-20T10:00:00.000Z', 'member')]],
      ['newest wins', [row('2026-10-20T10:00:00.000Z'), row('2026-10-21T10:00:00.000Z'), row('2026-10-19T10:00:00.000Z')]],
      ['authority over a newer member', [row('2026-10-21T10:00:00.000Z', 'member'), row('2026-10-20T10:00:00.000Z', 'authority')]],
      ['a member after the authority', [row('2026-10-20T10:00:00.000Z', 'authority'), row('2026-10-21T10:00:00.000Z', 'member')]],
      ['two members, newest', [row('2026-10-20T10:00:00.000Z', 'member'), row('2026-10-21T10:00:00.000Z', 'member')]],
      ['equal stamps keep the first', [row('2026-10-20T10:00:00.000Z', 'authority'), row('2026-10-20T10:00:00.000Z', 'authority')]],
      ['text order, not time', [row('2026-10-20T10:00:00.000Z'), row('2026-10-20T10:00:00Z'), row('9'), row('')]],
      ['no trust is authority', [row('2026-10-19T10:00:00.000Z'), row('2026-10-21T10:00:00.000Z', 'member')]],
    ] as Array<[string, Array<Record<string, unknown>>]>).map(([name, rows]) => {
      const tagged = rows.map((r, i) => ({ ...r, i }));
      const best = C.pickLatest(tagged as never) as { i: number } | null;
      return { name, rows: J(rows), ret: best ? best.i : null };
    });
    // The real cache.
    const keyA = { keyId: 'fk-a', keyBytes: pattern(32, 1) };
    const keyA2 = { keyId: 'fk-a', keyBytes: pattern(32, 2) };
    const keyB = { keyId: 'fk-b', keyBytes: pattern(32, 3) };
    const keyC = { keyId: 'fk-c', keyBytes: pattern(32, 4) };
    const gens = async () => {
      const all = await cache.loadAllFolderKeyGenerationsForSpace(SPACE);
      const latestBy = await cache.loadLatestFolderKeyGenerationsForSpace(SPACE);
      return J({
        all: all.map((g) => ({ folderId: g.folderId, keyId: g.folderKey.keyId, setBy: g.setBy, setAt: g.setAt, trust: g.trust })).sort((x, y) => `${x.folderId}${x.keyId}`.localeCompare(`${y.folderId}${y.keyId}`)),
        latest: [...latestBy].map(([f, g]) => ({ folderId: f, keyId: g.folderKey.keyId })),
      });
    };
    const cacheSteps: Array<Record<string, unknown>> = [];
    const cstep = async (name: string, f: () => Promise<unknown>) => { await f(); cacheSteps.push({ name, state: await gens() }); };
    await cstep('a member key', () => cache.cacheFolderKey({ spaceId: SPACE, folderId: 'fo-1', folderKey: keyA, setBy: id.m, setAt: '2026-10-20T10:00:00.000Z', trust: 'member' }));
    await cstep('the same bytes from an authority', () => cache.cacheFolderKey({ spaceId: SPACE, folderId: 'fo-1', folderKey: keyA, setBy: id.f, setAt: '2026-10-20T11:00:00.000Z', trust: 'authority' }));
    await cstep('other bytes under the same key id', () => cache.cacheFolderKey({ spaceId: SPACE, folderId: 'fo-1', folderKey: keyA2, setBy: id.f, setAt: '2026-10-21T10:00:00.000Z', trust: 'authority' }));
    await cstep('a newer member generation', () => cache.cacheFolderKey({ spaceId: SPACE, folderId: 'fo-1', folderKey: keyB, setBy: id.m, setAt: '2026-10-21T10:00:00.000Z', trust: 'member' }));
    await cstep('another folder, no trust given', () => cache.cacheFolderKey({ spaceId: SPACE, folderId: 'fo-2', folderKey: keyC, setBy: id.f, setAt: '2026-10-19T10:00:00.000Z' }));
    await cstep('another house', () => cache.cacheFolderKey({ spaceId: 'sp-other', folderId: 'fo-1', folderKey: keyC, setBy: id.f, setAt: '2026-10-25T10:00:00.000Z' }));
    const latestOne = (await cache.loadLatestFolderKey(SPACE, 'fo-1'))?.keyId ?? null;
    const oneKey = (await cache.loadFolderKey(SPACE, 'fo-1', 'fk-b'))?.keyId ?? null;

    // ── B. the folder key sync ──
    const recipients = ([[['m', 'm', '', 'f', 'a'], 'f'], [[], 'f'], [['a', 'b', 'a'], 'x']] as Array<[string[], string]>)
      .map(([ids, d]) => ({ ids, distributor: d, ret: S.keyRecipients(ids, d) }));
    const skips = [true, false].flatMap((restricted) => [true, false].flatMap((hasMarker) => [true, false].flatMap((byFounder) => [true, false].map((auth) => {
      const f = { restricted, hasMarker, setBy: byFounder ? 'F' : 'S', founderDeviceId: 'F', setterIsAuthority: auth };
      return { ...f, ret: S.skipForNewMember(f) };
    }))));
    const targets = ([
      ['founder and admins', 'F', ['A1', 'A2'], 'ME'], ['I am the founder', 'ME', ['A1'], 'ME'], ['I am an admin', 'F', ['ME', 'A2', 'F'], 'ME'],
      ['the server as founder', 'aregoland', ['A1'], 'ME'], ['no founder', undefined, ['A1', 'A1'], 'ME'],
    ] as Array<[string, string | undefined, string[], string]>).map(([name, founder, admins, me]) => ({ name, founder: founder ?? null, admins, me, ret: S.requestTargets(founder, admins, me) }));
    const NOW = FIXED_NOW;
    const keyMsg = (extra: Record<string, unknown> = {}) => ({ kind: 'cloud-folder-key', space_id: SPACE, folder_id: 'fo-1', key_id: 'fk-a', wrapped_blob: 'QUJD', recipient_device_id: id.me, set_by: id.f, set_at: iso(NOW - 60_000), ...extra });
    const verdicts = ([
      ['a key from the founder', keyMsg(), SPACE, id.f, true, true],
      ['a key from a member', keyMsg(), SPACE, id.m, true, false],
      ['a member names another setter', keyMsg({ set_by: id.a }), SPACE, id.m, true, false],
      ['the founder names another setter', keyMsg({ set_by: id.a }), SPACE, id.f, true, true],
      ['the founder, set_by empty', keyMsg({ set_by: '' }), SPACE, id.f, true, true],
      ['the founder, set_by a number', keyMsg({ set_by: 5 }), SPACE, id.f, true, true],
      ['a stranger', keyMsg(), SPACE, id.x, false, false],
      ['from myself', keyMsg(), SPACE, id.me, true, false],
      ['no sender', keyMsg(), SPACE, '', true, false],
      ['another house in the envelope', keyMsg(), 'sp-other', id.f, true, true],
      ['no house in the message', keyMsg({ space_id: '' }), SPACE, id.f, true, true],
      ['for another device', keyMsg({ recipient_device_id: id.m }), SPACE, id.f, true, true],
      ['no folder', keyMsg({ folder_id: '' }), SPACE, id.f, true, true],
      ['folder a number', keyMsg({ folder_id: 3 }), SPACE, id.f, true, true],
      ['no blob', keyMsg({ wrapped_blob: '' }), SPACE, id.f, true, true],
      ['set_at broken', keyMsg({ set_at: 'gestern' }), SPACE, id.f, true, true],
      ['set_at a number', keyMsg({ set_at: NOW }), SPACE, id.f, true, true],
      ['set_at 5 min ahead (edge)', keyMsg({ set_at: iso(NOW + 300_000) }), SPACE, id.f, true, true],
      ['set_at 5 min and 1 ms ahead: now', keyMsg({ set_at: iso(NOW + 300_001) }), SPACE, id.f, true, true],
      ['set_at in a zone', keyMsg({ set_at: '2026-10-21T13:00:00+02:00' }), SPACE, id.f, true, true],
      ['a request', { kind: 'cloud-folder-key', op: 'request', space_id: SPACE, requester_id: id.x, ts: iso(NOW) }, SPACE, id.m, true, false],
      ['another op', { kind: 'cloud-folder-key', op: 'drop', space_id: SPACE }, SPACE, id.m, true, false],
      ['a request from a stranger', { kind: 'cloud-folder-key', op: 'request', space_id: SPACE }, SPACE, id.x, false, false],
      ['null', null, SPACE, id.f, true, true],
    ] as Array<[string, unknown, string, string, boolean, boolean]>).map(([name, message, space, sender, member, authority]) => ({
      name, message: J(message), space, sender, member, authority,
      ret: J(S.keyMessageVerdict({ message: message as never, envelopeSpaceId: space, sender, me: id.me, senderIsMember: () => member, senderIsAuthority: () => authority, now: NOW })),
    }));
    // Real keys over the wire: wrapped for this device.
    const wrapFor = async (k: { keyId: string; keyBytes: Uint8Array }) => fk.wrapFolderKeyForRecipient(k, id.me, pub(KEYS.me.publicJwk));
    const incoming: Array<Record<string, unknown>> = [];
    const takeKey = async (name: string, msg: Record<string, unknown>, sender: string) => {
      const ok = await sync.applyIncomingCloudFolderKey(msg as never, id.me, KEYS.me.privateJwk, { spaceId: SPACE, senderDeviceId: sender });
      incoming.push({ name, ret: ok, state: await gens() });
    };
    await cache.forgetFolderKeysForSpace(SPACE);
    await takeKey('the founder sends fo-3', { ...keyMsg({ folder_id: 'fo-3', key_id: 'fk-3', set_at: iso(NOW - 3600_000) }), wrapped_blob: await wrapFor({ keyId: 'fk-3', keyBytes: pattern(32, 5) }) }, id.f);
    await takeKey('a member sends fo-4 naming the founder', { ...keyMsg({ folder_id: 'fo-4', key_id: 'fk-4', set_by: id.f }), wrapped_blob: await wrapFor({ keyId: 'fk-4', keyBytes: pattern(32, 6) }) }, id.m);
    await takeKey('a stranger sends fo-5', { ...keyMsg({ folder_id: 'fo-5', key_id: 'fk-5' }), wrapped_blob: await wrapFor({ keyId: 'fk-5', keyBytes: pattern(32, 7) }) }, id.x);
    await takeKey('a blob that does not open', keyMsg({ folder_id: 'fo-6', wrapped_blob: 'QUJDREVG' }), id.f);
    await takeKey('an admin, stamped 10 min ahead', { ...keyMsg({ folder_id: 'fo-7', key_id: 'fk-7', set_at: iso(NOW + 600_000), set_by: id.a }), wrapped_blob: await wrapFor({ keyId: 'fk-7', keyBytes: pattern(32, 8) }) }, id.a);

    // ── C. delegation ──
    const grantOf = (extra: Record<string, unknown> = {}) => ({ v: 1, space_id: SPACE, grantee_device_id: id.me, capabilities: ['manage'], issued_at: NOW - 1000, expires_at: NOW + 86_400_000, founder_id: id.f, founder_public_key_jwk: {}, signature: 's', ...extra });
    const cacheable = ([
      ['a grant', grantOf()], ['v 2', grantOf({ v: 2 })], ['no house', grantOf({ space_id: '' })], ['no grantee', grantOf({ grantee_device_id: '' })], ['null', null],
    ] as Array<[string, unknown]>).map(([name, g]) => ({ name, grant: J(g), ret: DC.cacheable(g as never) }));
    const replaces = ([
      ['nothing kept', null, grantOf()], ['newer', grantOf({ issued_at: 5 }), grantOf({ issued_at: 6 })],
      ['same', grantOf({ issued_at: 6 }), grantOf({ issued_at: 6 })], ['older', grantOf({ issued_at: 7 }), grantOf({ issued_at: 6 })],
      ['kept one as text', grantOf({ issued_at: '9' }), grantOf({ issued_at: 10 })],
    ] as Array<[string, unknown, unknown]>).map(([name, ex, g]) => ({ name, existing: J(ex), grant: J(g), ret: DC.replaces(ex as never, g as never) }));
    const policyKey = `aregoland_space_delegation:${SPACE}`;
    const policies = [
      '{"roles":["admin","trainer",5],"issuedDeviceIds":["d-1",null],"lastIssuedAt":"2026-10-20","expiresAt":1792584000000}',
      '{"roles":[]}', '{"roles":"admin"}', '{"issuedDeviceIds":[]}', '[1]', 'null', '', '{"roles":["x"],"issuedDeviceIds":{},"lastIssuedAt":3,"expiresAt":"1"}', '{"roles":',
    ].map((text) => { ls.setItem(policyKey, text); return { text, ret: J(dpolicy.loadDelegationPolicy(SPACE)) }; });
    ls.removeItem(policyKey);
    const policyMissing = J(dpolicy.loadDelegationPolicy(SPACE));
    dpolicy.saveDelegationPolicy(SPACE, { roles: ['admin'], issuedDeviceIds: [], lastIssuedAt: iso(NOW), expiresAt: NOW + 1000 });
    const policySaved = ls.getItem(policyKey);
    dpolicy.clearDelegationPolicy(SPACE);
    const policyCleared = ls.getItem(policyKey);
    const caps = [undefined, [], ['manage'], ['zeta', 'manage']].map((c) => ({ caps: J(c), ret: DS.capabilities(c) }));
    const grantRecipients = ([[['m', 'f', 'm', '', 'a'], 'f']] as Array<[string[], string]>).map(([ids, f]) => ({ ids, founder: f, ret: DS.recipients(ids, f) }));
    const allows = ([
      ['a named role', ['admin'], ['admin']], ['none named', [], ['admin']], ['another role', ['trainer'], ['admin', 'member']], ['one of two', ['trainer', 'admin'], ['member', 'admin']], ['no roles', ['admin'], []],
    ] as Array<[string, string[], string[]]>).map(([name, roles, req]) => ({ name, roles, requester: req, ret: DS.policyAllows({ roles }, req) }));
    const dmsg = (extra: Record<string, unknown> = {}) => ({ kind: 'cloud-delegation', space_id: SPACE, grantee_device_id: id.me, wrapped_blob: 'QUJD', set_by: id.f, set_at: iso(NOW), ...extra });
    const fits = ([
      ['fits', grantOf(), dmsg()], ['another house', grantOf({ space_id: 'sp-other' }), dmsg()], ['another grantee', grantOf({ grantee_device_id: id.m }), dmsg()],
    ] as Array<[string, unknown, unknown]>).map(([name, g, m]) => ({ name, grant: J(g), message: J(m), ret: DS.grantFits(g as never, m as never, id.me) }));
    const dverdicts = ([
      ['a grant from the founder', dmsg(), { spaceId: SPACE, senderDeviceId: id.f }, true],
      ['no envelope', dmsg(), null, false],
      ['a stranger', dmsg(), { spaceId: SPACE, senderDeviceId: id.x }, false],
      ['from myself', dmsg(), { spaceId: SPACE, senderDeviceId: id.me }, true],
      ['sender with spaces', dmsg(), { spaceId: SPACE, senderDeviceId: ` ${id.f} ` }, true],
      ['another house in the envelope', dmsg(), { spaceId: 'sp-other', senderDeviceId: id.f }, true],
      ['for another device', dmsg({ grantee_device_id: id.m }), { spaceId: SPACE, senderDeviceId: id.f }, true],
      ['no blob', dmsg({ wrapped_blob: '' }), { spaceId: SPACE, senderDeviceId: id.f }, true],
      ['a request with envelope', { kind: 'cloud-delegation', op: 'request', space_id: SPACE, requester_id: id.x }, { spaceId: SPACE, senderDeviceId: ` ${id.m} ` }, true],
      ['a request without envelope', { kind: 'cloud-delegation', op: 'request', space_id: SPACE, requester_id: id.x }, null, false],
      ['another op', { kind: 'cloud-delegation', op: 'x', space_id: SPACE }, null, false],
      ['no house', dmsg({ space_id: '' }), null, false],
    ] as Array<[string, unknown, { spaceId: string; senderDeviceId: string } | null, boolean]>).map(([name, m, env, member]) => ({
      name, message: J(m), envelope: J(env), member,
      ret: J(DS.messageVerdict({ message: m as never, envelope: env ?? undefined, me: id.me, senderIsMember: () => member })),
    }));
    // A real grant over the wire, wrapped for this device.
    const signingF = { keyType: 'jwk' as const, privateKeyJwk: KEYS.f.privateJwk };
    const realGrant = await deleg.createDelegationGrant({ spaceId: SPACE, granteeDeviceId: id.me, capabilities: ['manage'], signingKey: signingF, founderDeviceId: id.f, founderPublicKeyJwk: pub(KEYS.f.publicJwk), now: NOW - 1000 });
    const wrapGrant = async (g: unknown) => {
      const blob = await xo.encryptForRecipient(id.me, pub(KEYS.me.publicJwk), new TextEncoder().encode(JSON.stringify(g)).buffer as ArrayBuffer);
      return Buffer.from(new Uint8Array(await blob.arrayBuffer())).toString('base64');
    };
    const dIncoming: Array<Record<string, unknown>> = [];
    const takeGrant = async (name: string, m: Record<string, unknown>, sender: string) => {
      const ok = await dsync.applyIncomingCloudDelegation(m as never, id.me, KEYS.me.privateJwk, { spaceId: SPACE, senderDeviceId: sender });
      const kept = await dcache.loadDelegation(SPACE, id.me);
      dIncoming.push({ name, ret: ok, kept: J(kept ? { issued_at: kept.issued_at, founder_id: kept.founder_id } : null) });
    };
    await takeGrant('the founder\'s grant', dmsg({ wrapped_blob: await wrapGrant(realGrant) }), id.f);
    const forged = await deleg.createDelegationGrant({ spaceId: SPACE, granteeDeviceId: id.me, capabilities: ['manage'], signingKey: { keyType: 'jwk', privateKeyJwk: KEYS.m.privateJwk }, founderDeviceId: id.f, founderPublicKeyJwk: pub(KEYS.m.publicJwk), now: NOW });
    await takeGrant('a member forges a newer one under the founder\'s id', dmsg({ wrapped_blob: await wrapGrant(forged) }), id.m);
    const otherHouse = await deleg.createDelegationGrant({ spaceId: 'sp-other', granteeDeviceId: id.me, capabilities: ['manage'], signingKey: signingF, founderDeviceId: id.f, founderPublicKeyJwk: pub(KEYS.f.publicJwk), now: NOW });
    await takeGrant('a grant of another house in this house\'s message', dmsg({ wrapped_blob: await wrapGrant(otherHouse) }), id.f);
    const older = await deleg.createDelegationGrant({ spaceId: SPACE, granteeDeviceId: id.me, capabilities: ['manage'], signingKey: signingF, founderDeviceId: id.f, founderPublicKeyJwk: pub(KEYS.f.publicJwk), now: NOW - 5000 });
    await takeGrant('an older valid one', dmsg({ wrapped_blob: await wrapGrant(older) }), id.f);

    return {
      about: 'house cloud folder keys and delegation (3835cr, card 10)',
      sources: ['src/app/lib/space-cloud-folder-key-cache.ts', 'src/app/lib/space-cloud-folder-key-sync.ts', 'src/app/lib/space-cloud-delegation-cache.ts', 'src/app/lib/space-cloud-delegation-policy.ts', 'src/app/lib/space-cloud-delegation-sync.ts'],
      note: 'Folder keys are test keys (pattern bytes); wraps and the grant\'s signature come from the writer\'s deterministic randomness: open and verify them, do not expect to reproduce them. `ret` of a verdict is JSON text.',
      now: NOW, me: id.me, founder: id.f, admin: id.a, member: id.m, stranger: id.x, space: SPACE,
      decisions, latest, cacheSteps, latestOne, oneKey, recipients, skips, targets, verdicts, incoming,
      cacheable, replaces, policies, policyMissing, policySaved, policyCleared, caps, grantRecipients, allows, fits, dverdicts, dIncoming,
    };
  } finally {
    globalThis.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const inc = (name: string) => doc.incoming.find((c) => c.name === name);
  if (inc('the founder sends fo-3')?.ret !== true) bad.push('house-keys: the founder\'s key was not taken');
  if (inc('a stranger sends fo-5')?.ret !== false) bad.push('house-keys: a stranger\'s key was taken');
  const d = (name: string) => doc.dIncoming.find((c) => c.name === name);
  if (d('the founder\'s grant')?.ret !== true) bad.push('house-keys: the founder\'s grant was refused');
  if (d('a member forges a newer one under the founder\'s id')?.ret !== false) bad.push('house-keys: a forged grant was taken');
  return bad;
}
