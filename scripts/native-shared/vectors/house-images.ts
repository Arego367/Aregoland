/**
 * House cloud, slice g (N2, 4015g; card 6 part 8g): the house's images and the
 * group image, written by the web app's own functions in `space-image-refs.ts`,
 * `space-image-transfer.ts` (the icon and the custom-emoji bundle as encrypted
 * objects in the house storage, 3475) and `group-avatar.ts` (2950f/s).
 *
 * Covered, each call with the ref store's text (`aregoland_space_image_refs`)
 * before and after:
 *   * the ref store — load, save, clear, the own keys (remember, at most 20,
 *     ask, forget), and the store in odd forms (no JSON, an array, `null`);
 *   * the receive hardening — a key of exactly `space-images|room-task-attachments
 *     /<house>/<uuid>`, key and IV lengths, the size caps (1 MiB icon, 16 MiB
 *     bundle), the folder id shape, the count of a bundle — and taking a sync's
 *     refs in (changed only when a storage key changed);
 *   * the transfer — an icon and a bundle uploaded (the new ref, the loaded
 *     mark, the old object deleted only when this device uploaded it), dropped,
 *     loaded once (taken, rejected content, wrong key, too big, no bridge, an
 *     old platform ref, superseded while loading), the founder's re-upload of
 *     images without a loadable ref — with every upload, download and delete
 *     the transport saw, and the appearance and emoji stores after;
 *   * the group image (`data:image/{jpeg,png,webp};base64,…` up to 120 000
 *     characters, `""` = removal) and the group name (trimmed, 1–200).
 *
 * Since 4015g these functions are adapters over the core
 * (`core/src/cards/house/house_images.rs`); the AES, the bytes, the canvas and
 * the transport stay the web's. Writing this file then runs the core — the
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_images.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-images-4015g');
  const g = globalThis as Record<string, unknown>;
  // `uploadedAt` is `new Date().toISOString()`: a fixed clock.
  const savedDate = g.Date;
  const RealDate = Date;
  g.Date = class extends RealDate {
    constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(FIXED_NOW); }
    static now() { return FIXED_NOW; }
  };
  const savedFetch = g.fetch;
  g.fetch = async () => new Response('', { status: 404 });
  // The stores fire their change events on `window`.
  const events = ['dispatchEvent', 'addEventListener', 'removeEventListener'] as const;
  const savedEvents = events.map((k) => g[k]);
  g.dispatchEvent = () => true;
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const refs = await import('../../../src/app/lib/space-image-refs');
    const tr = await import('../../../src/app/lib/space-image-transfer');
    const av = await import('../../../src/app/lib/group-avatar');
    const rta = await import('../../../src/app/lib/room-task-attachments');
    const dom = await import('../../../src/app/lib/spaces-domain');
    const emo = await import('../../../src/app/lib/space-custom-emojis');
    const ls = globalThis.localStorage;
    const REFS = 'aregoland_space_image_refs';

    const cases: Array<Record<string, unknown>> = [];
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        return J(await run());
      } catch (e) {
        // A TypeError's wording is the engine's, not a format: only its kind is kept.
        if (e instanceof TypeError) return 'throws TypeError';
        return `throws ${(e as Error).name}: ${(e as Error).message}`;
      }
    };
    // The transport the smokes use: a bucket in memory, every call logged.
    const bucket = new Map<string, ArrayBuffer>();
    let log: Array<[string, string]> = [];
    let onDownload: ((key: string) => void) | null = null;
    let bridgeOnline = true;
    tr.setImageTransportForTests({
      async upload(a) {
        log.push(['upload', a.storageKey]);
        bucket.set(a.storageKey, await a.encrypted.arrayBuffer());
        return { provider: 'custom-s3', storageKey: a.storageKey, folderId: 'scfolder-1' };
      },
      async download(a) {
        log.push(['download', a.storageKey]);
        onDownload?.(a.storageKey);
        const c = bridgeOnline ? bucket.get(a.storageKey) : undefined;
        return c ? new Blob([c]) : null;
      },
      async delete(a) {
        log.push(['delete', a.storageKey]);
        return true;
      },
    } as never);
    const settle = () => new Promise((r) => setTimeout(r, 5));
    const call = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, space?: string) => {
      const before = ls.getItem(REFS);
      log = [];
      const ret = await answer(run);
      await settle();
      const c: Record<string, unknown> = {
        name, fn,
        args: Object.fromEntries(Object.entries(args).filter(([, x]) => x !== undefined).map(([k, x]) => [k, JSON.stringify(x)])),
        refsBefore: before, ret, refsAfter: ls.getItem(REFS),
      };
      if (fn.startsWith('transfer.')) {
        c.transport = log;
        if (space) {
          c.appearanceAfter = J(dom.loadAppearance(space));
          c.emojisAfter = J(emo.loadCustomEmojis(space));
        }
      }
      cases.push(c);
    };

    const S = 'space-4015-images';
    const S2 = 'space-4015-nebenan';
    const uuid = (d: string) => `${d.repeat(8)}-${d.repeat(4)}-4${d.repeat(3)}-8${d.repeat(3)}-${d.repeat(12)}`;
    const KEY = (d: string, space = S) => `space-images/${space}/${uuid(d)}`;
    const good = (d: string, over: Record<string, unknown> = {}) => ({
      storageKey: KEY(d), provider: 'custom-s3', keyB64: 'k'.repeat(44), ivB64: 'i'.repeat(16), size: 300, mime: 'image/png',
      uploadedBy: 'dev-a', uploadedAt: '2026-10-01T00:00:00.000Z', folderId: 'scfolder-1', ...over,
    });

    // ── the key shape ──
    for (const [key, space] of [
      [KEY('a'), S], [`room-task-attachments/${S}/${uuid('b')}`, S], [KEY('a'), S2], [KEY('a'), ''], [`space-images/${S}/${uuid('A')}`, S],
      [`space-images/${S}/${uuid('a')}/x`, S], [`space-images//${uuid('a')}`, S], [`other/${S}/${uuid('a')}`, S], [`space-images/${S}/../${uuid('a')}`, S],
      [`space-images/${S}/${uuid('a')}\n`, S], [`space-images/${S}/not-a-uuid`, S], ['', S], [`space-images/${S}`, S],
      [`space-images/a/b/${uuid('a')}`, 'a/b'],
    ] as Array<[string, string]>) {
      await call(`key ${key.slice(0, 40)} in ${space || '(none)'}`, 'refs.storageKeyBelongsToSpace', { key, spaceId: space }, () => refs.storageKeyBelongsToSpace(key, space));
    }

    // ── the receive hardening ──
    const raws: Array<[string, unknown]> = [
      ['a good ref', good('a')], ['no object', 'x'], ['null', null], ['an array', [good('a')]], ['no provider', good('a', { provider: '' })],
      ['a provider that is no text', good('a', { provider: 5 })], ['another house', good('a', { storageKey: KEY('a', S2) })],
      ['a key too long', good('a', { storageKey: `${KEY('a')}${'x'.repeat(600)}` })], ['no key', good('a', { storageKey: undefined })],
      ['keyB64 too long', good('a', { keyB64: 'k'.repeat(65) })], ['keyB64 at 64', good('a', { keyB64: 'k'.repeat(64) })], ['no keyB64', good('a', { keyB64: '' })],
      ['ivB64 too long', good('a', { ivB64: 'i'.repeat(33) })], ['ivB64 at 32', good('a', { ivB64: 'i'.repeat(32) })],
      ['size 0', good('a', { size: 0 })], ['size negative', good('a', { size: -1 })], ['size as text', good('a', { size: '300' })],
      ['size at the icon cap', good('a', { size: 1_048_576 })], ['size over the icon cap', good('a', { size: 1_048_577 })], ['size fractional', good('a', { size: 2.5 })],
      ['no mime', good('a', { mime: undefined })], ['mime no text', good('a', { mime: 7 })],
      ['uploadedBy and At no text', good('a', { uploadedBy: 1, uploadedAt: null })],
      ['folder id shape', good('a', { folderId: 'scfolder-ab_CD-12' })], ['folder id with a slash', good('a', { folderId: 'a/b' })],
      ['folder id too long', good('a', { folderId: 'f'.repeat(129) })], ['folder id empty', good('a', { folderId: '' })],
      ['extra members dropped', { ...good('a'), evil: true, count: 3 }],
    ];
    for (const [label, raw] of raws) {
      await call(`icon ref: ${label}`, 'refs.sanitizeSpaceImageRef', { raw, maxBytes: refs.MAX_ENCRYPTED_IMAGE_BYTES, spaceId: S }, () => refs.sanitizeSpaceImageRef(raw, refs.MAX_ENCRYPTED_IMAGE_BYTES, S));
    }
    for (const [label, raw] of [
      ['a bundle', { ...good('b'), size: 16 * 1_048_576, count: 5 }], ['a bundle over the cap', { ...good('b'), size: 16 * 1_048_576 + 1, count: 5 }],
      ['count fractional', { ...good('b'), count: 4.7 }], ['count negative', { ...good('b'), count: -3 }], ['count as text', { ...good('b'), count: '5' }],
      ['no count', good('b')], ['count huge', { ...good('b'), count: 1e300 }], ['a bad ref', { ...good('b'), keyB64: '' }],
    ] as Array<[string, unknown]>) {
      await call(`bundle ref: ${label}`, 'refs.sanitizeEmojiBundleRef', { raw, spaceId: S }, () => refs.sanitizeEmojiBundleRef(raw, S));
    }

    // ── the ref store ──
    ls.removeItem(REFS);
    await call('load from nothing', 'refs.loadSpaceImageRefs', { spaceId: S }, () => refs.loadSpaceImageRefs(S));
    await call('save an entry', 'refs.saveSpaceImageRefs', { spaceId: S, entry: { icon: good('a'), iconLoadedKey: KEY('a') } }, () => refs.saveSpaceImageRefs(S, { icon: good('a'), iconLoadedKey: KEY('a') }));
    await call('save another house', 'refs.saveSpaceImageRefs', { spaceId: S2, entry: { emojiLoadedKey: 'x' } }, () => refs.saveSpaceImageRefs(S2, { emojiLoadedKey: 'x' }));
    await call('load it', 'refs.loadSpaceImageRefs', { spaceId: S }, () => refs.loadSpaceImageRefs(S));
    for (let i = 0; i < 23; i++) {
      const k = KEY(String.fromCharCode(97 + (i % 6)) + String(i % 10).repeat(0)).replace(/.{4}$/, String(1000 + i));
      await call(`remember own key ${i}`, 'refs.rememberOwnImageKey', { spaceId: S, storageKey: k }, () => refs.rememberOwnImageKey(S, k));
    }
    await call('remember a key again moves it last', 'refs.rememberOwnImageKey', { spaceId: S, storageKey: KEY('a').replace(/.{4}$/, '1010') }, () => refs.rememberOwnImageKey(S, KEY('a').replace(/.{4}$/, '1010')));
    await call('own key asked: held', 'refs.isOwnImageKey', { spaceId: S, storageKey: KEY('a').replace(/.{4}$/, '1010') }, () => refs.isOwnImageKey(S, KEY('a').replace(/.{4}$/, '1010')));
    await call('own key asked: fell out', 'refs.isOwnImageKey', { spaceId: S, storageKey: KEY('a').replace(/.{4}$/, '1000') }, () => refs.isOwnImageKey(S, KEY('a').replace(/.{4}$/, '1000')));
    await call('own key asked: other house', 'refs.isOwnImageKey', { spaceId: S2, storageKey: KEY('a').replace(/.{4}$/, '1010') }, () => refs.isOwnImageKey(S2, KEY('a').replace(/.{4}$/, '1010')));
    await call('forget an own key', 'refs.forgetOwnImageKey', { spaceId: S, storageKey: KEY('a').replace(/.{4}$/, '1010') }, () => refs.forgetOwnImageKey(S, KEY('a').replace(/.{4}$/, '1010')));
    await call('forget a key not held', 'refs.forgetOwnImageKey', { spaceId: S, storageKey: 'nope' }, () => refs.forgetOwnImageKey(S, 'nope'));
    await call('forget in a house without entry', 'refs.forgetOwnImageKey', { spaceId: 'none', storageKey: 'nope' }, () => refs.forgetOwnImageKey('none', 'nope'));
    await call('remember in a new house', 'refs.rememberOwnImageKey', { spaceId: 'fresh', storageKey: 'k1' }, () => refs.rememberOwnImageKey('fresh', 'k1'));
    await call('clear a house', 'refs.clearSpaceImageRefs', { spaceId: S2 }, () => refs.clearSpaceImageRefs(S2));
    await call('clear a house not there', 'refs.clearSpaceImageRefs', { spaceId: 'none' }, () => refs.clearSpaceImageRefs('none'));
    for (const [label, raw] of [['no JSON', '{nope'], ['an array', '[1,2]'], ['null', 'null'], ['a number', '5'], ['an entry that is null', `{"${S}":null}`], ['a prototype name', '{"__proto__":{"icon":1}}']] as Array<[string, string]>) {
      ls.setItem(REFS, raw);
      await call(`odd store ${label}: load`, 'refs.loadSpaceImageRefs', { spaceId: S }, () => refs.loadSpaceImageRefs(S));
      ls.setItem(REFS, raw);
      await call(`odd store ${label}: save`, 'refs.saveSpaceImageRefs', { spaceId: S, entry: { iconLoadedKey: 'x' } }, () => refs.saveSpaceImageRefs(S, { iconLoadedKey: 'x' }));
      ls.setItem(REFS, raw);
      await call(`odd store ${label}: remember`, 'refs.rememberOwnImageKey', { spaceId: S, storageKey: 'k' }, () => refs.rememberOwnImageKey(S, 'k'));
      ls.setItem(REFS, raw);
      await call(`odd store ${label}: clear`, 'refs.clearSpaceImageRefs', { spaceId: S }, () => refs.clearSpaceImageRefs(S));
    }
    ls.setItem(REFS, JSON.stringify({ [S]: { ownKeys: 'not a list' } }));
    await call('own keys that are no list: ask', 'refs.isOwnImageKey', { spaceId: S, storageKey: 'list' }, () => refs.isOwnImageKey(S, 'list'));

    // ── a sync's refs taken in ──
    ls.removeItem(REFS);
    const incoming: Array<[string, unknown]> = [
      ['an icon', { icon: good('a') }], ['the same icon again', { icon: good('a', { size: 301 }) }], ['icon and bundle', { icon: good('a'), emojiBundle: { ...good('b'), count: 2 } }],
      ['no icon any more', { emojiBundle: { ...good('b'), count: 2 } }], ['a forged icon of another house', { icon: good('c', { storageKey: KEY('c', S2) }), emojiBundle: { ...good('b'), count: 2 } }],
      ['nothing', undefined], ['an empty object', {}], ['a new bundle', { emojiBundle: { ...good('d'), count: 9 } }],
    ];
    refs.saveSpaceImageRefs(S, { ownKeys: [KEY('z')], iconLoadedKey: KEY('a'), iconFailedKey: KEY('y') });
    for (const [label, inc] of incoming) {
      await call(`incoming: ${label}`, 'refs.applyIncomingImageRefs', { spaceId: S, incoming: inc }, () => refs.applyIncomingImageRefs(S, inc as never));
    }

    // ── the group image and name ──
    const b64 = 'A'.repeat(100);
    const avatars: unknown[] = [
      '', `data:image/jpeg;base64,${b64}`, `data:image/png;base64,${b64}=`, `data:image/webp;base64,${b64}==`, `data:image/gif;base64,${b64}`,
      `data:image/svg+xml;base64,${b64}`, `data:image/jpeg;base64,${b64}===`, `data:image/jpeg;base64,${b64}\n`, `DATA:image/jpeg;base64,${b64}`,
      'https://example.org/a.jpg', `data:image/jpeg;base64,${'A'.repeat(119_977)}`, `data:image/jpeg;base64,${'A'.repeat(119_978)}`, null, undefined, 5, {}, ['x'],
      `data:image/jpeg;base64,`, `data:image/jpeg;charset=utf-8;base64,${b64}`,
    ];
    for (const a of avatars) {
      const label = typeof a === 'string' ? `${a.slice(0, 30)}…(${a.length})` : JSON.stringify(a) ?? 'undefined';
      await call(`avatar ${label}`, 'avatar.acceptGroupAvatar', { raw: a }, () => av.acceptGroupAvatar(a));
    }
    const names: unknown[] = ['Familie', '  Familie  ', '', '   ', ' x ', '﻿x', 'x'.repeat(200), 'x'.repeat(201), ` ${'x'.repeat(200)} `, '😀'.repeat(100), '😀'.repeat(101), null, 5, undefined, ['a']];
    for (const n of names) {
      await call(`name ${typeof n === 'string' ? JSON.stringify(n.slice(0, 20)) + `(${n.length})` : JSON.stringify(n) ?? 'undefined'}`, 'avatar.acceptGroupName', { raw: n }, () => av.acceptGroupName(n));
    }
    for (const [n, v] of [['MAX_ENCRYPTED_IMAGE_BYTES', refs.MAX_ENCRYPTED_IMAGE_BYTES], ['MAX_ENCRYPTED_BUNDLE_BYTES', refs.MAX_ENCRYPTED_BUNDLE_BYTES], ['GROUP_AVATAR_MAX_EDGE', av.GROUP_AVATAR_MAX_EDGE], ['GROUP_AVATAR_MAX_CHARS', av.GROUP_AVATAR_MAX_CHARS], ['GROUP_NAME_MAX', av.GROUP_NAME_MAX], ['SPACE_IMAGE_STORAGE_PREFIX', tr.SPACE_IMAGE_STORAGE_PREFIX]] as Array<[string, unknown]>) {
      await call(`constant ${n}`, 'constant', { name: n }, () => v);
    }

    // ── the transfer ──
    ls.removeItem(REFS);
    dom.saveSpaces([
      { id: S, name: 'Haus', members: [], attachmentCloudFolder: { folderId: 'scfolder-1', providers: [{ position: 1, provider: 'custom-s3' }] } },
      { id: S2, name: 'Ohne Speicher', members: [] },
    ] as never);
    const icon = (text: string) => `data:image/png;base64,${Buffer.from(text).toString('base64')}`;
    await call('upload an icon', 'transfer.uploadSpaceIcon', { spaceId: S, dataUrl: icon('icon-1'), uploadedBy: 'dev-a' }, () => tr.uploadSpaceIcon(S, icon('icon-1'), 'dev-a'), S);
    await call('upload a second icon deletes the first (own)', 'transfer.uploadSpaceIcon', { spaceId: S, dataUrl: icon('icon-2'), uploadedBy: 'dev-a' }, () => tr.uploadSpaceIcon(S, icon('icon-2'), 'dev-a'), S);
    await call('upload into a house without storage', 'transfer.uploadSpaceIcon', { spaceId: S2, dataUrl: icon('x'), uploadedBy: 'dev-a' }, () => tr.uploadSpaceIcon(S2, icon('x'), 'dev-a'), S2);
    await call('upload what is no data URL', 'transfer.uploadSpaceIcon', { spaceId: S, dataUrl: 'https://x/y.png', uploadedBy: 'dev-a' }, () => tr.uploadSpaceIcon(S, 'https://x/y.png', 'dev-a'), S);
    const emojis = [{ id: 'e1', shortcode: 'hi', imageData: icon('e1'), mime: 'image/png' }];
    await call('upload a bundle', 'transfer.uploadEmojiBundle', { spaceId: S, emojis, uploadedBy: 'dev-a' }, () => tr.uploadEmojiBundle(S, emojis as never, 'dev-a'), S);
    await call('drop the own icon', 'transfer.dropSpaceIconRef', { spaceId: S }, () => tr.dropSpaceIconRef(S), S);
    await call('drop an icon that is not there', 'transfer.dropSpaceIconRef', { spaceId: S }, () => tr.dropSpaceIconRef(S), S);
    await call('drop the own bundle', 'transfer.dropEmojiBundleRef', { spaceId: S }, () => tr.dropEmojiBundleRef(S), S);

    // Receiving: refs made by another device (their keys are not own here).
    const makeRef = async (d: string, plain: Uint8Array, opts: { mime?: string; badKey?: boolean; platform?: boolean; missing?: boolean; pad?: number } = {}) => {
      const key = await rta.generateKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await rta.encryptBlob(new Blob([plain as BufferSource]), key, iv);
      const stored = opts.pad ? new Uint8Array(opts.pad) : new Uint8Array(cipher);
      if (!opts.missing) bucket.set(KEY(d), stored.buffer as ArrayBuffer);
      return {
        storageKey: KEY(d), keyB64: opts.badKey ? await rta.exportKeyB64(await rta.generateKey()) : await rta.exportKeyB64(key),
        ivB64: rta.bytesToBase64(iv), size: cipher.byteLength, mime: opts.mime ?? 'image/png',
        ...(opts.platform ? {} : { provider: 'custom-s3', folderId: 'scfolder-1' }), uploadedBy: 'dev-b', uploadedAt: '2026-10-01T00:00:00.000Z',
      };
    };
    const text = (s: string) => new TextEncoder().encode(s);
    const ensure = (label: string) => call(label, 'transfer.ensureSpaceImagesLoaded', { spaceId: S, viewerDeviceId: 'dev-a' }, () => tr.ensureSpaceImagesLoaded(S, 'dev-a'), S);
    ls.removeItem(REFS);
    refs.applyIncomingImageRefs(S, { icon: await makeRef('1', text('icon-one')), emojiBundle: { ...(await makeRef('2', text(JSON.stringify(emojis)), { mime: 'application/json' })), count: 1 } });
    await ensure('load an icon and a bundle');
    await ensure('loaded states are not loaded again');
    refs.applyIncomingImageRefs(S, { icon: await makeRef('3', text('icon-three'), { badKey: true }) });
    await ensure('a wrong key is marked failed');
    await ensure('a failed state is not tried again');
    refs.applyIncomingImageRefs(S, { icon: await makeRef('4', text('<svg/>'), { mime: 'image/svg+xml' }) });
    await ensure('an svg passes (image/*)');
    refs.applyIncomingImageRefs(S, { icon: await makeRef('5', text('{}'), { mime: 'text/html' }) });
    await ensure('content that is no image is rejected for good');
    refs.applyIncomingImageRefs(S, { icon: await makeRef('6', text('big'), { pad: 1_048_577 }) });
    await ensure('an object larger than the cap fails for good');
    refs.applyIncomingImageRefs(S, { icon: await makeRef('7', text('old'), { platform: true }) });
    await ensure('an old platform ref fails for good, nothing fetched');
    bridgeOnline = false;
    refs.applyIncomingImageRefs(S, { icon: await makeRef('8', text('later')) });
    await ensure('no bridge: transient, not marked');
    await ensure('no bridge again: waits before the next try');
    bridgeOnline = true;
    refs.applyIncomingImageRefs(S, { emojiBundle: { ...(await makeRef('9', text('no json'), { mime: 'application/json' })), count: 1 } });
    await ensure('a bundle that is no JSON fails for good');
    const a1 = await makeRef('a', text('icon-a'));
    const a2 = await makeRef('b', text('icon-b'));
    refs.applyIncomingImageRefs(S, { icon: a1 });
    onDownload = (k) => { if (k === a1.storageKey) refs.applyIncomingImageRefs(S, { icon: a2 }); };
    await ensure('superseded while loading: the newer one is loaded in the same run');
    onDownload = null;
    refs.rememberOwnImageKey(S, a2.storageKey);
    await call('drop a received icon that is own here deletes it', 'transfer.dropSpaceIconRef', { spaceId: S }, () => tr.dropSpaceIconRef(S), S);
    refs.applyIncomingImageRefs(S, { icon: await makeRef('c', text('icon-c')) });
    await call('drop a received icon deletes nothing', 'transfer.dropSpaceIconRef', { spaceId: S }, () => tr.dropSpaceIconRef(S), S);
    const plat = await makeRef('d', text('old'), { platform: true });
    refs.applyIncomingImageRefs(S, { icon: plat });
    refs.rememberOwnImageKey(S, plat.storageKey);
    await call('drop an own platform ref asks nobody, forgets the key', 'transfer.dropSpaceIconRef', { spaceId: S }, () => tr.dropSpaceIconRef(S), S);

    // The founder's re-upload.
    ls.removeItem(REFS);
    dom.saveAppearance(S, { icon: { type: 'image', value: icon('local') } } as never);
    await call('migrate: an image without a ref is uploaded', 'transfer.migrateLocalImagesToRefs', { spaceId: S, deviceId: 'dev-a' }, () => tr.migrateLocalImagesToRefs(S, 'dev-a'), S);
    await call('migrate: nothing left to do', 'transfer.migrateLocalImagesToRefs', { spaceId: S, deviceId: 'dev-a' }, () => tr.migrateLocalImagesToRefs(S, 'dev-a'), S);
    refs.applyIncomingImageRefs(S, { icon: await makeRef('e', text('old'), { platform: true }) });
    await call('migrate: an old platform ref is uploaded anew', 'transfer.migrateLocalImagesToRefs', { spaceId: S, deviceId: 'dev-a' }, () => tr.migrateLocalImagesToRefs(S, 'dev-a'), S);
    dom.saveAppearance(S2, { icon: { type: 'image', value: icon('local') } } as never);
    await call('migrate: no house storage, nothing', 'transfer.migrateLocalImagesToRefs', { spaceId: S2, deviceId: 'dev-a' }, () => tr.migrateLocalImagesToRefs(S2, 'dev-a'), S2);
    dom.saveAppearance(S, { icon: { type: 'emoji', value: '🏠' } } as never);
    ls.removeItem(REFS);
    emo.replaceCustomEmojis(S, emojis as never);
    await call('migrate: emojis without a bundle ref', 'transfer.migrateLocalImagesToRefs', { spaceId: S, deviceId: 'dev-a' }, () => tr.migrateLocalImagesToRefs(S, 'dev-a'), S);

    return {
      note: 'Card 6 house cloud, slice g (4015g): every case is one web function (refs.* of space-image-refs.ts, transfer.* of space-image-transfer.ts, avatar.* of group-avatar.ts) with its arguments (args, each JSON text), the ref store text before and after (refsBefore/refsAfter) and the answer (ret, JSON text or "throws <name>: <message>", a TypeError as its kind only); transfer cases also carry every transport call (transport: [kind, storageKey]) and the appearance and emoji stores after.',
      cases,
    };
  } finally {
    g.fetch = savedFetch;
    g.Date = savedDate;
    events.forEach((k, i) => { g[k] = savedEvents[i]; });
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null; transport?: Array<[string, string]> }>;
  for (const fn of ['refs.sanitizeSpaceImageRef', 'refs.applyIncomingImageRefs', 'refs.rememberOwnImageKey', 'transfer.ensureSpaceImagesLoaded', 'transfer.uploadSpaceIcon', 'avatar.acceptGroupAvatar', 'avatar.acceptGroupName']) {
    if (!cases.some((c) => c.fn === fn)) problems.push(`house-images: no case of ${fn}`);
  }
  if (!cases.some((c) => (c.transport ?? []).some(([k]) => k === 'delete'))) problems.push('house-images: no own object deleted');
  if (cases.length < 150) problems.push(`house-images: only ${cases.length} cases`);
  return problems;
}
