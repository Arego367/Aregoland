/**
 * The backup source and the preview reduction of chat media (4933i, part 2 of
 * `src/app/lib/chat-media.ts`, 851ag/851ai/940/2943): the list for the backup
 * engine with the oldest version for a record that does not open
 * (`chatMediaBinarySource().list`), a read (`read`: the raw envelope for large
 * bytes, the DataURL, nothing for a medium reduced to its preview), a write
 * (`write`: the raw envelope read back — `readRawHeader` — or a DataURL, the
 * kind from the item, the MIME or the DataURL head), `has`, the envelope
 * itself (`blobWithRawHeader`, `readRawHeader`, `kindForMime`), the view
 * (`getChatMediaView`) and the reduction to the preview
 * (`reduceChatMediaToPreview`: consent, the raw-bytes way and the DataURL way,
 * the `shouldMakePreview` gate, the bytes freed).
 *
 * The functions are cut from the file and run as they are, over real blobs;
 * the store, the consent, the preview making, the DataURL parse and object
 * addresses stand in with each step's data (`world`), and what was stored,
 * made and released is recorded (`calls`). Numbers come out as `String(n)`
 * (`{"num": …}`), a blob as `{blob: {size, type, text, b64}}` (text and
 * bytes up to 4096 bytes). Replayed by the core in `core/tests/vectors_chat_media_backup.rs`.
 */
import ts from 'typescript';
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/chat-media.ts';
const KIB = 1024;
const NOW_ISO = '2026-10-21T12:00:00.000Z';
const MAGIC = 'AREGO-RAW1\n';
const TEXT_MAX = 4096;

/** Numbers as `{num: String(n)}`, keys sorted, deep; a blob with its text. */
async function out(v: unknown): Promise<unknown> {
  if (typeof v === 'number') return { num: String(v) };
  if (Array.isArray(v)) return Promise.all(v.map(out));
  if (v instanceof Set) return out([...v]);
  if (v instanceof Blob) {
    const small = v.size <= TEXT_MAX;
    const text = small ? await v.text() : undefined;
    const b64 = small ? Buffer.from(await v.arrayBuffer()).toString('base64') : undefined;
    return { blob: await out({ size: v.size, type: v.type, text, b64 }) };
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const entries: Array<[string, unknown]> = [];
    for (const k of Object.keys(o).sort()) if (o[k] !== undefined) entries.push([k, await out(o[k])]);
    return Object.fromEntries(entries);
  }
  return v;
}

type World = {
  /** What `listChatMediaMeta` lists (`throws`: the store fails). */
  metas?: unknown[] | 'throws';
  /** Ids whose sealed head does not open. */
  unopenable?: string[];
  /** Media `getChatMedia` answers with, by id. */
  media?: Record<string, unknown>;
  /** This device's consent to replace originals with previews. */
  consent?: boolean;
  /** What making a preview gives (`null`: not previewable). */
  made?: string | null;
  /** What parsing a DataURL gives. */
  info?: { mime: string; sizeBytes: number } | null;
};

const bytes = (n: number, type = '') => new Blob([new Uint8Array(n)], { type });

