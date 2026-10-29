/**
 * Founder key rule vectors (N2, 3642o, card 2 rest part 5d, 3995b): the rules
 * of a house founder's devices and records as the web app runs them, written
 * by the web app's own functions in `src/app/lib/founder-acting.ts`,
 * `founder-signing.ts`, `founder-record-currency.ts` and
 * `founder-transfer-approval.ts` —
 *
 *   * which devices are the founder's (`founderDeviceIds`), whether a sender
 *     is (`isFounderSender`), whether this device is (`isFounderDevice`), and
 *     which acts (`actingDeviceOf`, `actsForFounder`) — over every shape of a
 *     house, its member entries and device proofs;
 *   * the sibling persona (`founderSiblingPersona`): only a device the proof
 *     lists, only while the proof names the account key this device holds;
 *   * the founder records under a retired account key;
 *   * our approval of a hand-over: the canonical form over every value, the
 *     check against a key pair made in the run and against the shipped keys
 *     (forged, for another house or other founders, broken input).
 *
 * After every step: the answer and whether it threw. Built in a process of its
 * own (`isolated.ts`). Since 3995b the rules are adapters over the core's
 * account card (part `founder`, start module): the committed file is the web
 * app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_founder.rs`).
 */
import { installEnv } from './env';
import { A } from './account-key';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('account-founder-vectors-3995b');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  try {
    const Act = await import('../../../src/app/lib/founder-acting');
    const Sig = await import('../../../src/app/lib/founder-signing');
    const Cur = await import('../../../src/app/lib/founder-record-currency');
    const App = await import('../../../src/app/lib/founder-transfer-approval');
    const L = await import('../../../src/app/lib/account-key-lineage');
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');

    const K = A.keys;
    const { rot12, rot23 } = A.s;
    const dk = await C.exportKeyPairAsJWK(await C.generateIdentityKeyPair());
    const ME = await D.deriveDeviceIdFromJwk(dk.publicKeyJwk);
    const F = 'f0f0f0f0f0f0f0f0f0f0f0f0';
    const S1 = 'a1a1a1a1a1a1a1a1a1a1a1a1';
    const S2 = 'b2b2b2b2b2b2b2b2b2b2b2b2';
    const X = 'c3c3c3c3c3c3c3c3c3c3c3c3';
    const entry = (deviceId: unknown, devices?: unknown) => (devices === undefined ? { deviceId } : { deviceId, memberDevices: { devices } });
    const SPACES: unknown[] = [
      null, undefined, 5, 'x', {}, { founderId: '' }, { founderId: F }, { founderId: F, members: [] },
      { founderId: F, members: [entry(X), entry(F)] },
      { founderId: F, members: [entry(F, [{ deviceId: F }, { deviceId: S1 }, null, {}, { deviceId: '' }, { deviceId: S2 }, { deviceId: S1 }])] },
      { founderId: F, members: [entry(F, [])] }, { founderId: F, members: [entry(F, 'ab')] }, { founderId: F, members: [entry(F, 5)] },
      { founderId: F, members: [entry(F, {})] }, { founderId: F, members: [{ deviceId: F, memberDevices: null }] },
      { founderId: F, members: [entry(F, [{ deviceId: 7 }, { deviceId: { o: 1 } }])] },
      { founderId: F, members: [null, entry(F)] }, { founderId: F, members: [entry(F), null] }, { founderId: F, members: {} }, { founderId: F, members: 'x' },
      { founderId: 5, members: [entry(5, [{ deviceId: S1 }])] }, { founderId: { id: F }, members: [entry({ id: F })] },
      { founderId: F, members: [entry(F, [{ deviceId: ME }])] }, { founderId: ME, members: [entry(ME)] },
    ];
    const SENDERS: unknown[] = [F, S1, S2, X, ME, '', null, undefined, 5];
    const ORDERS: Array<[string[], string, string[]]> = [
      [[F, S1, ME], ME, []], [[F, S1, ME], ME, [S1]], [[F, S1, ME], ME, [F, S1]], [[ME, F], ME, [F]], [[F, S1], ME, [F]], [[], ME, []],
      [[F, ME, S1], ME, [S1, X]], [[F, F, ME], ME, []],
    ];
    const proof = (o: Record<string, unknown> = {}) => ({
      devices: [{ deviceId: F }, { deviceId: ME }], accountKeyJwk: K[0].publicKeyJwk, identityPublicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'X', y: 'Y' }, accountKeyCert: 'cert-of-F', ...o,
    });
    const PROOFS: unknown[] = [
      proof(), proof({ devices: [{ deviceId: F }] }), proof({ devices: [null, { deviceId: ME }] }), proof({ devices: 'x' }), proof({ devices: {} }), proof({ devices: undefined }),
      proof({ accountKeyJwk: K[1].publicKeyJwk }), proof({ accountKeyJwk: { ...K[0].publicKeyJwk, key_ops: [], ext: false } }), proof({ accountKeyJwk: null }),
      proof({ identityPublicKeyJwk: null }), proof({ accountKeyCert: '' }), proof({ accountKeyCert: 5 }), null, 5,
    ];
    const pair = await C.exportKeyPairAsJWK(await C.generateIdentityKeyPair());
    const testKey = { kty: 'EC', crv: 'P-256', x: pair.publicKeyJwk.x, y: pair.publicKeyJwk.y };
    const urkunde = { space_id: 'space-1', old_founder_id: F, new_founder_id: S1 };
    const base = { v: 1, request_id: 42, ...urkunde, approved_at: '2026-10-21T12:00:00.000Z' };
    const signed = async (a: Record<string, unknown>) => ({ ...a, signature: await C.signData({ keyType: 'jwk', privateKeyJwk: pair.privateKeyJwk }, App.approvalCanonical(a as never)) });
    const good = await signed(base);
    const goodStr = await signed({ ...base, request_id: '42' });
    const APPROVALS: unknown[] = [
      good, goodStr, { ...good, request_id: '42' }, { ...good, space_id: 'space-2' }, { ...good, old_founder_id: S1 }, { ...good, new_founder_id: S2 },
      { ...good, approved_at: '2026-10-22T12:00:00.000Z' }, { ...good, signature: '' }, { ...good, signature: 5 }, { ...good, signature: '%%%' },
      { ...good, signature: ` ${good.signature}` }, { ...good, approved_at: '' }, { ...good, request_id: null }, { ...good, request_id: true },
      await signed({ ...base, space_id: 'space-2' }), null, undefined, 'x', 5, [], {},
    ];
    const KEYSETS: unknown[] = [undefined, [testKey], [{ ...testKey, d: 'x' }, testKey], [null, 'x', [], testKey], [{ ...testKey, use: 'enc' }], [], [{ ...testKey, key_ops: ['sign'], ext: false }]];
    const CANON: unknown[] = [base, { ...base, request_id: '7' }, { ...base, request_id: 1e21 }, { ...base, request_id: 0.1 }, { ...base, request_id: -0 },
      { ...base, space_id: null }, { ...base, space_id: undefined }, { ...base, old_founder_id: [1, [2, null]] }, { ...base, new_founder_id: { a: 1 } }, { ...base, approved_at: true },
      { request_id: 1 }, {}, null, 'text'];

    const SCENARIOS: Array<{ name: string; steps: Step[] }> = [
      {
        name: 'devices',
        steps: [
          ...SPACES.flatMap((space) => [
            { op: 'deviceIds', space },
            ...SENDERS.map((sender) => ({ op: 'isSender', space, sender })),
            { op: 'isDevice', space, me: ME, siblings: [] }, { op: 'isDevice', space, me: S1, siblings: [] }, { op: 'isDevice', space, me: X, siblings: [F] },
            { op: 'isDevice', space, me: X, siblings: [] }, { op: 'isDevice', space, me: null, siblings: [F] }, { op: 'isDevice', space, me: F, siblings: [] },
            { op: 'acts', space, me: ME, isMain: true, siblings: [F], order: [F, ME], present: [] },
            { op: 'acts', space, me: ME, isMain: false, siblings: [F], order: [], present: [] },
            { op: 'acts', space, me: ME, isMain: undefined, siblings: [F], order: [S1], present: [] },
            { op: 'acts', space, me: ME, isMain: true, siblings: [F], order: [F, ME], present: [F] },
          ]),
          ...ORDERS.map(([order, me, present]) => ({ op: 'acting', order, me, present })),
        ],
      },
      {
        name: 'persona',
        steps: [
          { op: 'persona', spaceId: 'space-1', founderId: F, proof: proof() },
          { op: 'raw', key: 'aregoland_identity', value: JSON.stringify({ deviceId: ME, displayName: 'Ada', publicKeyJwk: dk.publicKeyJwk, privateKeyJwk: dk.privateKeyJwk, createdAt: '2026-01-01T00:00:00.000Z', keyMaterial: 'software', keyType: 'jwk' }) },
          { op: 'persona', spaceId: 'space-1', founderId: F, proof: proof() },
          { op: 'raw', key: 'aregoland_account_key', value: JSON.stringify({ publicKeyJwk: K[0].publicKeyJwk, privateKeyJwk: K[0].privateKeyJwk, createdAt: '2026-10-01T00:00:00.000Z' }) },
          ...PROOFS.map((p) => ({ op: 'persona', spaceId: 'space-1', founderId: F, proof: p })),
          { op: 'persona', spaceId: 'space-1', founderId: ME, proof: proof() }, { op: 'persona', spaceId: 'space-1', founderId: '', proof: proof() },
          // No proof handed in: the house store is read (none there).
          { op: 'persona', spaceId: 'space-1', founderId: F },
        ],
      },
      {
        name: 'retired',
        steps: [
          ...[[], [{ founder_account_key_jwk: K[0].publicKeyJwk }, { founder_account_key_jwk: K[1].publicKeyJwk }, {}, null, { founder_account_key_jwk: null }, { founder_account_key_jwk: 'x' }]].map((records) => ({ op: 'retiredRecords', records })),
          { op: 'absorb', raw: [rot12], origin: 'dev-a' },
          ...[{ founder_account_key_jwk: K[0].publicKeyJwk }, { founder_account_key_jwk: K[1].publicKeyJwk }, { founder_account_key_jwk: { ...K[0].publicKeyJwk, ext: false } }, {}, null, undefined, 5, { founder_account_key_jwk: '' }]
            .map((record) => ({ op: 'retiredRecord', record })),
          { op: 'retiredRecords', records: [{ founder_account_key_jwk: K[0].publicKeyJwk, n: 1 }, { founder_account_key_jwk: K[1].publicKeyJwk, n: 2 }, null, { founder_account_key_jwk: K[0].publicKeyJwk, n: 3 }] },
          { op: 'retiredRecords', records: null }, { op: 'retiredRecords', records: undefined }, { op: 'retiredRecords', records: 'ab' },
          { op: 'absorb', raw: [rot23], origin: 'dev-a' },
          { op: 'retiredRecords', records: [{ founder_account_key_jwk: K[0].publicKeyJwk, n: 1 }, { founder_account_key_jwk: K[1].publicKeyJwk, n: 2 }, { founder_account_key_jwk: K[2].publicKeyJwk, n: 3 }] },
        ],
      },
      {
        name: 'approval',
        steps: [
          { op: 'shippedKeys' },
          ...CANON.map((a) => ({ op: 'canonical', a })),
          ...APPROVALS.flatMap((approval) => KEYSETS.map((keys) => ({ op: 'approval', approval, urkunde, keys }))),
          { op: 'approval', approval: good, urkunde: { ...urkunde, space_id: 'space-2' }, keys: [testKey] },
          { op: 'approval', approval: good, urkunde: null, keys: [testKey] },
          { op: 'approval', approval: { ...good, space_id: undefined }, urkunde: { ...urkunde, space_id: undefined }, keys: [testKey] },
          { op: 'approval', approval: { ...good, space_id: { a: 1 } }, urkunde: { ...urkunde, space_id: { a: 1 } }, keys: [testKey] },
          { op: 'approval', approval: good, urkunde, keys: 'x' },
          { op: 'approval', approval: good, urkunde, keys: null },
        ],
      },
    ];

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      L.resetAccountKeyLineageForTests();
      const out = [];
      for (const step of sc.steps) {
        let ret: unknown = null;
        let error: string | null = null;
        const s = step as Record<string, never>;
        try {
          switch (step.op) {
            case 'raw': localStorage.setItem(step.key as string, step.value as string); break;
            case 'absorb': ret = await L.absorbAccountKeySuccessions(step.raw, step.origin as string); break;
            case 'deviceIds': ret = Act.founderDeviceIds(s.space); break;
            case 'isSender': ret = Act.isFounderSender(s.space, s.sender); break;
            case 'isDevice': ret = Act.isFounderDevice(s.space, step.me === null ? null : { deviceId: s.me }, s.siblings); break;
            case 'acts': ret = Act.actsForFounder(s.space, { deviceId: s.me, isMainDevice: s.isMain }, { siblings: s.siblings, order: s.order, present: s.present }); break;
            case 'acting': ret = Act.actingDeviceOf(s.order, s.me, new Set(s.present as string[])); break;
            case 'persona': ret = JSON.stringify(Sig.founderSiblingPersona(s.spaceId, s.founderId, s.proof) ?? null); break;
            case 'retiredRecord': ret = await Cur.signedWithRetiredKey(s.record); break;
            case 'retiredRecords': ret = JSON.stringify(await Cur.retiredKeyRecords(s.records)); break;
            case 'shippedKeys': ret = JSON.stringify(App.FOUNDER_TRANSFER_APPROVAL_KEYS); break;
            case 'canonical': ret = App.approvalCanonical(s.a); break;
            case 'approval': ret = s.keys === undefined
              ? await App.verifyFounderTransferApproval(s.approval, s.urkunde)
              : await App.verifyFounderTransferApproval(s.approval, s.urkunde, s.keys); break;
            default: throw new Error(`founder vectors: no op ${step.op}`);
          }
        } catch {
          error = 'threw';
        }
        const wire: Record<string, string> = {};
        for (const k of ['space', 'sender', 'me', 'siblings', 'order', 'present', 'proof', 'record', 'records', 'a', 'approval', 'urkunde', 'keys', 'raw'] as const) {
          if (k in step && step[k] !== undefined) wire[`${k}Text`] = JSON.stringify(step[k]);
        }
        const kept = Object.fromEntries(Object.entries(step).filter(([k]) => !(`${k}Text` in wire) && step[k] !== undefined));
        out.push({ ...kept, ...wire, ret: ret === undefined ? null : ret, error });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    L.resetAccountKeyLineageForTests();
    return { about: 'the founder key rules (card 2, 3995b)', me: ME, testKey, scenarios };
  } finally {
    g.dispatchEvent = hadDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== 4) problems.push('account-founder: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as Array<Record<string, unknown>>;
  for (const op of ['isSender', 'isDevice', 'acts', 'retiredRecord', 'approval']) {
    if (!steps.some((s) => s.op === op && s.ret === true)) problems.push(`account-founder: no ${op} true`);
    if (!steps.some((s) => s.op === op && s.ret === false)) problems.push(`account-founder: no ${op} false`);
  }
  if (!steps.some((s) => s.op === 'persona' && s.ret !== 'null')) problems.push('account-founder: no persona');
  if (!steps.some((s) => s.op === 'deviceIds' && s.error === 'threw')) problems.push('account-founder: no throw kept');
  return problems;
}
