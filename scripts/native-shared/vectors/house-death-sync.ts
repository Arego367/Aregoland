/**
 * House death sync vectors (N2, 4011f; card 6 part 4, slice f — how a house's
 * death travels, 6.87/1213): written by the web app's own functions in
 * `space-death-sync.ts` — the message shapes, the founder's broadcast, the
 * receive path (the envelope's house, already dead, the house unknown here,
 * the check against the local founder, recorded once, the acknowledgement,
 * the forward round to the other members), the acknowledgement taken in, the
 * flush's selection and the answer to a peer that still writes to a dead
 * house with its brake per peer and house.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`), the moment (`now`), the stores before (`seed`:
 * the houses and the death book, raw text), its answer (`ret`), the events it
 * fired (`events`), the packets it sent (`sends`: [target, house, options]
 * as `sendSpaceSync` hands them to the core — the payload itself is sealed on
 * the web and never enters the core; a death notice goes with
 * `{allowDead, notice}`, an acknowledgement with `{allowDead}`) and the book
 * after (`book`). Keys, certificates and signatures are real.
 *
 * Since 4011f these functions are adapters over the core
 * (`core/src/cards/house/death_sync.rs`), so writing this file runs the core
 * — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_death_sync.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const BOOK = 'aregoland_space_deaths';

export async function build() {
  const env = installEnv('house-death-sync-4011f');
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
  const realFetch = g.fetch;
  g.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response;
  // The sends, where `sendSpaceSync` hands them to the core (first round only).
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { query: (card: unknown, q: string) => string } } }).AppCore.prototype;
  const realQuery = proto.query;
  let sends: unknown[] = [];
  proto.query = function (card: unknown, q: string) {
    try {
      const x = JSON.parse(q) as { server?: { q?: string; answers?: Record<string, unknown>; targetUserId?: string; spaceId?: string; opts?: string } };
      const s = x.server;
      if (s?.q === 'sendSpaceSync' && s.answers && Object.keys(s.answers).length === 0) {
        sends.push([s.targetUserId ? JSON.parse(s.targetUserId) : null, s.spaceId ? JSON.parse(s.spaceId) : null, s.opts ? JSON.parse(s.opts) : null]);
      }
    } catch { /* not ours */ }
    return realQuery.call(this, card, q);
  };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const sd = await import('../../../src/app/lib/space-death');
    const ss = await import('../../../src/app/lib/space-death-sync');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const ls = globalThis.localStorage;

    interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }
    const person = async (): Promise<Person> => {
      const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
    };
    const actAs = async (p: Person | null) => {
      for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) ls.removeItem(k);
      if (!p) return;
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.idPub, privateKeyJwk: p.idPriv, keyType: 'jwk', displayName: 'V', createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acctPub, privateKeyJwk: p.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
      if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error('house-death-sync vectors: no cert');
    };
    const F = await person();   // the founder
    const M = await person();   // this member
    const N = await person();   // another member
    const X = await person();   // a stranger
    const S = 'space-4011-dsync';
    const S2 = 'space-4011-dsync-2';
    const NOW = FIXED_NOW;
    const row = (p: Person | string, role = 'member') => ({ deviceId: typeof p === 'string' ? p : p.deviceId, role, roles: [role] });
    const members = [row(F, 'founder'), row(M), row(N), row('aregoland'), row(N)];
    const house = (id: string, founder = F.deviceId, ms: unknown[] = members) => ({ id, name: 'Haus', founderId: founder, members: ms });
    const seedHouses = (...hs: unknown[]) => ls.setItem('aregoland_spaces', JSON.stringify(hs));
    seedHouses(house(S), house(S2));
    await actAs(F);
    const death = await sd.createSpaceDeath({ spaceId: S, allowTouch: false, now: NOW - 1000 });
    const death2 = await sd.createSpaceDeath({ spaceId: S2, allowTouch: false, now: NOW - 2000 });
    await actAs(X);
    const byX = await sd.createSpaceDeath({ spaceId: S, allowTouch: false, now: NOW - 3000 });
    if (!death || !death2 || !byX) throw new Error('house-death-sync vectors: no deaths');
    ls.removeItem(BOOK);

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, o: { now?: number } = {}) => {
      clock = o.now ?? NOW;
      const seed = { aregoland_spaces: ls.getItem('aregoland_spaces'), [BOOK]: ls.getItem(BOOK) };
      events = [];
      sends = [];
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      // The sends a call hands off (not awaited by it) settle here.
      for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
      cases.push({ name, fn, args: argText(args), now: clock, seed, ret, events: [...events], sends: [...sends], book: ls.getItem(BOOK) });
    };
    const msg = (d: unknown, sp = S) => ({ kind: 'space-death', space_id: sp, death: d });

    // ── the shapes ──────────────────────────────────────────────────────────
    for (const [label, p] of [
      ['a death', msg(death)], ['no death', { kind: 'space-death', space_id: S }], ['the death a text', { kind: 'space-death', space_id: S, death: 'x' }],
      ['no house', { kind: 'space-death', space_id: '', death }], ['another kind', { kind: 'space-removal', space_id: S, death }], ['null', null], ['an array', [1]],
    ] as Array<[string, unknown]>) {
      await add(`death message: ${label}`, 'isSpaceDeathMessage', { payload: p }, () => ss.isSpaceDeathMessage(p));
    }
    for (const [label, p] of [
      ['an ack', { kind: 'space-death-ack', space_id: S }], ['no house', { kind: 'space-death-ack', space_id: '' }], ['the house a number', { kind: 'space-death-ack', space_id: 5 }],
      ['another kind', { kind: 'space-death', space_id: S }], ['null', null],
    ] as Array<[string, unknown]>) {
      await add(`ack message: ${label}`, 'isSpaceDeathAckMessage', { payload: p }, () => ss.isSpaceDeathAckMessage(p));
    }

    // ── the receive path (this member) ──────────────────────────────────────
    await actAs(M);
    const apply = (label: string, m: unknown, expected: string, sender?: string, o: { now?: number } = {}) =>
      add(`apply: ${label}`, 'applyIncomingSpaceDeath', { message: m, expectedSpaceId: expected, myDeviceId: M.deviceId, senderDeviceId: sender },
        () => ss.applyIncomingSpaceDeath(m as never, expected, M.deviceId, sender), o);
    await apply('another envelope', msg(death), S2, F.deviceId);
    await apply('no envelope', msg(death), '', F.deviceId);
    await apply('a house unknown here', msg(death, 'space-unknown'), 'space-unknown', F.deviceId);
    await apply('a stranger\'s death', msg(byX), S, X.deviceId);
    await apply('a forged signature', msg({ ...death, account_signature: byX.account_signature }), S, F.deviceId);
    await apply('the record of another house', msg(death2, S), S, F.deviceId);
    await apply('genuine from the founder: recorded, acknowledged, forwarded', msg(death), S, F.deviceId);
    await apply('again: already dead, acknowledged again', msg(death), S, F.deviceId);
    await apply('again from another member', msg(death), S, N.deviceId);
    await apply('again without a sender', msg(death), S);
    ls.removeItem(BOOK);
    await apply('genuine relayed by a member, no sender left out', msg(death), S, N.deviceId);
    ls.removeItem(BOOK);
    await apply('genuine without a sender', msg(death), S);
    seedHouses(house(S), house(S2, X.deviceId));
    await apply('the founder here is another', msg(death2, S2), S2, F.deviceId);
    seedHouses(house(S), house(S2));
    await apply('a second house', msg(death2, S2), S2, F.deviceId);

    // ── acknowledgements taken in (the founder) ─────────────────────────────
    await actAs(F);
    ls.removeItem(BOOK);
    await add('broadcast: before the death is recorded, nothing is owed', 'broadcastSpaceDeath', { args: { death, members, myDeviceId: F.deviceId } },
      () => ss.broadcastSpaceDeath({ death: death as never, members: members as never, myDeviceId: F.deviceId }));
    sd.recordSpaceDeath(death as never);
    sd.recordSpaceDeath(death2 as never);
    await add('broadcast: the founder closes', 'broadcastSpaceDeath', { args: { death, members, myDeviceId: F.deviceId } },
      () => ss.broadcastSpaceDeath({ death: death as never, members: members as never, myDeviceId: F.deviceId }));
    await add('broadcast: no members', 'broadcastSpaceDeath', { args: { death: death2, members: undefined, myDeviceId: F.deviceId } },
      () => ss.broadcastSpaceDeath({ death: death2 as never, members: undefined, myDeviceId: F.deviceId }));
    const ack = (label: string, m: unknown, expected: string, sender: string) =>
      add(`ack: ${label}`, 'applyIncomingSpaceDeathAck', { message: m, expectedSpaceId: expected, senderDeviceId: sender },
        () => ss.applyIncomingSpaceDeathAck(m as never, expected, sender));
    await ack('another envelope', { kind: 'space-death-ack', space_id: S }, S2, M.deviceId);
    await ack('no sender', { kind: 'space-death-ack', space_id: S }, S, '');
    await ack('no envelope', { kind: 'space-death-ack', space_id: S }, '', M.deviceId);
    await ack('a stranger', { kind: 'space-death-ack', space_id: S }, S, X.deviceId);
    await ack('the member', { kind: 'space-death-ack', space_id: S }, S, M.deviceId);
    await ack('the member again', { kind: 'space-death-ack', space_id: S }, S, M.deviceId);
    await add('flush: everything owed', 'flushSpaceDeaths', {}, () => ss.flushSpaceDeaths());
    await add('flush: one house', 'flushSpaceDeaths', { onlySpaceId: S }, () => ss.flushSpaceDeaths(S));
    await add('flush: a house with nothing owed', 'flushSpaceDeaths', { onlySpaceId: S2 }, () => ss.flushSpaceDeaths(S2));
    await ack('the last one', { kind: 'space-death-ack', space_id: S }, S, N.deviceId);
    await add('flush: nothing owed', 'flushSpaceDeaths', {}, () => ss.flushSpaceDeaths());

    // ── the answer to a peer writing to a dead house ────────────────────────
    const answer = (label: string, peer: string, sp: string, now?: number) =>
      add(`answer: ${label}`, 'answerWithSpaceDeath', { peerDeviceId: peer, spaceId: sp, now }, () => ss.answerWithSpaceDeath(peer, sp, now), { now: now ?? NOW });
    await answer('a house without a death', M.deviceId, 'space-unknown', NOW);
    await answer('no peer', '', S, NOW);
    await answer('the peer gets the death', M.deviceId, S, NOW);
    await answer('the same peer within the minute', M.deviceId, S, NOW + 59_999);
    await answer('another peer', N.deviceId, S, NOW + 1000);
    await answer('the same peer after the minute', M.deviceId, S, NOW + 60_000);
    await answer('the clock default', X.deviceId, S);
    await answer('a peer\'s earlier clock', M.deviceId, S, NOW - 10_000);
    await answer('the same peer, another house', M.deviceId, S2, NOW + 60_000);

    for (const k of [BOOK, 'aregoland_spaces']) ls.removeItem(k);
    await actAs(null);
    return {
      note: 'Card 6 house death sync (4011f): every case is one web function of space-death-sync.ts with its arguments (args, each JSON text), the moment (now), the stores before (seed), its answer (ret), the events it fired (events), the packets it sent (sends: [target, house, options] as sendSpaceSync hands them to the core) and the death book after (book).',
      people: Object.fromEntries(Object.entries({ F, M, N, X }).map(([k, p]) => [k, { id: p.deviceId }])),
      cases,
    };
  } finally {
    proto.query = realQuery;
    g.Date = RealDate;
    g.fetch = realFetch;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 45) problems.push('house-death-sync: fewer cases than written');
  if (!doc.cases.some((c) => c.fn === 'applyIncomingSpaceDeath' && c.ret === 'true')) problems.push('house-death-sync: no death taken in');
  return problems;
}
