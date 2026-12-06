/**
 * The house's few-line rules (N2 follow-up 5202av; card 6 6.34/6.59/6.130):
 * written by the web app's own `house-relay-pending.ts` and `space-bans.ts`
 * for the rules that stayed beside the core:
 *
 *   * whether a house order that speaks for a member may arrive over a line
 *     (the line is that member, or a proven device of the same account);
 *   * that nobody bans himself (refused before anything goes out).
 *
 * Every step records its answer; a ban step whether it was refused before
 * the server was asked. Since 5202av these
 * rules run in the core (`core/src/cards/house/few_rules.rs`), so writing this
 * file runs the core — the committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_house_few_rules.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const SIS = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const X = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const _N1 = 'node-1';
const _N2 = 'node-2';

const SPEAKS: Scenario = {
  name: 'who may speak for a member over a line',
  steps: ([
    [ME, ME], [ME, SIS], [SIS, ME], [ME, X], [X, ME], [X, X], ['', ME], [ME, ''], [ME, null], [5, ME], [null, ME], [ME, undefined],
  ] as Array<[unknown, unknown]>).map(([actor, peer]) => step('speaks', { actor, peer: peer === undefined ? '∅' : peer })),
};
const BANS: Scenario = {
  name: 'nobody bans himself',
  steps: ([[ME, ME], [X, ME], ['', ME], [undefined, ME], [ME, X]] as Array<[unknown, string]>).map(([target, caller]) => step('ban', { target: target === undefined ? '∅' : target, caller })),
};
export const SCENARIOS = [SPEAKS, BANS];

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const relay = await import('../../../src/app/lib/house-relay-pending');
  const bans = await import('../../../src/app/lib/space-bans');
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
  const realQuery = proto.query;
  const ls = globalThis.localStorage;
  // This device and its one linked sister — seeded before every step (the rig starts each scenario empty).
  const seed = () => {
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    ls.setItem('aregoland_device_sync_known_devices', JSON.stringify([SIS]));
  };
  // The ban at the server's door: whether it was asked at all.
  let serverAsked = 0;
  proto.query = function (card: unknown, q: string) {
    try {
      const o = JSON.parse(q) as Record<string, { q?: string }>;
      const part = Object.values(o)[0];
      if (part && typeof part === 'object' && (part.q === 'setSpaceBan')) serverAsked++;
    } catch { /* not ours */ }
    return realQuery.call(this, card, q);
  };
  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    let ret: unknown;
    seed();
    switch (st.op) {
      case 'speaks': {
        const p = val(a.peer);
        ret = relay.houseRelaySpeaksFor(val(a.actor), (p === '∅' ? undefined : p) as string);
        break;
      }
      case 'ban': {
        const t = val(a.target);
        serverAsked = 0;
        const out = await Promise.race([
          bans.setSpaceBan({ space_id: 's1', device_id: t === '∅' ? undefined : t, set_by: val(a.caller), reason: 'r' } as never,
            { callerId: val(a.caller) as string, signingKey: null, publicKeyJwk: { kty: 'EC' } } as never).catch((e: Error) => ({ threw: e.name })),
          new Promise((r) => setTimeout(() => r('pending'), 50)),
        ]);
        ret = { refused: JSON.stringify(out) === JSON.stringify({ error: 'failed' }) && serverAsked === 0 };
        break;
      }
      default: throw new Error(`house-few-rules vectors: no op ${st.op}`);
    }
    return { ret: text(ret) };
  };
  return { run, realQuery, proto };
}

export async function build() {
  return withRig('house-few-rules-5202av', [], async (rig) => {
    const o = await rigOps();
    try {
      const played = await play(rig, SCENARIOS, () => false, async (st) => o.run(st));
      return {
        note: "Card 6 few-line house rules (5202av): whether an order that speaks for a member may arrive over a line (the member itself or a proven device of the account — here an own linked device); that nobody bans himself (refused before the server is asked). Each step: its answer.",
        sources: ['src/app/lib/house-relay-pending.ts', 'src/app/lib/space-bans.ts'],
        scenarios: played,
      };
    } finally {
      o.proto.query = o.realQuery;
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-few-rules', [
    ['a sister speaks for its account', (s) => s.op === 'speaks' && s.ret === 'true'],
    ['a stranger does not', (s) => s.op === 'speaks' && s.ret === 'false'],
    ['a self ban was refused', (s) => s.op === 'ban' && typeof s.ret === 'string' && s.ret.includes('"refused":true')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
