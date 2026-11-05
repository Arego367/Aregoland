/**
 * House cloud, slice c (N2, 4015c; card 6 part 8c): the entitlements to bound
 * download entries on this device, written by the web app's own functions in
 * `space-download-entitlements.ts` — the issuer's entry-key pot (never
 * overwritten while unreadable), the issuer's ledger of who is entitled, the
 * entitlements this account holds (a later older one never replaces a newer),
 * the account keys learned from members' own requests, the grant and request
 * messages (the sent form), handing entitlements out to the ledger, answering
 * a member's request (only from the ledger, only after the member's key chain
 * holds), taking a grant in (only for my account, only from a member), asking
 * for my own, and opening a bound entry's key from what I hold.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text),
 * who ran it (`as`), the moment (`now`), the stores before (`seed`) and after
 * (`stores`), its answer (`ret`), the packets it sent (`sends`: [target,
 * message]), the strings it signed (`signed`), how often it told the screen
 * (`events`) and what it read of this device (`device`). The signature checks
 * are the core's own (card 2); the wrapping of a key for an account is the
 * web's (its result stands in the signed string and the sent grant).
 *
 * Since 4015c these functions are adapters over the core
 * (`core/src/cards/house/download_grants.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_download_grants.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

/** The stores a case reads and writes. */
const STORES = ['aregoland_space_download_keys', 'aregoland_space_download_grants', 'aregoland_space_download_entitlements', 'aregoland_space_download_account_keys'];

