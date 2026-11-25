/**
 * Sending sender keys and rotating them (4930h; `src/app/lib/sender-key-distribution.ts`
 * and `src/app/lib/sender-key-reader-watch.ts`, 1175c/1221/1262/1273/182i/182j/3510cf/3510co):
 * who may read a channel (`memberCanReadChannel`), the share's proof string,
 * a distribution (the own key made once, the house's nodes their own way,
 * never this device, a target without an Olm line skipped, the devices the
 * key went to noted), a rotation (a fresh key, then the distribution), the
 * reconcile over a house (the received keys of removed senders pruned, only
 * channels this device reads, a channel's readers are every device of its
 * reading members, rotate when asked or when a holder of the key left — an
 * old key takes the current readers as its list —, else distribute), the
 * rotation where readers left, the rotation for revoked readers (before and
 * after per channel), an incoming share (never from this device, only an Olm
 * envelope whose inner form holds), and the reader watch's pass over the
 * stored houses.
 *
 * Real pieces under the seeded environment: the page's identity, Olm
 * (vodozemac in the core's module) for the peers, the stores; the server is
 * played (`/space-sender-key-share`). Every step records its answer, the
 * shares posted (target, envelope's sender and the share proof's form), the
 * own keys after it and the received keys. Written from HEAD's web files and
 * through the adapters over the core, the same; the decisions are replayed by
 * the core in `core/tests/vectors_sender_key_distribution.rs` from each
 * step's `asked` (each question the core is asked, with its answer, recorded
 * on the adapter run — `plan`).
 */
import { readFileSync } from 'node:fs';
import { installEnv } from './env';

