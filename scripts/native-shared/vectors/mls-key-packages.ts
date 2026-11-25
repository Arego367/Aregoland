/**
 * The device's MLS key packages (4930d; `src/app/lib/mls/key-package.ts`):
 * the private halves (found by their public form, taken once — the taking
 * also takes the public form out of every own pool —, stored beside the
 * others), the own pool offered in the id handshake (the stored list's texts,
 * the single package of the 379e days as the page's start, only packages whose
 * half is still here, made up to 8), and the learned packages of other devices
 * (merged without doubles, the newest 32 kept, an unchanged pool not written,
 * an add takes the oldest).
 *
 * Every case starts from the storage it names (`before`: each key with its
 * text, in the storage's key order), calls one web function (`fn`, `args`
 * each JSON text) and records its answer (`ret`, JSON text or `throws <name>`)
 * and the storage after it (`after`). Cases whose function made new packages
 * (`made: true`) carry the MLS module's output and are the web's own proof;
 * every other case is replayed through the core's JSON face in
 * `core/tests/vectors_mls_key_packages.rs`.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export const BAG = 'aregoland_mls_private_packages';
export const POOL = 'aregoland_mls_handshake_pool';
export const LEGACY = 'aregoland_mls_handshake_keypackage';
export const LEARNED = 'aregoland_mls_learned_keypackages';
export const IDPOOL = 'aregoland_identity_mls_pool_';

export async function build() {
  const env = installEnv('mls-key-packages-4930d');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const K = await import('../../../src/app/lib/mls/key-package');
    const cases: Array<Record<string, unknown>> = [];
    const snapshot = () => {
      const out: Array<[string, string]> = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (k === BAG || k === POOL || k === LEGACY || k === LEARNED || k.startsWith(IDPOOL)) out.push([k, localStorage.getItem(k)!]);
      }
      return out;
    };
    const setState = (state: Array<[string, string]>) => {
      for (const [k] of snapshot()) localStorage.removeItem(k);
      for (const [k, v] of state) localStorage.setItem(k, v);
    };
    const add = async (name: string, state: Array<[string, string]>, fn: string, args: unknown[], run: () => unknown, made = false) => {
      setState(state);
      const before = snapshot();
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: args.map((a) => (a === undefined ? null : JSON.stringify(a))), before, ret, after: snapshot(), ...(made ? { made: true } : {}) });
    };
    const bag = (m: Record<string, unknown>) => JSON.stringify({ byPublic: m });
    const P = (i: number) => `AAEQ${'x'.repeat(i % 3)}pub${i}`;
    const S = (i: number) => `priv${i}`;

    // ── the private halves ───────────────────────────────────────────────
    const full: Array<[string, string]> = [[BAG, bag({ [P(1)]: S(1), [P(2)]: S(2) })]];
    for (const [label, state, pub] of [
      ['a half that is there', full, P(1)], ['one that is not', full, P(3)], ['no bag', [], P(1)], ['a bag that does not parse', [[BAG, '{x']], P(1)],
      ['a bag of null', [[BAG, 'null']], P(1)], ['a bag of a number', [[BAG, '5']], P(1)], ['a bag without its map', [[BAG, '{}']], P(1)],
      ['a map that is a list', [[BAG, '{"byPublic":["a"]}']], '0'], ['a half of null', [[BAG, bag({ [P(1)]: null })]], P(1)],
      ['a half that is empty', [[BAG, bag({ [P(1)]: '' })]], P(1)], ['a half that is a number', [[BAG, bag({ [P(1)]: 7 })]], P(1)], ['an empty public form', [[BAG, bag({ '': 'leer' })]], ''],
    ] as Array<[string, Array<[string, string]>, string]>) {
      await add(`peek: ${label}`, state, 'peek', [pub], () => K.peekPrivatePackage(pub));
      await add(`take: ${label}`, state, 'take', [pub], () => K.takePrivatePackage(pub));
    }
    const pools: Array<[string, string]> = [[BAG, bag({ [P(1)]: S(1), [P(2)]: S(2) })], [POOL, JSON.stringify([P(1), P(2), P(3)])], [`${IDPOOL}haus-1`, JSON.stringify([P(4), P(1)])], [`${IDPOOL}haus-2`, JSON.stringify([P(5)])]];
    await add('take: out of every own pool', pools, 'take', [P(1)], () => K.takePrivatePackage(P(1)));
    await add('take: out of the 379e single package', [[BAG, bag({ [P(1)]: S(1) })], [LEGACY, P(1)]], 'take', [P(1)], () => K.takePrivatePackage(P(1)));
    await add('take: a pool that does not parse ends the walk', [[BAG, bag({ [P(1)]: S(1) })], [`${IDPOOL}a`, '[x'], [`${IDPOOL}b`, JSON.stringify([P(1)])]], 'take', [P(1)], () => K.takePrivatePackage(P(1)));
    await add('take: a pool that is no list', [[BAG, bag({ [P(1)]: S(1) })], [POOL, '{"a":1}'], [`${IDPOOL}a`, '7']], 'take', [P(1)], () => K.takePrivatePackage(P(1)));
    for (const [label, state, packages] of [
      ['into an empty store', [], [{ encodedPublic: P(1), encodedPrivate: S(1) }, { encodedPublic: P(2), encodedPrivate: S(2) }]],
      ['beside others', full, [{ encodedPublic: P(3), encodedPrivate: S(3) }]], ['over one that is there', full, [{ encodedPublic: P(1), encodedPrivate: 'neu' }]],
      ['none', full, []], ['into a bag without its map', [[BAG, '{"andere":1}']], [{ encodedPublic: P(1), encodedPrivate: S(1) }]],
      ['into a bag that does not parse', [[BAG, 'kaputt']], [{ encodedPublic: P(1), encodedPrivate: S(1) }]], ['into a bag of null', [[BAG, 'null']], [{ encodedPublic: P(1), encodedPrivate: S(1) }]],
      ['into a bag that is a list', [[BAG, '[1]']], [{ encodedPublic: P(1), encodedPrivate: S(1) }]], ['into a map that is a number', [[BAG, '{"byPublic":5}']], [{ encodedPublic: P(1), encodedPrivate: S(1) }]],
      ['a package without its half', full, [{ encodedPublic: P(1) }]], ['a package without its public form', full, [{ encodedPrivate: 'x' }]],
      ['a package of null', full, [null]], ['a package that is a text', full, ['abc']], ['no list', full, 'abc'],
    ] as Array<[string, Array<[string, string]>, unknown]>) {
      await add(`store: ${label}`, state, 'store', [packages], () => K.storePrivatePackages(packages as never));
    }

    // ── the own pool ─────────────────────────────────────────────────────
    const fullBag = bag(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [P(i), S(i)])));
    for (const [label, state] of [
      ['a pool with halves', [[BAG, fullBag], [POOL, JSON.stringify([P(1), P(2)])]]], ['a pool with a spent one', [[BAG, bag({ [P(1)]: S(1) })], [POOL, JSON.stringify([P(1), P(2)])]]],
      ['no pool, the 379e single package', [[BAG, fullBag], [LEGACY, P(3)]]], ['no pool, nothing', [[BAG, fullBag]]], ['a pool that does not parse', [[BAG, fullBag], [POOL, '[x'], [LEGACY, P(3)]]],
      ['a pool that is no list', [[BAG, fullBag], [POOL, '{}'], [LEGACY, P(3)]]], ['an empty pool text', [[BAG, fullBag], [POOL, ''], [LEGACY, P(3)]]], ['odd entries', [[BAG, fullBag], [POOL, JSON.stringify([P(1), '', 5, null, P(1), [P(2)]])]]],
      ['a bag of null', [[BAG, 'null'], [POOL, JSON.stringify([P(1)])]]], ['an empty pool list', [[BAG, fullBag], [POOL, '[]'], [LEGACY, P(3)]]],
    ] as Array<[string, Array<[string, string]>]>) {
      await add(`offer: ${label}`, state, 'offer', [], () => K.getHandshakeKeyPackages());
    }
    const eight = JSON.stringify(Array.from({ length: 8 }, (_, i) => P(i)));
    await add('replenish: a full pool', [[BAG, fullBag], [POOL, eight], [LEGACY, P(9)]], 'replenish', ['dev-1'], () => K.replenishHandshakeKeyPackages('dev-1'));
    await add('replenish: more than full', [[BAG, fullBag], [POOL, JSON.stringify(Array.from({ length: 10 }, (_, i) => P(i)))]], 'replenish', ['dev-1'], () => K.replenishHandshakeKeyPackages('dev-1'));
    await add('replenish: one short', [[BAG, fullBag], [POOL, JSON.stringify(Array.from({ length: 7 }, (_, i) => P(i)))]], 'replenish', ['dev-1'], () => K.replenishHandshakeKeyPackages('dev-1'), true);
    await add('replenish: from nothing', [], 'replenish', ['dev-1'], () => K.replenishHandshakeKeyPackages('dev-1'), true);

    // ── the learned packages ─────────────────────────────────────────────
    const learned = (m: Record<string, unknown>): Array<[string, string]> => [[LEARNED, JSON.stringify(m)]];
    const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => P(from + i));
    for (const [label, state, peer, list] of [
      ['into an empty store', [], 'AC-1', [P(1), P(2)]], ['beside a pool', learned({ 'AC-1': [P(1)] }), 'AC-1', [P(2)]], ['the same again', learned({ 'AC-1': [P(1), P(2)] }), 'AC-1', [P(1), P(2)]],
      ['doubles and empties', [], 'AC-1', [P(1), '', P(1), P(2)]], ['past the cap', learned({ 'AC-1': many(0, 30) }), 'AC-1', many(30, 5)], ['far past the cap', [], 'AC-1', many(0, 40)],
      ['the same at the cap', learned({ 'AC-1': many(0, 32) }), 'AC-1', [P(5)]], ['another device', learned({ 'AC-1': [P(1)] }), 'AC-2', [P(1)]], ['no device', learned({}), '', [P(1)]],
      ['no packages', learned({ 'AC-1': [P(1)] }), 'AC-1', []], ['a text for the list', [], 'AC-1', 'abc'], ['a store of the 379e days', learned({ 'AC-1': P(1), 'AC-2': '', 'AC-3': 7 }), 'AC-1', [P(2)]],
      ['a store that does not parse', [[LEARNED, '{x']], 'AC-1', [P(1)]], ['a store of null', [[LEARNED, 'null']], 'AC-1', [P(1)]], ['a store that is a list', [[LEARNED, '[["a"]]']], 'AC-1', [P(1)]],
      ['a store that is a text', [[LEARNED, '"ab"']], 'AC-1', [P(1)]], ['odd entries kept out', learned({ 'AC-1': [P(1), 5, null, ''] }), 'AC-1', [P(2)]], ['numbered device ids', learned({ b: [P(1)], 10: [P(2)], 2: [P(3)] }), 'a', [P(4)]],
    ] as Array<[string, Array<[string, string]>, string, unknown]>) {
      await add(`learn: ${label}`, state, 'learn', [peer, list], () => K.storeLearnedKeyPackages(peer, list as never));
    }
    await add('learn one: a package', learned({ 'AC-1': [P(1)] }), 'learnOne', ['AC-1', P(2)], () => K.storeLearnedKeyPackage('AC-1', P(2)));
    await add('learn one: an empty one', learned({ 'AC-1': [P(1)] }), 'learnOne', ['AC-1', ''], () => K.storeLearnedKeyPackage('AC-1', ''));
    for (const [label, state, device] of [
      ['the oldest of two', learned({ 'AC-1': [P(1), P(2)], 'AC-2': [P(3)] }), 'AC-1'], ['the last one', learned({ 'AC-2': [P(3)], 'AC-1': [P(1)] }), 'AC-1'], ['a device without any', learned({ 'AC-1': [P(1)] }), 'AC-9'],
      ['an empty list', learned({ 'AC-1': [] }), 'AC-1'], ['no store', [], 'AC-1'], ['a store of the 379e days', learned({ 'AC-1': P(1), 'AC-2': [5, P(2)] }), 'AC-2'],
    ] as Array<[string, Array<[string, string]>, string]>) {
      await add(`take learned: ${label}`, state, 'takeLearned', [device], () => K.fetchKeyPackageForUser(device));
    }
    // The same store asked twice in a row (the parse kept by its text).
    const twice: Array<[string, string]> = learned({ 'AC-1': [P(1), P(2), P(3)] });
    setState(twice);
    for (const [i, fn] of ['learn', 'takeLearned', 'learn', 'takeLearned'].entries()) {
      const before = snapshot();
      let ret: string | null;
      try {
        ret = J(fn === 'learn' ? K.storeLearnedKeyPackages('AC-1', [P(1), P(10 + i)]) : await K.fetchKeyPackageForUser('AC-1'));
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name: `in a row ${i + 1}: ${fn}`, fn, args: fn === 'learn' ? [JSON.stringify('AC-1'), JSON.stringify([P(1), P(10 + i)])] : [JSON.stringify('AC-1')], before, ret, after: snapshot() });
    }

    return {
      note: 'MLS key packages (4930d): each case starts from `before` (storage key → text, in key order), calls one web function of mls/key-package.ts with `args` (JSON texts) and records `ret` (JSON text or "throws <name>") and `after`. Cases with `made` carry new packages of the MLS module (web-only proof).',
      cases,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null; made?: boolean }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`mls-key-packages: no case where ${what}`); };
  any('a half was taken', cases.some((c) => c.fn === 'take' && c.ret === '"priv1"'));
  any('a learned package was taken', cases.some((c) => c.fn === 'takeLearned' && c.ret !== 'null'));
  any('new packages were made', cases.some((c) => c.made));
  if (cases.length < 80) problems.push(`mls-key-packages: only ${cases.length} cases`);
  return problems;
}
