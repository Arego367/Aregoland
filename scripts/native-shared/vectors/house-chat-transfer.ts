/**
 * House chat file transfer vectors (N2, 5201g, card 6 6.141 part 7d): what the
 * web app's `SpaceFileTransport` (`space-chat-files.ts`) does — driven through
 * its own seams (`send`, `handleChunk`, `handleWant`, `timing`):
 *
 *   * one transfer at a time (a second request waits, the same one twice is
 *     one), the progress in whole percent;
 *   * who may deliver: a peer whose first chunk does not open is not pinned,
 *     the first peer whose chunk opens is, another peer is then not heard, an
 *     outsider never; a body larger than a chunk is dropped;
 *   * a wrong fingerprint: the room is asked again without the peers who
 *     delivered, the right peer completes;
 *   * the idle retry and the give-up;
 *   * serving: never this device's own want or an outsider's, the cooldown of
 *     the same want, a want that arrives while serving waits, a file of more
 *     than one part served in turns while others wait, a message whose
 *     fingerprint does not match is not served.
 *
 * Since 5201g these rules are the core's (part `roles`,
 * `core/src/cards/house/chat_files.rs`); the committed file is the web app's
 * behaviour from before (`core/tests/vectors_house_chat_transfer.rs`).
 */
import { installEnv, FIXED_NOW } from './env';
import { installChunkIdb } from './chunk-idb';

type Rec = Record<string, unknown>;

