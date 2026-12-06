/**
 * House chat verdicts and the house images' load passes (N2, 5201h, card 6
 * 6.141 part 7b): what the web app's `space-chats.ts` and
 * `space-image-transfer.ts` decide, through their own exports —
 *
 *   * `rejected`: a rejected copy marked in the seen set under its id and the
 *     fingerprint of its wire bytes; the same copy is known again, another
 *     copy with the same id and a copy of another id are not;
 *   * `verify`: `verifySpaceChatMessage` over signed messages (unsigned, no
 *     key, a key of somebody else, a bent `sig`, a message from before the
 *     second signature's cut-over without it, one after without it, with it,
 *     a changed name under it, a `sig2` that is no text, a forged `sig2` on an
 *     old message) — each with the facts the checks see (`facts`: whether
 *     `sig` and the key stand, whether the key certifies the author, whether
 *     `sig` and `sig2` hold, what `sig2Check` says);
 *   * `decrypt`: `decryptSpaceChatMessage` with the author's key, the own
 *     key, both or none, opening or not, a payload that is no JSON — with the
 *     facts (`facts`: sealed, which keys lie here, how the opening went);
 *   * `images`: `ensureSpaceImagesLoaded` with a stand-in house storage and a
 *     moving clock — a transient failure and its growing wait, a permanent
 *     failure of the icon and of the emoji bundle, a ref that keeps changing
 *     under the download (bounded passes) — each step with the downloads it
 *     made and the ref store's marks after.
 *
 * Since 5201h these rules are the core's (part `roles`:
 * `core/src/cards/house/space_chats.rs`, `house_images.rs`); the committed
 * file is the web app's behaviour from before
 * (`core/tests/vectors_house_chat_verdicts.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

type Rec = Record<string, unknown>;

export async function build() {
  const env = installEnv('house-chat-verdicts-5201');
  const realWarn = console.warn;
  console.warn = () => undefined;
  const g = globalThis as Rec;
  const realDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  let clock = FIXED_NOW;
  Date.now = () => clock;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const chats = await import('../../../src/app/lib/space-chats');
    const cr = await import('../../../src/app/auth/crypto');
    const senderKeys = await import('../../../src/app/lib/sender-keys');
    const { isKeySelfCertifying } = await import('../../../src/app/lib/learned-identity-keys');

    // ── rejected copies ──
    const seenSet = new Set<string>();
    const seen = { has: (k: string) => seenSet.has(k), add: (k: string) => { seenSet.add(k); } };
    const w1 = { id: 'm-r1', channelId: 'ch-v', authorId: 'dev-v', timestamp: '2026-11-01T10:00:00.000Z', text: '', enc: { algo: 'aes-gcm-v1', iv: 'aXY=', ct: 'Y3Q=' } };
    const rejected: Rec[] = [];
    const was = async (name: string, w: unknown) => rejected.push({ name, ret: await chats.wasSpaceChatWireRejected(seen, w as never) });
    await was('nothing rejected yet', w1);
    await chats.markSpaceChatWireRejected(seen, w1 as never);
    rejected.push({ name: 'marked', seen: [...seenSet].sort() });
    await was('the same copy again', w1);
    await was('another copy with the same id', { ...w1, enc: { ...w1.enc, ct: 'b3RoZXI=' } });
    await was('a copy of another id', { ...w1, id: 'm-r2' });
    await chats.markSpaceChatWireRejected(seen, { ...w1, id: 7 } as never);
    rejected.push({ name: 'a number id marked', seen: [...seenSet].sort() });

    // ── the signature's verdict order ──
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const otherJwk = await crypto.subtle.exportKey('jwk', other.publicKey);
    const signingKey = { keyType: 'jwk', privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) };
    const author = await cr.deriveDeviceIdFromJwk(jwk);
    const hex = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), (b) => b.toString(16).padStart(2, '0')).join('');
    const base = { id: 'm-s', channelId: 'ch-v', authorId: author, authorName: 'Ana', text: 'hallo', timestamp: '2026-10-05T10:00:00.000Z' };
    const after = new Date(chats.SPACE_CHAT_SIG2_REQUIRED_FROM + 60_000).toISOString();
    const old = await chats.signSpaceChatMessage(base as never, signingKey as never, jwk) as Rec;
    const fresh = await chats.signSpaceChatMessage({ ...base, id: 'm-n', timestamp: after } as never, signingKey as never, jwk) as Rec;
    const drop = (m: Rec, k: string) => { const c = { ...m }; delete c[k]; return c; };
    const verifyCases: [string, Rec][] = [
      ['unsigned', base],
      ['a signature without its key', drop(old, 'senderPublicKeyJwk')],
      ['a key of somebody else', { ...old, senderPublicKeyJwk: otherJwk }],
      ['a bent sig', { ...old, sig: fresh.sig }],
      ['before the cut-over without sig2', drop(old, 'sig2')],
      ['before the cut-over with sig2', old],
      ['after the cut-over without sig2', drop(fresh, 'sig2')],
      ['after the cut-over with sig2', fresh],
      ['a changed name under sig2', { ...fresh, authorName: 'Mallory' }],
      ['a sig2 that is no text', { ...fresh, sig2: 5 }],
      ['a forged sig2 on an old message', { ...old, sig2: old.sig }],
      ['a time that does not parse without sig2', drop({ ...old, timestamp: 'gestern' }, 'sig2')],
    ];
    const verify: Rec[] = [];
    for (const [name, m] of verifyCases) {
      const facts: Rec = { sig: !!m.sig, key: !!m.senderPublicKeyJwk };
      if (m.sig && m.senderPublicKeyJwk) {
        facts.keyOk = await isKeySelfCertifying(m.authorId as string, m.senderPublicKeyJwk as JsonWebKey);
        const payloadFor = async (canonical: string) => chats.signaturePayload({ senderDeviceId: m.authorId as string, channelId: m.channelId as string, timestamp: m.timestamp as string, contentHash: await hex(canonical) });
        facts.sigOk = await cr.verifyData(m.senderPublicKeyJwk as JsonWebKey, m.sig as string, await payloadFor(chats.canonicalContentV1(m as never)));
        facts.sig2Check = chats.sig2Check(m as never);
        if (typeof m.sig2 === 'string') facts.sig2Ok = await cr.verifyData(m.senderPublicKeyJwk as JsonWebKey, m.sig2, await payloadFor(chats.canonicalContentV2(m as never)));
      }
      verify.push({ name, facts, ret: await chats.verifySpaceChatMessage(m as never) });
    }

    // ── the decrypt classes ──
    const CH = 'ch-dec';
    const AUTH = 'dev-author', ME = 'dev-me';
    if (g.localStorage) (g.localStorage as Storage).setItem('aregoland_identity', JSON.stringify({ deviceId: ME }));
    const recKey = cr.generateSenderKeyBase64();
    const ownKey = cr.generateSenderKeyBase64();
    const strange = cr.generateSenderKeyBase64();
    const seal = async (key: string, plain: string, author = AUTH, ch = CH) => {
      const { iv, ct } = await cr.encryptWithSenderKey(key, plain);
      return { id: `m-${plain.length}-${author}`, channelId: ch, authorId: author, timestamp: '2026-11-01T10:00:00.000Z', text: '', enc: { algo: 'aes-gcm-v1', iv, ct } };
    };
    const payload = JSON.stringify({ text: 'geheim', authorName: 'Ana' });
    const decrypt: Rec[] = [];
    const dec = async (name: string, m: unknown, facts: Rec) => {
      const r = await chats.decryptSpaceChatMessage(m as never);
      decrypt.push({ name, facts, ret: r.result, text: (r.msg as Rec).text ?? null });
    };
    await dec('not sealed', { id: 'm-p', channelId: CH, authorId: AUTH, timestamp: '2026-11-01T10:00:00.000Z', text: 'offen' }, { enc: false });
    await dec('no key at all', await seal(recKey, payload), { enc: true, received: false, own: false });
    senderKeys.saveOwnSenderKey({ channelId: CH, keyBase64: ownKey, createdAt: new Date(FIXED_NOW).toISOString() } as never);
    await dec('only the own key, my own message', await seal(ownKey, payload, ME), { enc: true, received: false, own: true, outcome: 'ok' });
    await dec('only the own key, it does not open', await seal(strange, payload), { enc: true, received: false, own: true, outcome: 'error' });
    await dec('only the own key, it opens to no JSON', await seal(ownKey, 'kein json', ME), { enc: true, received: false, own: true, outcome: 'payload' });
    senderKeys.saveReceivedSenderKey({ senderDeviceId: AUTH, channelId: CH, keyBase64: recKey, receivedAt: new Date(FIXED_NOW).toISOString() } as never);
    await dec('the author\'s key', await seal(recKey, payload), { enc: true, received: true, own: true, outcome: 'ok' });
    await dec('the author\'s key, it does not open', await seal(strange, payload), { enc: true, received: true, own: true, outcome: 'error' });
    await dec('the author\'s key, it opens to no JSON', await seal(recKey, 'kein json'), { enc: true, received: true, own: true, outcome: 'payload' });
    await dec('the author\'s key, a message sealed with the own key', await seal(ownKey, payload), { enc: true, received: true, own: true, outcome: 'error' });

    // ── the house images' load passes ──
    const img = await import('../../../src/app/lib/space-image-transfer');
    const refsMod = await import('../../../src/app/lib/space-image-refs');
    const rta = await import('../../../src/app/lib/room-task-attachments');
    const SPACE = 'space-verdicts';
    const uuid = (d: string) => `${d.repeat(8)}-${d.repeat(4)}-4${d.repeat(3)}-8${d.repeat(3)}-${d.repeat(12)}`;
    const KEY = (d: string) => `space-images/${SPACE}/${uuid(d)}`;
    const bucket = new Map<string, ArrayBuffer>();
    const downloads: string[] = [];
    let onDownload: ((k: string) => Promise<void> | void) | null = null;
    img.setImageTransportForTests({
      async upload() { throw new Error('no upload here'); },
      async download(args: { storageKey: string }) {
        downloads.push(args.storageKey);
        if (onDownload) await onDownload(args.storageKey);
        const c = bucket.get(args.storageKey);
        return c ? new Blob([c]) : null;
      },
      async delete() { return true; },
    } as never);
    const makeRef = async (d: string, text: string, o: { missing?: boolean; badKey?: boolean } = {}) => {
      const key = await rta.generateKey();
      const iv = new Uint8Array(12).fill(d.charCodeAt(0));
      const cipher = await rta.encryptBlob(new Blob([new TextEncoder().encode(text)]), key, iv);
      if (!o.missing) bucket.set(KEY(d), cipher);
      return {
        storageKey: KEY(d), keyB64: o.badKey ? await rta.exportKeyB64(await rta.generateKey()) : await rta.exportKeyB64(key),
        ivB64: rta.bytesToBase64(iv), size: cipher.byteLength, mime: 'image/png', provider: 'custom-s3', folderId: 'folder-1',
        uploadedBy: 'founder', uploadedAt: '2026-10-01T00:00:00.000Z',
      };
    };
    const images: Rec[] = [];
    const short = (k: unknown) => (typeof k === 'string' ? k.slice(-12) : k ?? null);
    const run = async (name: string, advance = 0) => {
      clock += advance;
      downloads.length = 0;
      await img.ensureSpaceImagesLoaded(SPACE, 'viewer');
      const r = refsMod.loadSpaceImageRefs(SPACE) as Rec;
      images.push({ name, at: clock - FIXED_NOW, downloads: downloads.map(short), iconLoaded: short(r.iconLoadedKey), iconFailed: short(r.iconFailedKey), emojiFailed: short(r.emojiFailedKey) });
    };
    const t4 = await makeRef('4', 'icon-four', { missing: true });
    refsMod.applyIncomingImageRefs(SPACE, { icon: t4 });
    await run('no bridge answers: tried once');
    await run('at once again: waits');
    await run('59.999 s later: waits', 59_999);
    await run('60 s after: tried again', 1);
    await run('119.999 s later: waits', 119_999);
    await run('120 s after: tried again', 1);
    await run('much later, still nothing: the wait doubles', 3_600_000);
    const bad = await makeRef('3', 'icon-three', { badKey: true });
    refsMod.applyIncomingImageRefs(SPACE, { icon: bad });
    await run('a key that does not open: marked for good');
    await run('then: not loaded again', 3_600_000);
    const bundle = await makeRef('5', 'kein json');
    refsMod.applyIncomingImageRefs(SPACE, { emojiBundle: { ...bundle, count: 1 } });
    await run('an emoji bundle that is no JSON: marked for good');
    await run('then: not loaded again', 3_600_000);
    let n = 0;
    const churn = await makeRef('a', 'icon-a');
    refsMod.applyIncomingImageRefs(SPACE, { icon: churn });
    const next = ['b', 'c', 'd', 'e', 'f', '6', '7'];
    const nextRefs = await Promise.all(next.map((d) => makeRef(d, `icon-${d}`)));
    onDownload = () => { if (n < nextRefs.length) refsMod.applyIncomingImageRefs(SPACE, { icon: nextRefs[n++] }); };
    await run('a ref that keeps changing under the download: four passes');
    onDownload = null;
    n = 0;
    const calm = [await makeRef('8', 'icon-8'), await makeRef('9', 'icon-9')];
    refsMod.applyIncomingImageRefs(SPACE, { icon: calm[0] });
    // The sync lands once the running load stands (a macrotask later), as a real sync would.
    onDownload = async (k) => {
      if (k !== calm[0].storageKey) return;
      await new Promise((r) => setTimeout(r, 0));
      refsMod.applyIncomingImageRefs(SPACE, { icon: calm[1] });
      void img.ensureSpaceImagesLoaded(SPACE, 'viewer');
    };
    await run('a newer ref during the download: loaded in the same run');
    onDownload = null;
    img.setImageTransportForTests(null);

    return {
      about: 'what the house chat\'s verdicts and the house images\' load passes decide (5201h, card 6 6.141 part 7b)',
      sources: ['src/app/lib/space-chats.ts', 'src/app/lib/space-image-transfer.ts'],
      note: 'verify/decrypt: each case\'s verdict with the facts its checks saw; images: storage keys by their last 12 characters, `at` the clock in ms since the start.',
      now: FIXED_NOW, sig2From: chats.SPACE_CHAT_SIG2_REQUIRED_FROM,
      rejected, verify, decrypt, images,
    };
  } finally {
    console.warn = realWarn;
    g.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.verify.some((v) => v.ret === 'valid')) bad.push('house-chat-verdicts: nothing verified');
  if (!doc.decrypt.some((v) => v.ret === 'decrypted')) bad.push('house-chat-verdicts: nothing opened');
  return bad;
}
