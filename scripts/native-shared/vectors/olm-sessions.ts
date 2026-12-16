/**
 * The rules around the 1:1 Olm sessions (4930c; `src/app/lib/olm/sessions.ts`):
 * who may open a session (the account-signed bundle's key, else the key bound
 * before, else a live first-use grant), the re-anchor on a new bundle key (the
 * old sessions go), which session encrypts (the newest, else a new one from
 * the bundle, else none), which session reads a message (any for a normal
 * one, the matching one for a pre-key one, the one that read moves first), the
 * sessions kept per peer (5), a pre-key message on a fallback key rotated away
 * (`OlmStaleKeyError`), a new session beside standing ones (`restarted`), the
 * repair gate (5034c: a session the peer opened stays 60 s), the fresh start
 * (4703v/5269c), the text envelope's form, and (5986g) the cap cut before a
 * save (how many stay, their `lastUsed` stamps) and the front move after a read.
 *
 * Two parts:
 *  - `cases`: the pure rules, each with its function (`fn`), arguments (`args`,
 *    each JSON text, absent = `undefined`) and answer (`ret`, JSON text or
 *    `throws <name>`) — replayed through the core's JSON face in
 *    `core/tests/vectors_olm_sessions.rs`;
 *  - `line`: an end-to-end run of the module on real Olm (the core's own
 *    WebAssembly module, randomness from the seeded stream), each step with
 *    what it gave and what the module holds afterwards (sessions per peer,
 *    the bound key). The crypto calls stay on the web, so this part is the
 *    web's own byte-identity proof: written from HEAD's `sessions.ts` and
 *    through the adapter over the core, the same.
 */
import { readFileSync } from 'node:fs';
import { hex, installEnv } from './env';

