/**
 * The live line's file transfer rules (4931v; `src/app/lib/p2p-manager.ts`,
 * the `file` branch of `handleFrame`, `takeFileRefusal`, `beginStreamingFile`,
 * `takeStreamingChunk`, `completeStreamingFile`, `isSaneChunkCount`;
 * 802/879/1188/1758/2912w/2943 G MED 8/I MED 4/3522): the receiver's answer
 * `file_resume` (a refusal with its three reasons, a resume point for a
 * waiting sender, everything else ignored), the refused-file memory and its
 * cap of 500, a head with a size going to the streaming path (its id, size
 * and count checked, refused for good with a reply, the resume point
 * answered), its chunks (text data, a whole index, progress, completion),
 * the buffered heads of older senders (the chunk count 1…10,000) for files
 * and group files, their chunks (a slot still empty, text data of at most
 * one wire chunk — 5402, progress, completion)
 * and the message a whole file becomes (text, kind, data, receipt) — an
 * audio by its mime or a `voice.` name, an image by its mime, a missing
 * name, a name that is no text, a mime that is no text (the branch throws
 * and the buffer stays).
 *
 * Every scenario is a list of frames handed to the real manager's
 * `handleFrame` as opened `file` frames (the gate's lookups played as a
 * contact), with the chunk store in memory; after each frame the buffers,
 * the streaming entries, the refused files and what was sent, announced,
 * filed and acknowledged are recorded. Replayed by the core in
 * `core/tests/vectors_file_rx.rs`; written from HEAD's web file and through
 * the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const ROOM = [ME, P].sort().join(':');


/** Key order as IndexedDB's: number < string < array (element-wise). */
function cmpKey(a: unknown, b: unknown): number {
  const rank = (k: unknown) => (typeof k === 'number' ? 0 : typeof k === 'string' ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (i >= a.length) return -1;
      if (i >= b.length) return 1;
      const c = cmpKey(a[i], b[i]);
      if (c !== 0) return c;
    }
    return 0;
  }
  return (a as number) < (b as number) ? -1 : (a as number) > (b as number) ? 1 : 0;
}

/**
 * The chunk store's database (`aregoland-file-chunks`) in memory with the key
 * ranges and cursors it reads its parts by — the shared stand-in has none
 * (as in `tests/received-file-parts.smoke.mjs`). Every other database stays
 * the shared stand-in's.
 */
function chunkStoreDb(shared: { open: (n: string, v?: number) => unknown }) {
  const stores = new Map<string, { keyPath: string | string[]; rows: Map<string, { key: unknown; value: Record<string, unknown> }> }>();
  const keyOf = (kp: string | string[], v: Record<string, unknown>) => (Array.isArray(kp) ? kp.map((p) => v[p]) : v[kp]);
  const store = (name: string, keyPath?: string | string[]) => {
    if (!stores.has(name)) stores.set(name, { keyPath: keyPath!, rows: new Map() });
    const st = stores.get(name)!;
    const inRange = (k: unknown, r?: { lower: unknown; upper: unknown }) => !r || (cmpKey(k, r.lower) >= 0 && cmpKey(k, r.upper) <= 0);
    const cursor = (range: { lower: unknown; upper: unknown } | undefined, withValue: boolean) => {
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        const hits = [...st.rows.values()].sort((x, y) => cmpKey(x.key, y.key)).filter((r) => inRange(r.key, range));
        let i = 0;
        const step = () => {
          if (i >= hits.length) { req.result = null; (req.onsuccess as () => void)?.(); return; }
          const row = hits[i++];
          req.result = { key: row.key, primaryKey: row.key, value: withValue ? row.value : undefined, continue: () => queueMicrotask(step) };
          (req.onsuccess as () => void)?.();
        };
        step();
      });
      return req;
    };
    return {
      put: (value: Record<string, unknown>) => { const k = keyOf(st.keyPath, value); st.rows.set(JSON.stringify(k), { key: k, value }); return {}; },
      get: (k: unknown) => { const req: Record<string, unknown> = {}; queueMicrotask(() => { req.result = st.rows.get(JSON.stringify(k))?.value; (req.onsuccess as () => void)?.(); }); return req; },
      delete: (k: unknown) => { st.rows.delete(JSON.stringify(k)); return {}; },
      openCursor: (r?: { lower: unknown; upper: unknown }) => cursor(r, true),
      openKeyCursor: (r?: { lower: unknown; upper: unknown }) => cursor(r, false),
    };
  };
  const g = globalThis as Record<string, unknown>;
  if (!g.IDBKeyRange) g.IDBKeyRange = { bound: (lower: unknown, upper: unknown) => ({ lower, upper }) };
  return {
    open: (name: string, version?: number) => {
      if (name !== 'aregoland-file-chunks') return shared.open(name, version);
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: (n: string) => stores.has(n) },
          createObjectStore: (n: string, o: { keyPath: string | string[] }) => store(n, o.keyPath),
          transaction: () => {
            const tx: Record<string, unknown> = { objectStore: (n: string) => store(n) };
            queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => (tx.oncomplete as () => void)?.())));
            return tx;
          },
          onversionchange: null,
        };
        req.result = db;
        (req.onupgradeneeded as () => void)?.();
        (req.onsuccess as () => void)?.();
      });
      return req;
    },
  };
}

