/**
 * Nest byte frame vectors (N2 follow-up 5200d; card 10 „Nest — byte
 * transport", 577h/843/1830/2916f/2916g/4220ax/4220i/4352c/851/940): written
 * by the web app's own `nest-byte-transport.ts`.
 *
 * Recorded: what a holder's reply to an offer means (it has it, it refuses,
 * it needs all or the windows it lacks — the pieces sent, the waits asked, the
 * end); a Nest's answer over the line (only from the Nest asked, its status,
 * body and headers); refusals of an asked medium; media offers (only from an
 * asked device, only the first, only of the right form; whole or in windows);
 * offers of a file (the form, the area held or the content asked back, a
 * duplicate); pieces taken (whole and in windows, out of range, twice, a wrong
 * fingerprint, a medium that failed); which media ids are answered and from
 * which store (an attachment, a missing chat medium, a missing moment); and
 * the safety chain before an original is reduced to its preview. Each with
 * the frames sent, what the asking caller got and what lies here after.
 *
 * The mesh stands in (frames are recorded, never sent), and so do the keys.
 * Since 5200d the file is an adapter over the core (card 10 part
 * `nestTransport`), so writing this file runs the core — the committed file
 * is the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_byte_frames.rs`).
 */
import { type Scenario, type Step, play, problemsOf, text, throws, withRig } from './people';
import { pattern } from './env';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = k === 'now' ? v : j(v);
  return out;
};
const j = (v: unknown) => JSON.stringify(v);
const val = (v: unknown): unknown => (v === undefined ? undefined : JSON.parse(v as string));

const REPLY: Scenario = {
  name: "a holder's reply to an offer",
  steps: [
    step('send', { size: 10, reply: { k: 'have' } }),
    step('send', { size: 10, reply: { k: 'skip' } }),
    step('send', { size: 0, reply: { k: 'need' }, ack: true }),
    step('send', { size: 50_000, reply: { k: 'need' }, ack: true }),
    step('send', { size: 50_000, reply: { k: 'need' }, ack: false }),
    step('send', { size: 50_000, reply: { k: 'need' } }),
    step('send', { size: 24_000 * 41, reply: { k: 'need', have: 'AQ==', win: 40 }, ack: true }),
    step('send', { size: 24_000 * 41, reply: { k: 'need', have: 'AQ==', win: 20 }, ack: true }),
    step('send', { size: 24_000 * 41, reply: { k: 'need', have: 'AQ==' }, ack: true }),
    step('send', { size: 24_000 * 81, reply: { k: 'need', have: 'Ag==', win: 40 }, ack: true }),
    step('send', { size: 10, reply: null }),
    step('send', { size: 30_000_000, reply: { k: 'have' } }),
  ],
};

const LINE: Scenario = {
  name: "a Nest's answer over the line",
  steps: [
    step('line', { by: 'nest', status: 200, body: 'eyJvayI6dHJ1ZX0=', headers: { 'content-type': 'application/json' } }),
    step('line', { by: 'other', status: 200, body: 'eA==' }),
    step('line', { by: 'nest', status: 204, body: 'eA==' }),
    step('line', { by: 'nest', status: 304 }),
    step('line', { by: 'nest', status: 199 }),
    step('line', { by: 'nest', status: 600 }),
    step('line', { by: 'nest', status: 404.5 }),
    step('line', { by: 'nest', status: '200' }),
    step('line', { by: 'nest', status: 500, body: '' }),
    step('line', { by: 'nest', status: 200, body: 5, headers: 'x' }),
    step('line', { by: 'nest', status: 200, headers: ['a'] }),
    step('line', { by: 'nest', unknown: true, status: 200 }),
  ],
};

