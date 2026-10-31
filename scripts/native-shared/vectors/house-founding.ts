/**
 * House founding and closing vectors (N2, 4009z; card 6 part 2d-4 „house API,
 * founding and close"): a new house with its founder as the only member
 * (`newHouseRecord`) and the founder closing it for everyone (`closeHouse`,
 * 1097 — sign, the death book, the store check, the closing row of 2096, the
 * broadcast with the members from before, the held purge with the directory
 * fallback, the local purge), written by the web app's own functions in
 * `house-actions.ts`.
 *
 * What the two functions do with other files — the house id (`createSpaceId`),
 * the trial (`makeInitialSpacePayState`), the death proof and its book, the
 * broadcast, the purges, the directory fallback — is recorded, not run: the
 * writer loads stand-ins for those modules (`house-founding-stubs/`, a resolve
 * hook in the writer only) that log every call `[fn, args as JSON]` in order
 * and answer it from the case (`script`). A call that runs beside the closing
 * (the broadcast, the flush and what follows it, the local purge) is in the
 * log too, after the case settled. `ownName` = what `ownShareableNameAs` gives
 * the founder in that case's store, `canSign` = whether the identity can sign.
 *
 * Since 4009z these functions are adapters over the core
 * (`core/src/cards/house/server/founding.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_founding.rs`).
 */
import { register } from 'node:module';
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const ASYNC = new Set(['createSpaceDeath', 'broadcastSpaceDeath', 'flushSpacePurges', 'purgeSpaceData', 'createSpaceId', 'unregisterPublicSpace']);
const STUBBED = ['space-death-sync', 'space-death', 'space-purge', 'space-id', 'spaces-api', 'space-subscription'];

let hooked = false;
function hookStubs() {
  if (hooked) return;
  hooked = true;
  const dir = new URL('./house-founding-stubs/', import.meta.url).href;
  const map = Object.fromEntries(STUBBED.map((n) => [n, `${dir}${n}.ts`]));
  const hooks = `const MAP = ${JSON.stringify(map)}; const DIR = ${JSON.stringify(dir)};
export async function resolve(s, c, n) {
  if (!(c.parentURL ?? '').startsWith(DIR)) {
    const m = /(?:^|\\/)(space-death-sync|space-death|space-purge|space-id|spaces-api|space-subscription)(?:\\.ts)?$/.exec(s);
    if (m) return { url: MAP[m[1]], shortCircuit: true };
  }
  return n(s, c);
}`;
  register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}

