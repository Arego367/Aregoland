/**
 * House device-proof sync vectors (N2, 4010s; card 6 part 3g „device proof
 * sync"): written by the web app's own functions in
 * `space-member-devices-sync.ts` — when this device's own device proof is
 * built, stored and pushed (only for a house in which THIS device is the
 * member, only when the device set changed or the stored proof no longer
 * holds), and the drop of other members' proofs that name a retired account
 * key (1843).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text), the moment it ran (`now`), the stores before (`seed`) and after
 * (`stores`), this device as it stood (`identity`, `account`, `cert`, `eudi`:
 * the stored texts), the server's cluster answer (`cluster`), the account keys
 * that count as retired (`retired`, JSON text of each key) and the strings the
 * account key signed (`signed`), and its answer (`ret`). The pushes to the
 * member devices go out through the house sync's sealed line and leave no
 * trace in this rig; the adapter smoke measures them.
 *
 * Since 4010s these functions are adapters over the core
 * (`core/src/cards/house/member_devices.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_member_devices_sync.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

const STORES = ['aregoland_spaces', 'aregoland_account_devices'];

export async function build() {
  const env = installEnv('house-member-devices-sync-4010s');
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
    const sync = await import('../../../src/app/lib/space-member-devices-sync');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
    const { setSessionToken } = await import('../../../src/app/auth/session-token');
    const lineage = await import('../../../src/app/lib/account-key-lineage');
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
    const B2 = await account();
    const X = await device(B);
    const XS = await device(B);
    const SP = 'space-4010-sync';
    const SP3 = 'space-4010-zweites';
    const SP2 = 'space-4010-fremd';
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const DAY = 86_400_000;

    const actAs = (d: Device | null, a: Account | null, roster: Device[] = []) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_account_devices', 'aregoland_eudi_hash']) ls.removeItem(k);
      if (!d || !a) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk, displayName: 'V', isMainDevice: true, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: a.pub, privateKeyJwk: a.priv, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key_cert', JSON.stringify({ pub: canonicalPub(a.pub), sig: d.accountKeyCert }));
      ls.setItem('aregoland_eudi_hash', 'a'.repeat(64));
      ls.setItem('aregoland_account_devices', JSON.stringify(Object.fromEntries([d, ...roster].map((x) => [x.deviceId, {
        deviceId: x.deviceId, publicKeyJwk: x.publicKeyJwk, isMain: x === d, updatedAt: '2026-08-01T00:00:00.000Z', accountKeyCert: x.accountKeyCert,
      }]))));
    };
    setSessionToken('token-4010s');
    const row = (d: Device | string, extra: Record<string, unknown> = {}) => ({ deviceId: typeof d === 'string' ? d : d.deviceId, displayName: 'N', role: 'member', roles: ['member'], joinedAt: iso(FIXED_NOW - 30 * DAY), ...extra });
    const listed = (...ds: Device[]) => ds.map((x) => ({ device_id: x.deviceId, is_separated: false }));
    const keysOf = [A.pub, B.pub, B2.pub];

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { seed: string; now?: number; cluster?: unknown }) => {
      clock = o.now ?? FIXED_NOW;
      cluster = o.cluster ?? null;
      ls.setItem('aregoland_spaces', o.seed);
      const seed = Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));
      const retired: string[] = [];
      for (const k of keysOf) if (await lineage.isAccountKeyRetired(k)) retired.push(JSON.stringify(k));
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
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      const stores = Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));
      cases.push({ name, fn, args: argText(args), now: clock, seed, identity: ls.getItem('aregoland_identity'), account: ls.getItem('aregoland_account_key'), cert: ls.getItem('aregoland_account_key_cert'), eudi: ls.getItem('aregoland_eudi_hash'), cluster: J(o.cluster ?? null), retired, signed, ret, stores });
      return ret;
    };
    const houses = (members: unknown[], more: unknown[] = []) => JSON.stringify([{ id: SP, name: 'Haus', founderId: M.deviceId, members }, ...more]);
    const reconcile = (label: string, seed: string, o: { cluster?: unknown; now?: number; space?: string } = {}) =>
      add(`reconcile: ${label}`, 'reconcileOwnMemberDevicesForSpace', { spaceId: o.space ?? SP }, () => sync.reconcileOwnMemberDevicesForSpace(o.space ?? SP), { seed, ...o });

    // ── this device's own proof ──────────────────────────────────────────────
    actAs(M, A, [S1, S2]);
    const fresh = houses([row(M, { role: 'founder', roles: ['founder'] }), row(X)]);
    await reconcile('the first proof is stored', fresh, { cluster: listed(M, S1) });
    const withProof = ls.getItem('aregoland_spaces')!;
    const stored = JSON.parse(withProof)[0].members[0].memberDevices;
    await reconcile('nothing changed', withProof, { cluster: listed(M, S1) });
    await reconcile('nothing changed, a day later', withProof, { cluster: listed(M, S1), now: FIXED_NOW + DAY });
    await reconcile('a sibling more', withProof, { cluster: listed(M, S1, S2), now: FIXED_NOW + DAY });
    await reconcile('alone now', withProof, { cluster: listed(M), now: FIXED_NOW + 2 * DAY });
    const broken = houses([row(M, { role: 'founder', roles: ['founder'], memberDevices: { ...stored, sig: 'AAAA' } }), row(X)]);
    await reconcile('the stored proof no longer holds', broken, { cluster: listed(M, S1), now: FIXED_NOW + DAY });
    await reconcile('the server does not answer', withProof, {});
    await reconcile('the server does not answer, no proof yet', fresh, {});
    await reconcile('an unknown house', withProof, { cluster: listed(M, S1), space: 'unknown' });
    await reconcile('no house id', withProof, { cluster: listed(M, S1), space: '' });
    actAs(S1, A, [M, S2]);
    await reconcile('a sibling device: not its proof to make', withProof, { cluster: listed(M, S1) });
    actAs(null, null);
    await reconcile('no identity', withProof, { cluster: listed(M, S1) });
    actAs(M, A, [S1, S2]);
    const two = houses([row(M, { role: 'founder', roles: ['founder'] })], [{ id: SP3, name: 'Zweites', founderId: X.deviceId, members: [row(X, { role: 'founder', roles: ['founder'] }), row(M)] }, { id: SP2, name: 'Fremd', founderId: X.deviceId, members: [row(X)] }, null, { name: 'ohne id' }]);
    await add('all houses', 'reconcileOwnMemberDevices', {}, () => sync.reconcileOwnMemberDevices(), { seed: two, cluster: listed(M, S1) });

    // ── other members' proofs on a retired key (1843) ────────────────────────
    actAs(X, B, [XS]);
    await add('own proof of X', 'reconcileOwnMemberDevicesForSpace', { spaceId: SP2 }, () => sync.reconcileOwnMemberDevicesForSpace(SP2),
      { seed: JSON.stringify([{ id: SP2, name: 'Fremd', founderId: X.deviceId, members: [row(X, { role: 'founder', roles: ['founder'] })] }]), cluster: listed(X, XS) });
    const xProof = JSON.parse(ls.getItem('aregoland_spaces')!)[0].members[0].memberDevices;
    actAs(M, A, [S1, S2]);
    const withX = houses([row(M, { role: 'founder', roles: ['founder'], memberDevices: stored }), row(X, { memberDevices: xProof })], [{ id: SP2, name: 'Fremd', founderId: X.deviceId, members: [row(X, { memberDevices: xProof }), row('other', { memberDevices: { ...xProof, accountKeyJwk: A.pub } })] }]);
    await add('drop: no key is retired', 'dropRetiredMemberDevices', {}, () => sync.dropRetiredMemberDevices(), { seed: withX });
    const succession = await lineage.createAccountKeySuccession('rotate', { publicKeyJwk: B.pub, privateKeyJwk: B.priv } as never, { publicKeyJwk: B2.pub, privateKeyJwk: B2.priv } as never, iso(FIXED_NOW - DAY));
    if (!succession || !(await lineage.absorbAccountKeySuccessions([succession], X.deviceId))) throw new Error('house-member-devices-sync vectors: no succession');
    await add('drop: the retired key falls in every house', 'dropRetiredMemberDevices', {}, () => sync.dropRetiredMemberDevices(), { seed: withX });
    await add('drop: nothing to drop', 'dropRetiredMemberDevices', {}, () => sync.dropRetiredMemberDevices(), { seed: houses([row(M, { memberDevices: stored })]) });
    await add('drop: a broken store', 'dropRetiredMemberDevices', {}, () => sync.dropRetiredMemberDevices(), { seed: '{x' });
    actAs(X, B, [XS]);
    await add('drop: my own proof stays even on a retired key', 'dropRetiredMemberDevices', {}, () => sync.dropRetiredMemberDevices(), { seed: withX });

    actAs(null, null);
    for (const k of STORES) ls.removeItem(k);
    return {
      note: 'Card 6 device proof sync (4010s): every case is one web function of space-member-devices-sync.ts with its arguments (args, each JSON text), the moment it ran (now), the stores before (seed) and after (stores), this device as it stood (identity, account, cert, eudi), the server\'s cluster answer (cluster), the account keys that count as retired (retired) and the strings it signed (signed), and its answer (ret). The pushes leave no trace here.',
      people: Object.fromEntries(Object.entries({ M, S1, S2, X, XS }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.publicKeyJwk }])),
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
  if (!Array.isArray(doc.cases) || doc.cases.length < 15) problems.push('house-member-devices-sync: fewer cases than written');
  return problems;
}