// `asked`: the devices asked for the medium; `from`: whose offer is taken.
const MEDIA: Scenario = {
  name: 'an asked medium refused or offered',
  steps: [
    step('mnone', { asked: ['a', 'b'], by: ['a'] }),
    step('mnone', { asked: ['a', 'b'], by: ['a', 'b'] }),
    step('mnone', { asked: ['a'], by: ['c'] }),
    step('mnone', { asked: ['a'], by: ['a', 'a'] }),
    step('mnone', { none: true, by: ['a'] }),
    step('moffer', { asked: ['a'], by: 'a', size: 10 }),
    step('moffer', { asked: ['a'], by: 'c', size: 10 }),
    step('moffer', { asked: ['a', 'b'], from: 'b', by: 'a', size: 10 }),
    step('moffer', { asked: ['a', 'b'], from: 'a', by: 'a', size: 10 }),
    step('moffer', { asked: ['a'], by: 'a', size: 10, chunks: 2 }),
    step('moffer', { asked: ['a'], by: 'a', size: -1, chunks: 1 }),
    step('moffer', { asked: ['a'], by: 'a', size: 1.5, chunks: 1 }),
    step('moffer', { none: true, by: 'a', size: 10 }),
    step('moffer', { asked: ['a'], by: 'a', size: 8 * 1024 * 1024 }),
    step('moffer', { asked: ['a'], by: 'a', size: 8 * 1024 * 1024, hash: 'XYZ' }),
    step('moffer', { asked: ['a'], by: 'a', size: 8 * 1024 * 1024 - 1 }),
  ],
};

const OFFER: Scenario = {
  name: 'an offer of a file',
  steps: [
    step('offer', { mode: 'all', file: 1 }),
    step('offer', { mode: 'all', file: 1, have: true }),
    step('offer', { mode: 'not-this', file: 2 }),
    step('offer', { mode: 'not-this', file: 2, wanted: true }),
    step('offer', { mode: 'only-this', file: 3, wanted: true }),
    step('offer', { mode: 'all', file: 4, set: { area: 'music' } }),
    step('offer', { mode: 'all', file: 4, set: { chunks: 3 } }),
    step('offer', { mode: 'all', file: 4, set: { hash: 'ABC' } }),
    step('offer', { mode: 'all', file: 4, set: { size: 2.5, chunks: 1 } }),
    step('offer', { mode: 'all', file: 4, set: { area: 'photos' } }),
    step('offer', { mode: 'all', file: 5, windows: [0] }),
  ],
};

// `pieces`: which of the file's pieces arrive, in order (`bad` = a wrong key,
// `-1`/`n` out of range); `lie` = the offer names another fingerprint.
const PIECES: Scenario = {
  name: 'pieces taken',
  steps: [
    step('pieces', { mode: 'all', file: 11, size: 50_000, pieces: [0, 1, 2] }),
    step('pieces', { mode: 'all', file: 12, size: 50_000, pieces: [2, 2, 0, 5, -1, 1] }),
    step('pieces', { mode: 'all', file: 13, size: 50_000, pieces: [0, 1, 2], lie: true }),
    step('pieces', { mode: 'all', file: 14, size: 50_000, pieces: ['bad', 1, 2] }),
    step('pieces', { mode: 'all', file: 23, size: 50_000, pieces: ['bad', 1, 2, 0] }),
    step('pieces', { mode: 'all', file: 15, size: 50_000, pieces: [0, 1], from: 'other' }),
    step('pieces', { mode: 'not-this', file: 16, size: 50_000, wanted: true, pieces: [0, 1, 2] }),
    step('pieces', { mode: 'not-this', file: 17, size: 50_000, wanted: true, pieces: [0, 1, 2], lie: true }),
    step('pieces', { media: true, file: 18, size: 50_000, pieces: [0, 1, 2] }),
    step('pieces', { media: true, file: 19, size: 50_000, pieces: [0, 1, 2], lie: true }),
    step('pieces', { media: true, file: 20, size: 50_000, pieces: [0, 1, 2], asked: ['a', 'b'] }),
    step('pieces', { media: true, file: 21, size: 50_000, pieces: [0, 1, 2], asked: ['peer', 'b'], lie: true }),
    step('pieces', { media: true, file: 24, size: 8 * 1024 * 1024, pieces: 'all' }),
    step('pieces', { media: true, file: 25, size: 8 * 1024 * 1024, pieces: 'all', asked: ['peer', 'b'], lie: true }),
    step('pieces', { mode: 'all', file: 22, size: 50_000, pieces: [0, 1.5, 1, 2] }),
  ],
};