export async function build() {
  const env = installEnv('house-chat-transfer-5201');
  const restoreIdb = installChunkIdb();
  const g = globalThis as Record<string, unknown>;
  const realWarn = console.warn;
  console.warn = () => undefined;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const senderKeys = await import('../../../src/app/lib/sender-keys');
    const chats = await import('../../../src/app/lib/space-chats');
    const crypto_ = await import('../../../src/app/auth/crypto');
    const store = await import('../../../src/app/lib/file-chunk-store');
    const media = await import('../../../src/app/lib/chat-media');
    const files = await import('../../../src/app/lib/space-chat-files');
    const ls = globalThis.localStorage;
    const CH = 'ch-transfer';
    const ME = 'dev-t-me', GOOD = 'dev-t-good', BAD = 'dev-t-bad', JUNK = 'dev-t-junk', OTHER = 'dev-t-other', OUT = 'dev-t-outsider';
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME }));
    ls.setItem('aregoland_spaces', JSON.stringify([{ id: 'sp-t', founderId: GOOD, channels: [{ id: CH }], members: [ME, GOOD, BAD, JUNK, OTHER].map((deviceId) => ({ deviceId })) }]));
    const keys: Record<string, string> = {};
    for (const p of [GOOD, BAD, OTHER, OUT]) {
      keys[p] = crypto_.generateSenderKeyBase64();
      senderKeys.saveReceivedSenderKey({ senderDeviceId: p, channelId: CH, keyBase64: keys[p], receivedAt: new Date(FIXED_NOW).toISOString() } as never);
    }
    senderKeys.saveOwnSenderKey({ channelId: CH, keyBase64: crypto_.generateSenderKeyBase64(), createdAt: new Date(FIXED_NOW).toISOString() } as never);

    const bytesOf = (size: number, salt: number) => {
      const out = new Uint8Array(size);
      for (let i = 0; i < size; i++) out[i] = (i * 31 + (i >> 8) * 7 + salt) & 0xff;
      return out;
    };
    const post = async (id: string, size: number, salt: number, author = GOOD) => {
      const blob = new Blob([bytesOf(size, salt)], { type: 'application/octet-stream' });
      const msg = { id, channelId: CH, authorId: author, authorName: 'G', text: '', timestamp: new Date(FIXED_NOW).toISOString(), type: 'file',
        fileName: `${id}.bin`, fileMime: 'application/octet-stream', fileSize: blob.size, fileHash: await store.fileFingerprint(blob) };
      await chats.saveSpaceChatMessage(CH, msg as never);
      return { msg, blob };
    };
    const chunkFrom = async (peer: string, msgId: string, blob: Blob, idx: number) => {
      const plain = await store.readChunkBase64(blob, idx);
      const { iv, ct } = await crypto_.encryptWithSenderKey(keys[peer], plain);
      return { type: files.FILE_CHUNK_TYPE, channelId: CH, msgId, targetId: ME, senderId: peer, idx, enc: { algo: 'aes-gcm-v1', iv, ct } };
    };
    const junkFrom = (peer: string, msgId: string, idx: number) => ({
      type: files.FILE_CHUNK_TYPE, channelId: CH, msgId, targetId: ME, senderId: peer, idx, enc: { algo: 'aes-gcm-v1', iv: Buffer.from(new Uint8Array(12)).toString('base64'), ct: Buffer.from(new Uint8Array(40)).toString('base64') },
    });
    const settle = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

    const log: Rec[] = [];
    const steps: Rec[] = [];
    const make = (timing: Rec) => new files.SpaceFileTransport({
      channelId: CH, myDeviceId: ME,
      send: (frame: unknown) => {
        const f = frame as Rec;
        log.push(f.type === files.FILE_WANT_TYPE ? ['want', f.msgId, f.fromIdx] : ['chunk', f.msgId, f.targetId, f.idx]);
        return true;
      },
      seal: { channelId: CH },
      onProgress: (msgId: string, got: number, total: number) => log.push(['progress', msgId, got, total]),
      onComplete: (msgId: string) => log.push(['complete', msgId]),
      onFailed: (msgId: string) => log.push(['failed', msgId]),
      onTooBig: (msgId: string) => log.push(['tooBig', msgId]),
      timing: timing as never,
    });
    const step = async (name: string, f: () => unknown, after = 30) => {
      log.length = 0;
      try { await f(); } catch (e) { log.push(['throws', String(e)]); }
      await settle(after);
      steps.push({ name, log: [...log] });
    };

    // The writer's clock: the transport reads `Date.now` for its idle check and its cooldown.
    let clock = FIXED_NOW;
    Date.now = () => clock;
    const SIZE = store.WIRE_CHUNK_RAW * 2 + 777;
    const opaque = (peer: string, msgId: string, plain: string, idx = 0) => crypto_.encryptWithSenderKey(keys[peer], plain)
      .then(({ iv, ct }) => ({ type: files.FILE_CHUNK_TYPE, channelId: CH, msgId, targetId: ME, senderId: peer, idx, enc: { algo: 'aes-gcm-v1', iv, ct } }));

    // ── A. receiving ──
    const a = await post('f-a', SIZE, 1);
    const b = await post('f-b', SIZE, 2);
    const t = make({ idleRetryMs: 60_000, maxRetries: 3 });
    await step('request a file', () => t.request(a.msg as never));
    await step('request a second while one runs: it waits', () => t.request(b.msg as never));
    await step('the same second again: still one', () => t.request(b.msg as never));
    await step('a chunk that does not open: nobody pinned', () => t.handleChunk(junkFrom(JUNK, 'f-a', 0) as never));
    await step('a body larger than a chunk: dropped, nobody pinned', async () => t.handleChunk(await opaque(OTHER, 'f-a', 'A'.repeat(store.WIRE_CHUNK_B64 + 4)) as never));
    await step('a body that is no base64: dropped', async () => t.handleChunk(await opaque(OTHER, 'f-a', '*not base64*') as never));
    await step('an outsider\'s chunk', async () => t.handleChunk(await chunkFrom(OUT, 'f-a', a.blob, 0) as never));
    await step('the good peer\'s first chunk: pinned', async () => t.handleChunk(await chunkFrom(GOOD, 'f-a', a.blob, 0) as never));
    await step('another peer\'s chunk: not heard', async () => t.handleChunk(await chunkFrom(OTHER, 'f-a', a.blob, 1) as never));
    await step('the rest from the good peer: complete, the second starts', async () => {
      await t.handleChunk(await chunkFrom(GOOD, 'f-a', a.blob, 1) as never);
      await t.handleChunk(await chunkFrom(GOOD, 'f-a', a.blob, 2) as never);
    }, 60);
    // The second file: the bad peer delivers other bytes, the room is asked again without it.
    const wrong = new Blob([bytesOf(SIZE, 99)]);
    await step('the bad peer delivers other bytes: asked again without it', async () => {
      for (let i = 0; i < 3; i++) await t.handleChunk(await chunkFrom(BAD, 'f-b', wrong, i) as never);
    }, 60);
    await step('the bad peer again: not heard', async () => t.handleChunk(await chunkFrom(BAD, 'f-b', wrong, 0) as never));
    await step('the good peer completes it', async () => {
      for (let i = 0; i < 3; i++) await t.handleChunk(await chunkFrom(GOOD, 'f-b', b.blob, i) as never);
    }, 60);
    t.dispose();

    // ── B. the idle retry, a broken transfer and the give-up ──
    const c = await post('f-c', SIZE, 3);
    const t2 = make({ idleRetryMs: 15, maxRetries: 2 });
    await step('nobody answers: asked again twice, then given up', async () => {
      await t2.request(c.msg as never);
      for (let i = 0; i < 4; i++) { clock += 1000; await wait(40); }
    }, 60);
    t2.dispose();
    const d = await post('f-d', SIZE, 6);
    const t3 = make({ idleRetryMs: 60_000, maxRetries: 2 });
    await step('request a file again', () => t3.request(d.msg as never));
    await step('a chunk outside the file: started again', async () => t3.handleChunk(await chunkFrom(GOOD, 'f-d', d.blob, 0).then((f) => ({ ...f, idx: 9 })) as never), 60);
    await step('a chunk of the wrong length: started again', async () => t3.handleChunk(await opaque(GOOD, 'f-d', 'AAAA') as never), 60);
    await step('once more: given up', async () => t3.handleChunk(await chunkFrom(GOOD, 'f-d', d.blob, 0).then((f) => ({ ...f, idx: 9 })) as never), 60);
    t3.dispose();

    // ── C. serving ──
    const keep = async (id: string, size: number, salt: number) => {
      const p = await post(id, size, salt, ME);
      const stored = await media.externalizeMedia({ type: 'file', fileBlob: p.blob, fileMime: 'application/octet-stream' } as never, 'space');
      chats.attachSpaceChatMedia(CH, id, (stored as Rec).mediaId as string);
      return p;
    };
    const own = await keep('f-own', SIZE, 4);
    const big = await keep('f-big', store.WIRE_CHUNK_RAW * (store.PART_CHUNKS + 2), 5);
    const s = make({ serveCooldownMs: 50 });
    const want = (requester: string, msgId: string, fileHash: string, fromIdx = 0) => ({ type: files.FILE_WANT_TYPE, channelId: CH, msgId, fileHash, fromIdx, requesterId: requester });
    // Served chunks condensed to runs: [msg, to, first idx, last idx].
    const runs = () => {
      const st = steps[steps.length - 1];
      const l = st.log as unknown[][];
      const out: unknown[][] = [];
      for (const x of l) {
        const last = out[out.length - 1];
        if (x[0] !== 'chunk') { out.push(x); continue; }
        if (last && last[0] === 'run' && last[1] === x[1] && last[2] === x[2] && last[4] === (x[3] as number) - 1) last[4] = x[3];
        else out.push(['run', x[1], x[2], x[3], x[3]]);
      }
      st.log = out;
    };
    await step('my own want', () => s.handleWant(want(ME, 'f-own', own.msg.fileHash) as never));
    await step('an outsider\'s want', () => s.handleWant(want(OUT, 'f-own', own.msg.fileHash) as never));
    await step('a want with another fingerprint', () => s.handleWant(want(GOOD, 'f-own', 'f'.repeat(64)) as never));
    await step('a want for a file not kept here', () => s.handleWant(want(GOOD, 'f-c', c.msg.fileHash) as never));
    await step('a want past the end', () => s.handleWant(want(GOOD, 'f-own', own.msg.fileHash, 3) as never));
    await step('a member\'s want: served', () => s.handleWant(want(OTHER, 'f-own', own.msg.fileHash) as never));
    runs();
    await step('the same want at once: cooldown', () => s.handleWant(want(OTHER, 'f-own', own.msg.fileHash) as never));
    clock += 49;
    await step('49 ms later: still cooldown', () => s.handleWant(want(OTHER, 'f-own', own.msg.fileHash) as never));
    clock += 1;
    await step('50 ms later: served again from a later chunk', () => s.handleWant(want(OTHER, 'f-own', own.msg.fileHash, 2) as never));
    runs();
    clock += 1000;
    await step('a big file while others wait: served in turns', async () => {
      const first = s.handleWant(want(GOOD, 'f-big', big.msg.fileHash) as never);
      await settle(5);
      await s.handleWant(want(OTHER, 'f-own', own.msg.fileHash, 1) as never);
      await s.handleWant(want(BAD, 'f-own', own.msg.fileHash) as never);
      await s.handleWant(want(BAD, 'f-own', own.msg.fileHash, 2) as never);
      await first;
    }, 60);
    runs();
    s.dispose();

    return {
      about: 'what the house chat\'s file transfer does (5201g, card 6 6.141 part 7d)',
      sources: ['src/app/lib/space-chat-files.ts'],
      note: 'Each step\'s `log`: the frames the transport sent ([want, msg, fromIdx]; served chunks as runs [run, msg, to, first idx, last idx]) and its callbacks in order; the clock moves only where a step says so.',
      now: FIXED_NOW, channel: CH, me: ME, good: GOOD, bad: BAD, junk: JUNK, other: OTHER, outsider: OUT,
      chunkRaw: store.WIRE_CHUNK_RAW, partChunks: store.PART_CHUNKS, steps,
    };
  } finally {
    console.warn = realWarn;
    win.dispatchEvent = realDispatch;
    restoreIdb();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const st = (name: string) => doc.steps.find((s) => s.name === name) as Rec | undefined;
  if (!JSON.stringify(st('the good peer completes it')?.log ?? []).includes('complete')) bad.push('house-chat-transfer: the good peer did not complete');
  if (JSON.stringify(st('an outsider\'s want')?.log ?? []).includes('chunk')) bad.push('house-chat-transfer: an outsider was served');
  return bad;
}