export async function build() {
  const env = installEnv('chat-media-backup-4933i');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const preview = await import('../../../src/app/lib/media-preview');
    let calls: unknown[] = [];
    let world: World = {};
    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      Number, String, Math, JSON, Error, Map, Set, Object, Array, Promise, Blob, Uint8Array,
      Date,
      listChatMediaMeta: async (origin: string) => {
        calls.push(['listMeta', origin]);
        if (world.metas === 'throws') throw new Error('store failed');
        return world.metas ?? [];
      },
      unopenableChatMediaIds: async (origin: string) => { calls.push(['unopenable', origin]); return new Set(world.unopenable ?? []); },
      getChatMedia: async (id: string) => { calls.push(['get', id]); return (world.media ?? {})[id] ?? null; },
      hasChatMedia: async (id: string) => { calls.push(['has', id]); return id in (world.media ?? {}); },
      putChatMediaBlob: async (args: unknown) => { calls.push(['putBlob', args]); },
      putChatMedia: async (m: unknown) => { calls.push(['put', m]); },
      urlForBlob: (id: string, b: Blob) => { calls.push(['url', id, b]); return `blob:${id}`; },
      releaseObjectUrl: (id: string) => { calls.push(['release', id]); },
      mayReplaceOriginalWithPreview: () => { calls.push(['consent']); return world.consent === true; },
      makePreview: async (b: Blob, mime: string) => { calls.push(['makePreview', b, mime]); return world.made ?? null; },
      makePreviewFromDataUrl: async (d: string) => { calls.push(['makePreviewFromDataUrl', d]); return world.made ?? null; },
      dataUrlToBlob: (d: string) => { calls.push(['dataUrlToBlob', d]); return world.info ?? null; },
      shouldMakePreview: preview.shouldMakePreview,
    };

    for (const name of ['RAW_MAGIC', 'UNOPENABLE_VERSION']) {
      const c = cut(FILE, (n: import('typescript').Node) => {
        const p = n.parent;
        return !!p && ts.isVariableDeclaration(p) && p.initializer === n && p.name.getText() === name;
      });
      if (c.node) scope[name] = drive(c.text, scope, { strict: true, name: FILE }).value;
    }
    const fn = (name: string, need = true) => {
      const c = cut(FILE, name);
      if (!c.node) {
        if (need) throw new Error(`chat-media-backup vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: FILE }).value as (...a: unknown[]) => any;
    };
    // HEAD's helpers, or the adapter's.
    for (const name of ['ask', 'mediaOf', 'blobWithRawHeader', 'readRawHeader', 'kindForMime']) {
      const f = fn(name, false);
      if (f) scope[name] = f;
    }
    const source = fn('chatMediaBinarySource');
    const view = fn('getChatMediaView');
    const reduce = fn('reduceChatMediaToPreview');
    const rawHead = scope.blobWithRawHeader as ((b: Blob, m?: string) => Blob) | undefined;
    const rawRead = scope.readRawHeader as ((b: Blob) => Promise<unknown>) | undefined;
    const kindForMime = scope.kindForMime as ((m: string) => string) | undefined;

    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, f: string, w: World, args: unknown[], run: () => unknown) => {
      world = w;
      calls = [];
      let ret: string | null;
      try {
        const r = await run();
        ret = J(r === undefined ? null : await out(r));
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn: f, world: J(await out(w)), args: J(await out(args)), ret, calls: J(await out(calls)) });
    };

    // ── the list ──────────────────────────────────────────────────────────
    const metas = [
      { id: 'cm-1', kind: 'photo', storedAt: NOW_ISO },
      { id: 'cm-2', kind: 'voice', storedAt: '2026-10-20T08:00:00.000Z' },
      { id: 'cm-3', kind: 'file', storedAt: '' },
      { id: '7', kind: 'photo', storedAt: NOW_ISO },
    ];
    const unopenables: string[][] = [[], ['cm-2'], ['cm-1', 'cm-3', '7'], ['cm-x'], ['']];
    for (const origin of ['direct', 'space']) {
      for (const u of unopenables) {
        for (const ms of [[], metas, metas.slice(1, 2)]) {
          const w: World = { metas: ms, unopenable: u };
          await add(`list ${origin}: ${ms.length} metas, unopenable ${J(u)}`, 'list', w, [origin], () => source(origin).list());
        }
      }
      await add(`list ${origin}: the store fails`, 'list', { metas: 'throws' }, [origin], () => source(origin).list());
    }

    // ── a read and has ────────────────────────────────────────────────────
    const media: Array<[string, unknown]> = [
      ['nothing', undefined],
      ['a DataURL', { id: 'cm-a', kind: 'photo', origin: 'direct', dataUrl: 'data:image/png;base64,iVBO', storedAt: NOW_ISO }],
      ['a DataURL with a preview', { id: 'cm-a', kind: 'photo', origin: 'direct', dataUrl: 'data:image/png;base64,iVBO', preview: 'data:image/jpeg;base64,p', storedAt: NOW_ISO }],
      ['reduced', { id: 'cm-a', kind: 'photo', origin: 'direct', dataUrl: '', preview: 'data:image/jpeg;base64,p', storedAt: NOW_ISO }],
      ['reduced, empty preview', { id: 'cm-a', kind: 'photo', origin: 'direct', dataUrl: '', preview: '', storedAt: NOW_ISO }],
      ['no DataURL field', { id: 'cm-a', kind: 'photo', origin: 'direct', storedAt: NOW_ISO }],
      ['a blob with a MIME', { id: 'cm-a', kind: 'file', origin: 'space', dataUrl: '', blob: new Blob(['RAWBYTES'], { type: 'video/mp4' }), mime: 'video/webm', storedAt: NOW_ISO }],
      ['a blob, its type only', { id: 'cm-a', kind: 'file', origin: 'space', dataUrl: '', blob: new Blob(['RAW'], { type: 'audio/ogg' }), storedAt: NOW_ISO }],
      ['a blob, an empty MIME', { id: 'cm-a', kind: 'file', origin: 'space', dataUrl: '', blob: new Blob(['RAW'], { type: 'image/png' }), mime: '', storedAt: NOW_ISO }],
      ['a blob, nothing named', { id: 'cm-a', kind: 'file', origin: 'space', dataUrl: '', blob: new Blob(['RAW']), storedAt: NOW_ISO }],
      ['a blob, a quoted MIME', { id: 'cm-a', kind: 'file', origin: 'space', dataUrl: '', blob: new Blob(['RAW']), mime: 'x/"y"\\\n\u0001ä', storedAt: NOW_ISO }],
      ['a blob and a preview', { id: 'cm-a', kind: 'photo', origin: 'space', dataUrl: '', blob: new Blob(['RAW'], { type: 'image/png' }), preview: 'p', storedAt: NOW_ISO }],
      ['an empty blob', { id: 'cm-a', kind: 'file', origin: 'space', dataUrl: '', blob: new Blob([]), mime: 'x/y', storedAt: NOW_ISO }],
      ['a DataURL beside a blob', { id: 'cm-a', kind: 'file', origin: 'space', dataUrl: 'data:x/y;base64,QQ', blob: new Blob(['RAW']), mime: 'x/y', storedAt: NOW_ISO }],
    ];
    for (const [what, m] of media) {
      const w: World = { media: m ? { 'cm-a': m } : {} };
      await add(`read: ${what}`, 'read', w, ['cm-a'], () => source('direct').read('cm-a'));
      await add(`view: ${what}`, 'view', w, ['cm-a'], () => view('cm-a'));
      await add(`has: ${what}`, 'has', w, ['cm-a'], () => source('direct').has('cm-a'));
    }

    // ── a write ───────────────────────────────────────────────────────────
    const pad = (n: number) => 'x'.repeat(n);
    const writes: Array<[string, Blob]> = [
      ['an envelope', new Blob([`${MAGIC}{"mime":"video/mp4"}\nBODY`])],
      ['an envelope, audio', new Blob([`${MAGIC}{"mime":"audio/ogg"}\nBODY`])],
      ['an envelope, image', new Blob([`${MAGIC}{"mime":"image/png"}\n`])],
      ['an envelope, other', new Blob([`${MAGIC}{"mime":"application/zip"}\nPK`])],
      ['an envelope, upper case', new Blob([`${MAGIC}{"mime":"Video/MP4"}\nBODY`])],
      ['an envelope, empty MIME', new Blob([`${MAGIC}{"mime":""}\nBODY`])],
      ['an envelope, MIME null', new Blob([`${MAGIC}{"mime":null}\nBODY`])],
      ['an envelope, MIME a number', new Blob([`${MAGIC}{"mime":5}\nBODY`])],
      ['an envelope, MIME zero', new Blob([`${MAGIC}{"mime":0}\nBODY`])],
      ['an envelope, MIME true', new Blob([`${MAGIC}{"mime":true}\nBODY`])],
      ['an envelope, MIME an object', new Blob([`${MAGIC}{"mime":{"a":1}}\nBODY`])],
      ['an envelope, no MIME', new Blob([`${MAGIC}{}\nBODY`])],
      ['an envelope, two MIMEs', new Blob([`${MAGIC}{"mime":"a/b","mime":"c/d"}\nBODY`])],
      ['an envelope, a list', new Blob([`${MAGIC}["mime"]\nBODY`])],
      ['an envelope, null', new Blob([`${MAGIC}null\nBODY`])],
      ['an envelope, a text', new Blob([`${MAGIC}"audio/ogg"\nBODY`])],
      ['an envelope, broken JSON', new Blob([`${MAGIC}{"mime":"video/mp4"\nBODY`])],
      ['an envelope, an empty head', new Blob([`${MAGIC}\nBODY`])],
      ['an envelope, spaces', new Blob([`${MAGIC} { "mime" : "image/gif" } \nBODY`])],
      ['an envelope, escapes', new Blob([`${MAGIC}{"mime":"x\\/y\\u0041\\n"}\nBODY`])],
      ['an envelope, non-ASCII MIME', new Blob([`${MAGIC}{"mime":"bild/ä"}\nBÖDY`])],
      ['an envelope, a body with newlines', new Blob([`${MAGIC}{"mime":"text/plain"}\nline1\nline2\n`])],
      ['an envelope, the head ends at 522', new Blob([`${MAGIC}{"mime":"a/${pad(512 - 14)}"}\nBODY`])],
      ['an envelope, the head ends at 523', new Blob([`${MAGIC}{"mime":"a/${pad(512 - 13)}"}\nBODY`])],
      ['an envelope, no line end', new Blob([`${MAGIC}{"mime":"video/mp4"}`])],
      ['the magic alone', new Blob([MAGIC])],
      ['the magic without its newline', new Blob(['AREGO-RAW1'])],
      ['a wrong magic', new Blob([`AREGO-RAW2\n{"mime":"video/mp4"}\nBODY`])],
      ['a lower-case magic', new Blob([`arego-raw1\n{"mime":"video/mp4"}\nBODY`])],
      ['an envelope, raw bytes', new Blob([`${MAGIC}{"mime":"image/png"}\n`, new Uint8Array([0, 255, 137, 80])])],
      ['an envelope, a broken byte in the head', new Blob([new TextEncoder().encode(MAGIC), new Uint8Array([0xff]), `{"mime":"x/y"}\nB`])],
      ['a DataURL, audio', new Blob(['data:audio/webm;base64,GkXf'])],
      ['a DataURL, image', new Blob(['data:image/png;base64,iVBO'])],
      ['a DataURL, video', new Blob(['data:video/mp4;base64,AAAA'])],
      ['a DataURL, other', new Blob(['data:application/pdf;base64,JVBE'])],
      ['a DataURL, upper case', new Blob(['data:Audio/webm;base64,GkXf'])],
      ['a DataURL, cut short', new Blob(['data:audi'])],
      ['a DataURL, audiox', new Blob(['data:audiox'])],
      ['no DataURL', new Blob(['hello'])],
      ['nothing', new Blob([])],
      ['a DataURL, non-ASCII', new Blob(['data:imagé/png;base64,QQ'])],
    ];
    const items: Array<Record<string, unknown>> = [
      { id: 'cm-w', updatedAt: NOW_ISO },
      { id: 'cm-w', updatedAt: NOW_ISO, kind: 'voice' },
      { id: 'cm-w', updatedAt: '2025-01-01T00:00:00.000Z', kind: null },
      { id: 'cm-w', updatedAt: NOW_ISO, kind: '' },
    ];
    for (const [what, b] of writes) {
      for (const item of items) {
        for (const origin of ['direct', 'space']) {
          await add(`write ${origin}: ${what} ${J(item.kind)}`, 'write', {}, [origin, item, b], () => source(origin).write({ ...item }, b));
        }
      }
      if (rawRead) await add(`raw read: ${what}`, 'rawRead', {}, [b], () => rawRead(b));
    }

    // ── the envelope itself ───────────────────────────────────────────────
    if (rawHead) {
      for (const [body, mime] of [
        [new Blob(['B'], { type: 'image/png' }), undefined], [new Blob(['B'], { type: 'image/png' }), 'video/mp4'], [new Blob(['B']), undefined],
        [new Blob(['B']), ''], [new Blob([]), 'a/b'], [new Blob(['B'], { type: 'IMAGE/PNG' }), ''], [new Blob(['B']), '"\\ \u0000'],
      ] as Array<[Blob, string | undefined]>) {
        await add(`raw head: ${J(mime)} ${J(body.type)}`, 'rawHead', {}, [body, mime ?? null], () => rawHead(body, mime));
      }
    }
    if (kindForMime) {
      for (const m of ['', 'audio/ogg', 'audio', 'audio/', 'image/png', 'video/mp4', 'Video/mp4', 'application/octet-stream', ' image/png', 'imagex/y', 'text/audio/x']) {
        await add(`kind for MIME: ${J(m)}`, 'kindForMime', {}, [m], () => kindForMime(m));
      }
    }

    // ── the reduction to the preview ──────────────────────────────────────
    const big = 512 * KIB;
    const reduceMedia: Array<[string, Record<string, unknown> | undefined]> = [
      ['nothing', undefined],
      ['a DataURL', { id: 'cm-r', kind: 'photo', origin: 'direct', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg', storedAt: NOW_ISO }],
      ['a DataURL with a preview', { id: 'cm-r', kind: 'photo', origin: 'direct', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg', preview: 'data:image/jpeg;base64,pp', storedAt: NOW_ISO }],
      ['a DataURL with an empty preview', { id: 'cm-r', kind: 'photo', origin: 'direct', dataUrl: 'data:image/png;base64,QQ', preview: '', storedAt: NOW_ISO }],
      ['reduced', { id: 'cm-r', kind: 'photo', origin: 'direct', dataUrl: '', preview: 'p', storedAt: NOW_ISO }],
      ['a big blob, image', { id: 'cm-r', kind: 'photo', origin: 'space', dataUrl: '', blob: bytes(big, 'image/png'), mime: 'image/png', storedAt: NOW_ISO }],
      ['a big blob, its type only', { id: 'cm-r', kind: 'photo', origin: 'space', dataUrl: '', blob: bytes(big, 'video/mp4'), storedAt: NOW_ISO }],
      ['a big blob, MIME over type', { id: 'cm-r', kind: 'file', origin: 'space', dataUrl: '', blob: bytes(big, 'image/png'), mime: 'application/pdf', storedAt: NOW_ISO }],
      ['a big blob, empty MIME', { id: 'cm-r', kind: 'photo', origin: 'space', dataUrl: '', blob: bytes(big, 'image/jpeg'), mime: '', storedAt: NOW_ISO }],
      ['a big blob, upper case', { id: 'cm-r', kind: 'photo', origin: 'space', dataUrl: '', blob: bytes(big), mime: 'IMAGE/PNG', storedAt: NOW_ISO }],
      ['a big blob, nothing named', { id: 'cm-r', kind: 'file', origin: 'space', dataUrl: '', blob: bytes(big), storedAt: NOW_ISO }],
      ['a blob one short', { id: 'cm-r', kind: 'photo', origin: 'space', dataUrl: '', blob: bytes(big - 1, 'image/png'), mime: 'image/png', storedAt: NOW_ISO }],
      ['a big blob with a preview', { id: 'cm-r', kind: 'photo', origin: 'space', dataUrl: '', blob: bytes(big, 'image/png'), mime: 'image/png', preview: 'data:image/jpeg;base64,pp', storedAt: NOW_ISO }],
      ['a big blob with an empty preview', { id: 'cm-r', kind: 'photo', origin: 'space', dataUrl: '', blob: bytes(big, 'image/png'), mime: 'image/png', preview: '', storedAt: NOW_ISO }],
      ['an empty blob', { id: 'cm-r', kind: 'photo', origin: 'space', dataUrl: '', blob: bytes(0, 'image/png'), mime: 'image/png', storedAt: NOW_ISO }],
    ];
    const infos: Array<World['info']> = [
      null, { mime: 'image/png', sizeBytes: big }, { mime: 'image/png', sizeBytes: big - 1 }, { mime: 'video/mp4', sizeBytes: 3 * big },
      { mime: 'application/pdf', sizeBytes: 9 * big }, { mime: '', sizeBytes: 9 * big }, { mime: 'Image/PNG', sizeBytes: NaN },
    ];
    const mades: Array<string | null> = [null, '', 'data:image/jpeg;base64,small', 'p'.repeat(200), 'ü'.repeat(10)];
    for (const [what, m] of reduceMedia) {
      for (const consent of [false, true]) {
        for (const made of consent ? mades : [mades[2]]) {
          for (const info of consent && m && !m.blob ? infos : [infos[1]]) {
            const w: World = { media: m ? { 'cm-r': m } : {}, consent, made, info };
            await add(`reduce: ${what}, consent ${consent}, made ${J(made && made.slice(0, 24))}, info ${J(info)}`, 'reduce', w, ['cm-r'], () => reduce('cm-r'));
          }
        }
      }
    }

    return { description: 'The backup source and the preview reduction of chat media (4933i, card 0 0.134.8): chat-media.ts part 2.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ fn: string; ret: string | null; calls: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`chat-media-backup: no step where ${what}`); };
  any('a record that does not open got the oldest version', steps.some((s) => s.fn === 'list' && (s.ret ?? '').includes('1970-01-01T00:00:00.000Z')));
  any('a large medium went out in its envelope', steps.some((s) => s.fn === 'read' && (s.ret ?? '').includes('AREGO-RAW1')));
  any('a reduced medium was not read', steps.some((s) => s.fn === 'read' && s.ret === 'null' && s.calls.includes('"get"')));
  any('an envelope was written back raw', steps.some((s) => s.fn === 'write' && s.calls.includes('"putBlob"')));
  any('a reduction freed bytes', steps.some((s) => s.fn === 'reduce' && s.calls.includes('"put"') && s.ret !== '{"num":"0"}'));
  any('a reduction kept the original', steps.some((s) => s.fn === 'reduce' && s.calls.includes('"makePreview') && !s.calls.includes('"put"')));
  if (steps.length < 600) problems.push(`chat-media-backup: only ${steps.length} steps`);
  return problems;
}