export async function build() {
  const env = installEnv('house-download-grants-4015c');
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
  let events = 0;
  win.dispatchEvent = (e: Event) => { if (e?.type === 'aregoland-space-download-entitlements-changed') events++; return true; };
  const realFetch = g.fetch;
  g.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const roles = await import('../../../src/app/lib/space-role-signature');
    const ent = await import('../../../src/app/lib/space-download-entitlements');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
    const { founderSiblingPersona } = await import('../../../src/app/lib/founder-signing');
    const ls = globalThis.localStorage;

    let sends: Array<[string, unknown]> = [];
    ent.grantTransport.send = async (to: string, msg: unknown) => { sends.push([to, msg]); return undefined; };

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey; accountId: string }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk!, accountId: await deriveDeviceIdFromJwk(acct.publicKeyJwk) };
    };
    const actAs = async (p: Person | null) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k);
      if (!p) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-download-grants vectors: no cert');
    };
    const F = await person();   // founder
    const D = await person();   // delegate with the room-rights power
    const M = await person();   // a member
    const N = await person();   // another member
    const X = await person();   // a stranger
    const S = 'space-4015-grants';
    const S2 = 'space-4015-nebenan';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const HASH = 'ab'.repeat(32);

    await actAs(F);
    const delRooms = await roles.createRoleDelegation({ spaceId: S, delegateDeviceId: D.deviceId, capabilities: [roles.CAP_ASSIGN_ROLES, roles.CAP_ASSIGN_ROOM_RIGHTS], now: NOW - 5 * DAY });
    if (!delRooms) throw new Error('house-download-grants vectors: no delegation');

    const house = {
      id: S, name: 'Bibliothek', founderId: F.deviceId,
      members: [
        { deviceId: F.deviceId, role: 'founder' }, { deviceId: D.deviceId, role: 'schreiber' },
        { deviceId: M.deviceId, role: 'schreiber' }, { deviceId: N.deviceId, role: 'schreiber' },
      ],
      rooms: [{ id: 'room-1', name: 'Bücher' }],
      roleDelegations: [delRooms],
    };
    const other = { id: S2, name: 'Nebenan', founderId: X.deviceId, members: [{ deviceId: X.deviceId, role: 'founder' }, { deviceId: M.deviceId, role: 'schreiber' }] };
    const download = (id: string, extra: Record<string, unknown> = {}, spaceId = S) => ({
      id, spaceId, roomId: 'room-1', title: id, description: '', version: '1', fileName: `${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 10,
      contentHash: HASH, storageProvider: 's3', storageKey: `d/${id}`, access: 'bound', entryKeyId: 'key-1', publicListed: false,
      createdByDeviceId: F.deviceId, createdAt: iso(NOW - 3 * DAY), updatedAt: iso(NOW - 3 * DAY), ...extra,
    });
    const KEY1 = Buffer.from(Array.from({ length: 32 }, (_, i) => i + 1)).toString('base64');
    const KEY2 = Buffer.from(Array.from({ length: 32 }, (_, i) => 200 - i)).toString('base64');
    const keyRow = (entryId: string, keyId: string, keyB64: string, at: number, spaceId = S) => ({ spaceId, entryId, keyId, keyB64, createdAt: iso(at) });
    const ledgerRow = (entryId: string, who: Person, accountId: string | null, expiresAt: string | null = null) => ({ spaceId: S, entryId, memberDeviceId: who.deviceId, accountId, grantedAt: iso(NOW - 2 * DAY), expiresAt });
    const known = (who: Person) => ({ spaceId: S, accountId: who.accountId, deviceId: who.deviceId, publicKeyJwk: who.acctPub, learnedAt: iso(NOW - 2 * DAY) });
    const base = {
      aregoland_spaces: JSON.stringify([house, other]),
      aregoland_space_index_downloads: JSON.stringify([download('dl-bound'), download('dl-open', { access: 'open', entryKeyId: null }), download('dl-other', { entryKeyId: 'key-2' }), download('dl-foreign', {}, S2)]),
      aregoland_space_download_keys: JSON.stringify([keyRow('dl-bound', 'key-1', KEY1, NOW - 3 * DAY), keyRow('dl-other', 'key-1', KEY2, NOW - 3 * DAY), keyRow('dl-open', 'key-1', KEY1, NOW - 3 * DAY)]),
      aregoland_space_download_grants: JSON.stringify([ledgerRow('dl-bound', M, M.accountId), ledgerRow('dl-bound', N, null), ledgerRow('dl-bound', X, X.accountId), ledgerRow('dl-open', M, M.accountId), ledgerRow('dl-other', M, M.accountId, iso(NOW + 30 * DAY))]),
      aregoland_space_download_account_keys: JSON.stringify([known(M), known(X)]),
    };

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const shown = (v: unknown): unknown => (v && typeof v === 'object' && (v as { keyBytes?: unknown }).keyBytes instanceof Uint8Array
      ? { keyId: (v as { keyId: string }).keyId, keyB64: Buffer.from((v as { keyBytes: Uint8Array }).keyBytes).toString('base64') } : v);
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(shown(await run()));
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };
    /** One web function, as `p`, on `seed`, at `now`. */
    const add = async (name: string, fn: string, as: Person | null, args: Record<string, unknown>, run: () => unknown,
      o: { seed?: Record<string, string | null>; now?: number; space?: string } = {}) => {
      clock = o.now ?? NOW;
      await actAs(as);
      for (const k of [...STORES, 'aregoland_spaces', 'aregoland_space_index_downloads']) ls.removeItem(k);
      const seed: Record<string, string | null> = { ...base, ...(o.seed ?? {}) };
      for (const [k, v] of Object.entries(seed)) if (v !== null) ls.setItem(k, v);
      const spaceId = o.space ?? S;
      const identity = as ? hausIdentity(spaceId) : null;
      const device = {
        me: identity?.deviceId ?? '',
        signer: identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        sibling: J(identity && identity.deviceId !== F.deviceId ? founderSiblingPersona(spaceId, F.deviceId) : null),
        cert: identity ? await ensureAccountKeyCert({ allowTouch: false }, identity.deviceId) : null,
        account: as ? J(as.acctPub) : null,
        accountId: as?.accountId ?? null,
      };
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
      sends = [];
      events = 0;
      const ret = await answer(run);
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      const stores: Record<string, string | null> = {};
      for (const k of STORES) stores[k] = ls.getItem(k);
      const c = { name, fn, as: as?.deviceId ?? null, args: argText(args), now: clock, seed, device, signed, ret, stores, sends: JSON.parse(JSON.stringify(sends)), events };
      cases.push(c);
      return c;
    };

    // ── the issuer's entry keys ─────────────────────────────────────────────
    const fk = (keyId: string, b64: string) => ({ keyId, keyBytes: new Uint8Array(Buffer.from(b64, 'base64')) });
    for (const [label, a, seed] of [
      ['a new entry', { spaceId: S, entryId: 'dl-new', keyId: 'key-1', keyB64: KEY1 }, {}],
      ['the same generation again', { spaceId: S, entryId: 'dl-bound', keyId: 'key-1', keyB64: KEY2 }, {}],
      ['a new generation', { spaceId: S, entryId: 'dl-bound', keyId: 'key-2', keyB64: KEY2 }, {}],
      ['an unreadable pot is never overwritten', { spaceId: S, entryId: 'dl-new', keyId: 'key-1', keyB64: KEY1 }, { aregoland_space_download_keys: '{x' }],
      ['a pot that is no list', { spaceId: S, entryId: 'dl-new', keyId: 'key-1', keyB64: KEY1 }, { aregoland_space_download_keys: '{"a":1}' }],
      ['an empty pot', { spaceId: S, entryId: 'dl-new', keyId: 'key-1', keyB64: KEY1 }, { aregoland_space_download_keys: null }],
      ['junk rows', { spaceId: S, entryId: 'dl-new', keyId: 'key-1', keyB64: KEY1 }, { aregoland_space_download_keys: JSON.stringify([null, 5, 'x', [1], keyRow('dl-bound', 'key-1', KEY1, NOW)]) }],
    ] as Array<[string, Record<string, string>, Record<string, string | null>]>) {
      await add(`key: ${label}`, 'storeDownloadEntryKey', F, a, () => ent.storeDownloadEntryKey(a.spaceId, a.entryId, fk(a.keyId, a.keyB64)), { seed });
    }
    const twoGens = { aregoland_space_download_keys: JSON.stringify([keyRow('dl-bound', 'key-1', KEY1, NOW - 3 * DAY), keyRow('dl-bound', 'key-2', KEY2, NOW - DAY), keyRow('dl-bound', 'key-0', KEY2, NOW - 3 * DAY), keyRow('dl-bad', 'key-1', '%%%', NOW)]) };
    for (const [label, a] of [
      ['the newest', { spaceId: S, entryId: 'dl-bound' }], ['by generation', { spaceId: S, entryId: 'dl-bound', keyId: 'key-1' }],
      ['an unknown generation', { spaceId: S, entryId: 'dl-bound', keyId: 'key-9' }], ['another house', { spaceId: S2, entryId: 'dl-bound' }],
      ['an unreadable key', { spaceId: S, entryId: 'dl-bad' }], ['none', { spaceId: S, entryId: 'dl-none' }],
    ] as Array<[string, Record<string, string>]>) {
      await add(`load key: ${label}`, 'loadDownloadEntryKey', F, a, () => ent.loadDownloadEntryKey(a.spaceId, a.entryId, a.keyId), { seed: twoGens });
    }
    await add('material: this house', 'listDownloadEntryIdsWithLocalMaterial', F, { spaceId: S }, () => ent.listDownloadEntryIdsWithLocalMaterial(S));
    await add('material: another house', 'listDownloadEntryIdsWithLocalMaterial', F, { spaceId: S2 }, () => ent.listDownloadEntryIdsWithLocalMaterial(S2));
    await add('forget: an entry', 'forgetDownloadEntry', F, { spaceId: S, entryId: 'dl-bound' }, () => ent.forgetDownloadEntry(S, 'dl-bound'));
    await add('forget: an unreadable ledger stays', 'forgetDownloadEntry', F, { spaceId: S, entryId: 'dl-bound' }, () => ent.forgetDownloadEntry(S, 'dl-bound'), { seed: { aregoland_space_download_grants: '{x' } });

    // ── the ledger ──────────────────────────────────────────────────────────
    for (const [label, a, seed] of [
      ['a new member', { spaceId: S, entryId: 'dl-bound', memberDeviceId: D.deviceId }, {}],
      ['a new member with account and expiry', { spaceId: S, entryId: 'dl-new', memberDeviceId: D.deviceId, accountId: D.accountId, expiresAt: iso(NOW + DAY) }, {}],
      ['again: keeps the moment and the account', { spaceId: S, entryId: 'dl-bound', memberDeviceId: M.deviceId }, {}],
      ['again with an account', { spaceId: S, entryId: 'dl-bound', memberDeviceId: N.deviceId, accountId: N.accountId }, {}],
      ['an unreadable ledger is never overwritten', { spaceId: S, entryId: 'dl-bound', memberDeviceId: D.deviceId }, { aregoland_space_download_grants: '{x' }],
    ] as Array<[string, Record<string, string>, Record<string, string | null>]>) {
      await add(`grant: ${label}`, 'grantDownloadAccess', F, { args: a }, () => ent.grantDownloadAccess(a as never), { seed });
    }
    await add('revoke: a member', 'revokeDownloadAccess', F, { spaceId: S, entryId: 'dl-bound', memberDeviceId: M.deviceId }, () => ent.revokeDownloadAccess(S, 'dl-bound', M.deviceId));
    await add('revoke: nobody', 'revokeDownloadAccess', F, { spaceId: S, entryId: 'dl-bound', memberDeviceId: D.deviceId }, () => ent.revokeDownloadAccess(S, 'dl-bound', D.deviceId));
    await add('grants: an entry', 'listDownloadGrants', F, { spaceId: S, entryId: 'dl-bound' }, () => ent.listDownloadGrants(S, 'dl-bound'));
    for (const v of [{ kind: 'space-download-grant', op: 'grant' }, { kind: 'space-download-grant' }, { kind: 'space-cloud-index' }, null, 'space-download-grant', 5, []]) {
      await add(`message? ${JSON.stringify(v)}`, 'isSpaceDownloadGrantMessage', null, { payload: v }, () => ent.isSpaceDownloadGrantMessage(v));
    }

    // ── handing out ─────────────────────────────────────────────────────────
    const out1 = await add('distribute: the founder', 'distributeDownloadEntitlements', F, { spaceId: S, entryId: 'dl-bound' }, () => ent.distributeDownloadEntitlements(S, 'dl-bound'));
    await add('distribute: the delegate', 'distributeDownloadEntitlements', D, { spaceId: S, entryId: 'dl-bound' }, () => ent.distributeDownloadEntitlements(S, 'dl-bound'),
      { seed: { aregoland_space_download_keys: JSON.stringify([keyRow('dl-bound', 'key-1', KEY1, NOW - 3 * DAY)]) } });
    for (const [label, as, entryId, seed] of [
      ['a member may not', M, 'dl-bound', {}], ['an open entry', F, 'dl-open', {}], ['another generation stored', F, 'dl-other', {}],
      ['an unknown entry', F, 'dl-none', {}], ['another house\'s entry', F, 'dl-foreign', {}], ['no key here', F, 'dl-bound', { aregoland_space_download_keys: null }],
      ['no identity', null, 'dl-bound', {}], ['no account keys learned', F, 'dl-bound', { aregoland_space_download_account_keys: null }],
    ] as Array<[string, Person | null, string, Record<string, string | null>]>) {
      await add(`distribute: ${label}`, 'distributeDownloadEntitlements', as, { spaceId: S, entryId }, () => ent.distributeDownloadEntitlements(S, entryId), { seed });
    }

    // ── asking and answering ────────────────────────────────────────────────
    const ask1 = await add('request: a member asks', 'requestDownloadEntitlements', M, { spaceId: S }, () => ent.requestDownloadEntitlements(S));
    await add('request: the founder asks only the delegates', 'requestDownloadEntitlements', F, { spaceId: S }, () => ent.requestDownloadEntitlements(S));
    await add('request: no identity', 'requestDownloadEntitlements', null, { spaceId: S }, () => ent.requestDownloadEntitlements(S));
    await add('request: an unknown house', 'requestDownloadEntitlements', M, { spaceId: 'space-unknown' }, () => ent.requestDownloadEntitlements('space-unknown'));
    const reqM = (ask1.sends as Array<[string, Record<string, unknown>]>)[0]?.[1];
    if (!reqM) throw new Error('house-download-grants vectors: no request');
    await actAs(N);
    sends = [];
    await ent.requestDownloadEntitlements(S);
    const reqN = (sends as Array<[string, Record<string, unknown>]>)[0]?.[1];
    if (!reqN) throw new Error('house-download-grants vectors: no request of N');
    const env1 = (sender: Person, spaceId = S) => ({ spaceId, senderDeviceId: sender.deviceId });
    const apply = (label: string, as: Person, msg: unknown, envelope: unknown, seed: Record<string, string | null> = {}) =>
      add(label, 'applyIncomingSpaceDownloadGrant', as, { message: msg, envelope }, () => ent.applyIncomingSpaceDownloadGrant(msg as never, envelope as never), { seed });
    await apply('answer: the founder answers a member\'s request', F, reqM, env1(M));
    await apply('answer: a member not yet in the ledger by account', F, reqN, env1(N));
    await apply('answer: the delegate answers', D, reqM, env1(M), { aregoland_space_download_keys: JSON.stringify([keyRow('dl-bound', 'key-1', KEY1, NOW - 3 * DAY)]) });
    await apply('answer: a member does not answer', N, reqM, env1(M));
    await apply('answer: a request under another\'s device', F, reqM, env1(N));
    await apply('answer: an account id not of the key', F, { ...reqM, account_id: X.accountId }, env1(M));
    await apply('answer: a forged signature', F, { ...reqM, account_signature: reqN.account_signature }, env1(M));
    await apply('answer: the same request replayed', F, reqM, env1(M));
    await apply('answer: no account id', F, { ...reqM, account_id: '' }, env1(M));
    await apply('answer: a stranger asks', F, reqM, env1(X));
    await apply('answer: another house in the envelope', F, reqM, env1(M, S2));
    await apply('answer: an unreadable ledger', F, reqM, env1(M), { aregoland_space_download_grants: '{x' });

    // ── taking a grant in ───────────────────────────────────────────────────
    const grantM = (out1.sends as Array<[string, Record<string, unknown>]>).find(([to]) => to === M.deviceId)?.[1];
    if (!grantM) throw new Error('house-download-grants vectors: no grant for M');
    const entM = grantM.entitlement as Record<string, unknown>;
    await apply('take: my grant', M, grantM, env1(F));
    await apply('take: my grant via the delegate', M, grantM, env1(D));
    await apply('take: a grant for another account', N, grantM, env1(F));
    await apply('take: a forged grant', M, { ...grantM, entitlement: { ...entM, key_id: 'key-9' } }, env1(F));
    await apply('take: from a stranger', M, grantM, env1(X));
    await apply('take: a grant for another house', M, { ...grantM, space_id: S2 }, env1(F));
    await apply('take: an older one after a newer', M, grantM, env1(F), {
      aregoland_space_download_entitlements: JSON.stringify([{ ...entM, granted_at: iso(NOW + 60_000) }]),
    });
    await apply('take: the held pot is capped at 2000', M, grantM, env1(F), {
      aregoland_space_download_entitlements: JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ space_id: S, entry_id: `old-${i}`, account_id: M.accountId, granted_at: iso(NOW - DAY) }))),
    });
    await apply('take: no envelope', M, grantM, null);
    await apply('take: an unknown kind of op', M, { ...grantM, op: 'other' }, env1(F));

    // ── holding and opening ─────────────────────────────────────────────────
    const held = { aregoland_space_download_entitlements: JSON.stringify([entM, { ...entM, key_id: 'key-0', granted_at: iso(NOW - 9 * DAY) }, { ...entM, space_id: S2 }]) };
    await add('held: this house', 'listHeldEntitlements', M, { spaceId: S }, () => ent.listHeldEntitlements(S), { seed: held });
    for (const [label, entryId, keyId] of [['the newest', 'dl-bound', undefined], ['by generation', 'dl-bound', 'key-0'], ['no such generation', 'dl-bound', 'key-7'], ['none', 'dl-none', undefined]] as Array<[string, string, string | undefined]>) {
      await add(`held: ${label}`, 'loadHeldEntitlement', M, { spaceId: S, entryId, keyId }, () => ent.loadHeldEntitlement(S, entryId, keyId), { seed: held });
    }
    for (const [label, as, entryId, keyId, seed] of [
      ['my key', M, 'dl-bound', 'key-1', held], ['without a generation', M, 'dl-bound', undefined, held], ['another generation asked', M, 'dl-bound', 'key-2', held],
      ['not mine', N, 'dl-bound', 'key-1', held], ['nothing held', M, 'dl-bound', 'key-1', {}], ['an unknown house', M, 'dl-bound', 'key-1', { ...held, aregoland_spaces: JSON.stringify([other]) }],
    ] as Array<[string, Person, string, string | undefined, Record<string, string | null>]>) {
      await add(`open: ${label}`, 'loadMyDownloadKey', as, { spaceId: S, entryId, expectedKeyId: keyId }, () => ent.loadMyDownloadKey(S, entryId, keyId), { seed });
    }

    for (const k of [...STORES, 'aregoland_spaces', 'aregoland_space_index_downloads']) ls.removeItem(k);
    await actAs(null);
    return {
      note: 'Card 6 house cloud, slice c (4015c): every case is one web function of space-download-entitlements.ts with its arguments (args, each JSON text), who ran it (as), the moment (now), the stores before (seed) and after (stores), its answer (ret; a key as {keyId, keyB64}), the packets it sent (sends), the strings it signed (signed), how often it told the screen (events) and what it read of this device (device). The checks are card 2\'s.',
      people: Object.fromEntries(Object.entries({ F, D, M, N, X }).map(([k, p]) => [k, { id: p.deviceId, accountId: p.accountId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ name: string; fn: string; ret: string | null; sends: unknown[] }>;
  const any = (what: string, ok: (c: (typeof cases)[number]) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-download-grants: no case where ${what}`);
  };
  any('an entitlement was handed out', (c) => c.fn === 'distributeDownloadEntitlements' && c.sends.length > 0);
  any('a request was answered', (c) => c.fn === 'applyIncomingSpaceDownloadGrant' && c.name.startsWith('answer') && c.sends.length > 0);
  any('a grant was taken in', (c) => c.name === 'take: my grant');
  any('a key was opened', (c) => c.fn === 'loadMyDownloadKey' && (c.ret ?? '').includes('keyB64'));
  if (cases.length < 70) problems.push(`house-download-grants: only ${cases.length} cases`);
  return problems;
}
