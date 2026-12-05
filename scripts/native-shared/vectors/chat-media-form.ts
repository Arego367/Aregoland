/**
 * The storage form of chat media (4933i, part 1 of `src/app/lib/chat-media.ts`,
 * 1830/2912w/2943/4352): the kind of a medium; the split at the storage
 * border (`externalizeMedia`, `internalizeMedia`: kept, small raw bytes turned
 * into a DataURL, an own-device mirror without an id handed to the first
 * store, filed raw from 8 MiB on or as a DataURL, under a new id or its own,
 * a refused store noted and the bytes left at the message); the way back
 * (`inlineMediaForWire`, `resolveMediaDataUrl`, `resolveMediaUrl`: never a
 * blob or a reduced medium on the wire); bytes at a message (`hasMedia`);
 * filling a second delivery (`fillMissingChatMedia`); bytes fetched from an
 * own device (`storeRetrievedChatMedia`, `…Blob`); the raw bytes of a medium
 * (`getChatMediaBlob`); a put and who hears that the medium is held
 * (`putChatMedia`); a read, the old plaintext record sealed anew and the
 * opened large one kept (`getChatMedia`); and the compare-and-swap of that
 * sealing (`resealLegacy`).
 *
 * The functions are cut from the file and run as they are; the store, the
 * sealing, object addresses, base64, the clock, the ids, the probe and the
 * events stand in with each step's data (`world`), and what was sealed,
 * stored, fired and noted is recorded (`calls`). Numbers come out as
 * `String(n)` (`{"num": …}`), so `NaN` survives the JSON. Replayed by the
 * core in `core/tests/vectors_chat_media_form.rs`.
 */
import ts from 'typescript';
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';
import { diagErrorText } from '../../../src/app/lib/diag-error';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/chat-media.ts';
const MIB = 1024 * 1024;
const MIN = 8 * MIB;
const NOW_ISO = '2026-10-21T12:00:00.000Z';

/** Numbers as `{num: String(n)}`, keys sorted, deep; a stand-in blob as `{blob: …}`. */
const out = (v: unknown): unknown =>
  typeof v === 'number'
    ? { num: String(v) }
    : Array.isArray(v)
      ? v.map(out)
      : v instanceof FakeBlob
        ? { blob: out({ size: v.size, type: v.type, body: v.body }) }
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, out((v as Record<string, unknown>)[k])]))
          : v;

/** A blob: its size, type and a short body standing for its bytes. */
class FakeBlob {
  size: number;
  type: string;
  body: string;
  constructor(parts: unknown[] = [], opts?: { type?: string }, size?: number) {
    const p = parts[0];
    this.body = p instanceof Uint8Array ? `bytes:${p.length}` : typeof p === 'string' ? p : p instanceof FakeBlob ? p.body : '';
    this.size = size ?? (p instanceof Uint8Array ? p.length : typeof p === 'string' ? Buffer.byteLength(p) : p instanceof FakeBlob ? p.size : 0);
    this.type = opts?.type ?? '';
  }
  async arrayBuffer() { return new TextEncoder().encode(this.body).buffer; }
}
const blob = (size: number, type = '', body = `raw${size}`) => new FakeBlob([body], { type }, size);

type World = {
  /** Media `getChatMedia` (stand-in) answers with, by id. */
  media?: Record<string, unknown>;
  /** Records in the stand-in store, by id. */
  records?: Record<string, unknown>;
  /** What a sealed record opens to (`null`: it does not open). */
  opened?: unknown;
  /** The store refuses the write: the error the transaction carries. */
  putFails?: { error: unknown } | null;
  /** The holding listener throws. */
  listenerThrows?: boolean;
  /** Sealing throws. */
  sealThrows?: boolean;
};