export async function build() {
  hookStubs();
  const env = installEnv('house-founding-4009');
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
  const realWarn = console.warn;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const actions = await import('../../../src/app/lib/house-actions');
    const helpers = await import('../../../src/app/lib/app-helpers');
    const ls = globalThis.localStorage;

    const me = p256FromScalar(pattern(32, 170));
    const founder = p256FromScalar(pattern(32, 171));
    const ME = await deriveDeviceIdFromJwk(me.publicJwk);
    const FOUNDER = await deriveDeviceIdFromJwk(founder.publicJwk);
    const identityOf = (id: string, k: typeof me, o: Record<string, unknown> = {}) => ({ deviceId: id, displayName: 'Mia Muster', privateKeyJwk: k.privateJwk, publicKeyJwk: k.publicJwk, createdAt: '2026-10-21T12:00:00.000Z', ...o });

    const cases: Array<Record<string, unknown>> = [];
    type Script = Record<string, unknown[]>;

    const add = async (name: string, op: string, args: Record<string, unknown>, script: Script, run: () => Promise<unknown>, o: { at?: number; stored?: unknown; identity?: Record<string, unknown> | null } = {}) => {
      for (const k of ['aregoland_spaces', 'aregoland_identity', 'aregoland_profile', 'aregoland_space_deaths']) ls.removeItem(k);
      if (o.identity !== null) ls.setItem('aregoland_identity', JSON.stringify(o.identity ?? identityOf(ME, me)));
      if (o.stored !== undefined) ls.setItem('aregoland_spaces', JSON.stringify(o.stored));
      clock = o.at ?? FIXED_NOW;
      const left: Script = JSON.parse(JSON.stringify(script));
      const calls: Array<[string, string]> = [];
      g.__founding = {
        call: (f: string, a: unknown[]) => {
          // The directory fallback's third argument is the owner key: never recorded.
          calls.push([f, JSON.stringify(f === 'unregisterPublicSpace' ? a.slice(0, 2) : a)]);
          const queue = left[f];
          if (!queue || queue.length === 0) throw new Error(`house-founding vectors: ${name}: ${f} not scripted`);
          const v = queue.shift() as { throws?: string; rejects?: string } | unknown;
          if (v && typeof v === 'object' && 'throws' in (v as object)) throw new Error((v as { throws: string }).throws);
          if (v && typeof v === 'object' && 'rejects' in (v as object)) return Promise.reject(new Error((v as { rejects: string }).rejects));
          // `flushSpacePurges` answers a Map.
          const out = f === 'flushSpacePurges' ? new Map(Object.entries(v as object)) : v;
          return ASYNC.has(f) ? Promise.resolve(out) : out;
        },
      };
      console.warn = () => {};
      let ret: string | null;
      try {
        const v = await run();
        ret = v === undefined ? null : JSON.stringify(v);
      } catch (e) {
        ret = `throws ${(e as Error).name}: ${(e as Error).message}`;
      }
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      console.warn = realWarn;
      delete g.__founding;
      const founderId = (args.o as { founderId?: string } | undefined)?.founderId;
      const ownName = op === 'newHouseRecord' && founderId !== undefined ? helpers.ownShareableNameAs(founderId) : null;
      const ident = o.identity === null ? null : (o.identity ?? identityOf(ME, me));
      const canSign = op === 'closeHouse' ? actions.tryOwnerAuth(ident as never) !== null : null;
      for (const [f, q] of Object.entries(left)) if (q.length) throw new Error(`house-founding vectors: ${name}: ${q.length} answers of ${f} unused`);
      cases.push({
        name, op, args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)])),
        at: clock, stored: o.stored === undefined ? null : JSON.stringify(o.stored), identity: ident ? { deviceId: ident.deviceId, hasKey: !!(ident as { privateKeyJwk?: unknown }).privateKeyJwk } : null,
        script, calls, ownName, canSign, ret,
      });
    };

    // ── newHouseRecord ────────────────────────────────────────────────────
    const pay = { paidUntil: '2026-11-07T12:00:00.000Z', autoRenew: true, payStatus: 'trial' };
    const features = { calendar: true, chat: true, members: { list: true } };
    const base = { founderId: ME, name: 'Haus am See', description: 'Ein Haus', template: 'verein', color: '#123456', tags: ['a', 'b'], features };
    const nh = (name: string, o: Record<string, unknown>, script: Script, opts: Parameters<typeof add>[5] = {}) =>
      add(name, 'newHouseRecord', { o }, script, () => actions.newHouseRecord(o as never), opts);
    const plain: Script = { createSpaceId: ['sp-founded-1'], makeInitialSpacePayState: [pay] };
    await nh('new: plain', base, plain);
    await nh('new: names trimmed', { ...base, name: '  \t Haus \n', description: ' ﻿ Text  　' }, plain);
    await nh('new: odd whitespace kept inside', { ...base, name: 'A​B  C', description: '' }, plain);
    await nh('new: no tags, no features', { ...base, tags: [], features: {} }, plain);
    await nh('new: pay off', base, { createSpaceId: ['sp-founded-2'], makeInitialSpacePayState: [{ paidUntil: null, autoRenew: true, payStatus: 'active' }] });
    await nh('new: another template and colour', { ...base, template: 'familie', color: '' }, plain);
    await nh('new: another founder id', { ...base, founderId: FOUNDER }, plain);
    await nh('new: founder with a profile name', base, plain, { identity: identityOf(ME, me, { displayName: 'Profil Name' }) });
    await nh('new: no identity', base, plain, { identity: null });
    await nh('new: id refused', base, { createSpaceId: [{ rejects: 'createSpaceId: unbrauchbare Gründer-Kennung' }] });
    await nh('new: at another moment', base, plain, { at: FIXED_NOW + 86_400_000 + 123 });
    await nh('new: odd id', base, { createSpaceId: ['sp "1" ü/ '], makeInitialSpacePayState: [pay] });

    // ── closeHouse ────────────────────────────────────────────────────────
    const death = { v: 1, space_id: 'sp-close', founder_id: ME, died_at: FIXED_NOW, account_signature: 'c2ln' };
    const members = [{ deviceId: ME, role: 'founder', displayName: 'Mia' }, { deviceId: 'member-2', role: 'guest' }, { deviceId: 'member-3', role: 'admin', memberDevices: { devices: [{ deviceId: 'member-3b' }] } }];
    const house = (o: Record<string, unknown> = {}) => ({ id: 'sp-close', name: 'Haus zu', founderId: ME, visibility: 'private', members, posts: [{ id: 'p1' }], ...o });
    const ok: Script = {
      createSpaceDeath: [death], recordSpaceDeath: [true], isSpaceDead: [true], rememberClosedSpace: [undefined],
      broadcastSpaceDeath: [undefined], setPurgePending: [undefined], flushSpacePurges: [{ 'sp-close': 'done' }], purgeSpaceData: [undefined],
    };
    const ch = (name: string, space: Record<string, unknown>, script: Script, listIndex: number | undefined, opts: Parameters<typeof add>[5] = {}) =>
      add(name, 'closeHouse', { space, listIndex }, script, () => {
        const ident = JSON.parse(ls.getItem('aregoland_identity') ?? 'null');
        return listIndex === undefined ? actions.closeHouse(ident, space as never) : actions.closeHouse(ident, space as never, listIndex);
      }, opts);
    await ch('close: on the founder device', house(), ok, 2);
    await ch('close: purge done, public', house({ visibility: 'public' }), ok, 0);
    await ch('close: purge held, public: the directory fallback', house({ visibility: 'public' }), { ...ok, flushSpacePurges: [{ 'sp-close': 'failed' }], unregisterPublicSpace: [true] }, 0);
    await ch('close: purge missing, public', house({ visibility: 'public' }), { ...ok, flushSpacePurges: [{}], unregisterPublicSpace: [true] }, 0);
    await ch('close: purge held, private', house(), { ...ok, flushSpacePurges: [{ 'sp-close': 'failed' }] }, 0);
    await ch('close: purge held, public, no key', house({ visibility: 'public' }), { ...ok, flushSpacePurges: [{ 'sp-close': 'failed' }] }, 0, { identity: { deviceId: ME, publicKeyJwk: me.publicJwk } });
    await ch('close: purge held, public, fallback refused', house({ visibility: 'public' }), { ...ok, flushSpacePurges: [{ 'sp-close': 'refused' }], unregisterPublicSpace: [{ rejects: 'offline' }] }, 1);
    await ch('close: the flush throws', house({ visibility: 'public' }), { ...ok, flushSpacePurges: [{ rejects: 'boom' }] }, 0);
    await ch('close: the local purge throws beside it', house(), { ...ok, purgeSpaceData: [{ rejects: 'disk' }] }, 0);
    await ch('close: cannot sign', house(), { createSpaceDeath: [null] }, 0);
    await ch('close: the proof is not kept', house(), { createSpaceDeath: [death], recordSpaceDeath: [false], isSpaceDead: [false] }, 0);
    await ch('close: kept though record said no', house(), { ...ok, recordSpaceDeath: [false] }, 0);
    await ch('close: not the founder', house({ founderId: 'someone-else' }), {}, 0);
    await ch('close: not the founder, no member row', house({ founderId: 'someone-else', members: [{ deviceId: ME }] }), {}, 0);
    await ch('close: the founder\'s other device', house({ founderId: FOUNDER, members: [{ deviceId: FOUNDER, role: 'founder', memberDevices: { devices: [{ deviceId: 'x' }, { deviceId: ME }] } }, { deviceId: 'member-2' }] }), ok, 3);
    await ch('close: the founder\'s other device, odd device rows', house({ founderId: FOUNDER, members: [{ deviceId: FOUNDER, memberDevices: { devices: [null, { deviceId: ME }] } }] }), ok, 0);
    await ch('close: founder row without devices', house({ founderId: FOUNDER, members: [{ deviceId: FOUNDER }] }), {}, 0);
    await ch('close: no members', house({ members: [] }), ok, 0);
    await ch('close: the list place from the store', house(), ok, undefined, { stored: [{ id: 'other' }, { id: 'sp-close' }] });
    await ch('close: not in the store', house(), ok, undefined, { stored: [{ id: 'other' }] });
    await ch('close: odd house id', house({ id: 'sp "zu" ü' }), { ...ok, flushSpacePurges: [{ 'sp "zu" ü': 'done' }] }, 0);

    return {
      note: 'Card 6 house founding and closing (4009z): every case is one web function of house-actions.ts with its arguments as JSON text (newHouseRecord: o; closeHouse: space, listIndex — the identity is the stored one), the moment (at), the house store (stored, text or null), the identity (deviceId, whether it holds a key), the script = the answers of the other files\' functions in order ({rejects}/{throws} = they failed; flushSpacePurges answers its Map as an object), calls = every such call [fn, args as JSON] in order, the beside-running ones after the case settled; ownName = ownShareableNameAs(founderId) in that store; canSign = whether tryOwnerAuth gives a proof; ret = the answer (JSON text, or "throws Name: message").',
      me: { id: ME }, founder: { id: FOUNDER },
      cases,
    };
  } finally {
    g.Date = RealDate;
    console.warn = realWarn;
    delete g.__founding;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 30) problems.push('house-founding: fewer cases than written');
  return problems;
}
