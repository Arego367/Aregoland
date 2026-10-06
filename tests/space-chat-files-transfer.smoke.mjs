// Smoke for the large-file transfer in the house chat (space-chat-files.ts,
// SpaceFileTransport) after audit 2945:
//
//   1) A peer that answers FIRST with garbage (chunks that do not open under a
//      channel key) is not pinned. The real holder answering after it is used,
//      the file completes and the right bytes land in the media store.
//   2) A peer that delivers WRONG bytes (sealed correctly, but the assembled
//      file fails the signed fingerprint) is excluded, the room is asked again,
//      the excluded peer's answer to the second ask is not heard, and the right
//      peer completes the file.
//   3) An IndexedDB write that fails while a transfer runs ends that transfer
//      with `onFailed` (no hang, no bar standing at 100 %), and the next queued
//      transfer starts by itself and completes.
//
// Every case starts in the broken situation and asserts the whole end state:
// callbacks, stored bytes, pinned/excluded peers, running transfers, queue,
// chunk store and pending module timers.
//
// The transport has its own seams: `send` (the room), `handleChunk` (frames
// from the room) and `timing`. Peers are simulated by sealing chunks with their
// sender keys, exactly as `sealChunk` does on a serving device.
//
// Runs as:  npx tsx tests/space-chat-files-transfer.smoke.mjs

