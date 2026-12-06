/**
 * House cloud provider secret vectors (N2, 3835cs, card 10), written by the
 * web app's own `space-cloud-folder-secret-sync.ts`:
 *
 *   * the slot id, the non-secret part of a config, a provider's identity and
 *     the chain plan (which secrets carry over when the founder edits a
 *     folder's provider chain);
 *   * the store (`aregoland_space_cloud_folder_secrets`) and its deletion
 *     notes after every step — set, set again, remove, prune, the capture of
 *     a chain;
 *   * the bridges (the founder's devices and the delegates whose role is
 *     still named and whose grant has not run out), who may send secrets,
 *     who may ask for them, which bridges went stale;
 *   * secret records really wrapped for this device by the founder, a
 *     delegate, a member and a stranger, and the removal messages.
 *
 * Since 3835cs the store and the rules are the core's
 * (`core/src/cards/cloud/house_secrets.rs`); the committed file is the web
 * app's behaviour from before (`core/tests/vectors_house_secrets.rs`).
 */
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const SPACE = 'sp-haus-1';
const KEYS = { me: p256FromScalar(pattern(32, 100)), f: p256FromScalar(pattern(32, 101)), f2: p256FromScalar(pattern(32, 102)), d: p256FromScalar(pattern(32, 103)), m: p256FromScalar(pattern(32, 104)), x: p256FromScalar(pattern(32, 105)) };
const iso = (ms: number) => new Date(ms).toISOString();
const pub = (jwk: JsonWebKey): JsonWebKey => ({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
const STORE = 'aregoland_space_cloud_folder_secrets';
const NOTES = 'aregoland_sync_tombstones';

export async function build() {
  const env = installEnv('house-secrets-vectors-3835');
  const RealDate = Date;
  class PinnedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now());
      else super(...(args as [number]));
    }
  }
  globalThis.Date = PinnedDate as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    // Loaded before the house is seeded: spaces-domain migrates the stored houses on load,
    // and in the full run it is loaded long before — the seed must not depend on the order.
    const s = await import('../../../src/app/lib/space-cloud-folder-secret-sync');
    const _tomb = await import('../../../src/app/lib/device-sync-tombstones');
    const xo = await import('../../../src/app/lib/cross-owner-crypto');
    const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/device-id');
    const id = Object.fromEntries(await Promise.all(Object.entries(KEYS).map(async ([k, v]) => [k, await deriveDeviceIdFromJwk(v.publicJwk)]))) as Record<keyof typeof KEYS, string>;
    const ls = globalThis.localStorage;
    const NOW = FIXED_NOW;
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: id.me, publicKeyJwk: KEYS.me.publicJwk, privateKeyJwk: KEYS.me.privateJwk, keyType: 'jwk' }));
    const house = (founder: string, extra: Record<string, unknown> = {}) => [{ id: SPACE, name: 'Haus', founderId: founder, members: [
      { deviceId: id.f, role: 'founder', memberDevices: { devices: [{ deviceId: id.f2 }] } },
      { deviceId: id.d, roles: ['trainer', 'member'] }, { deviceId: id.me, role: 'admin' }, { deviceId: id.m, role: 'member' },
    ], ...extra }];
    ls.setItem('aregoland_spaces', JSON.stringify(house(id.f)));
    const policyKey = `aregoland_space_delegation:${SPACE}`;
    const setPolicy = (p: Record<string, unknown> | null) => (p === null ? ls.removeItem(policyKey) : ls.setItem(policyKey, JSON.stringify(p)));
    setPolicy({ roles: ['trainer'], issuedDeviceIds: [id.d, id.m, id.x, 'aregoland'], lastIssuedAt: iso(NOW - 1000), expiresAt: NOW + 86_400_000 });

    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    let events: string[] = [];
    const win = globalThis as unknown as { dispatchEvent: (e: Event) => boolean };
    const realDispatch = win.dispatchEvent;
    win.dispatchEvent = (e: Event) => { if (e.type === 'aregoland-space-cloud-folder-secrets-changed') events.push(e.type); return true; };
    try {
      const steps: Array<Record<string, unknown>> = [];
      /** A step: `call` is what the core replays (none for the web's flows). */
      const step = async (name: string, f: () => unknown, call: Record<string, unknown> | null = null) => {
        let ret: unknown;
        events = [];
        try { ret = await f(); } catch (e) { ret = { throws: String(e) }; }
        steps.push({ name, call, ret: J(ret), events, store: ls.getItem(STORE), notes: ls.getItem(NOTES) });
      };
      const set = (name: string, folder: string, pos: number, provider: string, config: Record<string, unknown>) =>
        step(name, () => s.setSpaceFolderProviderSecret(SPACE, folder, pos, provider, config), { op: 'set', spaceId: SPACE, folderId: folder, position: J(pos), provider, config: J(config) });

      // ── the pure rules ──
      const ids = ([[SPACE, 'fo-1', 0], [SPACE, 'fo:1', 2], ['', '', -1], [SPACE, 'fo-1', 1.5]] as Array<[string, string, number]>)
        .map(([a, b, c]) => ({ space: a, folder: b, position: c, ret: s.spaceFolderProviderSecretId(a, b, c) }));
      const nonSecret = ([
        ['custom-s3', { endpoint: 'https://s3.example', region: 'eu', bucket: 'b', accessKey: 'AK', secretKey: 'SK', empty: '', nothing: null }],
        ['webdav', { url: 'https://dav.example', username: 'u', password: 'p' }],
        ['nextcloud', { url: 'https://nc.example', username: 'u', password: 'p' }],
        ['custom-s3', { secretKey: 'SK' }], ['aregoland-desktop', { deviceId: 'd-1', path: '/x' }], ['unknown', { a: 1, password: 'kept' }],
        ['webdav', null], ['webdav', 'text'],
      ] as Array<[string, unknown]>).map(([p, c]) => ({ provider: p, config: J(c), ret: J(s.extractNonSecretConfig(p, c as never)) }));
      const identities = ([
        ['custom-s3', { endpoint: 'e', region: 'r', bucket: 'b', accessKey: 'a', secretKey: 's' }], ['custom-s3', { endpoint: 'e' }],
        ['webdav', { url: 'u', username: 'n', password: 'p' }], ['nextcloud', { b: 2, a: 1, c: null }], ['x', null], ['custom-s3', { region: 0, bucket: false }],
      ] as Array<[string, unknown]>).map(([p, c]) => ({ provider: p, config: J(c), ret: s.spaceProviderIdentity(p, c as never) }));
      const rec = (pos: number, provider: string, secrets: Record<string, unknown>, config?: Record<string, unknown>, updatedAt = iso(NOW - 3600_000)) =>
        ({ id: `${SPACE}:fo-1:${pos}`, spaceId: SPACE, folderId: 'fo-1', position: pos, provider, secrets, ...(config ? { config } : {}), updatedAt });
      const s3 = (bucket: string, extra: Record<string, unknown> = {}) => ({ provider: 'custom-s3', config: { endpoint: 'https://s3.example', region: 'eu', bucket, accessKey: 'AK', ...extra } });
      const existing = [rec(0, 'custom-s3', { secretKey: 'SK-A' }, { endpoint: 'https://s3.example', region: 'eu', bucket: 'a', accessKey: 'AK' }), rec(1, 'webdav', { password: 'PW' }, { url: 'https://dav.example', username: 'u' })];
      const plans = ([
        ['unchanged', existing, [s3('a'), { provider: 'webdav', config: { url: 'https://dav.example', username: 'u' } }], [{ position: 0, provider: 'custom-s3' }, { position: 1, provider: 'webdav' }]],
        ['swapped order carries by identity', existing, [{ provider: 'webdav', config: { url: 'https://dav.example', username: 'u' } }, s3('a')], [{ position: 0, provider: 'webdav' }, { position: 1, provider: 'custom-s3' }]],
        ['a new secret typed', existing, [s3('a', { secretKey: 'SK-NEW' })], [{ position: 0, provider: 'custom-s3' }]],
        ['another bucket at the same position carries by position', existing, [s3('z')], [{ position: 0, provider: 'custom-s3' }]],
        ['a provider without secret and none to carry', [], [s3('a')], [{ position: 0, provider: 'custom-s3' }]],
        ['the desktop slot needs none', [], [{ provider: 'aregoland-desktop', config: { deviceId: 'd-1' } }], [{ position: 0, provider: 'aregoland-desktop' }]],
        ['all dropped', existing, [], []],
        ['result names a position the input lacks', existing, [], [{ position: 3, provider: 'custom-s3' }]],
      ] as Array<[string, unknown[], unknown[], unknown[]]>).map(([name, ex, input, result]) => ({
        name, existing: J(ex), input: J(input), result: J(result),
        ret: J(s.planSpaceProviderChainSecrets({ spaceId: SPACE, folderId: 'fo-1', existing: ex as never, inputProviders: input as never, resultProviders: result as never, nowIso: iso(NOW) })),
      }));

      // ── the store ──
      await set('set an S3 secret', 'fo-1', 0, 'custom-s3', { endpoint: 'https://s3.example', bucket: 'a', accessKey: 'AK', secretKey: 'SK-1' });
      await set('set it again in the same millisecond (one after)', 'fo-1', 0, 'custom-s3', { endpoint: 'https://s3.example', bucket: 'a', accessKey: 'AK', secretKey: 'SK-2' });
      await set('a provider without a secret given', 'fo-1', 1, 'custom-s3', { endpoint: 'https://s3.example' });
      await set('a WebDAV slot', 'fo-1', 1, 'webdav', { url: 'https://dav.example', username: 'u', password: 'PW' });
      await set('another folder', 'fo-2', 0, 'nextcloud', { url: 'https://nc.example', username: 'u', password: 'NC' });
      await step('read one', () => s.getSpaceFolderProviderSecret(SPACE, 'fo-1', 0), { q: 'secret', id: `${SPACE}:fo-1:0` });
      await step('read its full config', () => s.getSpaceFolderProviderFullConfig(SPACE, 'fo-1', 1), { q: 'fullConfig', id: `${SPACE}:fo-1:1` });
      await step('read a missing one', () => s.getSpaceFolderProviderFullConfig(SPACE, 'fo-9', 0), { q: 'fullConfig', id: `${SPACE}:fo-9:0` });
      await step('remove a slot', () => s.removeSpaceFolderProviderSecret(SPACE, 'fo-2', 0), { op: 'remove', id: `${SPACE}:fo-2:0` });
      await step('remove it again (the note stays)', () => s.removeSpaceFolderProviderSecret(SPACE, 'fo-2', 0), { op: 'remove', id: `${SPACE}:fo-2:0` });
      await step('prune fo-1 to slot 0', () => s.pruneSpaceFolderProviderSecrets(SPACE, 'fo-1', new Set([`${SPACE}:fo-1:0`])), { op: 'prune', spaceId: SPACE, folderId: 'fo-1', keep: [`${SPACE}:fo-1:0`] });
      await set('set the removed slot again (a fresh choice clears the note)', 'fo-2', 0, 'nextcloud', { url: 'https://nc.example', username: 'u', password: 'NC2' });
      const chainIn = [{ provider: 'webdav', config: { url: 'https://dav.example', username: 'u', password: 'PW2' } }, { provider: 'custom-s3', config: { endpoint: 'https://s3.example', bucket: 'a', accessKey: 'AK' } }];
      const chainOut = [{ position: 0, provider: 'webdav' }, { position: 1, provider: 'custom-s3' }];
      await step('capture a chain', () => s.captureSpaceProviderChainSecretsLocal({ spaceId: SPACE, folderId: 'fo-1', inputProviders: chainIn as never, resultProviders: chainOut }),
        { op: 'capture', spaceId: SPACE, folderId: 'fo-1', input: J(chainIn), result: J(chainOut) });
      await step('read all', () => s.readSpaceFolderProviderSecrets().map((r) => r.id));

      // ── bridges ──
      const bridgeCases: Array<Record<string, unknown>> = [];
      const bridges = (name: string) => bridgeCases.push({
        name, spaces: ls.getItem('aregoland_spaces'), policy: ls.getItem(policyKey),
        list: s.listBridgeDeviceIds(SPACE),
        founderDevices: [id.f, id.f2, id.d, id.me, ''].map((d) => s.isSpaceFounderDevice(SPACE, d)),
        eligible: [id.d, id.m, id.x, id.me, 'aregoland', ''].map((d) => s.isEligibleBridgeRequester(SPACE, d, id.f, NOW)),
        eligibleAsMe: s.isEligibleBridgeRequester(SPACE, id.d, id.me, NOW),
      });
      bridges('a delegate with the named role');
      setPolicy({ roles: ['trainer'], issuedDeviceIds: [id.d], lastIssuedAt: '', expiresAt: NOW });
      bridges('the grants ran out (at now)');
      setPolicy({ roles: ['coach'], issuedDeviceIds: [id.d], lastIssuedAt: '', expiresAt: NOW + 1 });
      bridges('the role is no longer named');
      setPolicy(null);
      bridges('no delegation choice');
      ls.setItem('aregoland_spaces', JSON.stringify(house('aregoland')));
      bridges('the server as founder');
      ls.setItem('aregoland_spaces', JSON.stringify([{ id: 'sp-other', founderId: id.f, members: [] }]));
      bridges('the house unknown');
      ls.setItem('aregoland_spaces', JSON.stringify(house(id.f)));
      setPolicy({ roles: ['trainer'], issuedDeviceIds: [id.d, id.m, 'gone'], lastIssuedAt: '', expiresAt: NOW + 86_400_000 });
      bridges('a delegate, a member whose role is not named, a device that left');
      // Stale bridges: the founder drops them from its choice (the removals fail to send here).
      await step('revoke stale bridges as the founder', () => { ls.setItem('aregoland_identity', JSON.stringify({ deviceId: id.f })); return s.revokeStaleBridges(SPACE, id.f); });
      const policyAfterRevoke = ls.getItem(policyKey);
      await step('revoke as a member: nothing', () => s.revokeStaleBridges(SPACE, id.me));
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: id.me, publicKeyJwk: KEYS.me.publicJwk, privateKeyJwk: KEYS.me.privateJwk, keyType: 'jwk' }));

      // ── secrets over the wire, wrapped for this device ──
      setPolicy({ roles: ['trainer'], issuedDeviceIds: [id.d], lastIssuedAt: '', expiresAt: NOW + 86_400_000 });
      const wrap = async (r: unknown) => {
        const blob = await xo.encryptForRecipient(id.me, pub(KEYS.me.publicJwk), new TextEncoder().encode(JSON.stringify(r)).buffer as ArrayBuffer);
        return Buffer.from(new Uint8Array(await blob.arrayBuffer())).toString('base64');
      };
      const msg = (extra: Record<string, unknown>) => ({ kind: 'space-folder-secret', op: 'upsert', space_id: SPACE, folder_id: 'fo-3', position: 0, recipient_device_id: id.me, set_by: id.f, set_at: iso(NOW), ...extra });
      const wire = (r: Record<string, unknown>) => ({ id: 'ignored', spaceId: 'ignored', folderId: 'ignored', position: 9, provider: 'custom-s3', secrets: { secretKey: 'W' }, config: { bucket: 'w' }, updatedAt: iso(NOW - 60_000), ...r });
      const take = (name: string, m: unknown, sender: string) => step(name, () => s.applyIncomingSpaceFolderProviderSecret(m as never, id.me, KEYS.me.privateJwk, { spaceId: SPACE, senderDeviceId: sender }));
      await take('from the founder', msg({ wrapped_blob: await wrap(wire({})) }), id.f);
      await take('from the founder\'s second device', msg({ position: 1, wrapped_blob: await wrap(wire({ provider: 'webdav', secrets: { password: 'P' }, config: undefined })) }), id.f2);
      await take('from a delegate', msg({ position: 2, wrapped_blob: await wrap(wire({})) }), id.d);
      await take('from a member', msg({ position: 3, wrapped_blob: await wrap(wire({})) }), id.m);
      await take('from a stranger', msg({ position: 4, wrapped_blob: await wrap(wire({})) }), id.x);
      await take('for another device', msg({ recipient_device_id: id.m, wrapped_blob: await wrap(wire({})) }), id.f);
      await take('position fractional', msg({ position: 1.5, wrapped_blob: await wrap(wire({})) }), id.f);
      await take('position negative', msg({ position: -1, wrapped_blob: await wrap(wire({})) }), id.f);
      await take('no folder', msg({ folder_id: '', wrapped_blob: await wrap(wire({})) }), id.f);
      await take('stamped 10 min ahead: now', msg({ position: 5, wrapped_blob: await wrap(wire({ updatedAt: iso(NOW + 600_000) })) }), id.f);
      await take('an older copy of fo-3:0', msg({ wrapped_blob: await wrap(wire({ secrets: { secretKey: 'OLD' }, updatedAt: iso(NOW - 120_000) })) }), id.f);
      await take('no provider inside', msg({ position: 6, wrapped_blob: await wrap(wire({ provider: '' })) }), id.f);
      await take('secrets a list', msg({ position: 6, wrapped_blob: await wrap(wire({ secrets: ['x'] })) }), id.f);
      await take('config null', msg({ position: 6, wrapped_blob: await wrap(wire({ config: null })) }), id.f);
      await take('stamp broken', msg({ position: 6, wrapped_blob: await wrap(wire({ updatedAt: 'gestern' })) }), id.f);
      await take('a blob that does not open', msg({ position: 6, wrapped_blob: 'QUJDRA==' }), id.f);
      await take('no blob', msg({ position: 6, wrapped_blob: '' }), id.f);
      await take('a removal from the founder', msg({ op: 'remove', position: 1, wrapped_blob: undefined, set_at: iso(NOW - 1000) }), id.f);
      await take('a removal stamped ahead', msg({ op: 'remove', position: 5, wrapped_blob: undefined, set_at: iso(NOW + 600_000) }), id.f);
      await take('a removal with a broken stamp', msg({ op: 'remove', position: 2, wrapped_blob: undefined, set_at: 'x' }), id.f);
      await take('a removal from a member', msg({ op: 'remove', position: 0, wrapped_blob: undefined }), id.m);
      await step('envelope of another house', async () => s.applyIncomingSpaceFolderProviderSecret(msg({ wrapped_blob: await wrap(wire({})) }) as never, id.me, KEYS.me.privateJwk, { spaceId: 'sp-other', senderDeviceId: id.f }));
      await take('a request from a member (not eligible)', { kind: 'space-folder-secret', op: 'request', space_id: SPACE, requester_id: id.x, ts: iso(NOW) }, id.m);
      await take('from myself', msg({ position: 7, wrapped_blob: await wrap(wire({})) }), id.me);
      events = [];

      return {
        about: 'the house cloud\'s provider secrets and bridges (3835cs, card 10)',
        sources: ['src/app/lib/space-cloud-folder-secret-sync.ts'],
        note: 'Secrets are test values; the wraps come from the writer\'s deterministic randomness: open them, do not expect to reproduce them. Stores are the texts after each step.',
        now: NOW, me: id.me, founder: id.f, founder2: id.f2, delegate: id.d, member: id.m, stranger: id.x, space: SPACE,
        ids, nonSecret, identities, plans, steps, bridgeCases, policyAfterRevoke,
      };
    } finally {
      win.dispatchEvent = realDispatch;
    }
  } finally {
    globalThis.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const st = (name: string) => doc.steps.find((c) => c.name === name);
  if (st('from the founder')?.ret !== 'true') bad.push('house-secrets: the founder\'s secret was not taken');
  if (st('from a stranger')?.ret !== 'false') bad.push('house-secrets: a stranger\'s secret was taken');
  if (st('from a member')?.ret !== 'false') bad.push('house-secrets: a plain member\'s secret was taken');
  return bad;
}
