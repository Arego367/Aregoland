/**
 * House death vectors (N2, 4011e; card 6 part 4, slice e — the founder closes
 * a house, 6.87/1213/2096/3305): written by the web app's own functions in
 * `space-death.ts` — the signed sentence, signing on the founder's device and
 * on the founder's other device (with the founder member's real account-signed
 * device list), the receiver's check, and the death book
 * `aregoland_space_deaths` with its broken rows and unreadable books (fail
 * closed), the forward mark, the delivery outbox, the owed server teardown and
 * the founder's rows of a close that is not over yet.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`), the moment (`now`), the stores before (`seed`:
 * the houses and the death book, raw text), this device as the signing path
 * sees it (`device`: signer, sibling persona, cert, the house device id), the
 * strings it signed (`signed`), its answer (`ret`, JSON text, or
 * `throws <name>`), the events it fired (`events`) and the book after
 * (`book`). Keys, certificates and signatures are real (card 2, `env.ts`'
 * deterministic nonce).
 *
 * Since 4011e these functions are adapters over the core
 * (`core/src/cards/house/death.rs`), so writing this file runs the core — the
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_death.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const BOOK = 'aregoland_space_deaths';

export async function build() {
  const env = installEnv('house-death-4011e');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  let clock = FIXED_NOW;
  g.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  let events: string[] = [];
  win.dispatchEvent = (e: Event) => { events.push(e.type); return true; };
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
    const sd = await import('../../../src/app/lib/space-death');
    const dev = await import('../../../src/app/lib/space-member-devices');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
    const { setSessionToken } = await import('../../../src/app/auth/session-token');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity, hausDeviceId } = await import('../../../src/app/lib/identities/haus-identity');
    const { founderSiblingPersona } = await import('../../../src/app/lib/founder-signing');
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
    const FA = await account();
    const F = await device(FA);    // the founder device
    const F2 = await device(FA);   // the founder's other device
    const XA = await account();
    const X = await device(XA);    // a stranger
    const M = await device(XA);    // a member (its own account)
    const S = 'space-4011-death';
    const S2 = 'space-4011-other';
    const NOW = FIXED_NOW;
    const KEYS = ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_account_devices', 'aregoland_eudi_hash'];
    const actAs = (d: Device | null, a: Account | null, roster: Device[] = []) => {
      for (const k of KEYS) ls.removeItem(k);
      if (!d || !a) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk, displayName: 'V', isMainDevice: true, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: a.pub, privateKeyJwk: a.priv, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key_cert', JSON.stringify({ pub: canonicalPub(a.pub), sig: d.accountKeyCert }));
      ls.setItem('aregoland_eudi_hash', 'a'.repeat(64));
      ls.setItem('aregoland_account_devices', JSON.stringify(Object.fromEntries([d, ...roster].map((x) => [x.deviceId, {
        deviceId: x.deviceId, publicKeyJwk: x.publicKeyJwk, isMain: x === d, updatedAt: '2026-08-01T00:00:00.000Z', accountKeyCert: x.accountKeyCert,
      }]))));
    };
    setSessionToken('token-4011e');
    const house = (members: unknown[]) => ({ id: S, name: 'Haus', founderId: F.deviceId, members });
    ls.setItem('aregoland_spaces', JSON.stringify([house([{ deviceId: F.deviceId, role: 'founder', roles: ['founder'] }])]));
    const listed = (...ds: Device[]) => ds.map((x) => ({ device_id: x.deviceId, is_separated: false }));
    actAs(F, FA, [F2]);
    cluster = listed(F, F2);
    const proof = (await dev.buildOwnMemberDevices(S))?.proof;
    actAs(X, XA, [M]);
    cluster = listed(X, M);
    const foreign = (await dev.buildOwnMemberDevices(S))?.proof;
    cluster = null;
    if (!proof || !foreign) throw new Error('house-death vectors: no device list proof');
    const roster = [{ deviceId: F.deviceId, role: 'founder', roles: ['founder'], memberDevices: proof }, { deviceId: M.deviceId, role: 'member', roles: ['member'] }];
    ls.setItem('aregoland_spaces', JSON.stringify([house(roster)]));

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { now?: number; space?: string; founder?: string; devices?: unknown } = {}) => {
      clock = o.now ?? NOW;
      const sp = o.space ?? S;
      const seed = { aregoland_spaces: ls.getItem('aregoland_spaces'), [BOOK]: ls.getItem(BOOK) };
      const identity = hausIdentity(sp);
      const founder = o.founder;
      const device = {
        signer: identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        sibling: J(identity && founder && founder !== identity.deviceId ? founderSiblingPersona(sp, founder, o.devices as never) : null),
        cert: identity ? await ensureAccountKeyCert({ allowTouch: false }, identity.deviceId) : null,
        hausDeviceId: J(hausDeviceId(sp)),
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
      events = [];
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      cases.push({ name, fn, args: argText(args), now: clock, seed, device, signed, ret, events, book: ls.getItem(BOOK) });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };

    // ── the sentence ────────────────────────────────────────────────────────
    for (const [label, d] of [
      ['a death', { space_id: S, founder_id: F.deviceId, died_at: NOW }], ['members missing', {}],
      ['odd types', { space_id: 5, founder_id: null, died_at: 1.5 }], ['a pipe in an id', { space_id: 'a|b', founder_id: ['c'], died_at: -0 }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`canonical: ${label}`, 'spaceDeathCanonical', { d }, () => sd.spaceDeathCanonical(d as never));
    }

    // ── signing ─────────────────────────────────────────────────────────────
    actAs(F, FA, [F2]);
    const byF = await add('create: on the founder device', 'createSpaceDeath', { args: { spaceId: S, allowTouch: false, now: NOW - 1000 } },
      () => sd.createSpaceDeath({ spaceId: S, allowTouch: false, now: NOW - 1000 }));
    await add('create: the founder named, the clock default', 'createSpaceDeath', { args: { spaceId: S, allowTouch: false, founderId: F.deviceId } },
      () => sd.createSpaceDeath({ spaceId: S, allowTouch: false, founderId: F.deviceId }), { founder: F.deviceId });
    await add('create: no house named', 'createSpaceDeath', { args: { spaceId: '', allowTouch: false } }, () => sd.createSpaceDeath({ spaceId: '', allowTouch: false }), { space: '' });
    actAs(F2, FA, [F]);
    const byF2 = await add('create: on the founder\'s other device', 'createSpaceDeath', { args: { spaceId: S, allowTouch: false, now: NOW - 2000, founderId: F.deviceId, founderDevices: proof } },
      () => sd.createSpaceDeath({ spaceId: S, allowTouch: false, now: NOW - 2000, founderId: F.deviceId, founderDevices: proof as never }), { founder: F.deviceId, devices: proof });
    await add('create: the other device without the list', 'createSpaceDeath', { args: { spaceId: S, allowTouch: false, founderId: F.deviceId } },
      () => sd.createSpaceDeath({ spaceId: S, allowTouch: false, founderId: F.deviceId }), { founder: F.deviceId });
    await add('create: the other device with another account\'s list', 'createSpaceDeath', { args: { spaceId: S, allowTouch: false, founderId: F.deviceId, founderDevices: foreign } },
      () => sd.createSpaceDeath({ spaceId: S, allowTouch: false, founderId: F.deviceId, founderDevices: foreign as never }), { founder: F.deviceId, devices: foreign });
    actAs(M, XA, [X]);
    await add('create: a member names the founder', 'createSpaceDeath', { args: { spaceId: S, allowTouch: false, founderId: F.deviceId, founderDevices: proof } },
      () => sd.createSpaceDeath({ spaceId: S, allowTouch: false, founderId: F.deviceId, founderDevices: proof as never }), { founder: F.deviceId, devices: proof });
    const byM = await add('create: a member closes as itself', 'createSpaceDeath', { args: { spaceId: S, allowTouch: false, now: NOW - 3000 } },
      () => sd.createSpaceDeath({ spaceId: S, allowTouch: false, now: NOW - 3000 }));
    actAs(null, null);
    await add('create: no identity', 'createSpaceDeath', { args: { spaceId: S, allowTouch: false } }, () => sd.createSpaceDeath({ spaceId: S, allowTouch: false }));
    if (!byF || !byF2 || !byM) throw new Error('house-death vectors: no deaths');

    // ── the receiver's check ────────────────────────────────────────────────
    const exp = (o: Record<string, unknown> = {}) => ({ spaceId: S, founderId: F.deviceId, ...o });
    const forge = (r: Record<string, unknown>, k: string, v: unknown) => ({ ...r, [k]: v });
    const verify = (label: string, d: unknown, e: Record<string, unknown>) => add(`verify: ${label}`, 'verifySpaceDeath', { death: d, expected: e }, () => sd.verifySpaceDeath(d as never, e as never));
    await verify('the founder\'s', byF, exp());
    await verify('from the founder\'s other device', byF2, exp());
    await verify('a member as founder of its own', byM, exp());
    await verify('a member, its own id expected', byM, exp({ founderId: M.deviceId }));
    await verify('another house', byF, exp({ spaceId: S2 }));
    await verify('no founder known', byF, exp({ founderId: undefined }));
    await verify('no house expected', byF, exp({ spaceId: '' }));
    await verify('a moved stamp', forge(byF, 'died_at', NOW), exp());
    await verify('the stamp a text', forge(byF, 'died_at', String(NOW - 1000)), exp());
    await verify('the stamp infinite', forge(byF, 'died_at', null), exp());
    await verify('another\'s signature', forge(byF, 'account_signature', byF2.account_signature), exp());
    await verify('a stranger\'s account key', forge(byF, 'founder_account_key_jwk', XA.pub), exp());
    await verify('the other device\'s key as the founder\'s', forge(byF, 'founder_identity_public_key_jwk', F2.publicKeyJwk), exp());
    await verify('version 2', forge(byF, 'v', 2), exp());
    await verify('none', null, exp());

    // ── the book ────────────────────────────────────────────────────────────
    const d2 = { ...byF, space_id: S2 };
    const fn0 = (label: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { now?: number } = {}) => add(`book: ${label}`, fn, args, run, o);
    ls.removeItem(BOOK);
    await fn0('dead, empty book', 'isSpaceDead', { spaceId: S }, () => sd.isSpaceDead(S));
    await fn0('dead, no id', 'isSpaceDead', { spaceId: '' }, () => sd.isSpaceDead(''));
    await fn0('record the death', 'recordSpaceDeath', { death: byF }, () => sd.recordSpaceDeath(byF as never));
    await fn0('record it again', 'recordSpaceDeath', { death: byF2 }, () => sd.recordSpaceDeath(byF2 as never));
    await fn0('record a malformed one', 'recordSpaceDeath', { death: forge(byF, 'account_signature', '') }, () => sd.recordSpaceDeath(forge(byF, 'account_signature', '') as never));
    await fn0('record one without a house', 'recordSpaceDeath', { death: forge(byF, 'space_id', '') }, () => sd.recordSpaceDeath(forge(byF, 'space_id', '') as never));
    await fn0('dead now', 'isSpaceDead', { spaceId: S }, () => sd.isSpaceDead(S));
    await fn0('another house lives', 'isSpaceDead', { spaceId: S2 }, () => sd.isSpaceDead(S2));
    await fn0('get', 'getSpaceDeath', { spaceId: S }, () => sd.getSpaceDeath(S));
    await fn0('get none', 'getSpaceDeath', { spaceId: S2 }, () => sd.getSpaceDeath(S2));
    await fn0('get no id', 'getSpaceDeath', { spaceId: null }, () => sd.getSpaceDeath(null));
    await fn0('needs forward', 'needsDeathForward', { spaceId: S }, () => sd.needsDeathForward(S));
    await fn0('mark forwarded, the clock default', 'markDeathForwarded', { spaceId: S }, () => sd.markDeathForwarded(S));
    await fn0('mark forwarded again', 'markDeathForwarded', { spaceId: S, nowIso: '2027-01-01T00:00:00.000Z' }, () => sd.markDeathForwarded(S, '2027-01-01T00:00:00.000Z'));
    await fn0('forward done', 'needsDeathForward', { spaceId: S }, () => sd.needsDeathForward(S));
    await fn0('forward of an unknown house', 'needsDeathForward', { spaceId: S2 }, () => sd.needsDeathForward(S2));
    await fn0('record a second house', 'recordSpaceDeath', { death: d2 }, () => sd.recordSpaceDeath(d2 as never));
    await fn0('mark the second with a stamp', 'markDeathForwarded', { spaceId: S2, nowIso: '2026-12-24T10:00:00.000Z' }, () => sd.markDeathForwarded(S2, '2026-12-24T10:00:00.000Z'));
    await fn0('list', 'listSpaceDeaths', {}, () => sd.listSpaceDeaths());
    // A house id naming a member of Object.prototype: the plain-object lookup finds it.
    await fn0('a constructor house id is dead', 'isSpaceDead', { spaceId: 'constructor' }, () => sd.isSpaceDead('constructor'));
    await fn0('a toString house id is dead', 'isSpaceDead', { spaceId: 'toString' }, () => sd.isSpaceDead('toString'));
    await fn0('a constructor death is never recorded', 'recordSpaceDeath', { death: { ...byF, space_id: 'constructor' } }, () => sd.recordSpaceDeath({ ...byF, space_id: 'constructor' } as never));
    await fn0('a valueOf forward is owed', 'needsDeathForward', { spaceId: 'valueOf' }, () => sd.needsDeathForward('valueOf'));
    await fn0('a constructor house has no proof', 'getSpaceDeath', { spaceId: 'constructor' }, () => sd.getSpaceDeath('constructor'));

    // ── the outbox ──────────────────────────────────────────────────────────
    await fn0('pending, nothing', 'getDeathPending', { spaceId: S }, () => sd.getDeathPending(S));
    await fn0('set pending', 'setDeathPending', { spaceId: S, recipients: ['m1', 'm2', '', 'aregoland', 'm1'] }, () => sd.setDeathPending(S, ['m1', 'm2', '', 'aregoland', 'm1']));
    await fn0('set pending, the same again', 'setDeathPending', { spaceId: S, recipients: ['m2'] }, () => sd.setDeathPending(S, ['m2']));
    await fn0('set pending, one more', 'setDeathPending', { spaceId: S, recipients: ['m3'] }, () => sd.setDeathPending(S, ['m3']));
    await fn0('set pending, no list', 'setDeathPending', { spaceId: S, recipients: [] }, () => sd.setDeathPending(S, []));
    await fn0('set pending, an unknown house', 'setDeathPending', { spaceId: 'space-x', recipients: ['m1'] }, () => sd.setDeathPending('space-x', ['m1']));
    await fn0('set pending, junk ids', 'setDeathPending', { spaceId: S2, recipients: [5, null, 'm9'] }, () => sd.setDeathPending(S2, [5, null, 'm9'] as never));
    await fn0('pending', 'getDeathPending', { spaceId: S }, () => sd.getDeathPending(S));
    await fn0('deliveries', 'pendingDeathDeliveries', {}, () => sd.pendingDeathDeliveries());
    await fn0('anything pending', 'hasPendingSpaceDeaths', {}, () => sd.hasPendingSpaceDeaths());
    await fn0('clear one', 'clearDeathPending', { spaceId: S, recipients: ['m1', 'zz'] }, () => sd.clearDeathPending(S, ['m1', 'zz']));
    await fn0('clear none of them', 'clearDeathPending', { spaceId: S, recipients: ['zz'] }, () => sd.clearDeathPending(S, ['zz']));
    await fn0('clear the rest', 'clearDeathPending', { spaceId: S, recipients: ['m2', 'm3'] }, () => sd.clearDeathPending(S, ['m2', 'm3']));
    await fn0('clear an empty outbox', 'clearDeathPending', { spaceId: S, recipients: ['m2'] }, () => sd.clearDeathPending(S, ['m2']));
    await fn0('clear the second', 'clearDeathPending', { spaceId: S2, recipients: ['m9'] }, () => sd.clearDeathPending(S2, ['m9']));
    await fn0('nothing pending', 'hasPendingSpaceDeaths', {}, () => sd.hasPendingSpaceDeaths());

    // ── the owed teardown ───────────────────────────────────────────────────
    await fn0('purges, none', 'pendingSpacePurges', {}, () => sd.pendingSpacePurges());
    await fn0('set purge', 'setPurgePending', { spaceId: S }, () => sd.setPurgePending(S));
    await fn0('set purge again', 'setPurgePending', { spaceId: S }, () => sd.setPurgePending(S));
    await fn0('set purge, an unknown house', 'setPurgePending', { spaceId: 'space-x' }, () => sd.setPurgePending('space-x'));
    await fn0('purges', 'pendingSpacePurges', {}, () => sd.pendingSpacePurges());
    await fn0('a purge owed', 'hasPendingSpacePurges', {}, () => sd.hasPendingSpacePurges());

    // ── the founder's rows ──────────────────────────────────────────────────
    actAs(F, FA, [F2]);
    await fn0('closing, nothing here yet: only the teardown', 'closingSpaces', { myDeviceId: F.deviceId }, () => sd.closingSpaces(F.deviceId));
    await fn0('remember the close', 'rememberClosedSpace', { spaceId: S, name: '  Sonnenweg  ', listIndex: 2 }, () => sd.rememberClosedSpace(S, '  Sonnenweg  ', 2));
    await fn0('remember with a long name and no index', 'rememberClosedSpace', { spaceId: S2, name: 'x'.repeat(250), listIndex: -1 }, () => sd.rememberClosedSpace(S2, 'x'.repeat(250), -1));
    await fn0('remember an unknown house', 'rememberClosedSpace', { spaceId: 'space-x', name: 'X', listIndex: 0 }, () => sd.rememberClosedSpace('space-x', 'X', 0));
    await fn0('closed here', 'isClosedHere', { spaceId: S }, () => sd.isClosedHere(S));
    await fn0('not closed here', 'isClosedHere', { spaceId: 'space-x' }, () => sd.isClosedHere('space-x'));
    await fn0('set pending on the second', 'setDeathPending', { spaceId: S2, recipients: ['m4'] }, () => sd.setDeathPending(S2, ['m4']));
    await fn0('closing rows', 'closingSpaces', { myDeviceId: F.deviceId }, () => sd.closingSpaces(F.deviceId));
    await fn0('closing rows of another device', 'closingSpaces', { myDeviceId: 'other' }, () => sd.closingSpaces('other'));
    await fn0('closing rows, no device', 'closingSpaces', { myDeviceId: null }, () => sd.closingSpaces(null));
    await fn0('hide the row', 'hideClosingSpace', { spaceId: S }, () => sd.hideClosingSpace(S));
    await fn0('hide it again', 'hideClosingSpace', { spaceId: S }, () => sd.hideClosingSpace(S));
    await fn0('closing rows after hiding', 'closingSpaces', { myDeviceId: F.deviceId }, () => sd.closingSpaces(F.deviceId));
    await fn0('clear purge', 'clearPurgePending', { spaceId: S }, () => sd.clearPurgePending(S));
    await fn0('clear purge again', 'clearPurgePending', { spaceId: S }, () => sd.clearPurgePending(S));
    await fn0('no purge owed', 'hasPendingSpacePurges', {}, () => sd.hasPendingSpacePurges());

    // ── a damaged book stays dead (fail closed) ─────────────────────────────
    const book = ls.getItem(BOOK)!;
    const withBroken = JSON.stringify({ ...JSON.parse(book), 'space-broken': { death: { v: 1 } }, 'space-mismatch': { death: { ...byF, space_id: S2 } }, 'space-null': null });
    ls.setItem(BOOK, withBroken);
    await fn0('a broken row is dead', 'isSpaceDead', { spaceId: 'space-broken' }, () => sd.isSpaceDead('space-broken'));
    await fn0('a mismatched row is dead', 'isSpaceDead', { spaceId: 'space-mismatch' }, () => sd.isSpaceDead('space-mismatch'));
    await fn0('a null row is dead', 'isSpaceDead', { spaceId: 'space-null' }, () => sd.isSpaceDead('space-null'));
    await fn0('a broken row is no proof', 'getSpaceDeath', { spaceId: 'space-broken' }, () => sd.getSpaceDeath('space-broken'));
    await fn0('a save keeps the broken rows', 'setDeathPending', { spaceId: S, recipients: ['m5'] }, () => sd.setDeathPending(S, ['m5']));
    await fn0('a broken row healed by a real death', 'recordSpaceDeath', { death: { ...byF, space_id: 'space-broken' } }, () => sd.recordSpaceDeath({ ...byF, space_id: 'space-broken' } as never));
    ls.setItem(BOOK, `{"${S}": kaputt`);
    await fn0('an unreadable book: its house is dead', 'isSpaceDead', { spaceId: S }, () => sd.isSpaceDead(S));
    await fn0('an unreadable book: another house lives', 'isSpaceDead', { spaceId: 'space-y' }, () => sd.isSpaceDead('space-y'));
    await fn0('an unreadable book kept on a save', 'recordSpaceDeath', { death: { ...byF, space_id: 'space-y' } }, () => sd.recordSpaceDeath({ ...byF, space_id: 'space-y' } as never));
    await fn0('the kept text still names the house', 'isSpaceDead', { spaceId: S }, () => sd.isSpaceDead(S));
    ls.setItem(BOOK, JSON.stringify({ __damaged: ['{"space-z":1', 5, ''], [S]: { death: byF, pending: ['a', 'a', 7, ''], purgePending: 'yes', closedName: '   ', listIndex: 1.5, closedHere: 1, hidden: true, forwardedAt: 5 } }));
    await fn0('a damaged list read back', 'isSpaceDead', { spaceId: 'space-z' }, () => sd.isSpaceDead('space-z'));
    await fn0('a record\'s junk fields cleaned', 'pendingDeathDeliveries', {}, () => sd.pendingDeathDeliveries());
    await fn0('a save writes the cleaned record', 'setPurgePending', { spaceId: S }, () => sd.setPurgePending(S));
    ls.setItem(BOOK, '[1,2]');
    await fn0('a list as the book', 'isSpaceDead', { spaceId: '1' }, () => sd.isSpaceDead('1'));
    ls.setItem(BOOK, 'null');
    await fn0('null as the book', 'listSpaceDeaths', {}, () => sd.listSpaceDeaths());
    ls.setItem(BOOK, JSON.stringify({ '': { death: byF } }));
    await fn0('an empty key', 'listSpaceDeaths', {}, () => sd.listSpaceDeaths());

    for (const k of [BOOK, 'aregoland_spaces']) ls.removeItem(k);
    actAs(null, null);
    return {
      note: 'Card 6 house death (4011e): every case is one web function of space-death.ts with its arguments (args, each JSON text), the moment (now), the stores before (seed), this device for the signing path (device: signer, sibling persona, cert, hausDeviceId), the strings it signed (signed), its answer (ret, JSON text or "throws <name>"), the events it fired (events) and the death book after (book).',
      people: Object.fromEntries(Object.entries({ F, F2, M, X }).map(([k, p]) => [k, { id: p.deviceId }])),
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
  if (!Array.isArray(doc.cases) || doc.cases.length < 106) problems.push('house-death: fewer cases than written');
  if (!doc.cases.some((c) => c.fn === 'createSpaceDeath' && typeof c.ret === 'string' && c.ret.startsWith('{'))) problems.push('house-death: no death signed');
  return problems;
}