const HELD: Scenario = {
  name: 'which media are answered and from where',
  steps: [
    step('mreq', { id: 'att-0123456789abcdef0123', attachment: { dataUrl: 'data:image/png;base64,AAEC', mime: 'image/png' } }),
    step('mreq', { id: 'att-0123456789abcdef0124', attachment: { dataUrl: 'data:application/pdf;base64,AAEC', mime: '' } }),
    step('mreq', { id: 'att-0123456789abcdef0125', attachment: { dataUrl: 'kaputt', mime: 'x/y' } }),
    step('mreq', { id: 'att-0123456789abcdef0126' }),
    step('mreq', { id: 'cm-0123456789abcdef' }),
    step('mreq', { id: 'mom:abc_DEF-1' }),
    step('mreq', { id: 'mom:' }),
    step('mreq', { id: 'att-0123' }),
    step('mreq', { id: 'cm-0123456789ABCDEF' }),
    step('mreq', { id: 5 }),
    step('mreq', { id: 'x' }),
  ],
};

const REDUCE: Scenario = {
  name: 'an original reduced to its preview',
  steps: [
    step('reduce', { file: 31, mime: 'image/jpeg' }),
    step('reduce', { file: 32, mime: 'image/jpeg', consent: true, missing: true }),
    step('reduce', { file: 33, mime: 'application/pdf', consent: true }),
    step('reduce', { file: 34, mime: 'image/jpeg', consent: true }),
    step('reduce', { file: 35, mime: 'image/jpeg', consent: true, size: 10 }),
  ],
};

const SCENARIOS = [REPLY, LINE, MEDIA, OFFER, PIECES, HELD, REDUCE];
const CHUNK = 24_000;

