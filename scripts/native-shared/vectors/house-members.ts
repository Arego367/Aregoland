/**
 * House member-record vectors (N2, 4010e; card 6 part 3e „member records"):
 * written by the web app's own functions in `space-member-al-id.ts`,
 * `space-roster-contact-al-id.ts`, `space-member-name.ts`,
 * `space-member-seen.ts`, `space-member-cleanup.ts`, `space-member-bundles.ts`,
 * `space-bundle-exchange.ts` and `space-al-id-grant.ts` — what a member says
 * about itself in a house (its AL-ID, its name, „I was here") and how it is
 * taken in, the founder's clean-up of members who are gone, the pre-key
 * bundles that ride in the roster and on the meta line, and the house's own
 * AL-H-ID the founder signs.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`), the moment it ran (`now`), the stores before (`seed`)
 * and after (`stores`, text or `null`) and its answer (`ret`, JSON text, or
 * `throws <name>`). What the function read of this device stands in `device`
 * (its id in the house, its AL-ID, its profile name, and for a record it signs
 * the signer, sibling and certificate as JSON text) and the strings it signed
 * in `signed`. A case that sends answers `{…, stamped: <stores right after
 * the stamp>, sent}`; in this rig every send fails (no line), so `stores` is
 * the state after the stamp was rolled back. A bundle case lists in `known`
 * the bundles this device had learned before (device id → account signature);
 * the file's `genuine` table says for every offer the cases use whether
 * `verifyPeerBundle` takes it for its expected device.
 *
 * Since 4010e these functions are adapters over the core
 * (`core/src/cards/house/member_records.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_members.rs`). The ECDSA signatures come from the
 * writer's deterministic nonce (`env.ts`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

/** The stores a case reads and writes. */
const STORES = ['aregoland_spaces', 'aregoland_contacts'];