// ── Browser shims before the module import ──────────────────────────────────
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { ls.set(k, String(v)); },
  removeItem: (k) => { ls.delete(k); },
  key: (i) => [...ls.keys()][i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = {
  location: { protocol: 'https:', host: 'localhost' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

// Pending timers, so a case can assert that nothing is left armed.
const liveTimers = new Set();
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => {
  const h = realSetTimeout(() => { liveTimers.delete(h); fn(...rest); }, ms);
  liveTimers.add(h);
  return h;
};
globalThis.clearTimeout = (h) => { liveTimers.delete(h); realClearTimeout(h); };

// ── IndexedDB stand-in: compound keys, ranges, cursors, failing writes ──────
// Only the store, as used by file-chunk-store.ts and chat-media.ts. A write can
// be made to fail (`failPuts`), the way a full disk fails: the transaction
// reports an error and nothing is written.
function cmpKey(a, b) {
  const rank = (k) => (typeof k === 'number' ? 0 : typeof k === 'string' ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (rank(a) === 2) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (i >= a.length) return -1;
      if (i >= b.length) return 1;
      const c = cmpKey(a[i], b[i]);
      if (c !== 0) return c;
    }
    return 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };

const databases = new Map(); // dbName → Map<storeName, { keyPath, rows: Map }>
const failPuts = new Map(); // storeName → how many puts still fail
let failedPuts = 0;

function tableOf(dbName, name) {
  return databases.get(dbName).get(name);
}

function makeTx(dbName) {
  const tx = { error: null, oncomplete: null, onerror: null, pending: 0, finished: false };
  const check = () => queueMicrotask(() => {
    if (tx.finished || tx.pending > 0) return;
    tx.finished = true;
    if (tx.error) tx.onerror?.({ target: tx });
    else tx.oncomplete?.({ target: tx });
  });
  const request = (compute) => {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null };
    tx.pending++;
    queueMicrotask(() => {
      try {
        req.result = compute();
        req.onsuccess?.({ target: req });
      } catch (err) {
        req.error = err;
        tx.error = err;
        req.onerror?.({ target: req });
      }
      tx.pending--;
      check();
    });
    return req;
  };
  const storeApi = (name) => {
    const t = tableOf(dbName, name);
    const keyOf = (v) => (Array.isArray(t.keyPath) ? t.keyPath.map((p) => v[p]) : v[t.keyPath]);
    const inRange = (k, r) => !r || (cmpKey(k, r.lower) >= 0 && cmpKey(k, r.upper) <= 0);
    const cursor = (range, withValue) => {
      const req = { result: undefined, onsuccess: null, onerror: null };
      const hits = [...t.rows.values()].sort((x, y) => cmpKey(x.key, y.key)).filter((r) => inRange(r.key, range));
      let i = 0;
      const step = () => {
        tx.pending++;
        queueMicrotask(() => {
          const row = hits[i++];
          req.result = row
            ? { key: row.key, primaryKey: row.key, value: withValue ? row.value : undefined, continue: step }
            : null;
          req.onsuccess?.({ target: req });
          tx.pending--;
          check();
        });
      };
      step();
      return req;
    };
    return {
      indexNames: { contains: () => true },
      createIndex: () => {},
      index: () => ({ openCursor: () => cursor({ lower: [], upper: [] }, true), openKeyCursor: () => cursor({ lower: [], upper: [] }, false) }),
      put: (value) => request(() => {
        const left = failPuts.get(name) ?? 0;
        if (left > 0) {
          failPuts.set(name, left - 1);
          failedPuts++;
          const e = new Error('QuotaExceededError (simulated)');
          e.name = 'QuotaExceededError';
          throw e;
        }
        const k = keyOf(value);
        t.rows.set(JSON.stringify(k), { key: k, value: structuredClone(value) });
        return k;
      }),
      get: (k) => request(() => t.rows.get(JSON.stringify(k))?.value),
      getKey: (k) => request(() => (t.rows.has(JSON.stringify(k)) ? k : undefined)),
      delete: (k) => request(() => { t.rows.delete(JSON.stringify(k)); }),
      openCursor: (range) => cursor(range, true),
      openKeyCursor: (range) => cursor(range, false),
    };
  };
  tx.objectStore = storeApi;
  check();
  return tx;
}

globalThis.indexedDB = {
  open: (dbName) => {
    const req = { result: undefined, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
    queueMicrotask(() => {
      const fresh = !databases.has(dbName);
      if (fresh) databases.set(dbName, new Map());
      const stores = databases.get(dbName);
      const db = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n, opts) => {
          stores.set(n, { keyPath: opts.keyPath, rows: new Map() });
          return makeTx(dbName).objectStore(n);
        },
        transaction: () => makeTx(dbName),
        close: () => {},
        onversionchange: null,
      };
      req.result = db;
      req.transaction = { objectStore: (n) => makeTx(dbName).objectStore(n) };
      if (fresh) req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

// ── Modules ─────────────────────────────────────────────────────────────────
const { saveReceivedSenderKey } = await import('../src/app/lib/sender-keys.ts');
const { saveSpaceChatMessage, findSpaceChatMessage } = await import('../src/app/lib/space-chats.ts');
const { encryptWithSenderKey, generateSenderKeyBase64 } = await import('../src/app/auth/crypto.ts');
const { getChatMediaBlob } = await import('../src/app/lib/chat-media.ts');
const { fileFingerprint, readChunkBase64, chunkCountForSize, incomingStoredBytes, WIRE_CHUNK_RAW } =
  await import('../src/app/lib/file-chunk-store.ts');
const {
  SpaceFileTransport, FILE_WANT_TYPE, FILE_CHUNK_TYPE, fileTransferId, rememberFileConsent, hasFileConsent,
} = await import('../src/app/lib/space-chat-files.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── The house: one channel, me and three other member devices ───────────────
const CH = 'ch-files';
const ME = 'device-me';
const GOOD = 'device-good';
const BAD = 'device-bad';
const GARBAGE = 'device-garbage';
ls.set('aregoland_spaces', JSON.stringify([{
  id: 'space-1',
  founderId: GOOD,
  channels: [{ id: CH }],
  members: [ME, GOOD, BAD, GARBAGE].map((deviceId) => ({ deviceId })),
}]));
const keys = {};
for (const peer of [GOOD, BAD, GARBAGE]) {
  keys[peer] = generateSenderKeyBase64();
  saveReceivedSenderKey({ senderDeviceId: peer, channelId: CH, keyBase64: keys[peer], receivedAt: new Date().toISOString() });
}

/** Deterministic bytes; `salt` makes a different file of the same size. */
function makeBytes(size, salt) {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) out[i] = (i * 31 + (i >> 8) * 7 + salt) & 0xff;
  return out;
}

/** A chunked file message as it stands in the history: fingerprint, no bytes. */
async function postFile(id, bytes) {
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const msg = {
    id, channelId: CH, authorId: GOOD, authorName: 'Good', text: '',
    timestamp: new Date().toISOString(), type: 'file',
    fileName: `${id}.bin`, fileMime: 'application/octet-stream',
    fileSize: blob.size, fileHash: await fileFingerprint(blob),
  };
  ok(await saveSpaceChatMessage(CH, msg), `${id}: the file message is in the history (without bytes)`);
  return { msg, blob };
}

/** A chunk frame from `peer`, sealed with its sender key (like `sealChunk`). */
async function chunkFrom(peer, msgId, blob, idx) {
  const plain = await readChunkBase64(blob, idx);
  const { iv, ct } = await encryptWithSenderKey(keys[peer], plain);
  return { type: FILE_CHUNK_TYPE, channelId: CH, msgId, targetId: ME, senderId: peer, idx, enc: { algo: 'aes-gcm-v1', iv, ct } };
}

/** A chunk frame that does not open under any channel key. */
function garbageFrom(peer, msgId, idx) {
  const rnd = (n) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString('base64');
  return { type: FILE_CHUNK_TYPE, channelId: CH, msgId, targetId: ME, senderId: peer, idx, enc: { algo: 'aes-gcm-v1', iv: rnd(12), ct: rnd(256) } };
}

/** Peers in a set of the transfer entry (empty when the field does not exist). */
const peers = (set) => (set ? [...set] : []);

async function sameBytes(blob, bytes) {
  if (!blob || blob.size !== bytes.length) return false;
  const got = new Uint8Array(await blob.arrayBuffer());
  return got.every((b, i) => b === bytes[i]);
}

/** Lets queued `void this.start(...)` and IndexedDB microtasks run out. */
async function settle(rounds = 20) {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r));
}

/** Resolves, or rejects after `ms` — a hanging transfer must not hang the smoke. */
function within(promise, ms, label) {
  let h;
  const timeout = new Promise((_, rej) => { h = realSetTimeout(() => rej(new Error(`hang: ${label}`)), ms); });
  return Promise.race([promise, timeout]).finally(() => realClearTimeout(h));
}

function makeTransport() {
  const log = { wants: [], progress: [], completed: [], failed: [], tooBig: [] };
  const transport = new SpaceFileTransport({
    channelId: CH,
    myDeviceId: ME,
    send: (frame) => { if (frame?.type === FILE_WANT_TYPE) log.wants.push(frame); return true; },
    seal: { channelId: CH },
    onProgress: (msgId, got, total) => log.progress.push({ msgId, got, total }),
    onComplete: (msgId) => log.completed.push(msgId),
    onFailed: (msgId) => log.failed.push(msgId),
    onTooBig: (msgId) => log.tooBig.push(msgId),
    // Long enough that no retry fires inside a case: what happens is driven by
    // the frames, not by the clock.
    timing: { idleRetryMs: 60_000, maxRetries: 3 },
  });
  return { transport, log };
}

// Three chunks, the last one short: crosses chunk borders, stays a small file.
const SIZE = WIRE_CHUNK_RAW * 2 + 777;
const TOTAL = chunkCountForSize(SIZE);
ok(TOTAL === 3, `test file spans ${TOTAL} chunks`);

// ── 1) Garbage first: not pinned, the real holder completes ─────────────────
{
  const bytes = makeBytes(SIZE, 1);
  const { msg, blob } = await postFile('f-garbage', bytes);
  rememberFileConsent(CH, msg.id);
  const { transport, log } = makeTransport();
  await transport.request(msg);
  ok(log.wants.length === 1 && log.wants[0].msgId === msg.id && log.wants[0].fromIdx === 0
     && log.wants[0].fileHash === msg.fileHash && log.wants[0].requesterId === ME,
     '1: the room is asked once, from chunk 0, with the signed fingerprint');
  const entry = transport.incoming.get(msg.id);

  // The garbage peer answers first, for every chunk.
  for (let i = 0; i < TOTAL; i++) await transport.handleChunk(garbageFrom(GARBAGE, msg.id, i));
  ok(entry.servingPeer === null, '1: a peer whose chunks do not open is NOT pinned');
  ok(entry.received === 0 && peers(entry.contributors).length === 0, '1: nothing of the garbage is stored');

  // The real holder answers; the garbage peer keeps sending in between.
  for (let i = 0; i < TOTAL; i++) {
    await transport.handleChunk(garbageFrom(GARBAGE, msg.id, i));
    if (i === 1) {
      ok(entry.servingPeer === GOOD, '1: the first peer whose chunk DECRYPTS is pinned');
      ok(peers(entry.contributors).join() === GOOD, '1: only the real holder contributed bytes');
    }
    await within(transport.handleChunk(await chunkFrom(GOOD, msg.id, blob, i)), 5000, 'case 1 chunk');
  }
  await settle();

  const stored = findSpaceChatMessage(CH, msg.id);
  ok(log.completed.join() === msg.id && log.failed.length === 0 && log.tooBig.length === 0,
     '1: end state — completed once, never failed');
  ok(!!stored?.mediaId && await sameBytes(await getChatMediaBlob(stored.mediaId), bytes),
     '1: end state — the message points at media holding exactly the signed bytes');
  ok(entry.done && !transport.isRunning(msg.id) && transport.incoming.size === 0 && transport.queue.length === 0,
     '1: end state — nothing running, queue empty');
  ok(log.wants.length === 1, '1: end state — the room was asked only once');
  ok(log.progress.at(-1)?.got === TOTAL, '1: end state — progress reached the last chunk');
  ok(await incomingStoredBytes(fileTransferId(CH, msg.id), SIZE) === 0, '1: end state — the chunk store is cleaned up');
  ok(!hasFileConsent(CH, msg.id), '1: end state — the download consent is cleared');
  ok(liveTimers.size === 0, '1: end state — no timer left armed');
  transport.dispose();
}

// ── 2) Wrong bytes: excluded, room asked again, right peer completes ────────
{
  const bytes = makeBytes(SIZE, 2);
  const wrong = makeBytes(SIZE, 99); // same size, other content
  const { msg, blob } = await postFile('f-wrong', bytes);
  const wrongBlob = new Blob([wrong]);
  const { transport, log } = makeTransport();
  await transport.request(msg);
  const first = transport.incoming.get(msg.id);

  // The bad peer is first and its chunks open fine — only the whole file tells.
  for (let i = 0; i < TOTAL; i++) {
    await transport.handleChunk(await chunkFrom(BAD, msg.id, wrongBlob, i));
    if (i === 0) {
      ok(first.servingPeer === BAD, '2: the bad peer is pinned at first (its chunks decrypt)');
      // The real holder's answer is ignored while another peer is pinned.
      await transport.handleChunk(await chunkFrom(GOOD, msg.id, blob, 0));
      ok(peers(first.contributors).join() === BAD, '2: while pinned, nobody else is heard');
    }
  }
  await settle();

  const second = transport.incoming.get(msg.id);
  ok(first.done && !!second && second !== first, '2: the fingerprint failure starts a new attempt');
  ok(peers(second?.excluded).join() === BAD, '2: the bad peer is excluded for this file');
  ok(second && second.fingerprintFailures === 1 && second.servingPeer === null && second.received === 0,
     '2: the new attempt starts from 0 with nobody pinned');
  ok(log.wants.length === 2 && log.wants[1].fromIdx === 0 && log.wants[1].fileHash === msg.fileHash,
     '2: the room is asked again, from chunk 0');
  ok(log.failed.length === 0 && log.completed.length === 0, '2: a fingerprint failure is not the end of the transfer');
  ok(!findSpaceChatMessage(CH, msg.id)?.mediaId, '2: the wrong bytes never reached the history');

  // The bad peer answers the second ask too — first again — and is not heard.
  for (let i = 0; i < TOTAL; i++) await transport.handleChunk(await chunkFrom(BAD, msg.id, wrongBlob, i));
  ok(second?.servingPeer === null && second?.received === 0 && peers(second?.contributors).length === 0,
     '2: the excluded peer is not heard on the second ask (not pinned, nothing stored)');

  for (let i = 0; i < TOTAL; i++) {
    await within(transport.handleChunk(await chunkFrom(GOOD, msg.id, blob, i)), 5000, 'case 2 chunk');
    if (i === 0) ok(second?.servingPeer === GOOD, '2: the right peer is pinned on the second attempt');
  }
  await settle();

  const stored = findSpaceChatMessage(CH, msg.id);
  ok(log.completed.join() === msg.id && log.failed.length === 0, '2: end state — completed once, never failed');
  ok(!!stored?.mediaId && await sameBytes(await getChatMediaBlob(stored.mediaId), bytes),
     '2: end state — the stored bytes are the signed ones, not the bad peer\'s');
  ok(log.wants.length === 2, '2: end state — exactly one extra ask, no loop');
  ok(transport.incoming.size === 0 && transport.queue.length === 0, '2: end state — nothing running, queue empty');
  ok(await incomingStoredBytes(fileTransferId(CH, msg.id), SIZE) === 0, '2: end state — the chunk store is cleaned up');
  ok(liveTimers.size === 0, '2: end state — no timer left armed');
  transport.dispose();
}

// ── 3) A failing IndexedDB write ends the transfer; the queue moves on ──────
{
  const bytesA = makeBytes(SIZE, 3);
  const bytesB = makeBytes(SIZE, 4);
  const a = await postFile('f-diskfull', bytesA);
  const b = await postFile('f-next', bytesB);
  const { transport, log } = makeTransport();
  await transport.request(a.msg);
  await transport.request(b.msg);
  ok(transport.isRunning(a.msg.id) && !transport.isRunning(b.msg.id) && transport.queue.length === 1,
     '3: one transfer runs, the second waits in the queue');
  ok(log.wants.length === 1 && log.wants[0].msgId === a.msg.id, '3: only the running file is asked for');

  // The disk is full: the next write of a part fails.
  failPuts.set('parts', 1);
  let threw = false;
  try {
    for (let i = 0; i < TOTAL; i++) {
      await within(transport.handleChunk(await chunkFrom(GOOD, a.msg.id, a.blob, i)), 5000, 'case 3 chunk A');
    }
  } catch (err) {
    threw = true;
    console.error(err);
  }
  await settle();
  ok(failedPuts === 1, '3: the part write really failed');
  ok(!threw, '3: handleChunk neither rejects nor hangs on the failed write');
  ok(log.failed.join() === a.msg.id && !log.completed.includes(a.msg.id),
     '3: end state — the transfer ends with onFailed');
  ok(!transport.isRunning(a.msg.id) && !findSpaceChatMessage(CH, a.msg.id)?.mediaId,
     '3: end state — not running, no media attached to the message');

  // The queue moved on by itself.
  ok(transport.isRunning(b.msg.id) && transport.queue.length === 0, '3: the queued transfer started by itself');
  ok(log.wants.length === 2 && log.wants[1].msgId === b.msg.id && log.wants[1].fromIdx === 0,
     '3: … and asked the room for its file');
  for (let i = 0; i < TOTAL; i++) {
    await within(transport.handleChunk(await chunkFrom(GOOD, b.msg.id, b.blob, i)), 5000, 'case 3 chunk B');
  }
  await settle();

  const storedB = findSpaceChatMessage(CH, b.msg.id);
  ok(log.completed.join() === b.msg.id && log.failed.join() === a.msg.id,
     '3: end state — the queued file completed, the failed one stays failed (once)');
  ok(!!storedB?.mediaId && await sameBytes(await getChatMediaBlob(storedB.mediaId), bytesB),
     '3: end state — the queued file\'s bytes are stored');
  ok(transport.incoming.size === 0 && transport.queue.length === 0, '3: end state — nothing running, queue empty');
  ok(liveTimers.size === 0, '3: end state — no timer left armed');

  // The failed file can be fetched again later (resume after the disk freed up).
  await transport.request(a.msg);
  ok(transport.isRunning(a.msg.id) && log.wants.at(-1)?.msgId === a.msg.id, '3: the failed file can be requested again');
  for (let i = 0; i < TOTAL; i++) {
    await within(transport.handleChunk(await chunkFrom(GOOD, a.msg.id, a.blob, i)), 5000, 'case 3 chunk A again');
  }
  await settle();
  const storedA = findSpaceChatMessage(CH, a.msg.id);
  ok(log.completed.includes(a.msg.id) && !!storedA?.mediaId && await sameBytes(await getChatMediaBlob(storedA.mediaId), bytesA),
     '3: … and completes once the write works again');
  ok(transport.incoming.size === 0 && transport.queue.length === 0 && liveTimers.size === 0,
     '3: end state — nothing running, queue empty, no timer');
  transport.dispose();
}

if (failed) { console.error(`\n${failed} check(s) failed.`); process.exit(1); }
console.log('\nAll checks passed.');