export async function build() {
  const env = installEnv('chat-media-form-4933i');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    let world: World = {};
    let ids = 0;
    let urls = 0;
    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      Number, String, Math, JSON, Error, Map, Set, Object, Array, Promise,
      Blob: FakeBlob,
      Date: class { toISOString() { return NOW_ISO; } },
      STORE: 'media',
      newChatMediaId: () => { const id = `cm-new${++ids}`; calls.push(['newId', id]); return id; },
      bytesToBase64: (b: Uint8Array) => `B64(${new TextDecoder().decode(b)})`,
      logDiag: (...a: unknown[]) => { calls.push(['diag', ...a]); },
      // 5906c: the diag line names the error through the shared helper.
      diagErrorText,
      sealChatMedia: async (m: Record<string, unknown>) => {
        calls.push(['seal', m]);
        if (world.sealThrows) throw new Error('no at-rest key');
        return { id: m.id, sealedFrom: m.storedAt };
      },
      openDb: async () => fakeDb(),
      getChatMedia: async (id: string) => { calls.push(['get', id]); return (world.media ?? {})[id] ?? null; },
      dataUrlToBlob: (d: string) => {
        calls.push(['dataUrlToBlob', d]);
        const m = /^data:([^;,]*)(;base64)?,(.*)$/.exec(d);
        return m ? { blob: new FakeBlob([m[3]], { type: m[1] }), mime: m[1], sizeBytes: m[3].length } : null;
      },
      URL: {
        createObjectURL: (b: FakeBlob) => { const u = `blob:${++urls}`; calls.push(['url', u, b]); return u; },
        revokeObjectURL: (u: string) => { calls.push(['revoke', u]); },
      },
      window: { dispatchEvent: (e: { type: string; detail: unknown }) => { calls.push(['event', e.type, e.detail]); return true; } },
      CustomEvent: class { type: string; detail: unknown; constructor(t: string, o?: { detail?: unknown }) { this.type = t; this.detail = o?.detail; } },
      openChatMedia: async (r: Record<string, unknown>) => (r.sealed ? (world.opened ?? null) : { ...r, dataUrl: r.dataUrl ?? '' }),
      resealLegacy: async (m: Record<string, unknown>) => { calls.push(['reseal', m]); },
      console: { warn: () => {} },
      queueMicrotask,
      holdingListener: (id: string, held: boolean) => {
        calls.push(['held', id, held]);
        if (world.listenerThrows) throw new Error('listener');
      },
      openedBlobMedia: new Map(),
      objectUrls: new Map(),
      resealing: new Set(),
    };

    /** The store: one transaction, requests answered in a microtask, the end after them. */
    function fakeDb() {
      return {
        transaction: (_store: string, mode: string) => {
          const tx: Record<string, any> = { error: null };
          const os = {
            put: (rec: unknown) => { calls.push(['db.put', rec]); },
            delete: (id: string) => { calls.push(['db.delete', id]); },
            get: (id: string) => {
              calls.push(['db.get', id]);
              const req: Record<string, any> = { result: undefined };
              queueMicrotask(() => { req.result = (world.records ?? {})[id]; req.onsuccess?.(); });
              return req;
            },
          };
          tx.objectStore = () => os;
          setImmediate(() => {
            if (mode === 'readwrite' && world.putFails) { tx.error = world.putFails.error; tx.onabort?.(); } else tx.oncomplete?.();
          });
          return tx;
        },
      };
    }

    // HEAD's constants (perhaps gone in the adapter).
    for (const name of ['BLOB_MEDIA_MIN_BYTES', 'CHAT_MEDIA_ARRIVED_EVENT']) {
      const c = cut(FILE, (n: import('typescript').Node) => {
        const p = n.parent;
        return !!p && ts.isVariableDeclaration(p) && p.initializer === n && p.name.getText() === name;
      });
      if (c.node) scope[name] = drive(c.text, scope, { strict: true, name: FILE }).value;
    }
    const fn = (name: string, need = true) => {
      const c = cut(FILE, name);
      if (!c.node) {
        if (need) throw new Error(`chat-media-form vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: FILE }).value as (...a: unknown[]) => any;
    };
    // HEAD's helpers, or the adapter's.
    for (const name of ['ask', 'carrierOf', 'heldOf', 'blobToDataUrl', 'noteStoreRefused', 'notifyHolding', 'urlForBlob', 'announceArrived', 'putChatMediaBlob', 'getChatMediaUrl', 'isChatMediaAbsent']) {
      const f = fn(name, false);
      if (f) scope[name] = f;
    }
    const kindOf = fn('chatMediaKindOf');
    scope.chatMediaKindOf = kindOf;
    const put = fn('putChatMedia');
    scope.putChatMedia = put;
    const externalize = fn('externalizeMedia');
    scope.externalizeMedia = externalize;
    const internalize = fn('internalizeMedia');
    scope.internalizeMedia = internalize;
    const resolveData = fn('resolveMediaDataUrl');
    scope.resolveMediaDataUrl = resolveData;
    const resolveUrl = fn('resolveMediaUrl');
    const forWire = fn('inlineMediaForWire');
    const fill = fn('fillMissingChatMedia');
    const retrieved = fn('storeRetrievedChatMedia');
    const retrievedBlob = fn('storeRetrievedChatMediaBlob');
    const blobOf = fn('getChatMediaBlob');
    const hasMedia = fn('hasMedia');
    const get = fn('getChatMedia');
    const reseal = fn('resealLegacy');

    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, f: string, w: World, args: unknown[], run: () => unknown) => {
      world = w;
      calls = [];
      ids = 0;
      urls = 0;
      scope.openedBlobMedia = new Map();
      scope.objectUrls = new Map();
      scope.resealing = new Set();
      let ret: string | null;
      try {
        const r = await run();
        ret = J(r === undefined ? null : out(r));
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      const state = { opened: [...(scope.openedBlobMedia as Map<string, unknown>).keys()], urls: [...(scope.objectUrls as Map<string, string>).entries()] };
      steps.push({ name, fn: f, world: J(out(w)), args: J(out(args)), ret, calls: J(out(calls)), state: J(out(state)) });
    };

    // ── the kind ───────────────────────────────────────────────────────────
    const types = [undefined, 'text', 'image', 'audio', 'file', 'video', 'Image', ''];
    const mimes = [undefined, '', 'image/jpeg', 'video/mp4', 'audio/ogg', 'application/pdf', 'image', 'Image/png', 'text/image/x', ' video/mp4', 'videos/x'];
    for (const t of types) for (const m of mimes) await add(`kind: ${J(t)} ${J(m)}`, 'kindOf', {}, [t ?? null, m ?? null], () => kindOf(t, m));

    // ── the split at the storage border ───────────────────────────────────
    const datas = [undefined, '', 'data:image/png;base64,iVBO', 'iVBORw0KGgo', 'data:', 'DATA:x;base64,QQ', ' data:x', 'dat'];
    const blobs = [undefined, blob(100), blob(MIN - 1, 'video/webm'), blob(MIN), blob(MIN, 'audio/webm'), blob(3 * 1024 * MIB, 'video/mp4'), blob(NaN, 'image/png'), blob(0)];
    const mediaIds = [undefined, '', 'cm-mirror'];
    const errors: Array<{ error: unknown }> = [
      { error: { name: 'QuotaExceededError', message: 'The quota has been exceeded.' } },
      { error: null },
      { error: { name: 5, message: 'x'.repeat(200) } },
      { error: { name: 'AbortError' } },
    ];
    let i = 0;
    for (const external of [true, false]) {
      for (const fileData of datas) for (const fileBlob of blobs) for (const mediaId of mediaIds) {
        const type = types[i % types.length];
        const fileMime = mimes[(i * 7) % mimes.length];
        i++;
        const msg: Record<string, unknown> = { id: `m${i}`, text: 'hi', type, fileData, fileBlob, fileMime, mediaId };
        for (const k of Object.keys(msg)) if (msg[k] === undefined) delete msg[k];
        const f = external ? externalize : internalize;
        const way = external ? 'externalize' : 'internalize';
        const origin = i % 2 ? 'direct' : 'space';
        await add(`${way}: ${J(out(msg))}`, way, {}, [msg, origin], () => f({ ...msg }, origin));
        await add(`${way}, refused: ${J(out(msg))}`, way, { putFails: errors[i % errors.length] }, [msg, origin], () => f({ ...msg }, origin));
      }
    }
    await add('externalize: sealing throws', 'externalize', { sealThrows: true }, [{ type: 'image', fileData: 'data:image/png;base64,QQ' }, 'direct'],
      () => externalize({ type: 'image', fileData: 'data:image/png;base64,QQ' }, 'direct'));
    await add('externalize: a big blob, sealing throws', 'externalize', { sealThrows: true }, [{ type: 'file', fileBlob: blob(MIN) }, 'direct'],
      () => externalize({ type: 'file', fileBlob: blob(MIN) }, 'direct'));
    await add('externalize: the listener throws', 'externalize', { listenerThrows: true }, [{ type: 'image', fileData: 'QQ' }, 'space'],
      () => externalize({ type: 'image', fileData: 'QQ' }, 'space'));

    // ── the way back ───────────────────────────────────────────────────────
    const storedMedia: Array<[string, unknown]> = [
      ['nothing', undefined],
      ['a DataURL', { id: 'cm-a', kind: 'photo', origin: 'direct', dataUrl: 'data:image/png;base64,AA', storedAt: NOW_ISO }],
      ['reduced', { id: 'cm-a', kind: 'photo', origin: 'direct', dataUrl: '', preview: 'data:image/jpeg;base64,p', storedAt: NOW_ISO }],
      ['a blob', { id: 'cm-a', kind: 'file', origin: 'direct', dataUrl: '', blob: blob(MIN, 'video/mp4'), mime: 'video/mp4', storedAt: NOW_ISO }],
      ['a reduced blob', { id: 'cm-a', kind: 'photo', origin: 'direct', dataUrl: '', blob: blob(MIN), preview: 'p', storedAt: NOW_ISO }],
    ];
    for (const [what, media] of storedMedia) {
      for (const mediaId of [undefined, '', 'cm-a', 'cm-b']) {
        for (const fileData of [undefined, '', 'data:image/gif;base64,R0', 'R0lG']) {
          for (const fileBlob of [undefined, blob(10, 'image/png')]) {
            for (const fileMime of [undefined, 'image/gif']) {
              const msg: Record<string, unknown> = { id: 'm', type: 'image', mediaId, fileData, fileBlob, fileMime };
              for (const k of Object.keys(msg)) if (msg[k] === undefined) delete msg[k];
              const w: World = { media: media ? { 'cm-a': media } : {} };
              const label = `${what} ${J(out(msg))}`;
              await add(`for wire: ${label}`, 'forWire', w, [msg], () => forWire({ ...msg }));
              await add(`data url: ${label}`, 'resolveData', w, [msg], () => resolveData({ ...msg }));
              await add(`view url: ${label}`, 'resolveUrl', w, [msg], () => resolveUrl({ ...msg }));
            }
          }
        }
      }
    }
    await add('view url: the same blob twice', 'resolveUrlTwice', { media: { 'cm-a': storedMedia[3][1] } }, [{ mediaId: 'cm-a' }],
      async () => [await resolveUrl({ mediaId: 'cm-a' }), await resolveUrl({ mediaId: 'cm-a' })]);

    // ── bytes at a message ─────────────────────────────────────────────────
    for (const mediaId of [undefined, '', 'cm-a']) for (const fileData of [undefined, '', 'QQ']) for (const fileBlob of [undefined, blob(0)]) {
      const msg: Record<string, unknown> = { mediaId, fileData, fileBlob };
      for (const k of Object.keys(msg)) if (msg[k] === undefined) delete msg[k];
      await add(`has media: ${J(out(msg))}`, 'hasMedia', {}, [msg], () => hasMedia(msg));
    }

    // ── filling a second delivery ──────────────────────────────────────────
    const existings: Array<Record<string, unknown> | undefined> = [
      undefined, {}, { type: 'image' }, { mediaId: 'cm-e', type: 'image' }, { mediaId: 'cm-e' }, { mediaId: '', type: 'image' },
      { mediaId: 'cm-e', type: 'text' }, { mediaId: 'cm-e', type: 'file' },
    ];
    const incomings: Array<Record<string, unknown>> = [
      { type: 'image', fileData: 'data:image/png;base64,QQ' }, { type: 'image' }, { fileData: 'QQ' }, { type: 'text', fileData: '' },
      { type: 'image', fileBlob: blob(MIN, 'image/png') }, { type: 'image', fileBlob: blob(5, 'image/png') }, { type: 'file', fileData: 'data:x/y;base64,QQ', fileMime: 'x/y' },
      { type: 'text', fileData: 'QQ' }, { type: 'image', fileData: 'QQ', mediaId: 'cm-other' },
    ];
    for (const existing of existings) for (const incoming of incomings) for (const here of [false, true]) {
      const w: World = { media: here ? { 'cm-e': { id: 'cm-e', dataUrl: '', preview: 'p' } } : {} };
      const label = `${J(existing ?? null)} ← ${J(out(incoming))}${here ? ', something here' : ''}`;
      await add(`fill: ${label}`, 'fill', w, [existing ?? null, incoming, 'direct'], () => fill(existing, { ...incoming }, 'direct'));
      if (!here) await add(`fill, refused: ${label}`, 'fill', { ...w, putFails: errors[0] }, [existing ?? null, incoming, 'space'], () => fill(existing, { ...incoming }, 'space'));
    }

    // ── bytes fetched from an own device ───────────────────────────────────
    for (const mime of ['', 'image/png', 'audio/ogg', 'video/mp4', 'application/zip', 'image']) {
      for (const type of [undefined, 'audio', 'image', 'file', 'text']) {
        for (const size of [0, 3, MIN - 1, MIN]) {
          const args = { id: 'cm-r', type, mime, origin: 'direct', bytes: new Uint8Array(size) };
          await add(`retrieved: ${J(mime)} ${J(type)} ${size} bytes`, 'retrieved', {}, [{ ...args, bytes: size }], () => retrieved(args));
          for (const bt of ['', 'video/webm']) {
            const b = blob(size, bt);
            const bargs = { id: 'cm-r', type, mime, origin: 'space', blob: b };
            await add(`retrieved blob: ${J(mime)} ${J(type)} ${size} ${J(bt)}`, 'retrievedBlob', {}, [bargs], () => retrievedBlob(bargs));
          }
        }
      }
    }
    await add('retrieved blob: NaN size', 'retrievedBlob', {}, [{ id: 'cm-r', mime: 'image/png', origin: 'direct', blob: blob(NaN) }],
      () => retrievedBlob({ id: 'cm-r', mime: 'image/png', origin: 'direct', blob: blob(NaN) }));
    await add('retrieved: the store refuses', 'retrieved', { putFails: errors[0] }, [{ id: 'cm-r', mime: 'image/png', origin: 'direct', bytes: 3 }],
      () => retrieved({ id: 'cm-r', mime: 'image/png', origin: 'direct', bytes: new Uint8Array(3) }));

    // ── the raw bytes of a medium ──────────────────────────────────────────
    for (const [what, media] of [...storedMedia, ['no DataURL', { id: 'cm-a', dataUrl: 'garbage' }] as [string, unknown]]) {
      await add(`blob of: ${what}`, 'blobOf', { media: media ? { 'cm-a': media } : {} }, ['cm-a'], () => blobOf('cm-a'));
    }

    // ── a put ──────────────────────────────────────────────────────────────
    const puts: Array<Record<string, unknown>> = [
      { id: 'cm-p', kind: 'photo', origin: 'direct', dataUrl: 'data:image/png;base64,QQ', storedAt: NOW_ISO },
      { id: 'cm-p', kind: 'photo', origin: 'direct', dataUrl: '', preview: 'p', storedAt: NOW_ISO },
      { id: 'cm-p', kind: 'file', origin: 'space', dataUrl: '', blob: blob(MIN), mime: 'x/y', storedAt: NOW_ISO },
      { id: 'cm-p', kind: 'file', origin: 'space', dataUrl: '', blob: blob(0), storedAt: NOW_ISO },
      { id: 'cm-p', kind: 'voice', origin: 'space', storedAt: NOW_ISO },
    ];
    for (const m of puts) {
      for (const w of [{}, { putFails: errors[0] }, { listenerThrows: true }, { sealThrows: true }] as World[]) {
        await add(`put: ${J(out(m))} ${J(w)}`, 'put', w, [m], async () => {
          (scope.openedBlobMedia as Map<string, unknown>).set('cm-p', 'old');
          return put({ ...m });
        });
      }
    }

    // ── a read ─────────────────────────────────────────────────────────────
    const sealedOpen = { id: 'cm-g', kind: 'file', origin: 'direct', storedAt: NOW_ISO, dataUrl: '', blob: blob(MIN), mime: 'x/y' };
    const reads: Array<[string, World]> = [
      ['nothing', {}],
      ['sealed, a blob', { records: { 'cm-g': { id: 'cm-g', sealed: { v: 1 } } }, opened: sealedOpen }],
      ['sealed, a DataURL', { records: { 'cm-g': { id: 'cm-g', sealed: { v: 1 } } }, opened: { ...sealedOpen, blob: undefined, dataUrl: 'data:x;base64,QQ' } }],
      ['sealed, does not open', { records: { 'cm-g': { id: 'cm-g', sealed: { v: 1 } } }, opened: null }],
      ['old, a DataURL', { records: { 'cm-g': { id: 'cm-g', kind: 'photo', origin: 'direct', storedAt: NOW_ISO, dataUrl: 'data:x;base64,QQ' } } }],
      ['old, reduced', { records: { 'cm-g': { id: 'cm-g', kind: 'photo', origin: 'direct', storedAt: NOW_ISO, dataUrl: '', preview: 'p' } } }],
      ['old, empty preview', { records: { 'cm-g': { id: 'cm-g', kind: 'photo', origin: 'direct', storedAt: NOW_ISO, dataUrl: '', preview: '' } } }],
      ['old, nothing', { records: { 'cm-g': { id: 'cm-g', kind: 'photo', origin: 'direct', storedAt: NOW_ISO } } }],
      ['old, a blob', { records: { 'cm-g': { id: 'cm-g', kind: 'file', origin: 'direct', storedAt: NOW_ISO, blob: blob(MIN) } } }],
    ];
    for (const [what, w] of reads) {
      await add(`read: ${what}`, 'get', w, ['cm-g'], () => get('cm-g'));
      await add(`read twice: ${what}`, 'getTwice', w, ['cm-g'], async () => [await get('cm-g'), await get('cm-g')]);
    }

    // ── sealing an old record anew ─────────────────────────────────────────
    const legacy = { id: 'cm-l', kind: 'photo', origin: 'direct', storedAt: NOW_ISO, dataUrl: 'data:x;base64,QQ', preview: 'p', mime: 'x/y' };
    const curs: Array<[string, unknown]> = [
      ['the same', { ...legacy }],
      ['gone', undefined],
      ['sealed meanwhile', { id: 'cm-l', sealed: { v: 1 } }],
      ['another DataURL', { ...legacy, dataUrl: 'data:x;base64,QR' }],
      ['reduced meanwhile', { ...legacy, dataUrl: '' }],
      ['another preview', { ...legacy, preview: 'q' }],
      ['no preview', { ...legacy, preview: undefined }],
      ['another MIME', { ...legacy, mime: 'x/z' }],
      ['an empty MIME', { ...legacy, mime: '' }],
      ['a blob now', { ...legacy, blob: blob(3) }],
    ];
    const legacies: Array<[string, Record<string, unknown>]> = [
      ['', legacy],
      [' (reduced)', { ...legacy, dataUrl: '', preview: 'p' }],
      [' (a blob)', { ...legacy, dataUrl: '', blob: blob(3), preview: undefined }],
      [' (no MIME)', { ...legacy, mime: undefined }],
    ];
    for (const [lw, l] of legacies) {
      for (const [what, cur] of curs) {
        await add(`reseal: ${what}${lw}`, 'reseal', { records: cur ? { 'cm-l': cur } : {} }, [l], () => reseal({ ...l }));
      }
      await add(`reseal: the same, a missing DataURL${lw}`, 'reseal', { records: { 'cm-l': { ...l, dataUrl: undefined } } }, [l], () => reseal({ ...l }));
      await add(`reseal: the same exactly${lw}`, 'reseal', { records: { 'cm-l': { ...l } } }, [l], () => reseal({ ...l }));
    }
    await add('reseal: sealing throws', 'reseal', { records: { 'cm-l': { ...legacy } }, sealThrows: true }, [legacy], () => reseal({ ...legacy }));
    await add('reseal: twice at once', 'resealTwice', { records: { 'cm-l': { ...legacy } } }, [legacy], () => Promise.all([reseal({ ...legacy }), reseal({ ...legacy })]));

    return { description: 'The storage form of chat media (4933i, card 0 0.134.8): chat-media.ts part 1.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ fn: string; ret: string | null; calls: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`chat-media-form: no step where ${what}`); };
  any('a big medium was filed raw', steps.some((s) => s.fn === 'externalize' && s.calls.includes('"blob":{"blob"') && s.calls.includes('"seal"')));
  any('a refused store was noted', steps.some((s) => s.calls.includes('media store refused')));
  any('a message did not go out', steps.some((s) => s.fn === 'forWire' && s.ret === 'null'));
  any('a delivery filled an entry', steps.some((s) => s.fn === 'fill' && s.ret === 'true'));
  any('an old record was sealed anew', steps.some((s) => s.fn === 'reseal' && s.calls.includes('db.put')));
  if (steps.length < 900) problems.push(`chat-media-form: only ${steps.length} steps`);
  return problems;
}