const WASM = new URL('../../../src/app/lib/core/wasm/aregoland_core_bg.wasm', import.meta.url);
const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('sender-key-distribution-4930h');
  const g = globalThis as Record<string, unknown>;
  const realDispatch = g.dispatchEvent;
  const events: string[] = [];
  g.dispatchEvent = (e: Event) => { events.push(e.type); return true; };
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const idx = await import('../../../src/app/lib/olm/index');
    idx.useOlmBytesForTests(new Uint8Array(readFileSync(WASM)));
    const S = await import('../../../src/app/lib/olm/sessions');
    const { storeLearnedBundle } = await import('../../../src/app/lib/signal/peer-bundle-store');
    const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import('../../../src/app/auth/crypto');
    const { SPACES_KEY } = await import('../../../src/app/lib/spaces-domain');
    const { writeLocal } = await import('../../../src/app/lib/local-store');
    const D = await import('../../../src/app/lib/sender-key-distribution');
    const W = await import('../../../src/app/lib/sender-key-reader-watch');

    // The page's identity (signs the share proofs).
    const pair = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const ME = await deriveDeviceIdFromJwk(pair.publicKeyJwk);
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: pair.publicKeyJwk, privateKeyJwk: pair.privateKeyJwk, createdAt: '2026-11-01T00:00:00Z', keyType: 'jwk' }));
    // Two peers with Olm keys learned (their own Olm identities under other scopes); one without.
    const BOB = 'AC-BOB-0000000000000000';
    const BOB2 = 'AC-BOB2-000000000000000';
    const CAROL = 'AC-CAROL-00000000000000';
    for (const [peer, scope] of [[BOB, 'bob'], [BOB2, 'bob2']] as const) {
      const k = await S.olmPublicKeys(scope);
      await storeLearnedBundle(peer, { olm: { identityKey: k.identityKey, fallbackKey: k.fallbackKey } } as never);
    }
    const myOlm = await S.olmPublicKeys(null);
    await storeLearnedBundle(ME, { olm: { identityKey: myOlm.identityKey, fallbackKey: myOlm.fallbackKey } } as never);

    const posts: Array<Record<string, unknown>> = [];
    let answer: 'ok' | 'refused' = 'ok';
    (globalThis as Record<string, unknown>).fetch = async (url: string, init?: { body?: string }) => {
      if (String(url).endsWith('/space-sender-key-share')) {
        const b = JSON.parse(init?.body ?? '{}');
        posts.push({ target: b.target_user_id, sender: b.payload?.sender_device_id, channel: b.payload?.channel_id, space: b.payload?.space_id, olm: typeof b.payload?.olm_message?.body, proof: [typeof b.signature, typeof b.timestamp, !!b.sender_public_key_jwk] });
        return { ok: answer === 'ok', status: answer === 'ok' ? 200 : 401, json: async () => ({}) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const members = [
      { deviceId: ME, role: 'founder', roles: ['founder'] },
      { deviceId: BOB, role: 'member', roles: ['member'], memberDevices: { devices: [{ deviceId: BOB }, { deviceId: BOB2 }] } },
      { deviceId: CAROL, role: 'guest' },
    ];
    const channels = [
      { id: 'ch-all', isGlobal: true }, { id: 'ch-members', readRoles: ['member', 'founder'] }, { id: 'ch-founders', readRoles: ['founder'] },
      { id: 'ch-ex', public: true, excludedMemberIds: [BOB] }, { id: 'ch-guests', readRoles: ['guest'] },
    ];
    const OWN = 'aregoland_sender_keys';
    const RECV = 'aregoland_received_sender_keys';
    const steps: Array<Record<string, unknown>> = [];
    const step = async (name: string, run: () => unknown, input?: Record<string, unknown>) => {
      posts.length = 0;
      events.length = 0;
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      // The clock of `new Date()` is the real one: its stamps are written as „<time>“ (no rule turns on them here).
      const stamped = (t: string | null) => (t === null ? null : t.replace(/"(generatedAt|receivedAt)":"\d{4}-[^"]*"/g, '"$1":"<time>"'));
      steps.push({ name, ret, posts: JSON.stringify(posts), own: stamped(localStorage.getItem(OWN)), received: stamped(localStorage.getItem(RECV)), events: events.filter((e) => e.startsWith('aregoland:sender')), ...(input ? { input: JSON.stringify(input) } : {}) });
    };
    const short = (id: string) => (id === ME ? 'ME' : id);
    void short;

    // ── who may read a channel ─────────────────────────────────────────────
    for (const m of [...members, { deviceId: 'AC-X', role: '' }, { deviceId: 'AC-Y', role: 'member', roles: [] }, { deviceId: 'AC-Z', roles: ['guest', 'member'] }]) {
      for (const ch of [...channels, { id: 'ch-text-ex', public: true, excludedMemberIds: 'AC-BOB' }]) {
        await step(`reads: ${m.deviceId.slice(0, 8)} in ${ch.id}`, () => D.memberCanReadChannel(m as never, ch as never), { member: m, channel: ch });
      }
    }

    // ── the proof ──────────────────────────────────────────────────────────
    await step('proof: the page signs as itself', async () => {
      const p = await D.buildSenderKeyShareProof('space-1', ME, BOB);
      const ok = typeof p.signature === 'string';
      return { keys: Object.keys(p), signed: ok, ts: p.timestamp };
    });
    await step('proof: a device that is not mine', async () => D.buildSenderKeyShareProof('space-1', 'AC-NOT-MINE', BOB));

    // ── a distribution ─────────────────────────────────────────────────────
    writeLocal(SPACES_KEY, JSON.stringify([{ id: 'space-1', founderId: ME, members, channels, rooms: [] }]));
    await step('distribute: first, the key made', () => D.distributeOwnSenderKey({ myDeviceId: ME, spaceId: 'space-1', channelId: 'ch-all', memberIds: [ME, BOB, BOB2, CAROL] }), { me: ME, memberIds: [ME, BOB, BOB2, CAROL] });
    await step('distribute: again, the same key', () => D.distributeOwnSenderKey({ myDeviceId: ME, spaceId: 'space-1', channelId: 'ch-all', memberIds: [BOB] }), { me: ME, memberIds: [BOB] });
    await step('distribute: only this device', () => D.distributeOwnSenderKey({ myDeviceId: ME, spaceId: 'space-1', channelId: 'ch-solo', memberIds: [ME] }), { me: ME, memberIds: [ME] });
    await step('distribute: a node without a line', () => D.distributeOwnSenderKey({ myDeviceId: ME, spaceId: 'space-1', channelId: 'ch-node', memberIds: ['node-AAAAAAAAAAAAAAAAAAAAAA', BOB] }), { me: ME, memberIds: ['node-AAAAAAAAAAAAAAAAAAAAAA', BOB] });
    answer = 'refused';
    await step('distribute: the server refuses', () => D.distributeOwnSenderKey({ myDeviceId: ME, spaceId: 'space-1', channelId: 'ch-refused', memberIds: [BOB] }), { me: ME, memberIds: [BOB] });
    answer = 'ok';
    await step('rotate: a fresh key', () => D.rotateAndDistributeOwnSenderKey({ myDeviceId: ME, spaceId: 'space-1', channelId: 'ch-all', memberIds: [BOB, BOB2] }));
    await step('fresh key: for a call', () => { const k = D.freshOwnSenderKey('call:house:1'); return { channel: k.channelId, list: k.sharedWith }; });
    await step('get or create: there', () => D.getOrCreateOwnSenderKey('ch-all')?.channelId);

    // ── the reconcile ──────────────────────────────────────────────────────
    localStorage.setItem(RECV, JSON.stringify({ 'AC-GONE-00000000000000': { 'ch-all': { senderDeviceId: 'AC-GONE-00000000000000', channelId: 'ch-all', keyBase64: 'K', receivedAt: 'x' } } }));
    writeLocal(SPACES_KEY, JSON.stringify([{ id: 'space-1', founderId: ME, members, channels, rooms: [], removedMembers: [{ deviceId: 'AC-GONE-00000000000000', removedAt: '2026-11-20T00:00:00Z' }] }]));
    await step('reconcile: every channel', () => D.reconcileSpaceSenderKeys({ myDeviceId: ME, spaceId: 'space-1', channels, members }));
    await step('reconcile: rotate', () => D.reconcileSpaceSenderKeys({ myDeviceId: ME, spaceId: 'space-1', channels: [channels[1]], members, rotate: true }));
    await step('reconcile: from a member\'s second device', () => D.reconcileSpaceSenderKeys({ myDeviceId: BOB2, spaceId: 'space-1', channels: [channels[1]], members }));
    await step('reconcile: not a member', () => D.reconcileSpaceSenderKeys({ myDeviceId: 'AC-STRANGER-0000000000', spaceId: 'space-1', channels, members }));
    // A holder left: Bob's second device is no longer his.
    const fewer = members.map((m) => (m.deviceId === BOB ? { ...m, memberDevices: { devices: [{ deviceId: BOB }] } } : m));
    await step('readers left: Bob2 gone', () => D.rotateOwnSenderKeysWhereReadersLeft({ myDeviceId: ME, spaceId: 'space-1', channels, members: fewer }));
    await step('readers left: nobody gone', () => D.rotateOwnSenderKeysWhereReadersLeft({ myDeviceId: ME, spaceId: 'space-1', channels, members: fewer }));
    // An old key without a list.
    localStorage.setItem(OWN, JSON.stringify({ 'ch-old': { channelId: 'ch-old', keyBase64: 'OLD', generatedAt: 'x' } }));
    await step('readers left: an old key takes the readers', () => D.rotateOwnSenderKeysWhereReadersLeft({ myDeviceId: ME, spaceId: 'space-1', channels: [{ id: 'ch-old', isGlobal: true }], members: fewer }));
    // Revoked readers.
    const demoted = members.map((m) => (m.deviceId === BOB ? { ...m, role: 'guest', roles: ['guest'] } : m));
    await step('revoked: Bob lost the members\' channel', () => D.rotateSenderKeysForRevokedReaders({ myDeviceId: ME, spaceId: 'space-1', before: { channels, members }, after: { channels, members: demoted } }));
    await step('revoked: nobody lost anything', () => D.rotateSenderKeysForRevokedReaders({ myDeviceId: ME, spaceId: 'space-1', before: { channels, members }, after: { channels, members } }));
    await step('revoked: a channel narrowed, a new one', () => D.rotateSenderKeysForRevokedReaders({ myDeviceId: ME, spaceId: 'space-1', before: { channels, members }, after: { channels: [{ id: 'ch-all', isGlobal: true }, { id: 'ch-members', readRoles: ['founder'] }, { id: 'ch-new', readRoles: [] }], members } }));

    // ── an incoming share ──────────────────────────────────────────────────
    const sealFrom = async (scope: string, to: string, inner: unknown) => {
      const m = await S.olmEncryptText(to, typeof inner === 'string' ? inner : JSON.stringify(inner), scope);
      return { type: m.type, body: m.body };
    };
    const inner = { v: 1, channelId: 'ch-all', spaceId: 'space-1', keyBase64: 'S0VZ', generatedAt: '2026-11-25T00:00:00.000Z' };
    await step('incoming: from this device', () => D.handleIncomingSenderKeyShare({ sender_device_id: ME, channel_id: 'ch-all', space_id: 'space-1' } as never, ME), { sender: ME, me: ME, olm: false });
    await step('incoming: no Olm message', () => D.handleIncomingSenderKeyShare({ sender_device_id: BOB, channel_id: 'ch-all', space_id: 'space-1' } as never, ME), { sender: BOB, me: ME, olm: false });
    await step('incoming: a share from Bob', async () => D.handleIncomingSenderKeyShare({ sender_device_id: BOB, channel_id: 'ch-all', space_id: 'space-1', olm_message: await sealFrom('bob', ME, inner) } as never, ME), { sender: BOB, me: ME, olm: true, inner: inner });
    await step('incoming: v 2', async () => D.handleIncomingSenderKeyShare({ sender_device_id: BOB, channel_id: 'ch-all', space_id: 'space-1', olm_message: await sealFrom('bob', ME, { ...inner, v: 2 }) } as never, ME), { sender: BOB, me: ME, olm: true, inner: { ...inner, v: 2 } });
    await step('incoming: no key text', async () => D.handleIncomingSenderKeyShare({ sender_device_id: BOB, channel_id: 'ch-all', space_id: 'space-1', olm_message: await sealFrom('bob', ME, { ...inner, keyBase64: 5 }) } as never, ME), { sender: BOB, me: ME, olm: true, inner: { ...inner, keyBase64: 5 } });
    await step('incoming: no channel', async () => D.handleIncomingSenderKeyShare({ sender_device_id: BOB, channel_id: 'ch-all', space_id: 'space-1', olm_message: await sealFrom('bob', ME, { ...inner, channelId: '' }) } as never, ME), { sender: BOB, me: ME, olm: true, inner: { ...inner, channelId: '' } });
    await step('incoming: not JSON', async () => D.handleIncomingSenderKeyShare({ sender_device_id: BOB, channel_id: 'ch-all', space_id: 'space-1', olm_message: await sealFrom('bob', ME, 'kein json') } as never, ME));
    await step('incoming: null inner', async () => D.handleIncomingSenderKeyShare({ sender_device_id: BOB, channel_id: 'ch-all', space_id: 'space-1', olm_message: await sealFrom('bob', ME, 'null') } as never, ME), { sender: BOB, me: ME, olm: true, inner: null });

    // ── the reader watch over the stored houses ────────────────────────────
    writeLocal(SPACES_KEY, JSON.stringify([
      { id: 'space-1', founderId: ME, members: fewer, channels: [{ id: 'ch-all', isGlobal: true }], rooms: [{ channels: [{ id: 'ch-room', public: true }, { id: 7 }, { id: '' }] }, null, {}] },
      { members: [] }, null,
    ]));
    await step('watch: one pass', () => W.rotateSenderKeysOfLeftReaders());
    writeLocal(SPACES_KEY, '{"not":"a list"}');
    await step('watch: houses that are no list', () => W.rotateSenderKeysOfLeftReaders());
    localStorage.setItem(SPACES_KEY, '{broken');
    await step('watch: a store that does not parse', () => W.rotateSenderKeysOfLeftReaders());

    return { note: 'sender-key distribution and the reader watch (4930h): each step one function with its answer, the shares posted, the own and received key stores after it.', steps };
  } finally {
    g.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; ret: string | null; posts: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`sender-key-distribution: no step where ${what}`); };
  any('a share was posted', steps.some((s) => s.posts.includes('"olm":"string"')));
  any('a share was taken in', steps.some((s) => s.name === 'incoming: a share from Bob' && s.ret === 'true'));
  if (steps.length < 50) problems.push(`sender-key-distribution: only ${steps.length} steps`);
  return problems;
}