const WASM = new URL('../../../src/app/lib/core/wasm/aregoland_core_bg.wasm', import.meta.url);
const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('olm-sessions-4930c');
  const realNow = Date.now;
  let now = Date.now();
  Date.now = () => now;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const idx = await import('../../../src/app/lib/olm/index');
    idx.useOlmBytesForTests(new Uint8Array(readFileSync(WASM)));
    const olm = await idx.loadOlm();
    const S = await import('../../../src/app/lib/olm/sessions');
    const { storeLearnedBundle } = await import('../../../src/app/lib/signal/peer-bundle-store');

    // ── the pure rules ─────────────────────────────────────────────────────
    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => {
      let ret: string | null;
      try {
        ret = J(run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: argText(args), ret });
    };

    const keys = ['A', 'B', '', null, 'a'];
    for (const key of ['A', 'B', '']) {
      for (const bundleKey of keys) {
        for (const bound of keys) {
          for (const firstUse of [false, true, undefined]) {
            add(`trust: key ${J(key)} bundle ${J(bundleKey)} bound ${J(bound)} grant ${J(firstUse)}`, 'trust', { key, bundleKey, bound, firstUse },
              () => S.decideOlmTrust(key, bundleKey, bound, firstUse));
          }
        }
      }
    }
    for (const [label, m] of [
      ['a pre-key message', { t: 'olm', type: 0, body: 'AAEC' }], ['a normal message', { t: 'olm', type: 1, body: 'AAEC' }],
      ['an empty body', { t: 'olm', type: 1, body: '' }], ['type 2', { t: 'olm', type: 2, body: 'AA' }], ['type as text', { t: 'olm', type: '1', body: 'AA' }],
      ['a body as number', { t: 'olm', type: 1, body: 5 }], ['no body', { t: 'olm', type: 1 }], ['another marker', { t: 'signal', type: 1, body: 'AA' }],
      ['the marker in capitals', { t: 'OLM', type: 1, body: 'AA' }], ['null', null], ['a text', 'olm'], ['a list', ['olm', 1, 'AA']], ['a number', 1],
      ['type minus zero', { t: 'olm', type: -0, body: 'AA' }], ['type 1.0000001', { t: 'olm', type: 1.0000001, body: 'AA' }], ['extra members', { t: 'olm', type: 0, body: 'AA', x: 1 }],
      ['no marker', { type: 0, body: 'AA' }], ['a body object', { t: 'olm', type: 0, body: {} }], ['true', true],
    ] as Array<[string, unknown]>) {
      add(`text envelope: ${label}`, 'isText', { m }, () => S.isOlmMessage(m));
    }

    // The repair gate: one sequence, state carried from case to case.
    S.resetOlmRepairGateForTest();
    const gate: Array<[string, 'note' | 'ask', string | null | undefined, string, number]> = [
      ['nothing heard', 'ask', null, 'AC-1', 1000], ['the peer opened at 10 s', 'note', null, 'AC-1', 10_000], ['7.6 s later', 'ask', null, 'AC-1', 17_600],
      ['37 s later', 'ask', null, 'AC-1', 47_000], ['59.999 s later', 'ask', null, 'AC-1', 69_999], ['exactly 60 s later', 'ask', null, 'AC-1', 70_000],
      ['a clock gone back', 'ask', null, 'AC-1', 9_000], ['the same moment', 'ask', null, 'AC-1', 10_000], ['another peer', 'ask', null, 'AC-2', 10_001],
      ['another own identity', 'ask', 'house-1', 'AC-1', 10_001], ['undefined identity is null', 'ask', undefined, 'AC-1', 10_001], ['empty identity is null', 'ask', '', 'AC-1', 10_001],
      ['the house opened', 'note', 'house-1', 'AC-1', 20_000], ['the house asks', 'ask', 'house-1', 'AC-1', 20_500], ['noted again later', 'note', null, 'AC-1', 100_000],
      ['asked after the second note', 'ask', null, 'AC-1', 130_000], ['a fraction of a ms', 'ask', null, 'AC-1', 159_999.5], ['NaN now', 'ask', null, 'AC-1', NaN],
      ['an empty peer', 'note', null, '', 5], ['the empty peer asks', 'ask', null, '', 6], ['a peer with a zero unit', 'ask', null, '\u0000AC-1', 130_000],
    ];
    for (const [label, kind, id, peer, at] of gate) {
      if (kind === 'note') add(`repair gate: ${label}`, 'peerOpened', { id, peer, now: at }, () => S.notePeerOpenedSession(id, peer, at));
      else add(`repair gate: ${label}`, 'repair', { id, peer, now: at }, () => S.olmRepairFor(id, peer, at));
    }
    add('kept per peer', 'kept', {}, () => S.olmSessionsKept());
    add('keep window', 'keepMs', {}, () => S.olmPeerNewSessionKeepMs());
    // 5986g: the cap cut before a save and the front move after a read.
    for (const count of [0, 1, 2, 4, 5, 6, 7, 10]) {
      for (const at of [1_700_000_000_000, 0, 3, 2.5]) {
        add(`cap cut: ${count} sessions at ${at}`, 'cut', { count, now: at }, () => S.olmSessionCut(count, at));
      }
    }
    for (const count of [1, 2, 3, 5, 6]) {
      for (let at = 0; at < count; at++) {
        add(`front move: ${count} sessions, read on ${at}`, 'front', { count, at }, () => S.olmSessionFront(count, at));
      }
    }

    // ── the line ───────────────────────────────────────────────────────────
    const line: Array<Record<string, unknown>> = [];
    const BOB = 'AC-BOB-0000000000000000';
    const ALICE = 'AC-ALICE-00000000000000';
    const CAROL = 'AC-CAROL-00000000000000';
    const DAVE = 'AC-DAVE-000000000000000';
    const EVE = 'AC-EVE-0000000000000000';
    const ERIN = 'AC-ERIN-000000000000000';
    const NODE = 'node-haus-0001';
    const watch: Array<[string | null, string]> = [[null, ALICE], [null, CAROL], [null, DAVE], [null, EVE], [null, ERIN], [null, NODE], ['alice', BOB], ['alice2', BOB], ['erin', BOB], ['node', BOB]];
    const enc = (s: string) => new TextEncoder().encode(s);
    const dec = (b: Uint8Array) => new TextDecoder().decode(b);
    const shape = (v: unknown): unknown => {
      if (v instanceof Uint8Array) return { bytes: hex(v) };
      if (v && typeof v === 'object' && 'body' in (v as object) && (v as { body: unknown }).body instanceof Uint8Array) {
        const m = v as { type: number; body: Uint8Array };
        return { type: m.type, body: hex(m.body) };
      }
      return v;
    };
    const holds = async () => {
      const out: Record<string, unknown> = {};
      for (const [id, peer] of watch) {
        if (!made.has(id ?? '')) continue;
        const st = await S.olmPeerState(peer, id);
        out[`${id ?? 'bob'}>${peer}`] = `${st.sessions}/${st.bound ? 'bound' : '-'}`;
      }
      return out;
    };
    const made = new Set<string>();
    const step = async (name: string, run: () => Promise<unknown> | unknown) => {
      let ret: unknown;
      try {
        ret = { ok: shape(await run()) };
      } catch (e) {
        ret = { threw: `${(e as Error).name}: ${(e as Error).message}` };
      }
      line.push({ name, ret: JSON.stringify(ret), holds: JSON.stringify(await holds()) });
    };
    const keysOf = async (id: string | null) => {
      made.add(id ?? '');
      const k = await S.olmPublicKeys(id);
      return { identityKey: k.identityKey, fallbackKey: k.fallbackKey };
    };
    const learn = (peer: string, k: { identityKey: string; fallbackKey: string }) => storeLearnedBundle(peer, { olm: k } as never);

    const bobK = await keysOf(null);
    const aliceK = await keysOf('alice');
    await learn(BOB, bobK);
    await learn(ALICE, aliceK);
    const mallory = new olm.OlmAccount();
    const forge = (text: string) => {
      const m = mallory.createOutboundSession(bobK.identityKey, bobK.fallbackKey).encrypt(enc(text));
      return { type: m.messageType, body: m.body };
    };

    await step('Mallory under Alice\'s id, her bundle known', () => S.olmDecrypt(ALICE, forge('ich bin Alice'), null));
    let first: { type: number; body: Uint8Array } | null = null;
    await step('Alice writes Bob first', async () => (first = await S.olmEncrypt(BOB, enc('Hallo Bob'), 'alice')));
    await step('Bob reads it', async () => dec(await S.olmDecrypt(ALICE, first!, null)));
    await step('Bob reads the same pre-key message again', async () => dec(await S.olmDecrypt(ALICE, first!, null)));
    let reply: { type: number; body: Uint8Array } | null = null;
    await step('Bob answers', async () => (reply = await S.olmEncrypt(ALICE, enc('Hallo Alice'), null)));
    await step('Alice reads the answer', async () => dec(await S.olmDecrypt(BOB, reply!, 'alice')));
    await step('Alice reads the answer twice', async () => dec(await S.olmDecrypt(BOB, reply!, 'alice')));
    let text: unknown = null;
    await step('the text envelope', async () => (text = await S.olmEncryptText(BOB, 'als Text', 'alice')));
    await step('it is a text envelope', () => S.isOlmMessage(text));
    await step('Bob reads the text envelope', () => S.olmDecryptText(ALICE, text as never, null));
    await step('Bob has a session with Alice', () => S.hasOlmSession(ALICE, null));
    await step('Bob has none with Carol', () => S.hasOlmSession(CAROL, null));
    await step('usable: Alice (bundle)', () => S.olmUsableFor(ALICE, null));
    await step('usable: Carol (nothing)', () => S.olmUsableFor(CAROL, null));
    await step('Carol, no bundle and no bound key', () => S.olmDecrypt(CAROL, forge('x'), null));
    await step('a grant for Dave', () => S.allowOlmFirstUseFor(DAVE, null));
    await step('Carol is not Dave', () => S.olmDecrypt(CAROL, forge('x'), null));
    await step('Dave\'s first use', async () => dec(await S.olmDecrypt(`${DAVE}.1`, forge('Dave hier'), null)));
    await step('usable: Dave (session, no bundle)', () => S.olmUsableFor(`${DAVE}.1`, null));
    await step('the grant was spent', () => S.olmDecrypt(`${DAVE}.1`, forge('y'), null));
    const mallory2 = new olm.OlmAccount();
    const other = () => { const m = mallory2.createOutboundSession(bobK.identityKey, bobK.fallbackKey).encrypt(enc('z')); return { type: m.messageType, body: m.body }; };
    await step('another key under Dave\'s bound one', () => S.olmDecrypt(`${DAVE}.1`, other(), null));
    await step('a grant for Eve\'s device 2', () => S.allowOlmFirstUseFor(`${EVE}.2`, null));
    await step('Eve\'s device 2 is not admitted', () => S.olmDecrypt(`${EVE}.2`, forge('e2'), null));
    await step('Eve\'s bare name is', async () => dec(await S.olmDecrypt(EVE, forge('Eve'), null)));
    await step('a grant for Erin', () => S.allowOlmFirstUseFor(ERIN, null));
    now += 30_000;
    await step('Erin\'s grant ran out', () => S.olmDecrypt(ERIN, forge('spät'), null));
    await step('an empty peer grant', () => S.allowOlmFirstUseFor('', null));
    await step('a message of type 2', () => S.olmDecrypt(ALICE, { type: 2, body: new Uint8Array([1, 2]) }, null));
    await step('a normal message no session opens', () => S.olmDecrypt(ALICE, { type: 1, body: forge('q').body }, null));
    await step('encrypt to Carol: nothing to open with', () => S.olmEncrypt(CAROL, enc('x'), null));
    await step('a fresh start without a bundle', () => S.olmStartFresh(CAROL, null));

    // Re-anchor: Alice's device made new.
    const alice2K = await keysOf('alice2');
    await learn(ALICE, alice2K);
    let fromNew: { type: number; body: Uint8Array } | null = null;
    await step('the re-keyed Alice writes', async () => (fromNew = await S.olmEncrypt(BOB, enc('neu hier'), 'alice2')));
    await step('Bob takes the new key on the bundle', async () => dec(await S.olmDecrypt(ALICE, fromNew!, null)));
    let oldOne: { type: number; body: Uint8Array } | null = null;
    await step('the old Alice writes on', async () => (oldOne = await S.olmEncrypt(BOB, enc('alt'), 'alice')));
    await step('Bob no longer reads the old session', () => S.olmDecrypt(ALICE, oldOne!, null));
    await step('Bob writes Alice on the new session', async () => (reply = await S.olmEncrypt(ALICE, enc('an die neue'), null)));
    await step('the new Alice reads', async () => dec(await S.olmDecrypt(BOB, reply!, 'alice2')));

    // The fresh start and the cap.
    for (let i = 1; i <= 6; i++) await step(`fresh start ${i}`, () => S.olmStartFresh(ALICE, null));
    await step('Bob writes on the freshest', async () => (reply = await S.olmEncrypt(ALICE, enc('frisch'), null)));
    await step('the new Alice reads the fresh pre-key message', async () => dec(await S.olmDecrypt(BOB, reply!, 'alice2')));
    let back: { type: number; body: Uint8Array } | null = null;
    await step('the new Alice answers on it', async () => (back = await S.olmEncrypt(BOB, enc('zurück'), 'alice2')));
    await step('Bob reads it on a kept session', async () => dec(await S.olmDecrypt(ALICE, back!, null)));

    // The peer started over: a new session beside standing ones.
    await step('the new Alice forgets Bob', () => S.dropOlmPeer(BOB, 'alice2'));
    let restart: { type: number; body: Uint8Array } | null = null;
    await step('and writes him afresh', async () => (restart = await S.olmEncrypt(BOB, enc('von vorn'), 'alice2')));
    await step('Bob reads it and learns the restart', async () => {
      const info: { restarted?: boolean } = {};
      const plain = dec(await S.olmDecrypt(ALICE, restart!, null, null, info));
      return { plain, info };
    });

    // A node: keys given by the caller.
    const nodeK = await keysOf('node');
    let toNode: { type: number; body: Uint8Array } | null = null;
    await step('Bob writes a node with given keys', async () => (toNode = await S.olmEncrypt(NODE, enc('an den Knoten'), null, nodeK)));
    await step('the node reads Bob (Bob\'s bundle)', async () => dec(await S.olmDecrypt(BOB, toNode!, 'node')));
    let fromNode: { type: number; body: Uint8Array } | null = null;
    await step('the node answers', async () => (fromNode = await S.olmEncrypt(BOB, enc('vom Knoten'), 'node')));
    await step('Bob reads the node', async () => dec(await S.olmDecrypt(NODE, fromNode!, null)));
    await step('Bob drops the node, it opens again with its trusted key', async () => {
      await S.dropOlmPeer(NODE, null);
      const again = await S.olmEncrypt(BOB, enc('wieder'), 'node');
      await S.dropOlmPeer(BOB, 'node');
      const fresh = await S.olmEncrypt(BOB, enc('neu'), 'node');
      return dec(await S.olmDecrypt(NODE, fresh, null, nodeK.identityKey)) + (again.type === 1 ? '+normal' : '+prekey');
    });
    await step('a trusted key that is not the sender\'s', async () => {
      await S.dropOlmPeer(NODE, null);
      await S.dropOlmPeer(BOB, 'node');
      const m = await S.olmEncrypt(BOB, enc('falsch'), 'node');
      return S.olmDecrypt(NODE, m, null, aliceK.identityKey);
    });

    // A fallback key rotated away twice.
    const erinK = await keysOf('erin');
    await learn(ERIN, erinK);
    const oldBob = { ...bobK };
    await step('Bob rotates his fallback key', async () => (await S.rotateOlmFallbackKey(null)).length);
    await step('and again', async () => (await S.rotateOlmFallbackKey(null)).length);
    await learn(BOB, oldBob);
    let stale: { type: number; body: Uint8Array } | null = null;
    await step('Erin writes on Bob\'s old bundle', async () => (stale = await S.olmEncrypt(BOB, enc('vorletzte Woche'), 'erin')));
    await step('Bob cannot open it: stale', () => S.olmDecrypt(ERIN, stale!, null));
    await step('the sender key of a pre-key message', async () => S.olmPreKeyIdentityKey(stale!.body));
    await step('the sender key of garbage', async () => S.olmPreKeyIdentityKey(new Uint8Array([1, 2, 3])));
    await step('forget nobody', () => S.dropOlmPeer('', null));
    await step('forget Alice', () => S.dropOlmPeer(ALICE, null));
    await step('usable: Alice after forgetting (bundle stays)', () => S.olmUsableFor(ALICE, null));
    await step('peer state of Alice', () => S.olmPeerState(ALICE, null));

    return {
      note: 'Olm session rules (4930c): cases = the pure rules of olm/sessions.ts with args (JSON texts) and ret (JSON text or "throws <name>"), replayed by the core; line = an end-to-end run on real Olm (seeded randomness), each step with its outcome and the sessions/bound key the module holds after it — the web\'s byte-identity proof.',
      cases,
      line,
    };
  } finally {
    Date.now = realNow;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  const line = doc.line as Array<{ name: string; ret: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`olm-sessions: no case where ${what}`); };
  any('trust was refused', cases.some((c) => c.fn === 'trust' && c.ret === 'false'));
  any('the repair kept a session', cases.some((c) => c.fn === 'repair' && c.ret === '"keep"'));
  any('a message was refused as untrusted', line.some((s) => s.ret.includes('OlmUntrustedError')));
  any('a message was stale', line.some((s) => s.ret.includes('OlmStaleKeyError')));
  any('a restart was seen', line.some((s) => s.ret.includes('"restarted":true')));
  if (cases.length < 200) problems.push(`olm-sessions: only ${cases.length} cases`);
  return problems;
}
