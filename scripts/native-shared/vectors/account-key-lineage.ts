/**
 * Account key lineage vectors (N2, 3642o, card 2 rest part 5b, 3906ae): the
 * account key's succession graph as the web app runs it, written by the web
 * app's own functions in `src/app/lib/account-key-lineage.ts` —
 *
 *   * a succession's shape, its check (both signatures; forged, replayed with
 *     another time or kind, a foreign successor, keys WebCrypto refuses for
 *     `verify`), the carried chain (the last 16 well-formed ones), the
 *     fingerprint of a key;
 *   * the stored record `aregoland_account_key_lineage` over every shape (the
 *     first version's list checked and taken under `legacy`, version 2's
 *     origins with their edge filter and caps, JavaScript's member order);
 *   * absorbing carried chains under an origin (only checked statements, the
 *     last 16 of a message, nothing without an origin, a full part giving
 *     way only for an edge held elsewhere, a flood that locks only its own
 *     part), the event when something new was learned;
 *   * the verdicts: retired, against a pin (all six), which are accepted,
 *     converged predecessors, an ambiguous pin, a contested key, a walk past
 *     64 keys, and the two synchronous readers.
 *
 * Keys are made inside the run (`installEnv` seeds them and the ECDSA
 * nonces, so the successions are the same every run); the first four are
 * card 2's account-key vector keys. After every step: the answer, whether it
 * threw, the events the page heard and the exact stored string. Built in a
 * process of its own (`isolated.ts`). Since 3906ae the rules are adapters
 * over the core's account card (part `lineage`, start module): the committed
 * file is the web app's behaviour from before the switch, which the core must
 * keep (`core/tests/vectors_account_key_lineage.rs`).
 */
import { installEnv } from './env';
import { A } from './account-key';

const KEY = 'aregoland_account_key_lineage';
const T = '2026-10-21T12:00:00.000Z';

type Jwk = JsonWebKey;
type Pair = { publicKeyJwk: Jwk; privateKeyJwk: Jwk };
type Step = Record<string, unknown> & { op: string };

const events: Array<{ type: string }> = [];
function installEvents(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.dispatchEvent;
  g.dispatchEvent = (e: Event) => { events.push({ type: e.type }); return true; };
  return () => { g.dispatchEvent = had; };
}

