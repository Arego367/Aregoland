/**
 * House cloud key and rights vectors (N2, 5201f, card 10 10.54/10.58): what
 * the web app's `space-cloud-crypto.ts`, `space-cloud-folder-key-sync.ts`,
 * `space-cloud-delegation-sync.ts`, `space-cloud-folder-secret-sync.ts` and
 * `space-cloud-folder-share-policy.ts` decide around their parts, driven
 * through their exported functions:
 *
 *   * which key seals an upload (a restricted folder up the chain with and
 *     without its key, the nearest cached key, no key and no signing key, a
 *     fresh key), a sealed name too small, a body that is not this file's;
 *   * who distributes folder keys with authority (founder devices, the
 *     founder's member entry, an admin, a member, a stranger, unknown house);
 *   * whom a folder-key catch-up asks, who is answered and how often (30
 *     seconds per member), a redistribution's outcomes (delivered, no key);
 *   * whom a delegation catch-up asks; to whom a stale bridge's removal goes;
 *     whether a member asks for provider secrets.
 *
 * Sends go through the real `sendSpaceSync` with a stand-in seal. Since
 * 5201f these rules are the core's; the committed file is the web app's
 * behaviour from before (`core/tests/vectors_house_cloud_rights.rs`).
 */
import { register } from 'node:module';
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const S = 'sp-rights-1';
const iso = (ms: number) => new Date(ms).toISOString();

let hooked = false;
function hookSeal() {
  if (hooked) return;
  hooked = true;
  const stub = new URL('./house-traffic-seal.ts', import.meta.url).href;
  const hooks = `const STUB = ${JSON.stringify(stub)}; export async function resolve(s, c, n) { if (/(^|\\/)space-sync-crypto(\\.ts)?$/.test(s) && c.parentURL !== STUB) return { url: STUB, shortCircuit: true }; return n(s, c); }`;
  register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}

type Rec = Record<string, unknown>;