export async function build() {
  const env = installEnv('house-members-4010e');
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
  const events: string[] = [];
  win.dispatchEvent = (e: Event) => { events.push(`${e.type}${(e as CustomEvent).detail ? ` ${JSON.stringify((e as CustomEvent).detail)}` : ''}`); return true; };
  const realFetch = g.fetch;
  g.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const alIdMod = await import('../../../src/app/lib/space-member-al-id');
    const contactMod = await import('../../../src/app/lib/space-roster-contact-al-id');
    const nameMod = await import('../../../src/app/lib/space-member-name');
    const seenMod = await import('../../../src/app/lib/space-member-seen');
    const cleanup = await import('../../../src/app/lib/space-member-cleanup');
    const bundles = await import('../../../src/app/lib/space-member-bundles');
    const exch = await import('../../../src/app/lib/space-bundle-exchange');
    const grant = await import('../../../src/app/lib/space-al-id-grant');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
    const { furtherIdentityOfDevice, writeIdentityKeys } = await import('../../../src/app/lib/identities/keys');
    const registry = await import('../../../src/app/lib/identities/registry');
    const { ownAlIdAs, ownShareableNameAs } = await import('../../../src/app/lib/app-helpers');
    const { founderSiblingPersona } = await import('../../../src/app/lib/founder-signing');
    const { canonicalBundleString } = await import('../../../src/app/lib/signal/key-manager');
    const peerStore = await import('../../../src/app/lib/signal/peer-bundle-store');
    const { KeyHelper } = await import('@privacyresearch/libsignal-protocol-typescript');
    const ls = globalThis.localStorage;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
    };
    const actAs = async (p: Person | null) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_al_id']) ls.removeItem(k);
      if (!p) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-members vectors: no cert');
    };
    const F = await person();
    const M = await person();
    const X = await person();
    const S = 'space-4010-members';
    const S2 = 'space-4010-verein';
    const SP = 'space-4010-profil';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const HOUR = 3_600_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();

    // A profile of this device that is bound to one house (3301): its own device and AL-ID.
    const P = 'AC-PPPP-4010-0000-0000-0000-0001';
    writeIdentityKeys({ identityId: 'profile-P', deviceId: P, publicKeyJwk: { kty: 'EC', x: 'p' }, privateKeyJwk: { kty: 'EC', d: 'p' }, eudiHash: 'h', profileRoot: P, accountSecret: null } as never);
    registry.putIdentity({ id: 'profile-P', deviceIds: [P], alId: 'AL-PIA-0007', nickname: 'Pia S.', avatar: null, createdAt: '2026-01-01T00:00:00.000Z', hidden: false } as never);
    registry.bindIdentity('profile-P', 'haus', SP);

    const member = (id: string, extra: Record<string, unknown> = {}) => ({ deviceId: id, displayName: 'N', role: 'member', roles: ['member'], joinedAt: iso(NOW - 30 * DAY), updatedAt: iso(NOW - 30 * DAY), ...extra });
    const house = (extra: Record<string, unknown> = {}) => ({
      id: S, name: 'Haus', founderId: F.deviceId,
      members: [
        member(F.deviceId, { role: 'founder', roles: ['founder'], displayName: 'Fritz', lastSeen: iso(NOW - 2 * DAY) }),
        member(M.deviceId, { displayName: 'Mia', alId: 'AL-MIA-0001', alIdAt: iso(NOW - 10 * DAY), lastSeen: iso(NOW - 400 * DAY), memberDevices: { devices: [{ deviceId: M.deviceId }, { deviceId: 'm-tablet' }] } }),
        member('anna', { displayName: 'Anna', alId: 'AL-ANNA-0001', alIdAt: iso(NOW - 20 * DAY), lastSeen: iso(NOW - 200 * DAY) }),
        member('ben', { displayName: 'Ben', lastSeen: iso(NOW - 100 * DAY) }),
        member('cara', { displayName: 'Cara' }),
        member('dora', { displayName: 'Dora', role: 'admin', roles: ['admin', 'founder'], lastSeen: iso(NOW - 500 * DAY) }),
        member('emil', { displayName: '', lastSeen: 'gestern' }),
      ],
      removedMembers: [{ deviceId: 'gone-1', removedAt: iso(NOW - DAY) }],
      ...extra,
    });
    const verein = { id: S2, name: 'Verein', founderId: F.deviceId, joinIdentityRequirement: 'fullName', members: [member(F.deviceId, { role: 'founder', roles: ['founder'] }), member(M.deviceId, { displayName: 'Mia Muster' })] };
    const profil = { id: SP, name: 'Schach', founderId: F.deviceId, members: [member(F.deviceId, { role: 'founder', roles: ['founder'] }), member(P, { displayName: 'Pia', lastSeen: iso(NOW - DAY) })] };
    const spacesText = (list: unknown[]) => JSON.stringify(list);
    const allHouses = () => spacesText([house(), verein, profil]);
    const contactsText = JSON.stringify([
      { deviceId: M.deviceId, displayName: 'Mia', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z' },
      { deviceId: 'anna', displayName: 'Anna', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z', alId: 'AL-ANNA-0001' },
    ]);

    // ── the bundles (real libsignal material, signed by the account key) ──
    const b64 = (buf: ArrayBuffer) => Buffer.from(new Uint8Array(buf)).toString('base64');
    interface Bundled { deviceId: string; offer: { publicKeyJwk: JsonWebKey; bundle: Record<string, unknown> }; sign: (data: string) => Promise<string> }
    const bundled = async (spk = 1): Promise<Bundled> => {
      const keys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const deviceId = await deriveDeviceIdFromJwk(keys.publicKeyJwk);
      const idk = await KeyHelper.generateIdentityKeyPair();
      const pre = await KeyHelper.generateSignedPreKey(idk, spk);
      const unsigned = { v: 1, deviceId, signalIdentityKey: b64(idk.pubKey), registrationId: 4010 + spk, signedPreKeyId: spk, signedPreKey: b64(pre.keyPair.pubKey), signedPreKeySignature: b64(pre.signature) };
      const accountSig = await signData({ privateKeyJwk: keys.privateKeyJwk! } as never, canonicalBundleString(unsigned as never));
      return { deviceId, offer: { publicKeyJwk: keys.publicKeyJwk, bundle: { ...unsigned, accountSig } }, sign: (d) => signData({ privateKeyJwk: keys.privateKeyJwk! } as never, d) };
    };
    const B1 = await bundled(1);
    const B1b = { ...B1, offer: { ...B1.offer, bundle: { ...(await bundled(2)).offer.bundle, deviceId: B1.deviceId } } };
    // B1's own second bundle (another signed pre-key), genuinely signed.
    const B1two = await (async () => {
      const idk = await KeyHelper.generateIdentityKeyPair();
      const pre = await KeyHelper.generateSignedPreKey(idk, 7);
      const unsigned = { v: 1, deviceId: B1.deviceId, signalIdentityKey: b64(idk.pubKey), registrationId: 4017, signedPreKeyId: 7, signedPreKey: b64(pre.keyPair.pubKey), signedPreKeySignature: b64(pre.signature) };
      return { publicKeyJwk: B1.offer.publicKeyJwk, bundle: { ...unsigned, accountSig: await B1.sign(canonicalBundleString(unsigned as never)) } };
    })();
    const B2 = await bundled(3);
    const B3 = await bundled(4);
    const forgedSig = { ...B1.offer, bundle: { ...B1.offer.bundle, signedPreKeyId: 99 } };
    const foreignKey = { publicKeyJwk: B2.offer.publicKeyJwk, bundle: B1.offer.bundle };
    const oldVersion = { ...B1.offer, bundle: { ...B1.offer.bundle, v: 2 } };
    void B1b;
    const offers: unknown[] = [B1.offer, B1two, B2.offer, B3.offer, forgedSig, foreignKey, oldVersion, { publicKeyJwk: {}, bundle: {} }];
    const bundleIds = [B1.deviceId, B2.deviceId, B3.deviceId, 'stranger'];
    const genuine: Array<{ id: string; offer: unknown; ok: boolean }> = [];
    for (const id of bundleIds) for (const o of offers) {
      const oo = o as { publicKeyJwk: JsonWebKey; bundle: never };
      genuine.push({ id, offer: o, ok: exch.isPeerBundleOffer(o) ? await peerStore.verifyPeerBundle(id, oo.publicKeyJwk, oo.bundle) : false });
    }

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };
    const snapshot = () => Object.fromEntries(STORES.map((k) => [k, ls.getItem(k)]));

    /** One web function: as `p`, on `seed`, at `now`. */
    const add = async (name: string, fn: string, as: Person | null, args: Record<string, unknown>, run: () => unknown,
      o: { seed?: Record<string, string | null>; now?: number; space?: string | null; known?: Array<[string, unknown]>; alId?: string } = {}) => {
      clock = o.now ?? NOW;
      await actAs(as);
      if (o.alId) ls.setItem('aregoland_al_id', o.alId);
      for (const k of STORES) ls.removeItem(k);
      const seed = { aregoland_spaces: allHouses(), ...(o.seed ?? {}) };
      for (const [k, v] of Object.entries(seed)) if (v !== null) ls.setItem(k, v);
      for (const id of bundleIds) await peerStore.forgetLearnedBundle(id);
      const known: Record<string, string> = {};
      for (const [id, offer] of o.known ?? []) {
        const of = offer as { bundle: never };
        await peerStore.storeLearnedBundle(id, of.bundle);
        known[id] = (of.bundle as { accountSig: string }).accountSig;
      }
      events.length = 0;
      const spaceId = o.space === undefined ? S : o.space;
      const identity = hausIdentity(spaceId);
      const me = identity?.deviceId ?? null;
      const device: Record<string, unknown> = {
        me: J(me),
        alId: J(me ? ownAlIdAs(me) : null),
        profile: J(!!(me && furtherIdentityOfDevice(me))),
        name: J(me ? ownShareableNameAs(me) : null),
        signer: identity && as ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        sibling: J(identity && as && identity.deviceId !== F.deviceId ? founderSiblingPersona(spaceId ?? '', F.deviceId) : null),
        cert: identity && as ? await ensureAccountKeyCert({ allowTouch: false }, identity.deviceId) : null,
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
      const ret = await answer(run);
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      cases.push({ name, fn, args: argText(args), now: clock, seed, known, device, signed, ret, stores: snapshot(), events: events.slice() });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };
    /** A sending function: its answer, the stores right after the stamp, and whether it was sent. */
    const sending = (run: () => { stamped: boolean; announcedTo: string | null; sent?: Promise<boolean> }) => async () => {
      const r = run();
      const stamped = snapshot();
      const sent = r.sent ? await r.sent : undefined;
      return { stamped: r.stamped, announcedTo: r.announcedTo, ...(r.sent ? { sent } : {}), stores: stamped };
    };

    // ── what a member says about itself ──────────────────────────────────────
    for (const v of [{ kind: 'space-member-al-id' }, { kind: 'space-member-name' }, { kind: 'space-member-seen' }, null, 'space-member-al-id', { kind: 5 }]) {
      await add(`kind: al-id ${JSON.stringify(v)}`, 'isSpaceMemberAlIdMessage', null, { payload: v }, () => alIdMod.isSpaceMemberAlIdMessage(v));
      await add(`kind: name ${JSON.stringify(v)}`, 'isSpaceMemberNameMessage', null, { payload: v }, () => nameMod.isSpaceMemberNameMessage(v));
      await add(`kind: seen ${JSON.stringify(v)}`, 'isSpaceMemberSeenMessage', null, { payload: v }, () => seenMod.isSpaceMemberSeenMessage(v));
    }

    // publishSpaceAlId — the member tells the founder; the founder only stamps.
    await add('al-id: a member without an AL-ID in its entry announces', 'publishSpaceAlId', M, { spaceId: S }, sending(() => alIdMod.publishSpaceAlId(S)), { alId: 'AL-MIA-0002' });
    await add('al-id: already right', 'publishSpaceAlId', M, { spaceId: S }, sending(() => alIdMod.publishSpaceAlId(S)), { alId: 'AL-MIA-0001' });
    await add('al-id: right but no stamp', 'publishSpaceAlId', M, { spaceId: S }, sending(() => alIdMod.publishSpaceAlId(S)),
      { alId: 'AL-MIA-0001', seed: { aregoland_spaces: spacesText([house({ members: [member(F.deviceId, { role: 'founder', roles: ['founder'] }), member(M.deviceId, { alId: 'AL-MIA-0001' })] })]) } });
    await add('al-id: the founder only stamps', 'publishSpaceAlId', F, { spaceId: S }, sending(() => alIdMod.publishSpaceAlId(S)), { alId: 'AL-FRITZ-01' });
    await add('al-id: no AL-ID yet', 'publishSpaceAlId', M, { spaceId: S }, sending(() => alIdMod.publishSpaceAlId(S)));
    await add('al-id: a malformed AL-ID', 'publishSpaceAlId', M, { spaceId: S }, sending(() => alIdMod.publishSpaceAlId(S)), { alId: 'AL MIA!' });
    await add('al-id: an unknown house', 'publishSpaceAlId', M, { spaceId: 'unknown' }, sending(() => alIdMod.publishSpaceAlId('unknown')), { alId: 'AL-MIA-0002', space: 'unknown' });
    await add('al-id: not in the roster', 'publishSpaceAlId', X, { spaceId: S }, sending(() => alIdMod.publishSpaceAlId(S)), { alId: 'AL-XAVER-1' });
    await add('al-id: no house id', 'publishSpaceAlId', M, { spaceId: '' }, sending(() => alIdMod.publishSpaceAlId('')), { alId: 'AL-MIA-0002', space: '' });
    await add('al-id: a profile announces its own AL-ID', 'publishSpaceAlId', M, { spaceId: SP }, sending(() => alIdMod.publishSpaceAlId(SP)), { alId: 'AL-MIA-0002', space: SP });
    await add('al-id: a house without founder', 'publishSpaceAlId', M, { spaceId: S }, sending(() => alIdMod.publishSpaceAlId(S)),
      { alId: 'AL-MIA-0002', seed: { aregoland_spaces: spacesText([house({ founderId: undefined })]) } });
    await add('al-id: broken store', 'publishSpaceAlId', M, { spaceId: S }, sending(() => alIdMod.publishSpaceAlId(S)), { alId: 'AL-MIA-0002', seed: { aregoland_spaces: '{x' } });
    await add('al-id: a future own stamp holds the newer one back', 'publishSpaceAlId', M, { spaceId: S }, sending(() => alIdMod.publishSpaceAlId(S)),
      { alId: 'AL-MIA-0002', seed: { aregoland_spaces: spacesText([house({ members: [member(F.deviceId, { role: 'founder', roles: ['founder'] }), member(M.deviceId, { alId: 'AL-MIA-0001', alIdAt: iso(NOW + DAY) })] })]) } });

    // applyIncomingMemberAlId — at the founder.
    const alMsg = (extra: Record<string, unknown> = {}) => ({ kind: 'space-member-al-id', space_id: S, device_id: M.deviceId, al_id: 'AL-MIA-0002', al_id_at: iso(NOW - HOUR), ...extra });
    const incAl = (label: string, payload: unknown, sender: string, o: { seed?: Record<string, string | null> } = {}) =>
      add(`al-id in: ${label}`, 'applyIncomingMemberAlId', F, { payload, senderDeviceId: sender }, () => alIdMod.applyIncomingMemberAlId(payload as never, sender),
        { seed: { aregoland_contacts: contactsText, ...(o.seed ?? {}) }, space: (payload as { space_id?: unknown })?.space_id as string ?? null });
    await incAl('a member\'s own', alMsg(), M.deviceId);
    await incAl('about somebody else', alMsg(), 'anna');
    await incAl('no sender', alMsg(), '');
    await incAl('an older stamp', alMsg({ al_id_at: iso(NOW - 20 * DAY) }), M.deviceId);
    await incAl('the same id, older stamp', alMsg({ al_id: 'AL-MIA-0001', al_id_at: iso(NOW - 20 * DAY) }), M.deviceId);
    await incAl('the same id, newer stamp', alMsg({ al_id: 'AL-MIA-0001' }), M.deviceId);
    await incAl('from the future', alMsg({ al_id_at: iso(NOW + DAY) }), M.deviceId);
    await incAl('just inside the tolerance', alMsg({ al_id_at: iso(NOW + 4 * 60_000) }), M.deviceId);
    await incAl('somebody else\'s AL-ID (a double)', alMsg({ al_id: 'al-anna-0001' }), M.deviceId);
    await incAl('a malformed AL-ID', alMsg({ al_id: 'AL MIA' }), M.deviceId);
    await incAl('trimmed', alMsg({ al_id: '  AL-MIA-0003 ' }), M.deviceId);
    await incAl('an unreadable stamp', alMsg({ al_id_at: 'gestern' }), M.deviceId);
    await incAl('another house', alMsg({ space_id: S2 }), M.deviceId);
    await incAl('an unknown house', alMsg({ space_id: 'unknown' }), M.deviceId);
    await incAl('a stranger with a known house id', { ...alMsg(), device_id: X.deviceId }, X.deviceId);
    await incAl('no space id', alMsg({ space_id: 5 }), M.deviceId);
    await incAl('my own', { ...alMsg(), device_id: F.deviceId }, F.deviceId);
    await incAl('not a contact', { ...alMsg(), device_id: 'ben', al_id: 'AL-BEN-0001' }, 'ben');
    await incAl('a contact with an AL-ID keeps it', { ...alMsg(), device_id: 'anna', al_id: 'AL-ANNA-0002', al_id_at: iso(NOW) }, 'anna');
    await incAl('the store cannot be read', alMsg(), M.deviceId, { seed: { aregoland_spaces: '[5' } });

    // the roster's AL-IDs into the contacts
    const roster = [{ deviceId: M.deviceId, alId: 'AL-MIA-0009' }, { deviceId: 'anna', alId: 'AL-ANNA-0009' }, null, { deviceId: 'ben', alId: 'AL-BEN-0001' }, { deviceId: M.deviceId, alId: 'AL-MIA-0010' }];
    for (const [label, members, opts] of [
      ['first hand', roster, { authenticatedSender: M.deviceId }], ['second hand fills nothing', roster, {}], ['a contact that has one', roster, { authenticatedSender: 'anna' }],
      ['not a contact', roster, { authenticatedSender: 'ben' }], ['a malformed one', [{ deviceId: M.deviceId, alId: 'x y' }], { authenticatedSender: M.deviceId }],
      ['nothing', null, { authenticatedSender: M.deviceId }], ['empty', [], { authenticatedSender: M.deviceId }], ['without options', roster, undefined],
    ] as Array<[string, unknown, unknown]>) {
      await add(`contacts: ${label}`, 'adoptRosterAlIdsIntoContacts', F, { members, opts }, () => contactMod.adoptRosterAlIdsIntoContacts(members as never, opts as never), { seed: { aregoland_contacts: contactsText } });
    }
    await add('contacts: no contacts', 'adoptRosterAlIdsIntoContacts', F, { members: roster, opts: { authenticatedSender: M.deviceId } }, () => contactMod.adoptRosterAlIdsIntoContacts(roster as never, { authenticatedSender: M.deviceId }));
    await add('contacts: the stored houses', 'adoptStoredRosterAlIdsIntoContacts', F, {}, () => contactMod.adoptStoredRosterAlIdsIntoContacts(), { seed: { aregoland_contacts: contactsText } });

    // publishSpaceMemberName / applyIncomingMemberName
    await add('name: the profile announces its nickname', 'publishSpaceMemberName', M, { spaceId: SP }, sending(() => nameMod.publishSpaceMemberName(SP)), { space: SP });
    await add('name: the page\'s own house', 'publishSpaceMemberName', M, { spaceId: S }, sending(() => nameMod.publishSpaceMemberName(S)));
    await add('name: already the name', 'publishSpaceMemberName', M, { spaceId: SP }, sending(() => nameMod.publishSpaceMemberName(SP)),
      { space: SP, seed: { aregoland_spaces: spacesText([{ ...profil, members: [profil.members[0], member(P, { displayName: 'Pia S.' })] }]) } });
    await add('name: no name in the entry', 'publishSpaceMemberName', M, { spaceId: SP }, sending(() => nameMod.publishSpaceMemberName(SP)),
      { space: SP, seed: { aregoland_spaces: spacesText([{ ...profil, members: [profil.members[0], member(P, { displayName: '' })] }]) } });
    await add('name: a full-name house', 'publishSpaceMemberName', M, { spaceId: SP }, sending(() => nameMod.publishSpaceMemberName(SP)),
      { space: SP, seed: { aregoland_spaces: spacesText([{ ...profil, joinIdentityRequirement: 'fullName' }]) } });
    await add('name: the profile is the founder', 'publishSpaceMemberName', M, { spaceId: SP }, sending(() => nameMod.publishSpaceMemberName(SP)),
      { space: SP, seed: { aregoland_spaces: spacesText([{ ...profil, founderId: P }]) } });
    await add('name: a newer stamp stands', 'publishSpaceMemberName', M, { spaceId: SP }, sending(() => nameMod.publishSpaceMemberName(SP)),
      { space: SP, seed: { aregoland_spaces: spacesText([{ ...profil, members: [profil.members[0], member(P, { displayName: 'Pia', displayNameAt: iso(NOW + HOUR) })] }]) } });
    const nameMsg = (extra: Record<string, unknown> = {}) => ({ kind: 'space-member-name', space_id: S, device_id: M.deviceId, display_name: 'Mia S.', name_at: iso(NOW - HOUR), ...extra });
    const incName = (label: string, payload: unknown, sender: string, seed?: Record<string, string>) =>
      add(`name in: ${label}`, 'applyIncomingMemberName', F, { payload, senderDeviceId: sender }, () => nameMod.applyIncomingMemberName(payload as never, sender),
        { seed, space: (payload as { space_id?: unknown })?.space_id as string ?? null });
    await incName('a member\'s own', nameMsg(), M.deviceId);
    await incName('about somebody else', nameMsg(), 'anna');
    await incName('trimmed', nameMsg({ display_name: '  Mia S.  ' }), M.deviceId);
    await incName('empty', nameMsg({ display_name: '   ' }), M.deviceId);
    await incName('too long', nameMsg({ display_name: 'x'.repeat(201) }), M.deviceId);
    await incName('just long enough', nameMsg({ display_name: 'x'.repeat(200) }), M.deviceId);
    await incName('not text', nameMsg({ display_name: 5 }), M.deviceId);
    await incName('a full-name house', nameMsg({ space_id: S2 }), M.deviceId);
    await incName('an entry without a name', { ...nameMsg(), device_id: 'emil' }, 'emil');
    await incName('the same name, newer', nameMsg({ display_name: 'Mia' }), M.deviceId);
    await incName('an older stamp than stored', nameMsg(), M.deviceId,
      { aregoland_spaces: spacesText([house({ members: [member(M.deviceId, { displayName: 'Mia', displayNameAt: iso(NOW) })] })]) });
    await incName('from the future', nameMsg({ name_at: iso(NOW + DAY) }), M.deviceId);
    await incName('an unreadable stamp', nameMsg({ name_at: 'nie' }), M.deviceId);
    await incName('my own', { ...nameMsg(), device_id: F.deviceId }, F.deviceId);
    await incName('a stranger', { ...nameMsg(), device_id: X.deviceId }, X.deviceId);
    await incName('no house id', nameMsg({ space_id: '' }), M.deviceId);

    // markSpaceVisited / applyIncomingMemberSeen / daysSinceLastSeen
    await add('seen: a member opens the house', 'markSpaceVisited', M, { spaceId: S }, sending(() => seenMod.markSpaceVisited(S)));
    await add('seen: from its second device', 'markSpaceVisited', null, { spaceId: S }, sending(() => seenMod.markSpaceVisited(S)),
      { seed: { aregoland_identity: JSON.stringify({ deviceId: 'm-tablet', displayName: 'T' }) } });
    await add('seen: fresh enough', 'markSpaceVisited', M, { spaceId: S }, sending(() => seenMod.markSpaceVisited(S)),
      { seed: { aregoland_spaces: spacesText([house({ members: [member(F.deviceId, { role: 'founder', roles: ['founder'] }), member(M.deviceId, { lastSeen: iso(NOW - 5 * HOUR) })] })]) } });
    await add('seen: just over six hours', 'markSpaceVisited', M, { spaceId: S }, sending(() => seenMod.markSpaceVisited(S)),
      { seed: { aregoland_spaces: spacesText([house({ members: [member(F.deviceId, { role: 'founder', roles: ['founder'] }), member(M.deviceId, { lastSeen: iso(NOW - 6 * HOUR) })] })]) } });
    await add('seen: the founder only stamps', 'markSpaceVisited', F, { spaceId: S }, sending(() => seenMod.markSpaceVisited(S)));
    await add('seen: not a member', 'markSpaceVisited', X, { spaceId: S }, sending(() => seenMod.markSpaceVisited(S)));
    await add('seen: an unknown house', 'markSpaceVisited', M, { spaceId: 'unknown' }, sending(() => seenMod.markSpaceVisited('unknown')), { space: 'unknown' });
    await add('seen: no house id', 'markSpaceVisited', M, { spaceId: '' }, sending(() => seenMod.markSpaceVisited('')), { space: '' });
    await add('seen: no identity', 'markSpaceVisited', null, { spaceId: S }, sending(() => seenMod.markSpaceVisited(S)));
    const seenMsg = (extra: Record<string, unknown> = {}) => ({ kind: 'space-member-seen', space_id: S, device_id: M.deviceId, last_seen: iso(NOW - HOUR), ...extra });
    for (const [label, payload, sender] of [
      ['a member\'s own', seenMsg(), M.deviceId], ['from its second device', seenMsg(), 'm-tablet'], ['for somebody else', seenMsg(), 'anna'],
      ['a device of nobody', seenMsg({ device_id: 'm-tablet' }), 'm-tablet'], ['older than stored', seenMsg({ last_seen: iso(NOW - 500 * DAY) }), M.deviceId],
      ['from the future', seenMsg({ last_seen: iso(NOW + DAY) }), M.deviceId], ['an unreadable stamp', seenMsg({ last_seen: 'bald' }), M.deviceId],
      ['no sender', seenMsg(), ''], ['no device', seenMsg({ device_id: '' }), M.deviceId], ['another house', seenMsg({ space_id: 'unknown' }), M.deviceId],
      ['a stranger', seenMsg({ device_id: X.deviceId }), X.deviceId], ['onto an unreadable stamp', seenMsg({ device_id: 'emil' }), 'emil'],
    ] as Array<[string, unknown, string]>) {
      await add(`seen in: ${label}`, 'applyIncomingMemberSeen', F, { payload, senderDeviceId: sender }, () => seenMod.applyIncomingMemberSeen(payload as never, sender));
    }
    for (const [label, m, now] of [
      ['two days', { lastSeen: iso(NOW - 2 * DAY) }, NOW], ['none', {}, NOW], ['unreadable', { lastSeen: 'x' }, NOW], ['in the future', { lastSeen: iso(NOW + DAY) }, NOW],
      ['just under a day', { lastSeen: iso(NOW - DAY + 1) }, NOW], ['the clock default', { lastSeen: iso(NOW - 3 * DAY) }, undefined],
    ] as Array<[string, unknown, number | undefined]>) {
      await add(`days: ${label}`, 'daysSinceLastSeen', null, { member: m, nowMs: now }, () => seenMod.daysSinceLastSeen(m as never, now));
    }
    await add('seen: the beat', 'MEMBER_SEEN_REFRESH_MS', null, {}, () => seenMod.MEMBER_SEEN_REFRESH_MS);

    // ── the founder's clean-up ───────────────────────────────────────────────
    const roll = house().members;
    for (const [label, a] of [
      ['a year', { members: roll, thresholdDays: 365, founderId: F.deviceId, selfDeviceId: F.deviceId, nowMs: NOW }],
      ['ninety days', { members: roll, thresholdDays: 90, founderId: F.deviceId, selfDeviceId: F.deviceId, nowMs: NOW }],
      ['no guards', { members: roll, thresholdDays: 90, nowMs: NOW }],
      ['myself', { members: roll, thresholdDays: 90, founderId: F.deviceId, selfDeviceId: M.deviceId, nowMs: NOW }],
      ['with junk', { members: [...roll, null, { deviceId: '' }, { deviceId: 'old', lastSeen: iso(NOW - 900 * DAY) }], thresholdDays: 180, founderId: F.deviceId, nowMs: NOW }],
      ['the clock default', { members: roll, thresholdDays: 90, founderId: F.deviceId }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`cleanup candidates: ${label}`, 'collectCleanupCandidates', null, { args: a }, () => cleanup.collectCleanupCandidates(a as never));
    }
    for (const [label, a] of [
      ['guest and remove', { members: roll, removedMembers: house().removedMembers, decisions: { anna: 'guest', ben: 'remove', [M.deviceId]: 'keep' }, founderId: F.deviceId, selfDeviceId: F.deviceId, nowMs: NOW }],
      ['the guarded stay', { members: roll, decisions: { [F.deviceId]: 'remove', dora: 'guest', cara: 'remove' }, founderId: F.deviceId, selfDeviceId: 'cara', nowMs: NOW }],
      ['an unknown action', { members: roll, decisions: { anna: 'ban', ben: 'remove' }, founderId: F.deviceId, nowMs: NOW }],
      ['remove again', { members: roll, removedMembers: [{ deviceId: 'ben', removedAt: iso(NOW - 9 * DAY) }], decisions: { ben: 'remove' }, nowMs: NOW }],
      ['the clock default', { members: roll, decisions: { anna: 'guest' }, founderId: F.deviceId }],
      ['nothing decided', { members: roll, decisions: {} }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`cleanup apply: ${label}`, 'applyMemberCleanup', null, { args: a }, () => cleanup.applyMemberCleanup(a as never));
    }
    await add('cleanup: the periods', 'CLEANUP_THRESHOLD_DAYS', null, {}, () => cleanup.CLEANUP_THRESHOLD_DAYS);

    // ── the bundles in the roster ────────────────────────────────────────────
    const entries = (m: Map<string, unknown>) => [...m.entries()];
    for (const [label, local, incoming, known] of [
      ['learned from the roster', [{ deviceId: B2.deviceId }], [{ deviceId: B1.deviceId, signalBundle: B1.offer }, { deviceId: B2.deviceId, signalBundle: B2.offer }], []],
      ['the local one stays', [{ deviceId: B1.deviceId, signalBundle: B1.offer }], [{ deviceId: B1.deviceId, signalBundle: forgedSig }], [[B1.deviceId, B1.offer]]],
      ['the same one costs nothing', [{ deviceId: B1.deviceId, signalBundle: B1.offer }], [{ deviceId: B1.deviceId, signalBundle: B1.offer }], [[B1.deviceId, B1.offer]]],
      ['a genuine other one', [{ deviceId: B1.deviceId, signalBundle: B1.offer }], [{ deviceId: B1.deviceId, signalBundle: B1two }], [[B1.deviceId, B1.offer]]],
      ['a key of another', [], [{ deviceId: B1.deviceId, signalBundle: foreignKey }, { deviceId: 'stranger', signalBundle: B1.offer }], []],
      ['twice in one roster', [], [{ deviceId: B1.deviceId, signalBundle: B1.offer }, { deviceId: B1.deviceId, signalBundle: B1two }, { deviceId: B1.deviceId, signalBundle: B1.offer }], []],
      ['junk', [null, { deviceId: '' }], [null, { deviceId: B3.deviceId }, { deviceId: B3.deviceId, signalBundle: { publicKeyJwk: {}, bundle: {} } }, { deviceId: B3.deviceId, signalBundle: oldVersion }], []],
      ['nothing', undefined, undefined, []],
    ] as Array<[string, unknown, unknown, Array<[string, unknown]>]>) {
      await add(`best bundles: ${label}`, 'computeBestMemberBundles', null, { localMembers: local, incomingMembers: incoming }, async () => entries(await bundles.computeBestMemberBundles(local as never, incoming as never)), { known });
    }
    const proofs = new Map<string, unknown>([[M.deviceId, { devices: [{ deviceId: M.deviceId }, { deviceId: B1.deviceId }, { deviceId: B2.deviceId }, null, { deviceId: 5 }] }], ['anna', { devices: [{ deviceId: B3.deviceId }] }]]);
    const proofsArg = [...proofs.entries()];
    for (const [label, local, incoming, known] of [
      ['the founder\'s other devices', [{ deviceId: M.deviceId, deviceBundles: { [B3.deviceId]: B3.offer } }], [{ deviceId: M.deviceId, deviceBundles: { [B1.deviceId]: B1.offer, [B2.deviceId]: B2.offer, [B3.deviceId]: B3.offer } }], []],
      ['only listed devices', [], [{ deviceId: 'anna', deviceBundles: { [B1.deviceId]: B1.offer, [B3.deviceId]: B3.offer } }, { deviceId: 'ben', deviceBundles: { [B2.deviceId]: B2.offer } }], []],
      ['the same one costs nothing', [{ deviceId: M.deviceId, deviceBundles: { [B1.deviceId]: B1.offer } }], [{ deviceId: M.deviceId, deviceBundles: { [B1.deviceId]: B1.offer, [B2.deviceId]: forgedSig } }], [[B1.deviceId, B1.offer]]],
      ['junk', [null], [null, { deviceId: M.deviceId, deviceBundles: 'x' }, { deviceId: M.deviceId, deviceBundles: { [B1.deviceId]: { bundle: {} } } }], []],
    ] as Array<[string, unknown, unknown, Array<[string, unknown]>]>) {
      await add(`device bundles: ${label}`, 'computeBestDeviceBundles', null, { localMembers: local, incomingMembers: incoming, verifiedDevices: proofsArg },
        async () => entries(await bundles.computeBestDeviceBundles(local as never, incoming as never, proofs as never)), { known });
    }
    const merged = [
      { deviceId: B1.deviceId, signalBundle: B1two, memberDevices: { devices: [{ deviceId: B1.deviceId }, { deviceId: B2.deviceId }] }, deviceBundles: { [B2.deviceId]: B2.offer, old: B3.offer } },
      { deviceId: B2.deviceId },
      { deviceId: B3.deviceId, signalBundle: B3.offer },
    ];
    const best = [[B1.deviceId, B1.offer], [B2.deviceId, B2.offer]];
    for (const [label, dev] of [['without device bundles', undefined], ['with device bundles', [[B1.deviceId, { [B2.deviceId]: B2.offer, x: B3.offer }], [B3.deviceId, {}]]]] as Array<[string, unknown]>) {
      await add(`apply bundles: ${label}`, 'applyMemberBundles', null, { mergedMembers: merged, best, deviceBundles: dev },
        () => bundles.applyMemberBundles(merged as never, new Map(best as never), dev === undefined ? undefined : new Map(dev as never)));
    }
    for (const [label, sp, id, offer, seed] of [
      ['a new one', S, M.deviceId, B1.offer, undefined], ['the same one', S, M.deviceId, B1.offer, spacesText([house({ members: [member(M.deviceId, { signalBundle: B1.offer })] })])],
      ['not a member', S, X.deviceId, B1.offer, undefined], ['an unknown house', 'unknown', M.deviceId, B1.offer, undefined], ['no offer', S, M.deviceId, null, undefined],
      ['no house id', '', M.deviceId, B1.offer, undefined], ['broken store', S, M.deviceId, B1.offer, '{x'],
    ] as Array<[string, string, string, unknown, string | undefined]>) {
      await add(`remember bundle: ${label}`, 'rememberMemberBundle', null, { spaceId: sp, memberId: id, offer }, () => bundles.rememberMemberBundle(sp, id, offer as never), { seed: seed === undefined ? {} : { aregoland_spaces: seed } });
    }

    // ── the meta line ────────────────────────────────────────────────────────
    for (const v of [B1.offer, { publicKeyJwk: {}, bundle: {} }, { publicKeyJwk: null, bundle: {} }, { publicKeyJwk: {}, bundle: 'x' }, null, 'x']) {
      await add(`offer shape: ${JSON.stringify(v).slice(0, 40)}`, 'isPeerBundleOffer', null, { value: v }, () => exch.isPeerBundleOffer(v));
    }
    const idOf = (b: Bundled) => ({ deviceId: b.deviceId, publicKeyJwk: b.offer.publicKeyJwk });
    for (const [label, identity, bundle] of [
      ['own', idOf(B1), B1.offer.bundle], ['no identity', null, B1.offer.bundle], ['no bundle', idOf(B1), null], ['another device\'s bundle', idOf(B2), B1.offer.bundle],
      ['an old bundle form', idOf(B1), oldVersion.bundle], ['no key', { deviceId: B1.deviceId }, B1.offer.bundle],
    ] as Array<[string, unknown, unknown]>) {
      await add(`own offer: ${label}`, 'ownBundleOffer', null, { identity, bundle }, () => exch.ownBundleOffer(identity as never, bundle as never));
      for (const reply of [false, true]) await add(`frame: ${label}${reply ? ', reply' : ''}`, 'buildSpaceBundleFrame', null, { spaceId: S, identity, bundle, reply }, () => exch.buildSpaceBundleFrame(S, identity as never, bundle as never, reply));
    }
    await add('frame: no house', 'buildSpaceBundleFrame', null, { spaceId: '', identity: idOf(B1), bundle: B1.offer.bundle }, () => exch.buildSpaceBundleFrame('', idOf(B1) as never, B1.offer.bundle as never));
    await add('frame: the type', 'SPACE_BUNDLE_FRAME', null, {}, () => exch.SPACE_BUNDLE_FRAME);
    const frame = (b: Bundled, extra: Record<string, unknown> = {}) => ({ type: 'space-bundle', spaceId: S, responderId: b.deviceId, ...b.offer, ...extra });
    for (const v of [frame(B1), frame(B1, { type: 'x' }), frame(B1, { spaceId: '' }), frame(B1, { responderId: 5 }), { ...frame(B1), bundle: null }, null]) {
      await add(`frame shape: ${JSON.stringify(v)?.slice(0, 50)}`, 'isSpaceBundleFrame', null, { data: v }, () => exch.isSpaceBundleFrame(v));
    }
    const lineHouse = spacesText([house({ members: [member(F.deviceId, { role: 'founder', roles: ['founder'] }), member(B1.deviceId), member(B2.deviceId, { memberDevices: { devices: [{ deviceId: B2.deviceId }, { deviceId: B3.deviceId }] } })] })]);
    for (const [label, data, sp, me, known] of [
      ['a member announces', frame(B1), S, F.deviceId, []], ['a member answers', frame(B1, { reply: true }), S, F.deviceId, []],
      ['already known', frame(B1), S, F.deviceId, [[B1.deviceId, B1.offer]]], ['a new one of a known device', { ...frame(B1), bundle: B1two.bundle }, S, F.deviceId, [[B1.deviceId, B1.offer]]],
      ['a member\'s other device', frame(B3), S, F.deviceId, []], ['not in the roster', frame(B1, { responderId: 'stranger' }), S, F.deviceId, []],
      ['a forged signature', { ...frame(B1), bundle: forgedSig.bundle }, S, F.deviceId, []], ['a key of another', { ...frame(B1), publicKeyJwk: B2.offer.publicKeyJwk }, S, F.deviceId, []],
      ['another house', frame(B1, { spaceId: S2 }), S, F.deviceId, []], ['our own echo', frame(B1), S, B1.deviceId, []], ['no me', frame(B1), S, '', []],
      ['no house expected', frame(B1), '', F.deviceId, []], ['not a frame', { type: 'space-bundle' }, S, F.deviceId, []],
    ] as Array<[string, unknown, string, string, Array<[string, unknown]>]>) {
      await add(`accept frame: ${label}`, 'acceptSpaceBundleFrame', null, { data, expectedSpaceId: sp, myDeviceId: me }, () => exch.acceptSpaceBundleFrame(data, sp, me), { seed: { aregoland_spaces: lineHouse }, known });
    }
    await add('accept frame: the house unknown here', 'acceptSpaceBundleFrame', null, { data: frame(B1), expectedSpaceId: S, myDeviceId: F.deviceId }, () => exch.acceptSpaceBundleFrame(frame(B1), S, F.deviceId), { seed: { aregoland_spaces: null } });

    // ── the house's own AL-H-ID ──────────────────────────────────────────────
    const HID = 'AL-H-4010-0001';
    for (const v of [HID, '  AL-H-4010-0001 ', 'AL H', 5, null, 'AL-H-ÄÖÜ-1']) {
      await add(`normalize: ${JSON.stringify(v)}`, 'normalizeSpaceAlId', null, { raw: v }, () => grant.normalizeSpaceAlId(v));
    }
    for (const [label, a] of [
      ['the founder', { spaceId: S, alId: HID, founderId: F.deviceId, issuedAt: NOW - 10 * DAY }],
      ['monotone after a later one', { spaceId: S, alId: HID, founderId: F.deviceId, previousIssuedAt: NOW, issuedAt: NOW - DAY }],
      ['the clock', { spaceId: S, alId: ' AL-H-4010-0002 ', founderId: F.deviceId }],
      ['a malformed id', { spaceId: S, alId: 'AL H', founderId: F.deviceId }],
      ['no founder', { spaceId: S, alId: HID, founderId: '' }],
      ['previous not a number', { spaceId: S, alId: HID, founderId: F.deviceId, previousIssuedAt: 'x', issuedAt: NOW - DAY }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`al-h-id grant: ${label}`, 'createSpaceAlIdGrant', F, { args: a }, () => grant.createSpaceAlIdGrant(a as never));
    }
    await add('al-h-id grant: not the founder', 'createSpaceAlIdGrant', M, { args: { spaceId: S, alId: HID, founderId: F.deviceId } }, () => grant.createSpaceAlIdGrant({ spaceId: S, alId: HID, founderId: F.deviceId }));
    await add('al-h-id grant: no identity', 'createSpaceAlIdGrant', null, { args: { spaceId: S, alId: HID, founderId: F.deviceId } }, () => grant.createSpaceAlIdGrant({ spaceId: S, alId: HID, founderId: F.deviceId }));
    await actAs(F);
    clock = NOW;
    const gr = await grant.createSpaceAlIdGrant({ spaceId: S, alId: HID, founderId: F.deviceId, issuedAt: NOW - 10 * DAY });
    const grNew = await grant.createSpaceAlIdGrant({ spaceId: S, alId: 'AL-H-4010-0002', founderId: F.deviceId, issuedAt: NOW - DAY });
    const grOld = await grant.createSpaceAlIdGrant({ spaceId: S, alId: 'AL-H-4010-0000', founderId: F.deviceId, issuedAt: NOW - 200 * DAY });
    if (!gr || !grNew || !grOld) throw new Error('house-members vectors: no AL-H-ID grant');
    await add('al-h-id canonical', 'spaceAlIdCanonical', null, { g: gr }, () => grant.spaceAlIdCanonical(gr));
    const ex = { spaceId: S, founderId: F.deviceId, now: NOW };
    const forge = (k: string, v: unknown) => ({ ...gr, [k]: v });
    for (const [label, g0, e] of [
      ['genuine', gr, ex], ['another house', gr, { ...ex, spaceId: S2 }], ['another founder', gr, { ...ex, founderId: X.deviceId }], ['no founder known', gr, { ...ex, founderId: undefined }],
      ['forged id', forge('al_id', 'AL-H-9999-0001'), ex], ['a malformed id', forge('al_id', ' AL-H-4010-0001'), ex], ['stamp moved', forge('issued_at', NOW - 9 * DAY), ex],
      ['stamp not a number', forge('issued_at', 'x'), ex], ['from the future', gr, { ...ex, now: NOW - 10 * DAY - 6 * 60_000 }], ['too old', grOld, ex],
      ['just young enough', gr, { ...ex, now: NOW - 10 * DAY + 180 * DAY }], ['just too old', gr, { ...ex, now: NOW - 10 * DAY + 180 * DAY + 1 }],
      ['version', forge('v', 2), ex], ['null', null, ex], ['the clock', gr, { spaceId: S, founderId: F.deviceId }],
    ] as Array<[string, unknown, Record<string, unknown>]>) {
      await add(`al-h-id verify: ${label}`, 'verifySpaceAlIdGrant', null, { grant: g0, expected: e }, () => grant.verifySpaceAlIdGrant(g0 as never, e as never));
    }
    const sp = (extra: Record<string, unknown>) => ({ id: S, founderId: F.deviceId, alId: HID, alIdGrant: gr, ...extra });
    for (const [label, s, now] of [
      ['current', sp({}), NOW], ['no grant', sp({ alIdGrant: undefined }), NOW], ['another founder', sp({ founderId: X.deviceId }), NOW], ['the id swapped', sp({ alId: 'AL-H-4010-0002' }), NOW],
      ['past the renew age', sp({}), NOW - 10 * DAY + 90 * DAY + 1], ['just within', sp({}), NOW - 10 * DAY + 90 * DAY], ['no id', sp({ alId: null }), NOW], ['another house', sp({ id: S2 }), NOW],
      ['the clock default', sp({}), undefined],
    ] as Array<[string, unknown, number | undefined]>) {
      await add(`al-h-id current: ${label}`, 'spaceAlIdGrantIsCurrent', null, { space: s, now }, () => grant.spaceAlIdGrantIsCurrent(s as never, now));
    }
    for (const [label, s, me] of [
      ['the founder\'s own', sp({ alIdGrant: undefined }), F.deviceId], ['the founder falls back to the grant', sp({ alId: null }), F.deviceId], ['a member reads the grant', sp({ alId: 'AL-H-FAKE-0001' }), M.deviceId],
      ['a member without grant', sp({ alIdGrant: undefined }), M.deviceId], ['a grant of another founder', sp({ founderId: X.deviceId }), M.deviceId], ['nothing', null, M.deviceId], ['no device', sp({}), undefined],
    ] as Array<[string, unknown, string | undefined]>) {
      await add(`al-h-id display: ${label}`, 'spaceAlIdForDisplay', null, { space: s, myDeviceId: me }, () => grant.spaceAlIdForDisplay(s as never, me));
    }
    for (const [label, a] of [
      ['a newer one comes', { spaceId: S, founderId: F.deviceId, localGrant: gr, incomingGrant: grNew, now: NOW }],
      ['an older one is not checked', { spaceId: S, founderId: F.deviceId, localGrant: grNew, incomingGrant: gr, now: NOW }],
      ['none here yet', { spaceId: S, founderId: F.deviceId, incomingGrant: gr, now: NOW }],
      ['a forged one', { spaceId: S, founderId: F.deviceId, localGrant: gr, incomingGrant: { ...grNew, al_id: 'AL-H-9999-0001' }, now: NOW }],
      ['the founder changed', { spaceId: S, founderId: X.deviceId, localGrant: gr, incomingGrant: grNew, now: NOW }],
      ['nothing comes', { spaceId: S, founderId: F.deviceId, localGrant: gr, now: NOW }],
      ['a broken local one', { spaceId: S, founderId: F.deviceId, localGrant: { ...gr, al_id: 'x y' }, incomingGrant: undefined, now: NOW }],
      ['the stamp not a number', { spaceId: S, founderId: F.deviceId, localGrant: gr, incomingGrant: { ...grNew, issued_at: '1' }, now: NOW }],
      ['the clock default', { spaceId: S, founderId: F.deviceId, incomingGrant: gr }],
    ] as Array<[string, Record<string, unknown>]>) {
      await add(`al-h-id incoming: ${label}`, 'resolveIncomingSpaceAlIdGrant', null, { args: a }, () => grant.resolveIncomingSpaceAlIdGrant(a as never));
    }
    for (const [k, v] of [['FUTURE_TOLERANCE_MS', grant.FUTURE_TOLERANCE_MS], ['SPACE_AL_ID_GRANT_MAX_AGE_MS', grant.SPACE_AL_ID_GRANT_MAX_AGE_MS], ['SPACE_AL_ID_GRANT_RENEW_AFTER_MS', grant.SPACE_AL_ID_GRANT_RENEW_AFTER_MS]] as Array<[string, number]>) {
      await add(`al-h-id: ${k}`, k, null, {}, () => v);
    }

    for (const k of STORES) ls.removeItem(k);
    for (const id of bundleIds) await peerStore.forgetLearnedBundle(id);
    await actAs(null);
    return {
      note: 'Card 6 member records (4010e): every case is one web function of space-member-al-id.ts / space-roster-contact-al-id.ts / space-member-name.ts / space-member-seen.ts / space-member-cleanup.ts / space-member-bundles.ts / space-bundle-exchange.ts / space-al-id-grant.ts with its arguments (args, each JSON text), the moment it ran (now), the stores before (seed) and after (stores), the bundles learned before (known: device id → account signature), what it read of this device (device, JSON text each) and its answer (ret, JSON text or "throws <name>"). A sending case answers {stamped, announcedTo, sent, stores: <right after the stamp>}; every send fails in this rig. genuine: for each offer and expected device, whether verifyPeerBundle takes it. Maps are written as their entries.',
      people: Object.fromEntries(Object.entries({ F, M, X }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      genuine,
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
  if (!Array.isArray(doc.cases) || doc.cases.length < 250) problems.push('house-members: fewer cases than written');
  return problems;
}