export async function build() {
  const env = installEnv('account-key-lineage-vectors-3906ae');
  const restoreEvents = installEvents();
  try {
    const L = await import('../../../src/app/lib/account-key-lineage');
    const C = await import('../../../src/app/auth/crypto');

    // ── keys and successions ────────────────────────────────────────────────
    const K: Pair[] = [...A.keys];
    const make = async (): Promise<Pair> => C.exportKeyPairAsJWK(await C.generateIdentityKeyPair());
    // K4, K5: a second fork and a merge; G: a chain of 66 keys (a walk past 64).
    K.push(await make(), await make());
    const G: Pair[] = [];
    for (let i = 0; i < 66; i++) G.push(await make());
    const pub = (k: Pair) => ({ kty: k.publicKeyJwk.kty, crv: k.publicKeyJwk.crv, x: k.publicKeyJwk.x, y: k.publicKeyJwk.y });
    const succ = async (kind: 'rotate' | 'merge', a: Pair, b: Pair, at = T) => {
      const s = await L.createAccountKeySuccession(kind, a, b, at);
      if (!s) throw new Error('lineage vectors: a succession did not hold');
      return s as unknown as Record<string, unknown>;
    };
    const { rot12: s01, rot23: s12, merge43: m32, rot14: s03 } = A.s;
    const m42 = await succ('merge', K[4], K[2]);
    const m54 = await succ('merge', K[5], K[4]);
    const s13 = await succ('rotate', K[1], K[3]);
    const s35 = await succ('rotate', K[3], K[5]);
    const chain: Record<string, unknown>[] = [];
    for (let i = 0; i < 65; i++) chain.push(await succ('rotate', G[i], G[i + 1], `2026-09-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00.000Z`));
    const fp = async (k: Pair) => L.accountKeyFingerprint(k.publicKeyJwk);
    const F = await Promise.all(K.map(fp));
    const GF = await Promise.all(G.map(fp));

    const raw = (value: unknown): Step => ({ op: 'raw', value: value === null || typeof value === 'string' ? value : JSON.stringify(value) });
    const P = (k: Pair) => pub(k);

    const BROKEN: unknown[] = [null, 5, 'x', [], {}, { ...s01, v: 2 }, { ...s01, v: '1' }, { ...s01, kind: 'swap' }, { ...s01, prev: [] },
      { ...s01, prev: { x: 1, y: 'y' } }, { ...s01, next: s01.prev }, { ...s01, at: 5 }, { ...s01, prevSig: '' }, { ...s01, nextSig: null }];
    const ATTACKS: unknown[] = [
      s01,
      { ...s01, prevSig: s01.nextSig, nextSig: s01.prevSig },
      { ...s01, at: '2026-10-09T00:00:00.000Z' },
      { ...s01, kind: 'merge' },
      { ...s01, next: P(K[3]) },
      { ...s01, prev: P(K[2]) },
      { ...s01, prevSig: s12.prevSig },
      { ...s01, prevSig: `WA1:${s01.prevSig}` },
      { ...s01, prev: { ...(s01.prev as object), key_ops: ['sign'] } },
      { ...s01, prev: { ...(s01.prev as object), key_ops: ['verify', 'sign'], ext: false } },
      { ...s01, prev: { ...(s01.prev as object), key_ops: [] } },
      { ...s01, prev: { ...(s01.prev as object), key_ops: 'verify' } },
      { ...s01, prev: { ...(s01.prev as object), key_ops: ['verify', 'verify'] } },
      { ...s01, next: { ...(s01.next as object), use: 'enc' } },
      { ...s01, next: { ...(s01.next as object), use: 'sig', alg: 'ES256' } },
      { ...s01, next: { ...(s01.next as object), alg: 'ES384' } },
      { ...s01, next: { ...K[1].privateKeyJwk } },
      { ...s01, prev: { ...(s01.prev as object), crv: 'P-384' } },
      { ...s01, prev: { ...(s01.prev as object), kty: 'RSA' } },
      { ...s01, prev: { ...(s01.prev as object), x: (s01.prev as Jwk).y } },
      { z: 1, ...s01, extra: { deep: [1, 2, 3] } },
      { ...s01, prevSig: 'A'.repeat(4000) },
      ...BROKEN,
    ];

    const SCENARIOS: Array<{ name: string; steps: Step[] }> = [
      {
        name: 'shapes-and-checks',
        steps: [
          ...[...ATTACKS].map((r) => ({ op: 'wellFormed', r })),
          // Checked once, a statement is remembered by its canonical form and
          // both signatures: the key variants first, before the memo knows it.
          ...[...ATTACKS.slice(1), ATTACKS[0], ...ATTACKS.slice(8, 16)].map((raw) => ({ op: 'verify', raw })),
          ...ATTACKS.slice(8, 16).flatMap((raw) => [{ op: 'reset' }, { op: 'verify', raw }]),
          ...[m42, m54, s13, chain[0]].map((raw) => ({ op: 'verify', raw })),
          ...[P(K[0]), K[0].privateKeyJwk, K[0].publicKeyJwk, { ...P(K[0]), crv: 'P-384' }, { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'BBBB' },
            null, undefined, 'text', {}, { y: P(K[1]).y, x: P(K[1]).x, crv: 'P-256', kty: 'EC' }, { ...P(K[2]), d: 'x' }].map((jwk) => ({ op: 'fingerprint', jwk })),
          ...[undefined, null, 'x', {}, [s01, null, s12], [...BROKEN, s01], Array.from({ length: 20 }, (_, i) => ({ ...s01, at: `t${i}` }))].map((chain) => ({ op: 'carried', chain })),
          ...['same', 'successor', 'unrelated', 'retired', 'ambiguous', 'unproven', 'x', ''].map((verdict) => ({ op: 'accepts', verdict })),
        ],
      },
      {
        name: 'stored-shapes',
        steps: [
          ...[null, '', 'kaputt', '5', '"s"', 'null', '{}', '{"v":"2","origins":{}}', '{"v":3,"origins":{}}', '[]', [5, 'x', null],
            [s01, { ...s01, prevSig: s12.prevSig }, null, s12], [m32, s03, { ...s01, at: 'x' }],
            { v: 2, origins: 'text' }, { v: 2, origins: null },
            { v: 2, origins: [{ edges: [[F[0], F[1]]], at: 1 }, null, { edges: [[F[1], F[2]]] }] },
            {
              v: 2, origins: {
                'dev-b': { edges: [[F[1], F[2]], [F[0], F[0]], [F[0]], [F[0], F[1], F[2]], [1, 2], ['short', F[1]], [`${F[0]}!`, F[1]], ['ä'.repeat(10), F[1]],
                  ['A'.repeat(64), F[3]], ['A'.repeat(65), F[3]], 'x', null], at: 'later' },
                '7': { edges: [[F[0], F[1]]], at: 1.5 },
                '__proto__': { edges: [[F[3], F[2]]], at: 3 },
                'dev-a': { edges: Array.from({ length: 40 }, (_, i) => [GF[i], GF[i + 1]]), at: 1e21 },
                'none': { edges: [], at: 4 },
                'bad': null, 'num': 5, 'arr': [[F[0], F[1]]], 'noEdges': { at: 1 }, 'edgesText': { edges: 'x' },
              },
            },
          ].flatMap((v) => [
            raw(v),
            { op: 'retiredSync', jwk: P(K[0]) },
            { op: 'retired', jwk: P(K[0]) }, { op: 'retired', jwk: P(K[1]) }, { op: 'retired', jwk: P(K[3]) }, { op: 'retired', jwk: G[20].publicKeyJwk },
            { op: 'retiredSync', jwk: P(K[0]) }, { op: 'retiredSync', jwk: K[0].publicKeyJwk },
            { op: 'ambiguous', pin: P(K[0]) },
            { op: 'headCanonSync', jwk: P(K[0]) },
            // A write shows the record as the web writes it back.
            { op: 'absorb', raw: [s13], origin: 'writer' },
          ]),
        ],
      },
      {
        name: 'absorb-and-verdicts',
        steps: [
          { op: 'retiredSync', jwk: P(K[0]) }, { op: 'headCanonSync', jwk: P(K[0]) }, { op: 'prime' },
          { op: 'absorb', raw: [s01], origin: '' }, { op: 'absorb', raw: s01, origin: 'dev-a' }, { op: 'absorb', raw: [], origin: 'dev-a' },
          { op: 'absorb', raw: [{ ...s01, prevSig: s12.prevSig }, { ...s01, next: P(K[3]) }], origin: 'dev-a' },
          { op: 'absorb', raw: [s01], origin: 'dev-a' }, { op: 'absorb', raw: [s01], origin: 'dev-a' }, { op: 'absorb', raw: [s01, s01], origin: 'dev-c' },
          { op: 'retiredSync', jwk: P(K[0]) }, { op: 'retiredSync', jwk: P(K[1]) }, { op: 'headCanonSync', jwk: P(K[0]) }, { op: 'headCanonSync', jwk: K[0].privateKeyJwk },
          { op: 'judge', pin: F[0], candidate: P(K[1]) }, { op: 'judge', pin: F[0], candidate: P(K[0]) }, { op: 'judge', pin: F[1], candidate: P(K[1]) },
          { op: 'judge', pin: F[1], candidate: P(K[2]) }, { op: 'judge', pin: F[2], candidate: P(K[0]) }, { op: 'judge', pin: '', candidate: P(K[1]) },
          { op: 'judge', pin: F[0], candidate: null }, { op: 'judge', pin: F[0], candidate: { kty: 'EC' } },
          // The session forgets what it proved: the stored conclusion alone opens nothing.
          { op: 'reset' },
          { op: 'judge', pin: F[0], candidate: P(K[1]) }, { op: 'judge', pin: F[0], candidate: P(K[1]), extra: [s01] },
          { op: 'judge', pin: F[0], candidate: P(K[1]), extra: [{ ...s01, prevSig: s12.prevSig }] },
          { op: 'judge', pin: F[0], candidate: P(K[2]), extra: [s12] }, { op: 'judge', pin: F[0], candidate: P(K[2]), extra: [s01, s12] },
          { op: 'retired', jwk: P(K[1]) }, { op: 'retired', jwk: P(K[1]), extra: [s12] }, { op: 'retired', jwk: P(K[1]), extra: 'x' },
          // A fork: K0 has two successors — none counts.
          { op: 'absorb', raw: [s03], origin: 'dev-b' },
          { op: 'judge', pin: F[0], candidate: P(K[1]) }, { op: 'judge', pin: F[0], candidate: P(K[3]) }, { op: 'judge', pin: F[3], candidate: P(K[3]) },
          { op: 'ambiguous', pin: P(K[0]) }, { op: 'ambiguous', pin: P(K[1]) }, { op: 'ambiguous', pin: P(K[3]) }, { op: 'ambiguous', pin: null },
          { op: 'contested', jwk: P(K[1]) }, { op: 'contested', jwk: P(K[3]) }, { op: 'contested', jwk: P(K[2]) }, { op: 'contested', jwk: P(K[5]) },
          { op: 'contested', jwk: P(K[2]), extra: [s12] }, { op: 'contested', jwk: null },
          { op: 'headCanonSync', jwk: P(K[0]) }, { op: 'headCanonSync', jwk: P(K[1]) },
          // The fork closes into one head (K1 → K3).
          { op: 'absorb', raw: [s13], origin: 'dev-a' },
          { op: 'judge', pin: F[0], candidate: P(K[3]) }, { op: 'judge', pin: F[1], candidate: P(K[3]) }, { op: 'ambiguous', pin: P(K[0]) },
          { op: 'contested', jwk: P(K[3]) }, { op: 'headCanonSync', jwk: P(K[0]) }, { op: 'headCanonSync', jwk: P(K[1]) }, { op: 'retiredSync', jwk: P(K[1]) },
          ...['same', 'successor', 'unrelated', 'retired', 'ambiguous', 'unproven'].map((verdict) => ({ op: 'accepts', verdict })),
        ],
      },
      {
        name: 'converged',
        steps: [
          { op: 'converged', current: P(K[2]), carried: [m32] },
          { op: 'converged', current: P(K[2]), carried: [m32, m42] },
          { op: 'converged', current: P(K[2]), carried: [m54, m42] },
          { op: 'converged', current: P(K[2]), carried: [m42, m54, m32] },
          { op: 'converged', current: P(K[2]), carried: [s01, s12] },
          { op: 'converged', current: P(K[2]), carried: [{ ...m32, nextSig: m42.nextSig }] },
          { op: 'converged', current: P(K[4]), carried: [m32] },
          { op: 'converged', current: P(K[2]), carried: [] }, { op: 'converged', current: null, carried: [m32] }, { op: 'converged', current: P(K[2]), carried: 'x' },
          { op: 'converged', current: P(K[2]), carried: [m32, ...Array.from({ length: 16 }, () => s01)] },
          // K0 → K3 known: K3's own succession still has one end, it converges.
          { op: 'absorb', raw: [s03], origin: 'dev-b' },
          { op: 'converged', current: P(K[2]), carried: [m32] },
          { op: 'absorb', raw: [m32], origin: 'dev-a' },
          { op: 'converged', current: P(K[2]), carried: [m32, s03] },
          // K3 also rotated away to K5 elsewhere: its succession forks, it no longer converges.
          { op: 'absorb', raw: [s35], origin: 'dev-c' },
          { op: 'converged', current: P(K[2]), carried: [m32] },
          { op: 'converged', current: P(K[2]), carried: [m42, m32] },
        ],
      },
      {
        name: 'caps-and-floods',
        steps: [
          // The honest retirement of K0, then a flood under another origin.
          { op: 'absorb', raw: [s01], origin: 'honest' },
          { op: 'absorb', raw: chain.slice(0, 20), origin: 'flood' },
          { op: 'absorb', raw: chain.slice(16, 32), origin: 'flood' },
          { op: 'absorb', raw: chain.slice(32, 48), origin: 'flood' },
          { op: 'absorb', raw: chain.slice(48, 64), origin: 'flood' },
          { op: 'retired', jwk: P(K[0]) }, { op: 'retired', jwk: G[3].publicKeyJwk }, { op: 'retired', jwk: G[60].publicKeyJwk },
          // A full part gives way only for an edge held elsewhere.
          { op: 'absorb', raw: chain.slice(0, 8), origin: 'other' },
          { op: 'absorb', raw: chain.slice(48, 64), origin: 'flood' },
          { op: 'reset' },
          { op: 'retired', jwk: G[2].publicKeyJwk }, { op: 'retired', jwk: G[50].publicKeyJwk }, { op: 'retired', jwk: G[60].publicKeyJwk },
          // A walk past 64 keys is ambiguous, never free.
          { op: 'absorb', raw: chain.slice(32, 48), origin: 'a2' }, { op: 'absorb', raw: chain.slice(48, 65), origin: 'a3' },
          { op: 'judge', pin: GF[0], candidate: G[65].publicKeyJwk }, { op: 'judge', pin: GF[10], candidate: G[65].publicKeyJwk },
          { op: 'judge', pin: GF[10], candidate: G[65].publicKeyJwk, extra: chain.slice(49, 65) },
          { op: 'ambiguous', pin: G[0].publicKeyJwk }, { op: 'ambiguous', pin: G[1].publicKeyJwk }, { op: 'ambiguous', pin: G[10].publicKeyJwk },
          { op: 'contested', jwk: G[65].publicKeyJwk }, { op: 'contested', jwk: G[30].publicKeyJwk },
          { op: 'headCanonSync', jwk: G[0].publicKeyJwk }, { op: 'headCanonSync', jwk: G[10].publicKeyJwk },
          // Over-long messages: only the last 16.
          { op: 'reset' }, raw(null),
          { op: 'absorb', raw: chain.slice(0, 30), origin: 'long' },
          { op: 'retired', jwk: G[0].publicKeyJwk }, { op: 'retired', jwk: G[14].publicKeyJwk }, { op: 'retired', jwk: G[29].publicKeyJwk },
          { op: 'retired', jwk: G[0].publicKeyJwk, extra: chain.slice(0, 17) },
        ],
      },
    ];

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      L.resetAccountKeyLineageForTests();
      const out = [];
      for (const step of sc.steps) {
        events.length = 0;
        let ret: unknown = null;
        let error: string | null = null;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(KEY);
              else localStorage.setItem(KEY, step.value as string);
              L.resetAccountKeyLineageForTests();
              break;
            case 'reset': L.resetAccountKeyLineageForTests(); break;
            case 'prime': L.primeAccountKeyLineage(); break;
            case 'wellFormed': ret = L.wellFormedSuccession(step.r); break;
            case 'verify': ret = await L.verifyAccountKeySuccession(step.raw); break;
            case 'fingerprint': ret = await L.accountKeyFingerprint(step.jwk as Jwk); break;
            case 'carried': ret = JSON.stringify(L.carriedSuccessions(step.chain as unknown[])); break;
            case 'accepts': ret = L.pinVerdictAccepts(step.verdict as never); break;
            case 'absorb': ret = await L.absorbAccountKeySuccessions(step.raw, step.origin as string); break;
            case 'retired': ret = await L.isAccountKeyRetired(step.jwk as Jwk, step.extra as unknown[]); break;
            case 'judge': ret = await L.judgeAccountKeyAgainstPin(step.pin as string, step.candidate as Jwk, step.extra as unknown[]); break;
            case 'converged': ret = JSON.stringify(await L.convergedPredecessors(step.current as Jwk, step.carried as unknown[])); break;
            case 'ambiguous': ret = await L.isAccountKeyPinAmbiguous(step.pin as Jwk); break;
            case 'contested': ret = await L.isAccountKeyContested(step.jwk as Jwk, step.extra as unknown[]); break;
            case 'retiredSync': ret = L.isAccountKeyRetiredSync(step.jwk as Jwk); break;
            case 'headCanonSync': ret = L.accountKeyHeadCanonSync(step.jwk as Jwk); break;
            default: throw new Error(`lineage vectors: no op ${step.op}`);
          }
        } catch {
          error = 'threw';
        }
        // `prime` starts the load without waiting (the core loads at once):
        // let it settle before the next step reads synchronously.
        await new Promise((r) => setTimeout(r, step.op === 'prime' ? 50 : 0));
        const wire: Record<string, string> = {};
        for (const k of ['r', 'raw', 'jwk', 'candidate', 'extra', 'current', 'carried', 'pin', 'chain'] as const) {
          if (k in step && step[k] !== undefined && !(k === 'pin' && typeof step[k] === 'string')) wire[`${k}Text`] = JSON.stringify(step[k]);
        }
        // The file sorts members: what crossed as a value is kept only as its own text.
        const kept = Object.fromEntries(Object.entries(step).filter(([k]) => !(`${k}Text` in wire)));
        out.push({ ...kept, ...wire, ret: ret === undefined ? null : ret, error, events: [...events], after: localStorage.getItem(KEY) });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    L.resetAccountKeyLineageForTests();
    return { about: 'the account key succession graph (card 2, 3906ae)', scenarios };
  } finally {
    restoreEvents();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== 5) problems.push('account-key-lineage: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as Array<Record<string, unknown>>;
  for (const v of ['same', 'successor', 'unrelated', 'retired', 'ambiguous', 'unproven']) {
    if (!steps.some((s) => s.op === 'judge' && s.ret === v)) problems.push(`account-key-lineage: no verdict ${v}`);
  }
  if (!steps.some((s) => s.op === 'verify' && s.ret === true)) problems.push('account-key-lineage: nothing verified');
  if (!steps.some((s) => s.op === 'converged' && s.ret !== '[]')) problems.push('account-key-lineage: nothing converged');
  if (!steps.some((s) => s.op === 'absorb' && (s.events as unknown[]).length > 0)) problems.push('account-key-lineage: no event');
  return problems;
}