export async function build() {
  hookSeal();
  const env = installEnv('house-cloud-rights-5201');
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
  const realFetch = g.fetch;
  const realWarn = console.warn;
  const realInfo = console.info;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  console.warn = () => undefined;
  console.info = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const crypto_ = await import('../../../src/app/lib/space-cloud-crypto');
    const keySync = await import('../../../src/app/lib/space-cloud-folder-key-sync');
    const delSync = await import('../../../src/app/lib/space-cloud-delegation-sync');
    const secSync = await import('../../../src/app/lib/space-cloud-folder-secret-sync');
    const cache = await import('../../../src/app/lib/space-cloud-folder-key-cache');
    const fkey = await import('../../../src/app/lib/space-cloud-folder-key');
    const share = await import('../../../src/app/lib/space-cloud-folder-share-policy');
    const learned = await import('../../../src/app/lib/learned-identity-keys');
    const policy = await import('../../../src/app/lib/space-cloud-delegation-policy');
    const idx = await import('../../../src/app/lib/space-cloud-index-sync');
    const ls = globalThis.localStorage;
    const ME = 'dev-r-founder', F2 = 'dev-r-founder-2', A = 'dev-r-admin', M = 'dev-r-member', T = 'dev-r-trainer', X = 'dev-r-stranger';
    const be = (who: string) => ls.setItem('aregoland_identity', JSON.stringify({ deviceId: who }));
    be(ME);
    const houses = [
      { id: S, name: 'Haus', founderId: ME, members: [
        { deviceId: ME, role: 'founder', memberDevices: { devices: [{ deviceId: F2 }] } },
        { deviceId: A, roles: ['admin'] }, { deviceId: M, role: 'member' }, { deviceId: T, roles: ['trainer'] },
      ] },
      { id: 'sp-rights-2', name: 'Server', founderId: 'aregoland', members: [{ deviceId: ME, role: 'member' }] },
    ];
    ls.setItem('aregoland_spaces', JSON.stringify(houses));
    // Learned public keys of the members (the ECIES wraps need them).
    for (const [i, who] of [A, M, T, F2].entries()) learned.storeLearnedIdentityKey(who, p256FromScalar(pattern(32, 120 + i)).publicJwk, who);

    let sends: unknown[] = [];
    g.__houseTrafficSeal = (_my: string, to: string, p: Rec) => {
      sends.push([to, p.kind ?? null, p.op ?? null, p.folder_id ?? null]);
      return { sealed: to };
    };
    g.fetch = async (url: string) => (String(url).endsWith('/space-sync') ? new Response('{}', { status: 200 }) : new Response('', { status: 404 }));

    const steps: Rec[] = [];
    const settle = (ms = 20) => new Promise((res) => setTimeout(res, ms));
    const step = async (name: string, f: () => unknown) => {
      sends = [];
      let ret: unknown;
      try { ret = await f(); } catch (e) { ret = { throws: String(e instanceof Error ? e.message : e) }; }
      await settle();
      steps.push({ name, now: clock, ret: ret === undefined ? null : JSON.stringify(ret), sends });
    };

    // The house cloud's folders: a restricted top folder with a subfolder, an open one.
    const ts = iso(FIXED_NOW - 3_600_000);
    for (const [id, parent] of [['fo-lock', null], ['fo-lock-sub', 'fo-lock'], ['fo-open', null], ['fo-open-sub', 'fo-open'], ['fo-bare', null], ['fo-lock-2', null]] as const) {
      idx.internalSaveSpaceRecord('folder', { id, spaceId: S, parentFolderId: parent, name: id, createdByDeviceId: ME, createdAt: ts, updatedAt: ts } as never);
    }
    share.saveFolderSharePolicy(S, 'fo-lock', { mode: 'restricted', roles: ['admin'], memberDeviceIds: [] } as never);
    share.saveFolderSharePolicy(S, 'fo-lock-2', { mode: 'restricted', roles: [], memberDeviceIds: [A] } as never);
    const keyOf = (_n: number) => ({ ...fkey.generateFolderKey() });
    const kLock = keyOf(1);
    const kOpen = keyOf(2);
    await cache.cacheFolderKey({ spaceId: S, folderId: 'fo-lock', folderKey: kLock, setBy: ME, setAt: ts, trust: 'authority' });
    await cache.cacheFolderKey({ spaceId: S, folderId: 'fo-open', folderKey: kOpen, setBy: A, setAt: ts, trust: 'authority' });

    // ── A. which key seals an upload ──
    const plain = new TextEncoder().encode('hallo').buffer as ArrayBuffer;
    const upload = (name: string, folderId: string, canDistribute: boolean, recipients: string[] = []) => step(name, async () => {
      const r = await crypto_.resolveUploadEncryption({ spaceId: S, folderId, fileId: `fi-${folderId}`, plaintext: plain, founderDeviceId: ME, recipientDeviceIds: recipients, canDistribute });
      return { folderKeyId: r.folderKeyId, mlsEpoch: r.mlsEpoch, size: r.body.size, sealedWith: r.folderKeyId === kLock.keyId ? 'lock' : r.folderKeyId === kOpen.keyId ? 'open' : r.folderKeyId ? 'fresh' : 'none' };
    });
    await upload('a restricted folder seals with its key', 'fo-lock', false);
    await upload('its subfolder seals with the restricted key', 'fo-lock-sub', false);
    await upload('a restricted folder without its key refuses', 'fo-lock-2', false);
    await upload('an open subfolder takes its folder\'s key', 'fo-open-sub', false);
    await upload('no key and no signing key refuses', 'fo-bare', false);
    await upload('no key: a fresh one, shared with the members', 'fo-bare', true, [A, M, '']);
    await upload('then the fresh key is the cached one', 'fo-bare', false);
    // A sealed name too small, a body that is not this file's.
    await cache.cacheFolderKey({ spaceId: S, folderId: fkey.SPACE_NAME_FOLDER_ID, folderKey: { ...kOpen, keyId: 'nk-1' }, setBy: ME, setAt: ts, trust: 'authority' });
    await step('a sealed name too small', () => crypto_.decryptSpaceCloudName(S, `enc:fn2:nk-1:${Buffer.from(new Uint8Array(27)).toString('base64')}`, { kind: 'folder', recordId: 'fo-x' } as never));
    const body = new Blob([new TextEncoder().encode('alt')]);
    const legacy = (name: string, hash: string | null) => step(name, async () => {
      const b = await crypto_.decryptSpaceFileBlob({ spaceId: S, folderId: 'fo-open', fileId: 'fi-l', folderKeyId: null, mlsEpoch: null, contentHash: hash, mimeType: 'text/plain', raw: body });
      return { size: b.size };
    });
    await legacy('a legacy body without a hash opens', null);
    await legacy('a legacy body with its hash opens', await crypto_.spaceContentHash(new TextEncoder().encode('alt').buffer as ArrayBuffer));
    await legacy('a legacy body with another hash is refused', 'ab'.repeat(32));

    // ── B. who distributes with authority ──
    await step('folder key authority', () => [ME, F2, A, M, T, X, ''].map((d) => [d, keySync.isFolderKeyAuthority(S, d)]).concat([['unknown house', keySync.isFolderKeyAuthority('sp-nix', ME)]]));

    // ── C. the catch-up ──
    be(M);
    await step('a member asks for its keys', () => keySync.requestSpaceCloudFolderKeys(S));
    be(ME);
    const req = (requester: string) => ({ kind: 'cloud-folder-key', op: 'request', space_id: S, requester_id: requester, ts: iso(clock) });
    const myPriv = p256FromScalar(pattern(32, 119)).privateJwk;
    const ask = (name: string, sender: string) => step(name, () => keySync.applyIncomingCloudFolderKey(req(sender) as never, ME, myPriv, { spaceId: S, senderDeviceId: sender } as never));
    await ask('the admin asks the founder', A);
    await ask('the admin asks again at once: not answered', A);
    clock += 29_999;
    await ask('29.999 seconds later: not answered', A);
    clock += 1;
    await ask('30 seconds later: answered', A);
    await ask('a member asks: only what it may get', M);
    await ask('a stranger asks', X);
    await ask('the server asks', 'aregoland');
    await ask('this device asks itself', ME);
    clock += 60_000;
    await step('a redistribution to the admin', () => keySync.redistributeFolderKeysToMember({ spaceId: S, newMemberDeviceId: A, founderDeviceId: ME }));
    await step('a redistribution to a device whose key is not known', () => keySync.redistributeFolderKeysToMember({ spaceId: S, newMemberDeviceId: 'dev-r-unknown', founderDeviceId: ME }));
    await step('a redistribution to the distributor itself', () => keySync.redistributeFolderKeysToMember({ spaceId: S, newMemberDeviceId: ME, founderDeviceId: ME }));

    // ── D. delegation and secrets ──
    be(M);
    await step('a member asks the founder for its grant', () => delSync.requestSpaceCloudDelegation(S));
    await step('in a house of the server: no ask', () => delSync.requestSpaceCloudDelegation('sp-rights-2'));
    be(F2);
    await step('the founder\'s second device: no ask', () => delSync.requestSpaceCloudDelegation(S));
    be(ME);
    await step('the founder: no ask for secrets', () => secSync.requestSpaceFolderProviderSecrets(S));
    be(M);
    await step('a member without a grant: no ask for secrets', () => secSync.requestSpaceFolderProviderSecrets(S));
    be(ME);
    secSync.setSpaceFolderProviderSecret(S, 'fo-open', 0, 'custom-s3', { endpoint: 'https://s3.example', bucket: 'b', accessKey: 'AK', secretKey: 'SK' });
    policy.saveDelegationPolicy(S, { roles: ['trainer'], issuedDeviceIds: [T, ME, 'aregoland', A], lastIssuedAt: ts, expiresAt: FIXED_NOW + 86_400_000 } as never);
    await step('stale bridges are told', () => secSync.revokeStaleBridges(S, ME));
    steps[steps.length - 1].policyAfter = ls.getItem(`aregoland_space_delegation:${S}`);

    return {
      about: 'what the house cloud\'s key and rights files decide around their parts (5201f, card 10)',
      sources: ['src/app/lib/space-cloud-crypto.ts', 'src/app/lib/space-cloud-folder-key-sync.ts', 'src/app/lib/space-cloud-delegation-sync.ts', 'src/app/lib/space-cloud-folder-secret-sync.ts', 'src/app/lib/space-cloud-folder-share-policy.ts'],
      note: '`ret` is JSON.stringify of the answer (a throw as {throws}); `sends` the sealed messages [to, kind, op, folder]. Keys are drawn by the stand-in: compare which key, not its bytes.',
      now: FIXED_NOW, space: S, founder: ME, founderSecond: F2, admin: A, member: M, trainer: T, stranger: X, houses, steps,
    };
  } finally {
    g.fetch = realFetch;
    console.warn = realWarn;
    console.info = realInfo;
    win.dispatchEvent = realDispatch;
    delete g.__houseTrafficSeal;
    g.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const st = (name: string) => doc.steps.find((s) => s.name === name) as Rec | undefined;
  if (!String(st('a restricted folder without its key refuses')?.ret ?? '').includes('space_cloud_folder_key_missing')) bad.push('house-cloud-rights: a restricted folder without its key was sealed');
  if (((st('the admin asks again at once: not answered')?.sends as unknown[]) ?? [1]).length !== 0) bad.push('house-cloud-rights: the throttle answered twice');
  return bad;
}
