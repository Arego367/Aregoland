/**
 * House member-device vectors (N2, 4010f; card 6 part 3f „member devices"):
 * written by the web app's own functions in `space-member-devices.ts` — the
 * account-signed list of a member's other devices (1221): the proof this
 * device builds from its own cluster and account roster, its check against the
 * member id as the anchor (each listed device vouching for itself with its own
 * certificate, 1221k), the newest valid proof per member out of local and
 * incoming state, the proofs written back after a roster merge with the
 * removed devices left out, and whether a device set changed.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`), the moment it ran (`now`), the stores before (`seed`)
 * and its answer (`ret`, JSON text, or `throws <name>`). A building case also
 * carries what the server's cluster list answered (`cluster`) and the strings
 * the account key signed (`signed`). The chain and certificate checks are the
 * core's own (card 2).
 *
 * Since 4010f these functions are adapters over the core
 * (`core/src/cards/house/member_devices.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_member_devices.rs`). The ECDSA signatures come
 * from the writer's deterministic nonce (`env.ts`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

/** The stores a case reads. */
const STORES = ['aregoland_spaces', 'aregoland_account_devices'];

export async function build() {
  const env = installEnv('house-member-devices-4010f');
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
  // The server's cluster list (`/identity/list`): what the case sets, else no answer.
  let cluster: unknown = null;
  const realFetch = g.fetch;
  g.fetch = async (url: unknown) => {
    if (String(url).includes('/identity/list') && cluster) return { ok: true, status: 200, json: async () => ({ linked_identities: cluster }) } as Response;
    return { ok: false, status: 500, json: async () => ({}) } as Response;
  };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const dev = await import('../../../src/app/lib/space-member-devices');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
    const { setSessionToken } = await import('../../../src/app/auth/session-token');
    const ls = globalThis.localStorage;

    const CERT_DOMAIN = 'aregoland-account-key-cert:v1:';
    const canonicalPub = (jwk: JsonWebKey) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
    interface Device { deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey; accountKeyCert: string }
    interface Account { pub: JsonWebKey; priv: JsonWebKey }
    const account = async (): Promise<Account> => {
      const a = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { pub: a.publicKeyJwk, priv: a.privateKeyJwk! };
    };
    const device = async (acct: Account): Promise<Device> => {
      const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const deviceId = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
      const accountKeyCert = await signData({ privateKeyJwk: kp.privateKeyJwk } as never, CERT_DOMAIN + canonicalPub(acct.pub));
      return { deviceId, publicKeyJwk: kp.publicKeyJwk, privateKeyJwk: kp.privateKeyJwk!, accountKeyCert };
    };
    const A = await account();
    const M = await device(A);
    const S1 = await device(A);
    const S2 = await device(A);
    const B = await account();
    const X = await device(B);
    const XS = await device(B);
    const foreign = await device(B);
    const SP = 'space-4010-devices';
    const SP2 = 'space-4010-anderes';
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const DAY = 86_400_000;

    /** This device is `d` of account `a`, with its certificate, its account roster and cluster. */
    const actAs = (d: Device | null, a: Account | null, roster: Device[] = [], certs = true) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_account_devices', 'aregoland_eudi_hash']) ls.removeItem(k);
      if (!d || !a) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk, displayName: 'V', isMainDevice: true, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: a.pub, privateKeyJwk: a.priv, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key_cert', JSON.stringify({ pub: canonicalPub(a.pub), sig: d.accountKeyCert }));
      ls.setItem('aregoland_eudi_hash', 'a'.repeat(64));
      ls.setItem('aregoland_account_devices', JSON.stringify(Object.fromEntries([d, ...roster].map((x) => [x.deviceId, {
        deviceId: x.deviceId, publicKeyJwk: x.publicKeyJwk, isMain: x === d, updatedAt: '2026-08-01T00:00:00.000Z', ...(certs || x === d ? { accountKeyCert: x.accountKeyCert } : {}),
      }]))));
    };
    setSessionToken('token-4010f');
    const house = (members: unknown[]) => JSON.stringify([{ id: SP, name: 'Haus', founderId: M.deviceId, members }, { id: SP2, name: 'Anderes', founderId: X.deviceId, members: [{ deviceId: X.deviceId }] }]);
    const listed = (...ds: Array<Device | [Device, boolean]>) => ds.map((x) => (Array.isArray(x) ? { device_id: x[0].deviceId, is_separated: x[1] } : { device_id: x.deviceId, is_separated: false }));

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { now?: number; cluster?: unknown } = {}) => {
      clock = o.now ?? FIXED_NOW;
      cluster = o.cluster ?? null;
      const seed = Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));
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
      const identity = ls.getItem('aregoland_identity');
      cases.push({ name, fn, args: argText(args), now: clock, seed, identity, account: ls.getItem('aregoland_account_key'), cert: ls.getItem('aregoland_account_key_cert'), eudi: ls.getItem('aregoland_eudi_hash'), cluster: J(o.cluster ?? null), signed, ret });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };

    // ── the own proof ────────────────────────────────────────────────────────
    const memberRow = (d: Device, extra: Record<string, unknown> = {}) => ({ deviceId: d.deviceId, displayName: 'N', role: 'member', roles: ['member'], joinedAt: iso(FIXED_NOW - 30 * DAY), ...extra });
    ls.setItem('aregoland_spaces', house([memberRow(M, { role: 'founder', roles: ['founder'] })]));
    const build = (label: string, o: { cluster?: unknown; now?: number; opts?: unknown; space?: string } = {}) =>
      add(`own proof: ${label}`, 'buildOwnMemberDevices', { spaceId: o.space ?? SP, opts: o.opts }, () => dev.buildOwnMemberDevices(o.space ?? SP, o.opts as never), o);
    actAs(M, A, [S1, S2]);
    const pTwo = (await build('two siblings with their certificates', { cluster: listed(M, S1, S2) }))?.proof;
    clock = FIXED_NOW + DAY;
    const pOne = (await build('one sibling left', { cluster: listed(M, S1), now: FIXED_NOW + DAY }))?.proof;
    const pAlone = (await build('alone: the empty list', { cluster: listed(M), now: FIXED_NOW + 2 * DAY }))?.proof;
    await build('a separated device stays out', { cluster: listed(M, S1, [S2, true]) });
    await build('a stranger in the list without a certificate here', { cluster: listed(M, S1, X) });
    await build('the server does not answer', {});
    await build('this device is not in the list', { cluster: listed(S1, S2) });
    await build('no house id', { cluster: listed(M, S1), space: '' });
    actAs(M, A, [S1, S2], false);
    await build('the siblings have no certificate yet', { cluster: listed(M, S1, S2) });
    actAs(M, A, [S1, { ...S2, accountKeyCert: X.accountKeyCert }]);
    await build('a sibling whose certificate is of another account', { cluster: listed(M, S1, S2) });
    actAs(null, null);
    await build('no identity', { cluster: listed(M, S1) });
    actAs(X, B, [XS]);
    const pX = (await build('another member', { cluster: listed(X, XS) }))?.proof;
    if (!pTwo || !pOne || !pAlone || !pX) throw new Error('house-member-devices vectors: no own proof');

    // ── the check ────────────────────────────────────────────────────────────
    actAs(null, null);
    const forge = (p: Record<string, unknown>, k: string, v: unknown) => ({ ...p, [k]: v });
    const v = (label: string, sp: string, member: string, proof: unknown, now?: number) =>
      add(`verify: ${label}`, 'verifyMemberDevices', { spaceId: sp, memberId: member, proof, now }, () => dev.verifyMemberDevices(sp, member, proof as never, now));
    await v('two devices', SP, M.deviceId, pTwo, FIXED_NOW);
    await v('alone', SP, M.deviceId, pAlone, FIXED_NOW + 2 * DAY);
    await v('the clock default', SP, M.deviceId, pOne);
    await v('another house', SP2, M.deviceId, pTwo, FIXED_NOW);
    await v('another member', SP, S1.deviceId, pTwo, FIXED_NOW);
    await v('another member\'s proof', SP, M.deviceId, pX, FIXED_NOW);
    await v('from the future', SP, M.deviceId, pTwo, FIXED_NOW - 6 * 60_000);
    await v('just inside the tolerance', SP, M.deviceId, pTwo, FIXED_NOW - 5 * 60_000);
    await v('stamp unreadable', SP, M.deviceId, forge(pTwo as never, 'issuedAt', 'gestern'), FIXED_NOW);
    await v('stamp not text', SP, M.deviceId, forge(pTwo as never, 'issuedAt', 5), FIXED_NOW);
    await v('stamp moved', SP, M.deviceId, forge(pTwo as never, 'issuedAt', iso(FIXED_NOW - DAY)), FIXED_NOW);
    const devs = (pTwo as { devices: Device[] }).devices;
    await v('a device left out', SP, M.deviceId, forge(pTwo as never, 'devices', [devs[0]]), FIXED_NOW);
    await v('a foreign device added', SP, M.deviceId, forge(pTwo as never, 'devices', [...devs, { deviceId: foreign.deviceId, publicKeyJwk: foreign.publicKeyJwk, accountKeyCert: foreign.accountKeyCert }]), FIXED_NOW);
    await v('the member itself listed', SP, M.deviceId, forge(pTwo as never, 'devices', [...devs, { deviceId: M.deviceId, publicKeyJwk: M.publicKeyJwk, accountKeyCert: M.accountKeyCert }]), FIXED_NOW);
    await v('a device twice', SP, M.deviceId, forge(pTwo as never, 'devices', [devs[0], devs[0]]), FIXED_NOW);
    await v('a device without id', SP, M.deviceId, forge(pTwo as never, 'devices', [{ ...devs[0], deviceId: '' }]), FIXED_NOW);
    await v('the devices not a list', SP, M.deviceId, forge(pTwo as never, 'devices', { a: 1 }), FIXED_NOW);
    await v('33 devices', SP, M.deviceId, forge(pTwo as never, 'devices', Array.from({ length: 33 }, (_, i) => ({ ...devs[0], deviceId: `d-${i}` }))), FIXED_NOW);
    await v('a forged signature', SP, M.deviceId, forge(pTwo as never, 'sig', (pOne as { sig: string }).sig), FIXED_NOW);
    await v('the account key of another', SP, M.deviceId, forge(pTwo as never, 'accountKeyJwk', B.pub), FIXED_NOW);
    await v('no account key', SP, M.deviceId, forge(pTwo as never, 'accountKeyJwk', null), FIXED_NOW);
    await v('no proof', SP, M.deviceId, undefined, FIXED_NOW);
    await v('no house', '', M.deviceId, pTwo, FIXED_NOW);
    await v('no member', SP, '', pTwo, FIXED_NOW);
    await v('two devices again (remembered)', SP, M.deviceId, pTwo, FIXED_NOW);

    // ── the best proof per member ────────────────────────────────────────────
    const best = (label: string, local: unknown, incoming: unknown, now?: number, origin?: string) =>
      add(`best: ${label}`, 'computeBestMemberDevices', { spaceId: SP, localMembers: local, incomingMembers: incoming, now, origin },
        async () => [...(await dev.computeBestMemberDevices(SP, local as never, incoming as never, now, origin)).entries()]);
    const T = FIXED_NOW + 3 * DAY;
    await best('a newer incoming one wins', [{ deviceId: M.deviceId, memberDevices: pTwo }], [{ deviceId: M.deviceId, memberDevices: pOne }], T);
    await best('an older incoming one is not checked', [{ deviceId: M.deviceId, memberDevices: pOne }], [{ deviceId: M.deviceId, memberDevices: pTwo }], T);
    await best('a forged newer one loses', [{ deviceId: M.deviceId, memberDevices: pTwo }], [{ deviceId: M.deviceId, memberDevices: forge(pAlone as never, 'sig', (pTwo as { sig: string }).sig) }], T);
    await best('an invalid local one falls', [{ deviceId: M.deviceId, memberDevices: forge(pTwo as never, 'sig', 'AAAA') }], [], T);
    await best('several members', [{ deviceId: M.deviceId, memberDevices: pTwo }, { deviceId: X.deviceId }], [{ deviceId: X.deviceId, memberDevices: pX }, { deviceId: 'nobody' }], T);
    await best('a null entry throws', [{ deviceId: M.deviceId, memberDevices: pTwo }], [{ deviceId: X.deviceId, memberDevices: pX }, null], T);
    await best('another member\'s proof under my id', [], [{ deviceId: M.deviceId, memberDevices: pX }], T);
    await best('nothing', undefined, undefined, T);
    await best('the clock default', [{ deviceId: M.deviceId, memberDevices: pAlone }], undefined);
    await best('with an origin and no lineage', [], [{ deviceId: M.deviceId, memberDevices: pOne }], T, X.deviceId);

    // ── after the merge ──────────────────────────────────────────────────────
    const merged = [memberRow(M, { memberDevices: pX }), memberRow(X), memberRow(S1, { memberDevices: pTwo })];
    const bestMap = [[M.deviceId, pTwo], [X.deviceId, pX]];
    for (const [label, removed] of [['nothing removed', undefined], ['a sibling removed', [devs[0].deviceId]], ['an unknown removed', ['nobody']]] as Array<[string, string[] | undefined]>) {
      await add(`apply: ${label}`, 'applyMemberDevices', { mergedMembers: merged, best: bestMap, removedDeviceIds: removed },
        () => dev.applyMemberDevices(merged as never, new Map(bestMap as never), removed ? new Set(removed) : undefined));
    }

    // ── did the device set change ────────────────────────────────────────────
    for (const [label, a, b] of [
      ['the same proof', pTwo, pTwo], ['another stamp, the same set', pTwo, { ...(pTwo as object), issuedAt: iso(FIXED_NOW + 9) }], ['one device fewer', pTwo, pOne],
      ['none and the empty list', undefined, pAlone], ['none and none', undefined, undefined], ['the order differs', pTwo, { ...(pTwo as object), devices: [...devs].reverse() }],
      ['a device without id', { devices: [{}] }, { devices: [{ deviceId: '' }] }],
    ] as Array<[string, unknown, unknown]>) {
      await add(`differ: ${label}`, 'memberDevicesDiffer', { a, b }, () => dev.memberDevicesDiffer(a as never, b as never));
    }
    await add('the cap', 'MAX_MEMBER_DEVICES', {}, () => 32); // the core's cap (member_devices.rs; 5202av dropped the web copy)

    actAs(null, null);
    for (const k of STORES) ls.removeItem(k);
    return {
      note: 'Card 6 member devices (4010f): every case is one web function of space-member-devices.ts with its arguments (args, each JSON text), the moment it ran (now), the stores before (seed), this device as it stood (identity, account, cert, eudi: the stored texts), the server\'s cluster answer (cluster) and the strings it signed (signed), and its answer (ret, JSON text or "throws <name>"). Maps are written as their entries. The chain and certificate checks are card 2\'s.',
      people: Object.fromEntries(Object.entries({ M, S1, S2, X, XS, foreign }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.publicKeyJwk }])),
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
  if (!Array.isArray(doc.cases) || doc.cases.length < 50) problems.push('house-member-devices: fewer cases than written');
  return problems;
}
