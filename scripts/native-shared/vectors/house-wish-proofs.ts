/**
 * The house's Wünsche, slice a (N2, 4016a; card 6 part 9a): the founder's
 * moderation rules and the write proof of a Wünsche record, written by the web
 * app's own functions in `space-wishes-rules.ts` and
 * `space-wishes-signature.ts` — whether a set of rules is valid (points,
 * window, ban suggestion, categories in German lower case, a ladder that never
 * lets the smaller offence lock longer), whether two say the same, the points,
 * lock days and ban suggestion for a total; the proof's canonical string,
 * issuing a member's proof with this device's account key, the receiver's
 * check of a member's proof (form, binding to house, kind and id, five minutes
 * ahead, card 2's chain over the whole record) and of a house node's proof
 * (the same binding, the node key's ECDSA signature).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`), the moment it ran (`now`) and its answer
 * (`ret`, JSON text, or `throws <name>`). A proof-making case also carries
 * what it read of this device (`device`: the house identity with its account
 * key as JSON text, the certificate) and the strings it signed (`signed`).
 *
 * Since 4016a these functions are adapters over the core
 * (`core/src/cards/house/wishes_rules.rs`, `wishes_proof.rs`), so writing this
 * file runs the core — the committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_house_wish_proofs.rs`). The ECDSA
 * signatures come from the writer's deterministic nonce (`env.ts`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-wish-proofs-4016a');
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
  const realFetch = g.fetch;
  g.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const rules = await import('../../../src/app/lib/space-wishes-rules');
    const sig = await import('../../../src/app/lib/space-wishes-signature');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { getAccountPublicKeyJwk } = await import('../../../src/app/lib/account-key');
    const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
    const ls = globalThis.localStorage;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
    };
    const actAs = async (p: Person | null) => {
      if (!p) { for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k); return; }
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.removeItem('aregoland_account_key_cert');
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-wish-proofs vectors: no cert');
    };
    const A = await person();   // a member who writes
    const B = await person();   // another member
    const N = await exportKeyPairAsJWK(await generateIdentityKeyPair()); // a house node's key
    const N2 = await exportKeyPairAsJWK(await generateIdentityKeyPair()); // another node's key
    const S = 'space-4016-wuensche';
    const S2 = 'space-4016-nebenan';
    const NODE = 'node-4016-haus';
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        return `throws ${(e as Error).name}`;
      }
    };
    /** One web function, as `as` at `now`. */
    const add = async (name: string, fn: string, as: Person | null, args: Record<string, unknown>, run: () => unknown, now = NOW) => {
      clock = now;
      await actAs(as);
      const identity = as ? hausIdentity(S) : null;
      const device = {
        signer: identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null,
        cert: identity ? await ensureAccountKeyCert({ allowTouch: false }, identity.deviceId) : null,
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
      cases.push({ name, fn, args: argText(args), now: clock, device, signed, ret });
      return ret && !ret.startsWith('throws') ? JSON.parse(ret) : null;
    };
    const pure = (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => add(name, fn, null, args, run);

    // ── the rules ────────────────────────────────────────────────────────────
    const D = rules.WISH_RULE_DEFAULTS;
    const base = (): Record<string, unknown> => JSON.parse(JSON.stringify(D));
    const w = (patch: Record<string, unknown>) => ({ ...base(), ...patch });
    const ladder = (n: number) => Array.from({ length: n }, (_, i) => ({ from: i + 1, days: i + 1 }));
    const validCases: Array<[string, unknown]> = [
      ['the defaults', base()], ['no ban suggestion', w({ banSuggestAt: null })], ['an empty ladder', w({ ladder: [] })],
      ['equal lock days on two steps', w({ ladder: [{ from: 2, days: 3 }, { from: 5, days: 3 }] })], ['ten steps', w({ ladder: ladder(10) })],
      ['eleven steps', w({ ladder: ladder(11) })], ['a falling ladder', w({ ladder: [{ from: 2, days: 7 }, { from: 4, days: 1 }] })],
      ['an equal threshold', w({ ladder: [{ from: 2, days: 1 }, { from: 2, days: 7 }] })], ['a falling threshold', w({ ladder: [{ from: 4, days: 1 }, { from: 2, days: 7 }] })],
      ['a step from 0', w({ ladder: [{ from: 0, days: 1 }] })], ['a step of 0 days', w({ ladder: [{ from: 1, days: 0 }] })],
      ['a step from 1001', w({ ladder: [{ from: 1001, days: 1 }] })], ['a step of 3651 days', w({ ladder: [{ from: 1, days: 3651 }] })],
      ['a step of 3650 days from 1000', w({ ladder: [{ from: 1000, days: 3650 }] })], ['a step of 1.5 days', w({ ladder: [{ from: 1, days: 1.5 }] })],
      ['a step as text', w({ ladder: [{ from: '2', days: 1 }] })], ['a null step', w({ ladder: [null] })], ['a list as step', w({ ladder: [[2, 1]] })],
      ['a ladder as object', w({ ladder: { from: 2, days: 1 } })], ['no ladder', w({ ladder: undefined })],
      ['spam 0', w({ spamPoints: 0 })], ['spam 20', w({ spamPoints: 20 })], ['spam 21', w({ spamPoints: 21 })], ['spam -1', w({ spamPoints: -1 })],
      ['spam 1.5', w({ spamPoints: 1.5 })], ['spam as text', w({ spamPoints: '1' })], ['no spam', w({ spamPoints: undefined })],
      ['insult 21', w({ insultPoints: 21 })], ['insult 0', w({ insultPoints: 0 })], ['window 0', w({ windowDays: 0 })], ['window 1', w({ windowDays: 1 })],
      ['window 3650', w({ windowDays: 3650 })], ['window 3651', w({ windowDays: 3651 })], ['window null', w({ windowDays: null })],
      ['ban 0', w({ banSuggestAt: 0 })], ['ban 1', w({ banSuggestAt: 1 })], ['ban 1000', w({ banSuggestAt: 1000 })], ['ban 1001', w({ banSuggestAt: 1001 })],
      ['ban undefined', w({ banSuggestAt: undefined })], ['ban as text', w({ banSuggestAt: '10' })], ['ban false', w({ banSuggestAt: false })],
      ['no categories', w({ categories: [] })], ['one category', w({ categories: ['Eins'] })], ['twenty categories', w({ categories: Array.from({ length: 20 }, (_, i) => `K${i}`) })],
      ['twenty-one categories', w({ categories: Array.from({ length: 21 }, (_, i) => `K${i}`) })], ['categories as text', w({ categories: 'Idee' })],
      ['a category of 40 units', w({ categories: ['x'.repeat(40)] })], ['a category of 41 units', w({ categories: ['x'.repeat(41)] })],
      ['an emoji category of 40 units', w({ categories: ['😀'.repeat(20)] })], ['an emoji category of 42 units', w({ categories: ['😀'.repeat(21)] })],
      ['an empty category', w({ categories: [''] })], ['a category with a space before', w({ categories: [' Idee'] })], ['a category with a tab after', w({ categories: ['Idee\t'] })],
      ['a category with a no-break space after', w({ categories: ['Idee '] })], ['a space inside', w({ categories: ['Neue Idee'] })],
      ['a number as category', w({ categories: [5] })], ['a null category', w({ categories: [null] })],
      ['the same category twice', w({ categories: ['Idee', 'Idee'] })], ['the same category in upper case', w({ categories: ['Idee', 'IDEE'] })],
      ['umlauts in two cases', w({ categories: ['Übung', 'übung'] })], ['ß and SS', w({ categories: ['Straße', 'STRASSE'] })],
      ['a final sigma and its capital', w({ categories: ['ΟΔΟΣ', 'οδος'] })], ['a sigma inside and the final one', w({ categories: ['οδοσ', 'οδος'] })],
      ['a dotted capital I and i', w({ categories: ['İ', 'i'] })], ['a dotted capital I and i with the dot', w({ categories: ['İ', 'i̇'] })],
      ['a lone surrogate', w({ categories: ['a\ud800'] })], ['two lone surrogates', w({ categories: ['a\ud800', 'A\ud800'] })],
      ['null', null], ['undefined', undefined], ['a list', [base()]], ['a text', 'rules'], ['a number', 5], ['empty', {}],
    ];
    for (const [label, v] of validCases) await pure(`valid: ${label}`, 'wishRulesAreValid', { v }, () => rules.wishRulesAreValid(v));

    const sameCases: Array<[string, unknown, unknown]> = [
      ['the defaults twice', base(), base()], ['spam differs', base(), w({ spamPoints: 2 })], ['insult differs', base(), w({ insultPoints: 3 })],
      ['window differs', base(), w({ windowDays: 30 })], ['ban differs', base(), w({ banSuggestAt: null })], ['one step fewer', base(), w({ ladder: (D.ladder as unknown[]).slice(0, 2) })],
      ['a step\'s days differ', base(), w({ ladder: [{ from: 2, days: 1 }, { from: 4, days: 8 }, { from: 6, days: 30 }] })],
      ['a step\'s threshold differs', base(), w({ ladder: [{ from: 2, days: 1 }, { from: 5, days: 7 }, { from: 6, days: 30 }] })],
      ['categories in another order', base(), w({ categories: ['Idee', 'Allgemein', 'Fehler', 'Sonstiges'] })], ['one category fewer', base(), w({ categories: ['Allgemein', 'Idee', 'Fehler'] })],
      ['a category in another case', base(), w({ categories: ['allgemein', 'Idee', 'Fehler', 'Sonstiges'] })], ['empty ladders', w({ ladder: [] }), w({ ladder: [] })],
      ['ban "10" and 10', w({ banSuggestAt: '10' }), base()], ['nothing on both', {}, {}], ['no ladder on one', w({ ladder: undefined }), base()],
      ['ladders as text', w({ ladder: 'ab' }), w({ ladder: 'cd' })], ['a null step', w({ ladder: [null] }), w({ ladder: [{ from: 1, days: 1 }] })],
      ['no categories on either', w({ categories: undefined }), w({ categories: undefined })], ['null first', null, base()], ['null second', base(), null],
      ['spam differs, nothing else read', w({ spamPoints: 9, ladder: undefined }), base()],
    ];
    for (const [label, a, b] of sameCases) await pure(`same: ${label}`, 'sameWishRules', { a, b }, () => rules.sameWishRules(a as never, b as never));

    for (const [label, o, r] of [
      ['spam', 'spam', base()], ['insult', 'insult', base()], ['something else', 'threat', base()], ['no offence', undefined, base()],
      ['spam, no points field', 'spam', {}], ['null rules', 'spam', null], ['custom points', 'insult', w({ insultPoints: 7 })],
    ] as Array<[string, unknown, unknown]>) {
      await pure(`points: ${label}`, 'pointsFor', { offence: o, rules: r }, () => rules.pointsFor(o as never, r as never));
    }
    for (const [label, p, r] of [
      ['0', 0, base()], ['1', 1, base()], ['2', 2, base()], ['3', 3, base()], ['4', 4, base()], ['6', 6, base()], ['100', 100, base()],
      ['-1', -1, base()], ['5 as text', '5', base()], ['null', null, base()], ['undefined', undefined, base()], ['NaN as text', 'x', base()],
      ['an empty ladder', 9, w({ ladder: [] })], ['no ladder', 9, w({ ladder: undefined })], ['a ladder as text', 9, w({ ladder: 'ab' })],
      ['a ladder as object', 9, w({ ladder: { from: 1 } })], ['a null step', 9, w({ ladder: [null] })], ['a step without days', 9, w({ ladder: [{ from: 2 }] })],
      ['a step with text', 'b', w({ ladder: [{ from: 'a', days: 3 }] })], ['null rules', 3, null],
    ] as Array<[string, unknown, unknown]>) {
      await pure(`lock days: ${label}`, 'lockDaysFor', { points: p, rules: r }, () => rules.lockDaysFor(p as never, r as never));
    }
    for (const [label, p, r] of [
      ['9', 9, base()], ['10', 10, base()], ['11', 11, base()], ['10 as text', '10', base()], ['never', 1000, w({ banSuggestAt: null })],
      ['no field', 1000, w({ banSuggestAt: undefined })], ['null points', null, w({ banSuggestAt: 0 })], ['null rules', 1, null],
    ] as Array<[string, unknown, unknown]>) {
      await pure(`ban: ${label}`, 'banSuggested', { points: p, rules: r }, () => rules.banSuggested(p as never, r as never));
    }

    // ── the canonical string ────────────────────────────────────────────────
    const pBase = { space_id: S, record_kind: 'wish', record_id: 'w-1', signer_id: A.deviceId };
    for (const [label, p, r] of [
      ['a wish', pBase, { id: 'w-1', spaceId: S, authorId: 'al-1', text: 'Mehr Bänke | bitte', category: 'Idee', status: 'neu', createdAt: iso(NOW), updatedAt: iso(NOW) }],
      ['nested values, keys out of order', pBase, { z: 1, a: { y: [1, { b: 2, a: 1 }], x: null }, A: true, 'ä': 'ü', '10': 'x', '9': 'y' }],
      ['its own proof left out', pBase, { id: 'w-1', writeProof: { v: 1 }, text: 'x' }], ['a nested proof kept', pBase, { id: 'w-1', inner: { writeProof: 1 } }],
      ['a number and a lone surrogate', pBase, { n: 1e21, m: -0, f: 0.1, t: 'a\ud800b' }], ['no kind', { ...pBase, record_kind: undefined }, { id: 'w-1' }],
      ['odd proof fields', { space_id: null, record_kind: 5, record_id: { a: 1 }, signer_id: ['x', 'y'] }, { id: 'w-1' }],
      ['a null record', pBase, null], ['a list as record', pBase, [1, 'a', null]], ['a text as record', pBase, 'w'], ['no record', pBase, undefined],
      ['an empty proof', {}, {}], ['a null proof', null, {}],
    ] as Array<[string, unknown, unknown]>) {
      await pure(`canonical: ${label}`, 'wishWriteCanonical', { p, record: r }, () => sig.wishWriteCanonical(p as never, r as never));
    }
    for (const [label, p] of [
      ['a node proof', { signer_kind: 'node' }], ['a member proof', { v: 1, signer_id: 'x' }], ['another kind', { signer_kind: 'member' }], ['null', null],
      ['undefined', undefined], ['a text', 'node'], ['a list', ['node']], ['kind as number', { signer_kind: 1 }],
    ] as Array<[string, unknown]>) {
      await pure(`node proof?: ${label}`, 'isWishNodeProof', { p }, () => sig.isWishNodeProof(p));
    }

    // ── issuing a member's proof ────────────────────────────────────────────
    const wish = (extra: Record<string, unknown> = {}) => ({ id: 'w-1', spaceId: S, authorId: A.deviceId, text: 'Ein Spielplatz am Bach', category: 'Idee', status: 'neu', createdAt: iso(NOW - DAY), updatedAt: iso(NOW - DAY), ...extra });
    const mk = (name: string, as: Person | null, kind: unknown, record: unknown, now = NOW) =>
      add(`create: ${name}`, 'createWishWriteProof', as, { kind, record }, () => sig.createWishWriteProof(kind as never, record as never), now);
    const signedWish = wish();
    const pWish = await mk('a wish', A, 'wish', signedWish);
    const ballot = { id: `ballot:${A.deviceId}`, spaceId: S, voterId: A.deviceId, votes: { 'w-1': 'ja', 'w-2': 'nein' }, updatedAt: iso(NOW - 3600_000) };
    const pBallot = await mk('a ballot', A, 'ballot', ballot);
    const bWish = wish({ id: 'w-2', authorId: B.deviceId, text: 'Längere Öffnungszeiten 😀', updatedAt: iso(NOW - 2 * DAY) });
    const pB = await mk('another member\'s wish', B, 'wish', bWish);
    const aheadWish = wish({ id: 'w-3', updatedAt: iso(NOW + 4 * 60_000) });
    const pAhead = await mk('a wish dated four minutes ahead', A, 'wish', aheadWish);
    const wishWithOldProof = { ...wish({ id: 'w-4' }), writeProof: { v: 1, old: true } };
    await mk('a record still carrying an old proof', A, 'wish', wishWithOldProof);
    for (const [label, as, kind, rec] of [
      ['no kind', A, undefined, wish()], ['a kind as number', A, 7, wish()], ['no identity', null, 'wish', wish()],
      ['no house', A, 'wish', wish({ spaceId: '' })], ['another house', A, 'wish', wish({ spaceId: S2 })], ['no id', A, 'wish', wish({ id: '' })], ['a numeric id', A, 'wish', wish({ id: 5 })],
      ['no stamp', A, 'wish', wish({ updatedAt: undefined })], ['an unreadable stamp', A, 'wish', wish({ updatedAt: 'gestern' })], ['a stamp as number', A, 'wish', wish({ updatedAt: NOW })],
      ['a null record', A, 'wish', null], ['a text as record', A, 'wish', 'w'], ['no record', A, 'wish', undefined], ['a list as record', A, 'wish', [wish()]],
    ] as Array<[string, Person | null, unknown, unknown]>) {
      await mk(label, as, kind, rec);
    }

    // ── checking a member's proof ───────────────────────────────────────────
    const withProof = (rec: Record<string, unknown>, p: unknown) => ({ ...rec, writeProof: p });
    const okWish = withProof(signedWish, pWish);
    const okBallot = withProof(ballot, pBallot);
    const ex = (kind = 'wish', extra: Record<string, unknown> = {}) => ({ spaceId: S, kind, now: NOW, ...extra });
    const forge = (rec: Record<string, unknown>, k: string, v: unknown) => ({ ...rec, writeProof: { ...(rec.writeProof as Record<string, unknown>), [k]: v } });
    const verifyCases: Array<[string, unknown, unknown]> = [
      ['a wish', okWish, ex()], ['a ballot', okBallot, ex('ballot')], ['another member\'s wish', withProof(bWish, pB), ex()],
      ['four minutes ahead', withProof(aheadWish, pAhead), ex()], ['ahead, read a minute earlier', withProof(aheadWish, pAhead), ex('wish', { now: NOW - 2 * 60_000 })],
      ['without a moment given', okWish, { spaceId: S, kind: 'wish' }],
      ['read as a ballot', okWish, ex('ballot')], ['in another house', okWish, { ...ex(), spaceId: S2 }],
      ['the text changed after signing', { ...okWish, text: 'Ein Parkplatz am Bach' }, ex()], ['the status changed', { ...okWish, status: 'gebaut' }, ex()],
      ['a field added', { ...okWish, extra: 1 }, ex()], ['the stamp moved', { ...okWish, updatedAt: iso(NOW - DAY + 1) }, ex()],
      ['the record moved to another house', { ...okWish, spaceId: S2 }, { ...ex(), spaceId: S2 }], ['the record\'s house only', { ...okWish, spaceId: S2 }, ex()],
      ['the id changed', { ...okWish, id: 'w-9' }, ex()], ['the proof\'s id changed', forge(okWish, 'record_id', 'w-9'), ex()],
      ['a numeric id', withProof({ ...signedWish, id: 5 }, { ...pWish, record_id: 5 }), ex()],
      ['the proof\'s kind changed', forge(okWish, 'record_kind', 'ballot'), ex('ballot')], ['the proof\'s house changed', forge(okWish, 'space_id', S2), { ...ex(), spaceId: S2 }],
      ['v 2', forge(okWish, 'v', 2), ex()], ['v as text', forge(okWish, 'v', '1'), ex()], ['no signer', forge(okWish, 'signer_id', ''), ex()], ['a numeric signer', forge(okWish, 'signer_id', 5), ex()],
      ['another signer named', forge(okWish, 'signer_id', B.deviceId), ex()], ['another member\'s key material', forge(forge(okWish, 'signer_identity_public_key_jwk', B.idPub), 'signer_account_key_jwk', B.acctPub), ex()],
      ['the account key swapped', forge(okWish, 'signer_account_key_jwk', B.acctPub), ex()], ['the certificate swapped', forge(okWish, 'signer_account_key_cert', (pB as Record<string, unknown>)?.signer_account_key_cert), ex()],
      ['a signature from another record', forge(okWish, 'account_signature', (pBallot as Record<string, unknown>)?.account_signature), ex()], ['no signature', forge(okWish, 'account_signature', ''), ex()],
      ['B\'s whole proof on A\'s wish', withProof(signedWish, pB), ex()], ['a proof moved onto a copy', withProof({ ...bWish, id: 'w-1' }, pWish), ex()],
      ['five minutes and a bit ahead', withProof(aheadWish, pAhead), ex('wish', { now: NOW - 60_001 })],
      ['a stamp as number', withProof({ ...signedWish, updatedAt: NOW - DAY }, pWish), ex()], ['an unreadable stamp', withProof({ ...signedWish, updatedAt: 'gestern' }, pWish), ex()],
      ['no proof', signedWish, ex()], ['a null proof', withProof(signedWish, null), ex()], ['a text proof', withProof(signedWish, 'proof'), ex()],
      ['a node proof', withProof(signedWish, { v: 1, signer_kind: 'node', space_id: S, record_kind: 'wish', record_id: 'w-1', signer_id: NODE, node_signature: 'x' }), ex()],
      ['a null record', null, ex()], ['a text record', 'w', ex()], ['a list record', [okWish], ex()],
      ['a null expectation', okWish, null], ['a null expectation, no record', null, null],
    ];
    for (const [label, rec, e] of verifyCases) {
      await add(`verify: ${label}`, 'verifyWishWriteProof', null, { record: rec, expected: e }, () => sig.verifyWishWriteProof(rec as never, e as never));
    }

    // ── checking a node's proof ─────────────────────────────────────────────
    const nodeWish = { id: 'verdict:w-1', spaceId: S, itemId: 'w-1', status: 'angenommen', reason: 'Gute Idee', updatedAt: iso(NOW - 3 * 3600_000) };
    const nodeProof = async (rec: Record<string, unknown>, key: JsonWebKey, extra: Record<string, unknown> = {}) => {
      const p0 = { v: 1, signer_kind: 'node', space_id: S, record_kind: 'verdict', record_id: rec.id, signer_id: NODE, ...extra };
      const node_signature = await signData({ keyType: 'jwk', privateKeyJwk: key } as never, sig.wishWriteCanonical(p0 as never, rec as never));
      return { ...rec, writeProof: { ...p0, node_signature } };
    };
    const okNode = await nodeProof(nodeWish, N.privateKeyJwk!);
    const otherKeyNode = await nodeProof(nodeWish, N2.privateKeyJwk!);
    const nEx = (extra: Record<string, unknown> = {}) => ({ spaceId: S, kind: 'verdict', nodeId: NODE, nodeKeyJwk: N.publicKeyJwk, now: NOW, ...extra });
    const nodeCases: Array<[string, unknown, unknown]> = [
      ['the node\'s verdict', okNode, nEx()], ['without a moment given', okNode, { spaceId: S, kind: 'verdict', nodeId: NODE, nodeKeyJwk: N.publicKeyJwk }],
      ['another node named', okNode, nEx({ nodeId: 'node-other' })], ['another node\'s key', okNode, nEx({ nodeKeyJwk: N2.publicKeyJwk })],
      ['signed with another key', otherKeyNode, nEx()], ['read as a wish', okNode, nEx({ kind: 'wish' })], ['in another house', okNode, nEx({ spaceId: S2 })],
      ['the reason changed', { ...okNode, reason: 'Schlechte Idee' }, nEx()], ['the status changed', { ...okNode, status: 'abgelehnt' }, nEx()],
      ['no signature', forge(okNode, 'node_signature', ''), nEx()], ['a signature as number', forge(okNode, 'node_signature', 5), nEx()],
      ['a WebAuthn signature', forge(okNode, 'node_signature', `WA1:${(okNode.writeProof as Record<string, string>).node_signature}`), nEx()],
      ['a signature that is no base64', forge(okNode, 'node_signature', '***'), nEx()],
      ['not marked as node', forge(okNode, 'signer_kind', undefined), nEx()], ['v 2', forge(okNode, 'v', 2), nEx()],
      ['the proof\'s id changed', forge(okNode, 'record_id', 'verdict:w-2'), nEx()],
      ['dated ahead', withProof({ ...nodeWish, updatedAt: iso(NOW + 6 * 60_000) }, okNode.writeProof), nEx()],
      ['the node\'s private key given', okNode, nEx({ nodeKeyJwk: N.privateKeyJwk })], ['a key for encryption', okNode, nEx({ nodeKeyJwk: { ...N.publicKeyJwk, use: 'enc' } })],
      ['a key for signatures', okNode, nEx({ nodeKeyJwk: { ...N.publicKeyJwk, use: 'sig' } })], ['a key whose ops name verify', okNode, nEx({ nodeKeyJwk: { ...N.publicKeyJwk, key_ops: ['verify'] } })],
      ['a key whose ops name sign only', okNode, nEx({ nodeKeyJwk: { ...N.publicKeyJwk, key_ops: ['sign'] } })], ['a key of ES256', okNode, nEx({ nodeKeyJwk: { ...N.publicKeyJwk, alg: 'ES256' } })],
      ['a key of ES384', okNode, nEx({ nodeKeyJwk: { ...N.publicKeyJwk, alg: 'ES384' } })], ['a key on another curve', okNode, nEx({ nodeKeyJwk: { ...N.publicKeyJwk, crv: 'P-384' } })],
      ['a key without y', okNode, nEx({ nodeKeyJwk: { kty: 'EC', crv: 'P-256', x: N.publicKeyJwk.x } })], ['no key', okNode, nEx({ nodeKeyJwk: undefined })], ['a text as key', okNode, nEx({ nodeKeyJwk: 'k' })],
      ['a member\'s proof', okWish, { ...nEx(), kind: 'wish' }], ['a null record', null, nEx()], ['a null expectation', okNode, null],
    ];
    for (const [label, rec, e] of nodeCases) {
      await add(`verify node: ${label}`, 'verifyWishNodeProof', null, { record: rec, expected: e }, () => sig.verifyWishNodeProof(rec as never, e as never));
    }

    await actAs(null);
    return {
      note: 'Card 6 Wünsche, slice a (4016a): every case is one web function of space-wishes-rules.ts or space-wishes-signature.ts with its arguments (args, each JSON text), the moment it ran (now) and its answer (ret, JSON text or "throws <name>"). Proof-making cases add what the function read of this device (device: signer as JSON text, cert) and the strings it signed (signed). The account-key checks are card 2\'s; the node signature is verifyData\'s.',
      people: Object.fromEntries(Object.entries({ A, B }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.idPub, accountJwk: p.acctPub }])),
      nodes: { N: N.publicKeyJwk, N2: N2.publicKeyJwk },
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
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: (c: { fn: string; ret: string | null }) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-wish-proofs: no case where ${what}`);
  };
  any('rules were valid', (c) => c.fn === 'wishRulesAreValid' && c.ret === 'true');
  any('rules were refused', (c) => c.fn === 'wishRulesAreValid' && c.ret === 'false');
  any('a proof was issued', (c) => c.fn === 'createWishWriteProof' && (c.ret ?? 'null') !== 'null');
  any('a member\'s proof held', (c) => c.fn === 'verifyWishWriteProof' && (c.ret ?? 'null') !== 'null' && !c.ret!.startsWith('throws'));
  any('a member\'s proof was refused', (c) => c.fn === 'verifyWishWriteProof' && c.ret === 'null');
  any('a node\'s proof held', (c) => c.fn === 'verifyWishNodeProof' && (c.ret ?? 'null') !== 'null' && !c.ret!.startsWith('throws'));
  any('a node\'s proof was refused', (c) => c.fn === 'verifyWishNodeProof' && c.ret === 'null');
  if (cases.length < 240) problems.push(`house-wish-proofs: only ${cases.length} cases`);
  return problems;
}