async function rigOps() {
  const T = (await import('../../../src/app/lib/nest/nest-byte-transport')).getNestByteTransport();
  const t = T as unknown as { [k: string]: any };
  const store = await import('../../../src/app/lib/nest/nest-byte-store');
  const previews = await import('../../../src/app/lib/nest/nest-preview-store');
  const partial = await import('../../../src/app/lib/nest/nest-partial-store');
  const attachments = await import('../../../src/app/lib/group-attachments');
  const { sha256Hex, encryptBytes } = await import('../../../src/app/lib/nest/nest-byte-crypto');
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();

  const mat = { key: new Uint8Array(32).map((_, i) => i + 3), authToken: 'token-5200d', channelId: 'test' };
  const wrong = new Uint8Array(32).map((_, i) => 250 - i);
  const bytesOf = (n: number, size: number) => pattern(size, n);

  let frames: string[] = [];
  let waits: number[] = [];
  let onControl: (peer: string, msg: Record<string, unknown>) => Promise<void> = async () => {};
  let onChunk: (peer: string, p: { idx: number }) => Promise<void> = async () => {};
  const show = (m: Record<string, unknown>) => {
    const out: Record<string, unknown> = { ...m };
    if (typeof out.id === 'string' && /^[0-9a-f-]{36}$/.test(out.id)) out.id = 'id';
    return out;
  };

  t.ownDeviceId = 'me';
  t.stopped = false;
  t.ensureMaterial = async () => mat;
  t.mesh = { isReachable: () => true, hasDirectChannel: () => false, sendTo: () => {}, reachablePeerIds: () => ['nest'] };
  t.sendControl = async (peer: string, msg: Record<string, unknown>) => { frames.push(`${peer} ${JSON.stringify(show(msg))}`); await onControl(peer, msg); };
  t.sendChunk = async (peer: string, p: { idx: number }) => { frames.push(`${peer} chunk ${p.idx}`); await onChunk(peer, p); };

  // While a send runs, long waits fire at once; their length is recorded.
  // Elsewhere they are not laid (an asked medium's idle wait would end it).
  let fast = false;
  const realSetTimeout = globalThis.setTimeout;
  (globalThis as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms?: number, ...a: unknown[]) => {
    if ((ms ?? 0) >= 1000) { waits.push(ms!); return fast ? realSetTimeout(fn, 0, ...a) : (0 as never); }
    return realSetTimeout(fn, ms, ...a);
  }) as never;

  const setWorld = (a: Record<string, unknown>) => {
    frames = []; waits = []; onControl = async () => {}; onChunk = async () => {};
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'me' }));
    localStorage.setItem('aregoland_account_devices', JSON.stringify({ me: { deviceId: 'me' } }));
    const mode = val(a.mode) as string | undefined;
    if (mode) localStorage.setItem('aregoland_nest_placements', JSON.stringify({ me: { deviceId: 'me', placements: { documents: mode, photos: mode }, updatedAt: '2026-10-04T00:00:00Z' } }));
    if (a.consent !== undefined) localStorage.setItem('aregoland.media.reduce.consent.v1.me', '1');
    else localStorage.removeItem('aregoland.media.reduce.consent.v1.me');
    t.incoming = new Map(); t.wanted = new Map(); t.wantedMedia = new Map(); t.lineRequests = new Map(); t.pending = new Map();
  };
  const wantMedia = (mediaId: string, asked: string[], from: string | null = null) => {
    const got: unknown[] = [];
    t.wantedMedia.set(mediaId, { resolve: (g: unknown) => got.push(g), promise: Promise.resolve(null), timer: 0, asked: new Set(asked), refused: new Set(), from });
    return got;
  };
  const mediaShown = async (g: unknown) => {
    if (!g) return g;
    const m = g as { blob: Blob; mime: string; done?: unknown };
    return { mime: m.mime, size: m.blob.size, hash: await sha256Hex(new Uint8Array(await m.blob.arrayBuffer())), done: typeof m.done === 'function' };
  };
  const wantedState = (id: string) => {
    const w = t.wantedMedia.get(id);
    return w ? { from: w.from, refused: [...w.refused] } : null;
  };

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    setWorld(a);
    switch (st.op) {
      case 'send': {
        const size = val(a.size) as number;
        const reply = val(a.reply) as Record<string, unknown> | null;
        const ack = val(a.ack) as boolean | undefined;
        const chunks = Math.max(1, Math.ceil(size / CHUNK));
        let last = -1;
        onControl = async (peer, msg) => {
          if (msg.k === 'offer' && reply) await t.handleControl({ ...reply, id: msg.id }, peer);
        };
        onChunk = async (peer, p) => {
          last = p.idx;
          if (ack !== undefined && p.idx === chunks - 1) await t.handleControl({ k: 'ack', id: (p as unknown as { id: string }).id, ok: ack }, peer);
        };
        // A Blob of the size without its bytes in memory twice.
        const blob = new Blob([new Uint8Array(size)]);
        fast = true;
        let ok: boolean;
        try { ok = await t.sendToPeer('peer', 'h'.repeat(64), 'documents', { name: 'n', mime: 'application/pdf', blob }); } finally { fast = false; }
        return { ret: text({ ok, frames: frames.filter((f) => !f.includes(' chunk ')), chunks: frames.filter((f) => f.includes(' chunk ')).map((f) => Number(f.split(' ').pop())), last, waits }) };
      }
      case 'line': {
        let got: Response | null | undefined;
        if (a.unknown === undefined) t.lineRequests.set('r1', { from: 'nest', resolve: (r: Response | null) => { got = r; }, timer: 0 });
        const msg: Record<string, unknown> = { k: 'http-r', id: 'r1', status: val(a.status) };
        if (a.body !== undefined) msg.body = val(a.body);
        if (a.headers !== undefined) msg.headers = val(a.headers);
        await t.handleControl(msg, val(a.by));
        const shown = got === undefined ? 'none' : got === null ? null : { status: got.status, body: await got.text(), headers: Object.fromEntries(got.headers.entries()) };
        return { ret: text({ got: shown, open: t.lineRequests.has('r1') }) };
      }
      case 'mnone': {
        const got = a.none === undefined ? wantMedia('cm-0000000000000001', val(a.asked) as string[]) : [];
        for (const by of val(a.by) as string[]) await t.handleControl({ k: 'mnone', id: 'x', mediaId: 'cm-0000000000000001' }, by);
        return { ret: text({ got: await Promise.all(got.map(mediaShown)), wanted: wantedState('cm-0000000000000001') }) };
      }
      case 'moffer': {
        const size = val(a.size) as number;
        const chunks = (val(a.chunks) as number | undefined) ?? Math.max(1, Math.ceil(size / CHUNK));
        if (a.none === undefined) wantMedia('cm-0000000000000002', val(a.asked) as string[], (val(a.from) as string | undefined) ?? null);
        const hash = (val(a.hash) as string | undefined) ?? 'ab'.repeat(32);
        await t.handleControl({ k: 'offer', id: 'o1', hash, area: 'documents', name: 'n', mime: 'application/pdf', size, chunks, mediaId: 'cm-0000000000000002' }, val(a.by));
        const x = t.incoming.get('o1');
        return { ret: text({ frames, wanted: wantedState('cm-0000000000000002'), incoming: x ? { persist: x.persist, parts: x.parts.length, windows: x.windows ? x.windows.count : null } : null }) };
      }
      case 'offer': {
        const n = val(a.file) as number;
        const bytes = bytesOf(n, 30_000);
        const hash = await sha256Hex(bytes);
        if (a.have !== undefined) await store.putNestByteObject({ hash, area: 'documents', name: 'x', mime: 'application/pdf', sizeBytes: bytes.length, blob: new Blob([bytes]), storedAt: 'x' });
        if (a.wanted !== undefined) t.wanted.set(hash, { resolve: () => {}, timer: 0, promise: Promise.resolve(null) });
        for (const w of (val(a.windows) as number[] | undefined) ?? []) await partial.putNestWindow(hash, w, new Blob([bytes]));
        const msg = { k: 'offer', id: 'o1', hash, area: 'documents', name: 'n', mime: 'application/pdf', size: bytes.length, chunks: 2, ...((val(a.set) as object | undefined) ?? {}) };
        await t.handleControl(msg, 'peer');
        const x = t.incoming.get('o1');
        return { ret: text({ frames: frames.map((f) => f.replace(hash, '<hash>')), incoming: x ? { persist: x.persist, parts: x.parts.length, windows: x.windows ? { count: x.windows.count, stored: [...x.windows.stored] } : null } : null }) };
      }
      case 'pieces': {
        const n = val(a.file) as number;
        const size = val(a.size) as number;
        const bytes = bytesOf(n, size);
        const hash = await sha256Hex(bytes);
        const named = a.lie !== undefined ? 'cd'.repeat(32) : hash;
        const chunks = Math.ceil(size / CHUNK);
        const media = a.media !== undefined;
        const mediaId = 'cm-0000000000000003';
        let gotMedia: unknown[] = [];
        const gotWanted: unknown[] = [];
        if (media) gotMedia = wantMedia(mediaId, (val(a.asked) as string[] | undefined) ?? ['peer']);
        if (a.wanted !== undefined) t.wanted.set(named, { resolve: (b: unknown) => gotWanted.push(b), timer: 0, promise: Promise.resolve(null) });
        await t.handleControl({ k: 'offer', id: 'o1', hash: named, area: 'documents', name: 'n', mime: 'application/pdf', size, chunks, ...(media ? { mediaId } : {}) }, 'peer');
        const by = (val(a.from) as string | undefined) ?? 'peer';
        const list = val(a.pieces) === 'all' ? Array.from({ length: chunks }, (_, i) => i) : val(a.pieces) as Array<number | string>;
        for (const p of list) {
          const idx = typeof p === 'number' ? p : 0;
          const i = Math.max(0, Math.min(chunks - 1, Math.floor(idx)));
          const enc = await encryptBytes(p === 'bad' ? wrong : mat.key, bytes.subarray(i * CHUNK, Math.min(size, (i + 1) * CHUNK)));
          await t.handleChunk({ id: 'o1', idx, iv: enc.iv, ct: enc.ct }, by);
        }
        const shownWanted = await Promise.all(gotWanted.map(async (b) => (b ? await sha256Hex(b as Uint8Array) : b)));
        return {
          ret: text({
            frames: frames.map((f) => f.split(named).join('<hash>')),
            media: await Promise.all(gotMedia.map(mediaShown)),
            wantedGot: shownWanted.map((h) => (h === hash ? 'right' : h)),
            stored: await store.hasNestByteObject(hash),
            windowsLeft: [...(await partial.heldNestWindows(named))],
            open: t.incoming.has('o1'),
            wanted: media ? wantedState(mediaId) : undefined,
          }),
        };
      }
      case 'mreq': {
        const id = val(a.id);
        const att = val(a.attachment) as { dataUrl: string; mime: string } | undefined;
        if (att) await attachments.putAttachment(id as string, { ...att, groupId: 'g' } as never);
        const sent: unknown[] = [];
        const real = t.sendToPeer;
        t.sendToPeer = async (peer: string, hash: string, area: string, input: { name: string; mime: string; blob: Blob }, opts: unknown) => {
          sent.push({ peer, hash, area, name: input.name, mime: input.mime, size: input.blob.size, opts });
          return true;
        };
        try { await t.handleControl({ k: 'mreq', id: 'q1', mediaId: id }, 'peer'); } finally { t.sendToPeer = real; }
        await new Promise((r) => realSetTimeout(r, 0));
        return { ret: text({ frames, sent }) };
      }
      case 'reduce': {
        const n = val(a.file) as number;
        const mime = val(a.mime) as string;
        const bytes = bytesOf(n, (val(a.size) as number | undefined) ?? 300_000);
        const hash = await sha256Hex(bytes);
        if (a.missing === undefined) await store.putNestByteObject({ hash, area: 'photos', name: 'x', mime, sizeBytes: bytes.length, blob: new Blob([bytes], { type: mime }), storedAt: 'x' });
        const { reduceNestObjectToPreview } = await import('../../../src/app/lib/nest/nest-byte-transport');
        const freed = await reduceNestObjectToPreview(hash);
        return { ret: text({ freed, local: await store.hasNestByteObject(hash), preview: !!(await previews.getNestPreview(hash).catch(() => null)) }) };
      }
      default: throw new Error(`nest-byte-frames vectors: no op ${st.op}`);
    }
  };
  const close = () => {
    globalThis.setTimeout = realSetTimeout;
    t.stopped = true;
  };
  return { run, close };
}

export async function build() {
  return withRig('nest-byte-frames-5200d', [], async (rig) => {
    const { run, close } = await rigOps();
    let played;
    try { played = await play(rig, SCENARIOS, () => false, run); } finally { close(); }
    return {
      note: "Card 10 Nest byte frames (5200d): a holder's reply to an offer, a Nest's answer over the line, an asked medium refused or offered, offers of a file, pieces taken whole and in windows, which media are answered from which store, and the safety chain before an original is reduced to its preview — with the frames sent, what the caller got and what lies here after.",
      sources: ['src/app/lib/nest/nest-byte-transport.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'nest-byte-frames', [
    ['no file was sent whole', (s) => s.op === 'send' && typeof s.ret === 'string' && s.ret.startsWith('{"ok":true') && s.ret.includes('"last":2')],
    ['no piece set was stored', (s) => s.op === 'pieces' && typeof s.ret === 'string' && s.ret.includes('"stored":true')],
    ['no medium was answered', (s) => s.op === 'mreq' && typeof s.ret === 'string' && s.ret.includes('"mediaId"')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
