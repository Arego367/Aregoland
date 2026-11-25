/**
 * The sender-key stores (4930g; `src/app/lib/sender-keys.ts`,
 1175c/1262/3510cf): the own keys
 * per channel (found, saved, the devices a key went to — only for the key
 * still current, sorted, unchanged not written —, deleted), the received keys
 * per sender and channel (read only while the sender may be read — a sender
 * proven removed is also dropped —, refused on taking when proven removed,
 * cleared per channel and per sender, pruned of every proven-removed sender),
 * and whether a channel is ready for encrypted sending. (The reader watch,
 * `sender-key-reader-watch.ts`, goes with the rotation it drives — 4930h.)
 *
 * Every case starts from the storage it names (`before`: key → text, in key
 * order; the houses as stored), calls one web function (`fn`, `args` JSON
 * texts) and records its answer (`ret`), the storage after it (`after`) and
 * the change events it fired. Replayed by
 * the core in `core/tests/vectors_sender_key_store.rs`; written from HEAD's
 * web files and through the adapters over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export const OWN = 'aregoland_sender_keys';
export const RECV = 'aregoland_received_sender_keys';

export async function build() {
  const env = installEnv('sender-key-store-4930g');
  const g = globalThis as Record<string, unknown>;
  const realDispatch = (g as { dispatchEvent?: unknown }).dispatchEvent;
  const events: string[] = [];
  (g as { dispatchEvent: (e: Event) => boolean }).dispatchEvent = (e: Event) => { events.push(`${e.type}:${JSON.stringify((e as CustomEvent).detail ?? null)}`); return true; };
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const K = await import('../../../src/app/lib/sender-keys');
    const { SPACES_KEY } = await import('../../../src/app/lib/spaces-domain');
    const { writeLocal } = await import('../../../src/app/lib/local-store');
    const cases: Array<Record<string, unknown>> = [];
    const snap = () => [OWN, RECV].map((k) => [k, localStorage.getItem(k)] as [string, string | null]).filter(([, v]) => v !== null);
    const setState = (state: Array<[string, string]>, houses: unknown) => {
      for (const k of [OWN, RECV]) localStorage.removeItem(k);
      for (const [k, v] of state) localStorage.setItem(k, v);
      writeLocal(SPACES_KEY, JSON.stringify(houses));
    };
    const add = async (name: string, state: Array<[string, string]>, houses: unknown, fn: string, args: unknown[], run: () => unknown) => {
      setState(state, houses);
      const before = snap();
      events.length = 0;
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: args.map((a) => J(a)), houses: J(houses), before, ret, after: snap(), events: [...events] });
    };

    // The houses: Alice and Bob members, Mallory removed (a tombstone), Carol unknown.
    const houses = [{
      id: 'space-1', founderId: 'AC-ALICE', members: [{ deviceId: 'AC-ALICE', role: 'founder', roles: ['founder'] }, { deviceId: 'AC-BOB', role: 'member', roles: ['member'], memberDevices: { devices: [{ deviceId: 'AC-BOB2' }] } }],
      removedMembers: [{ deviceId: 'AC-MAL', removedAt: '2026-11-20T10:00:00.000Z' }],
      channels: [{ id: 'ch-1', isGlobal: true }, { id: 'ch-2', readRoles: ['founder'] }],
      rooms: [{ id: 'r-1', channels: [{ id: 'ch-r', public: true }, { id: 5 }, { id: '' }, null] }],
    }];
    const own = (m: Record<string, unknown>): Array<[string, string]> => [[OWN, JSON.stringify(m)]];
    const recv = (m: Record<string, unknown>): Array<[string, string]> => [[RECV, JSON.stringify(m)]];
    const k = (ch: string, key: string, shared?: string[]) => ({ channelId: ch, keyBase64: key, generatedAt: '2026-11-25T08:00:00.000Z', ...(shared ? { sharedWith: shared } : {}) });
    const r = (s: string, ch: string) => ({ senderDeviceId: s, channelId: ch, keyBase64: `K-${s}-${ch}`, receivedAt: '2026-11-25T08:00:00.000Z' });

    // ── own keys ─────────────────────────────────────────────────────────
    for (const [label, state, ch] of [
      ['a key there', own({ 'ch-1': k('ch-1', 'A') }), 'ch-1'], ['none there', own({ 'ch-1': k('ch-1', 'A') }), 'ch-2'], ['no store', [], 'ch-1'],
      ['a store that does not parse', [[OWN, '{x']], 'ch-1'], ['a store of null', [[OWN, 'null']], 'ch-1'],
    ] as Array<[string, Array<[string, string]>, string]>) {
      await add(`own get: ${label}`, state, houses, 'ownGet', [ch], () => K.loadOwnSenderKey(ch));
    }
    for (const [label, state, entry] of [
      ['into an empty store', [], k('ch-1', 'A')], ['beside another', own({ 'ch-2': k('ch-2', 'B') }), k('ch-1', 'A')], ['over the old one', own({ 'ch-1': k('ch-1', 'A', ['AC-BOB']) }), k('ch-1', 'N')],
      ['into a store that does not parse', [[OWN, '{x']], k('ch-1', 'A')],
    ] as Array<[string, Array<[string, string]>, unknown]>) {
      await add(`own save: ${label}`, state, houses, 'ownSave', [entry], () => K.saveOwnSenderKey(entry as never));
    }
    for (const [label, state, ch, key, ids] of [
      ['a first list', own({ 'ch-1': k('ch-1', 'A') }), 'ch-1', 'A', ['AC-BOB', 'AC-ALICE']], ['more devices', own({ 'ch-1': k('ch-1', 'A', ['AC-BOB']) }), 'ch-1', 'A', ['AC-CAROL', 'AC-BOB', '']],
      ['nothing new', own({ 'ch-1': k('ch-1', 'A', ['AC-BOB']) }), 'ch-1', 'A', ['AC-BOB']], ['an empty first list', own({ 'ch-1': k('ch-1', 'A') }), 'ch-1', 'A', []],
      ['a key replaced meanwhile', own({ 'ch-1': k('ch-1', 'N') }), 'ch-1', 'A', ['AC-BOB']], ['no key', own({}), 'ch-1', 'A', ['AC-BOB']],
      ['unsorted before', own({ 'ch-1': k('ch-1', 'A', ['Z', 'B']) }), 'ch-1', 'A', ['A']],
    ] as Array<[string, Array<[string, string]>, string, string, string[]]>) {
      await add(`own shared: ${label}`, state, houses, 'ownShared', [ch, key, ids], () => K.noteOwnSenderKeyShared(ch, key, ids));
    }
    for (const [label, state, ch] of [['a key there', own({ 'ch-1': k('ch-1', 'A'), 'ch-2': k('ch-2', 'B') }), 'ch-1'], ['none there', own({ 'ch-2': k('ch-2', 'B') }), 'ch-1'], ['no store', [], 'ch-1']] as Array<[string, Array<[string, string]>, string]>) {
      await add(`own delete: ${label}`, state, houses, 'ownDelete', [ch], () => K.deleteOwnSenderKey(ch));
    }

    // ── received keys ────────────────────────────────────────────────────
    const full = recv({ 'AC-BOB': { 'ch-1': r('AC-BOB', 'ch-1'), 'ch-2': r('AC-BOB', 'ch-2') }, 'AC-MAL': { 'ch-1': r('AC-MAL', 'ch-1') }, 'AC-CAROL': { 'ch-1': r('AC-CAROL', 'ch-1') }, 'AC-X': { 'call:group:9': r('AC-X', 'call:group:9') } });
    for (const [label, s, ch] of [
      ['a member', 'AC-BOB', 'ch-1'], ['a removed sender (dropped)', 'AC-MAL', 'ch-1'], ['an unknown sender (kept, not read)', 'AC-CAROL', 'ch-1'], ['a call key of no house', 'AC-X', 'call:group:9'],
      ['none there', 'AC-BOB', 'ch-9'], ['a member\'s second device', 'AC-BOB2', 'ch-1'],
    ] as Array<[string, string, string]>) {
      await add(`recv get: ${label}`, full, houses, 'recvGet', [s, ch], () => K.loadReceivedSenderKey(s, ch));
    }
    await add('recv get: a store that does not parse', [[RECV, '[x']], houses, 'recvGet', ['AC-BOB', 'ch-1'], () => K.loadReceivedSenderKey('AC-BOB', 'ch-1'));
    for (const [label, state, entry] of [
      ['a member\'s key', [], r('AC-BOB', 'ch-1')], ['beside others', full, r('AC-BOB', 'ch-r')], ['a removed sender\'s', [], r('AC-MAL', 'ch-1')],
      ['an unknown sender\'s', [], r('AC-CAROL', 'ch-1')], ['a call key', [], r('AC-X', 'call:group:1')],
    ] as Array<[string, Array<[string, string]>, ReturnType<typeof r>]>) {
      await add(`recv save: ${label}`, state, houses, 'recvSave', [entry], () => K.saveReceivedSenderKey(entry));
    }
    for (const [label, state, ch] of [['a channel with keys', full, 'ch-1'], ['a channel without', full, 'ch-9'], ['no store', [], 'ch-1']] as Array<[string, Array<[string, string]>, string]>) {
      await add(`recv delete channel: ${label}`, state, houses, 'recvDeleteChannel', [ch], () => K.deleteReceivedSenderKeysForChannel(ch));
    }
    for (const [label, state] of [
      ['a store with a removed sender', full], ['nothing removed', recv({ 'AC-BOB': { 'ch-1': r('AC-BOB', 'ch-1') } })], ['a sender whose map is no object', recv({ 'AC-MAL': 5, 'AC-BOB': { 'ch-1': r('AC-BOB', 'ch-1') } })],
      ['only the removed one', recv({ 'AC-MAL': { 'ch-1': r('AC-MAL', 'ch-1'), 'ch-2': r('AC-MAL', 'ch-2') } })], ['no store', []],
    ] as Array<[string, Array<[string, string]>]>) {
      await add(`recv prune: ${label}`, state, houses, 'recvPrune', [], () => K.pruneReceivedSenderKeysOfNonMembers());
    }
    for (const [label, state, s] of [['a sender there', full, 'AC-BOB'], ['none there', full, 'AC-NOBODY']] as Array<[string, Array<[string, string]>, string]>) {
      await add(`recv drop sender: ${label}`, state, houses, 'recvDropOf', [s], () => K.dropReceivedSenderKeysOf(s));
    }

    // ── ready ────────────────────────────────────────────────────────────
    for (const [label, state, ch, me, members] of [
      ['own and all others', [...own({ 'ch-1': k('ch-1', 'A') }), ...recv({ 'AC-BOB': { 'ch-1': r('AC-BOB', 'ch-1') } })], 'ch-1', 'AC-ALICE', ['AC-ALICE', 'AC-BOB']],
      ['one other missing', [...own({ 'ch-1': k('ch-1', 'A') }), ...recv({ 'AC-BOB': { 'ch-1': r('AC-BOB', 'ch-1') } })], 'ch-1', 'AC-ALICE', ['AC-ALICE', 'AC-BOB', 'AC-CAROL']],
      ['no own key', recv({ 'AC-BOB': { 'ch-1': r('AC-BOB', 'ch-1') } }), 'ch-1', 'AC-ALICE', ['AC-ALICE', 'AC-BOB']],
      ['alone', own({ 'ch-1': k('ch-1', 'A') }), 'ch-1', 'AC-ALICE', ['AC-ALICE']], ['a removed sender\'s key still counts', [...own({ 'ch-1': k('ch-1', 'A') }), ...recv({ 'AC-MAL': { 'ch-1': r('AC-MAL', 'ch-1') } })], 'ch-1', 'AC-ALICE', ['AC-ALICE', 'AC-MAL']],
    ] as Array<[string, Array<[string, string]>, string, string, string[]]>) {
      await add(`ready: ${label}`, state, houses, 'ready', [ch, me, members], () => K.isChannelEncryptedReady(ch, me, members));
    }

    return { note: 'sender-key stores (4930g): each case starts from `before` and the stored houses, calls one function and records `ret`, `after` and the change events.', cases };
  } finally {
    (g as { dispatchEvent?: unknown }).dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null; name: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`sender-key-store: no case where ${what}`); };
  any('a removed sender was refused', cases.some((c) => c.name.startsWith('recv get: a removed') && c.ret === 'null'));
  any('a key was pruned', cases.some((c) => c.fn === 'recvPrune' && c.ret !== '0'));
  if (cases.length < 40) problems.push(`sender-key-store: only ${cases.length} cases`);
  return problems;
}