type Op = { frame: unknown; room?: string } | { wait: string } | { timer: string } | { refused: string };

export async function build() {
  const env = installEnv('file-rx-4931v');
  const g = globalThis as Record<string, unknown>;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  g.indexedDB = chunkStoreDb(g.indexedDB as { open: (n: string, v?: number) => unknown });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    // The gate's lookups, played as a contact.
    for (const path of ['../../../src/app/lib/core/wasm/aregoland_core.js', '../../../src/app/lib/core/wasm/aregoland_cards.js']) {
      const mod = await import(path);
      const proto = (mod as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
      const real = proto.query;
      proto.query = function (card: unknown, q: string) {
        const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
        if (o.blocked?.q === 'has') return 'false';
        if (o.menschen?.q === 'gate' && o.menschen.kind === 'dropUnknown') return 'false';
        return real.call(this, card, q);
      };
    }
    const M = await import('../../../src/app/lib/p2p-manager');
    const steps: Array<Record<string, unknown>> = [];

    const run = async (name: string, ops: Op[]) => {
      const m = new (M.P2PManager as unknown as new () => Record<string, unknown>)();
      let log: unknown[] = [];
      const fileOf = (msg: Record<string, unknown>) => ({
        ...msg, timestamp: typeof msg.timestamp, fileData: typeof msg.fileData === 'string' ? msg.fileData : undefined,
        fileBlob: msg.fileBlob instanceof Blob ? (msg.fileBlob as Blob).size : undefined,
      });
      m.messageCb = (r: string, msg: Record<string, unknown>) => { log.push(['file', r, fileOf(msg)]); return Promise.resolve('stored'); };
      m.groupMessageCb = (r: string, msg: Record<string, unknown>) => { log.push(['groupFile', r, fileOf(msg)]); return Promise.resolve('stored'); };
      m.announceFileStart = (r: string, _p: unknown, total: number) => log.push(['start', r, total]);
      m.announceFileProgress = (r: string, id: string, n: number) => log.push(['progress', r, id, n]);
      m.announceFileEndAfter = (r: string, id: string) => log.push(['end', r, id]);
      m.ackWhenFiled = (r: string, ids: string[], _f: unknown, how: string) => log.push(['ack', r, ids, how]);
      m.peerForRoom = () => P;
      m.isEncryptionReady = () => true;
      m.encryptForConn = async (_c: unknown, t: string) => t;
      const conn = (room: string) => ({ roomId: room, destroyed: false, channel: { readyState: 'open', send: (x: string) => log.push(['wire', x]) }, sessionKey: {} });
      const conns = new Map<string, unknown>();
      const after: unknown[] = [];
      for (const o of ops) {
        let ret: unknown = null;
        if ('frame' in o) {
          const room = o.room ?? ROOM;
          if (!conns.has(room)) conns.set(room, conn(room));
          const text = typeof o.frame === 'string' ? o.frame : JSON.stringify(o.frame);
          try {
            await (m.handleFrame as (c: unknown, d: unknown, x: unknown) => Promise<void>).call(m, conns.get(room), null, { text, innerMsg: { t: 'file' } });
          } catch (e) { ret = `threw ${(e as Error).name}`; }
          // the streaming store settles on its own promises
          for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
        } else if ('wait' in o) {
          (m.fileResumeWaiters as Map<string, (n: number) => void>).set(`${ROOM}|${o.wait}`, (n) => log.push(['resumed', o.wait, n]));
        } else if ('timer' in o) {
          (m.pendingDeliveryAcks as Map<string, unknown>).set(`${ROOM}|${o.timer}`, setTimeout(() => {}, 60_000));
        } else {
          ret = (m.isFileRefused as (r: string, id: string) => unknown).call(m, ROOM, o.refused);
        }
        const bufs = (map: Map<string, Record<string, unknown>> | null) => (map ? [...map.entries()].map(([k, b]) => [k, { ...b, chunks: (b.chunks as unknown[]).flatMap((x, i) => (x === null ? [] : [[i, x]])), length: (b.chunks as unknown[]).length }]) : null);
        const refused = m.refusedFiles as Map<string, string>;
        const timers = m.pendingDeliveryAcks as Map<string, unknown>;
        after.push(structuredClone({
          ret, log,
          files: bufs(m.fileBuffers as Map<string, Record<string, unknown>> | null),
          groupFiles: bufs(m.groupFileBuffers as Map<string, Record<string, unknown>> | null),
          streaming: [...(m.streamingFiles as Map<string, unknown>).entries()],
          refused: refused.size <= 4 ? [...refused.entries()] : { size: refused.size, first: [...refused.keys()][0], last: [...refused.keys()][refused.size - 1] },
          timers: [...timers.keys()],
        }));
        log = [];
      }
      for (const t of (m.pendingDeliveryAcks as Map<string, ReturnType<typeof setTimeout>>).values()) clearTimeout(t);
      steps.push({ name, ops: J(ops), after: J(after) });
    };

    // ── the receiver's answer ──────────────────────────────────────────────
    for (const reason of ['invalid', 'too_large', 'no_storage']) {
      await run(`resume: refused ${reason}`, [{ wait: 'f1' }, { timer: 'f1' }, { frame: { _t: 'file_resume', chunkId: 'f1', fromIdx: -1, refused: reason } }, { refused: 'f1' }, { refused: 'f2' }]);
    }
    const answers: Array<[string, Record<string, unknown>]> = [
      ['another reason', { chunkId: 'f1', fromIdx: 2, refused: 'nope' }],
      ['an empty id refused', { chunkId: '', fromIdx: -1, refused: 'invalid' }],
      ['an id that is no text', { chunkId: 7, fromIdx: -1, refused: 'invalid' }],
      ['a point', { chunkId: 'f1', fromIdx: 3 }],
      ['point zero', { chunkId: 'f1', fromIdx: 0 }],
      ['a negative point', { chunkId: 'f1', fromIdx: -1 }],
      ['a fraction', { chunkId: 'f1', fromIdx: 1.5 }],
      ['a text point', { chunkId: 'f1', fromIdx: '3' }],
      ['another file', { chunkId: 'f9', fromIdx: 3 }],
    ];
    for (const [name, f] of answers) await run(`resume: ${name}`, [{ wait: 'f1' }, { frame: { _t: 'file_resume', ...f } }]);
    await run('resume: no one waits', [{ frame: { _t: 'file_resume', chunkId: 'f1', fromIdx: 3 } }]);
    {
      const many: Op[] = Array.from({ length: 500 }, (_, i) => ({ frame: { _t: 'file_resume', chunkId: `r${i}`, refused: 'invalid' } }));
      await run('refusals: the 501st pushes the oldest out', [...many, { frame: { _t: 'file_resume', chunkId: 'r500', refused: 'too_large' } }, { refused: 'r0' }, { refused: 'r1' }]);
      await run('refusals: a known one at the cap pushes none out', [...many, { frame: { _t: 'file_resume', chunkId: 'r7', refused: 'no_storage' } }, { refused: 'r0' }, { refused: 'r7' }]);
    }

    // ── streaming heads ────────────────────────────────────────────────────
    const S = (id: string, over: Record<string, unknown> = {}) => ({ _t: 'file_start', chunkId: id, fileName: 'a.txt', fileMime: 'text/plain', size: 3, totalChunks: 1, ...over });
    const heads: Array<[string, Record<string, unknown>]> = [
      ['a file', S('s1')],
      ['a group file', S('s2', { _t: 'group_file_start', groupId: 'g1', senderDeviceId: P, senderName: 'Pia', at: '2026-11-01T10:00:00.000Z' })],
      ['no count', S('s3', { totalChunks: undefined })],
      ['a count that does not fit', S('s4', { totalChunks: 2 })],
      ['a null count', S('s5', { totalChunks: null })],
      ['an id that is no text', S('s6', { chunkId: 6 })],
      ['size zero', S('s7', { size: 0, totalChunks: 0 })],
      ['a fraction size', S('s8', { size: 2.5 })],
      ['too large', S('s9', { size: 5 * 1024 * 1024 * 1024, totalChunks: undefined })],
    ];
    for (const [name, f] of heads) await run(`stream head: ${name}`, [{ frame: f }]);
    await run('stream head: an endless size', [{ frame: '{"_t":"file_start","chunkId":"s10","size":1e400}' }]);
    await run('stream: in order', [{ frame: S('t1', { size: 3 }) }, { frame: { _t: 'file_chunk', chunkId: 't1', idx: 0, data: 'QUJD' } }]);
    await run('stream: an audio', [{ frame: S('t2', { fileName: 'x.ogg', fileMime: 'audio/ogg' }) }, { frame: { _t: 'file_chunk', chunkId: 't2', idx: 0, data: 'QUJD' } }]);
    await run('stream: a voice name', [{ frame: S('t3', { fileName: 'voice.webm', fileMime: '' }) }, { frame: { _t: 'file_chunk', chunkId: 't3', idx: 0, data: 'QUJD' } }]);
    await run('stream: an image without a name', [{ frame: S('t4', { fileName: '', fileMime: 'image/png' }) }, { frame: { _t: 'file_chunk', chunkId: 't4', idx: 0, data: 'QUJD' } }]);
    await run('stream: a group file', [{ frame: S('t5', { _t: 'group_file_start', groupId: 'g1', senderDeviceId: P, senderName: 'Pia' }) }, { frame: { _t: 'group_file_chunk', chunkId: 't5', idx: 0, data: 'QUJD' } }]);
    const D = (id: string, t = 'file_chunk') => ({ frame: { _t: t, chunkId: id, idx: 0, data: 'QUJD' } });
    await run('stream: a file head with a group id', [{ frame: S('t9', { groupId: 'g1' }) }, D('t9')]);
    await run('stream: a group head without a group id', [{ frame: S('t10', { _t: 'group_file_start' }) }, D('t10', 'group_file_chunk')]);
    await run('stream: a group head without its sender', [{ frame: S('t11', { _t: 'group_file_start', groupId: 'g1' }) }, D('t11', 'group_file_chunk')]);
    await run('stream: a room of no pair', [{ frame: S('t12'), room: 'group-abc' }, { frame: { _t: 'file_chunk', chunkId: 't12', idx: 0, data: 'QUJD' }, room: 'group-abc' }]);
    await run('stream: a group file in a room of no pair', [{ frame: S('t13', { groupId: 'g1' }), room: 'group-abc' }, { frame: { _t: 'file_chunk', chunkId: 't13', idx: 0, data: 'QUJD' }, room: 'group-abc' }]);
    await run('stream: a mime that is no text', [{ frame: S('t14', { fileMime: 5 }) }, D('t14')]);
    await run('stream: a name that is no text', [{ frame: S('t15', { fileName: 7 }) }, D('t15')]);
    await run('stream: a send time', [{ frame: S('t16', { at: '2026-11-01T10:00:00.000Z' }) }, D('t16')]);
    await run('stream: data that is no text', [{ frame: S('t6') }, { frame: { _t: 'file_chunk', chunkId: 't6', idx: 0, data: 5 } }]);
    await run('stream: a fraction index', [{ frame: S('t7') }, { frame: { _t: 'file_chunk', chunkId: 't7', idx: 0.5, data: 'QUJD' } }]);
    await run('stream: an index outside', [{ frame: S('t8') }, { frame: { _t: 'file_chunk', chunkId: 't8', idx: 9, data: 'QUJD' } }]);

    // ── buffered heads of older senders ───────────────────────────────────
    const B = (id: string, over: Record<string, unknown> = {}) => ({ _t: 'file_start', chunkId: id, fileName: 'a.txt', fileMime: 'text/plain', totalChunks: 2, ...over });
    const G = (id: string, over: Record<string, unknown> = {}) => B(id, { _t: 'group_file_start', groupId: 'g1', senderDeviceId: P, senderName: 'Pia', at: '2026-11-01T10:00:00.000Z', ...over });
    for (const [name, total] of [['zero', 0], ['one', 1], ['10,000', 10_000], ['10,001', 10_001], ['a fraction', 2.5], ['a text', '2'], ['none', undefined], ['negative', -1]] as Array<[string, unknown]>) {
      await run(`buffered head: ${name}`, [{ frame: B('b1', { totalChunks: total }) }]);
      await run(`buffered group head: ${name}`, [{ frame: G('b1', { totalChunks: total }) }]);
    }
    await run('buffered head: a negative size', [{ frame: B('b1', { size: -1 }) }]);
    await run('buffered head: a size that is text', [{ frame: B('b1', { size: '3' }) }]);
    const C = (id: string, idx: unknown, data: unknown = 'QQ', t = 'file_chunk') => ({ frame: { _t: t, chunkId: id, idx, data } });
    const runs: Array<[string, Op[]]> = [
      ['in order', [{ frame: B('c1') }, C('c1', 0), C('c1', 1, 'Qg')]],
      ['out of order', [{ frame: B('c1') }, C('c1', 1), C('c1', 0)]],
      ['twice', [{ frame: B('c1') }, C('c1', 0), C('c1', 0, 'XX'), C('c1', 1)]],
      ['an index outside', [{ frame: B('c1') }, C('c1', 2), C('c1', -1), C('c1', 0)]],
      ['an index as text', [{ frame: B('c1') }, C('c1', '0'), C('c1', 1)]],
      ['a fraction index', [{ frame: B('c1') }, C('c1', 0.5)]],
      ['no buffer', [C('c1', 0)]],
      ['an audio', [{ frame: B('c1', { fileMime: 'audio/ogg', totalChunks: 1 }) }, C('c1', 0)]],
      ['a voice name', [{ frame: B('c1', { fileName: 'Voice.m4a', fileMime: '', totalChunks: 1 }) }, C('c1', 0)]],
      ['an image', [{ frame: B('c1', { fileMime: 'image/jpeg', totalChunks: 1 }) }, C('c1', 0)]],
      ['no name', [{ frame: B('c1', { fileName: undefined, totalChunks: 1 }) }, C('c1', 0)]],
      ['an empty name', [{ frame: B('c1', { fileName: '', totalChunks: 1 }) }, C('c1', 0)]],
      ['a name that is no text', [{ frame: B('c1', { fileName: 7, totalChunks: 1 }) }, C('c1', 0)]],
      ['a mime that is no text', [{ frame: B('c1', { fileMime: 5, totalChunks: 1 }) }, C('c1', 0)]],
      ['no mime', [{ frame: B('c1', { fileMime: undefined, totalChunks: 1 }) }, C('c1', 0)]],
      ['a send time', [{ frame: B('c1', { at: '2026-11-01T10:00:00.000Z', totalChunks: 1 }) }, C('c1', 0)]],
      ['a group file', [{ frame: G('c1', { groupMeta: { name: 'G' }, members: [{ deviceId: P }] }) }, C('c1', 0, 'QQ', 'group_file_chunk'), C('c1', 1, 'Qg', 'group_file_chunk')]],
      ['a group chunk for a file', [{ frame: B('c1', { totalChunks: 1 }) }, C('c1', 0, 'QQ', 'group_file_chunk')]],
      ['a file chunk for a group file', [{ frame: G('c1', { totalChunks: 1 }) }, C('c1', 0)]],
      ['the same head again', [{ frame: B('c1') }, C('c1', 0), { frame: B('c1') }]],
      ['a room of no pair', [{ frame: B('c1', { totalChunks: 1 }), room: 'group-abc' }, { frame: { _t: 'file_chunk', chunkId: 'c1', idx: 0, data: 'QQ' }, room: 'group-abc' }]],
      ['another type', [{ frame: B('c1', { _t: 'filestart' }) }, { frame: { _t: 'moment_chunk', chunkId: 'c1', idx: 0 } }]],
      ['not JSON', [{ frame: '{kaputt' }, { frame: 'null' }, { frame: '[1]' }]],
      // 5402: only text data of at most one wire chunk (16,000 UTF-16 units) is buffered.
      ['data that is no text', [{ frame: B('c1') }, C('c1', 0, 5), C('c1', 0, null), C('c1', 0, ['QQ']), C('c1', 0, { a: 'QQ' }), C('c1', 0, true), C('c1', 0), C('c1', 1)]],
      ['no data', [{ frame: B('c1', { totalChunks: 1 }) }, { frame: { _t: 'file_chunk', chunkId: 'c1', idx: 0 } }, C('c1', 0)]],
      ['data of one wire chunk', [{ frame: B('c1', { totalChunks: 1 }) }, C('c1', 0, 'Q'.repeat(16_000))]],
      ['data longer than one wire chunk', [{ frame: B('c1', { totalChunks: 1 }) }, C('c1', 0, 'Q'.repeat(16_001)), C('c1', 0, '\u{1F600}'.repeat(8_001)), C('c1', 0, 'QQ')]],
      ['group data that is no text', [{ frame: G('c1', { totalChunks: 1 }) }, C('c1', 0, 7, 'group_file_chunk'), C('c1', 0, 'QQ', 'group_file_chunk')]],
    ];
    for (const [name, ops] of runs) await run(`buffered: ${name}`, ops);
    return { note: 'the live line\'s file transfer rules (4931v): each step a list of file frames through the real manager\'s handleFrame, after each the buffers, the streaming entries, the refused files and what was sent, announced, filed and acknowledged.', room: ROOM, steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; after: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`file-rx: no step where ${what}`); };
  any('a buffered file was filed', steps.some((s) => s.name.startsWith('buffered:') && s.after.includes('"file"')));
  any('a streamed file was filed', steps.some((s) => s.name.startsWith('stream:') && s.after.includes('"file"')));
  const wires = steps.flatMap((s) => (JSON.parse(s.after) as Array<{ log: unknown[][] }>).flatMap((w) => w.log.filter((e) => e[0] === 'wire').map((e) => JSON.parse(e[1] as string) as Record<string, unknown>)));
  any('a refusal was answered', wires.some((w) => w.refused === 'too_large' && w.fromIdx === -1));
  if (steps.length < 60) problems.push(`file-rx: only ${steps.length} steps`);
  return problems;
}
