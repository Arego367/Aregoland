/**
 * The tapped notice redeemed at a file's head, and which media get a preview
 * (4933c; `src/app/lib/file-start-tap.ts`, 3522, and
 * `src/app/lib/media-preview.ts`, 851): whether the head of a file opens its
 * chat (a chat or none, an empty id, hidden, silent, every screen for a 1:1
 * and a circle's file, with and without a waiting tap — and which refusal the
 * probe hears), the notify switch a file head falls under (MIME types, their
 * look-alikes, none), the preview way by MIME type (any case, look-alikes,
 * none), whether a preview is made (types × sizes round 512 KB), the
 * preview's numbers, and the way from a data URL to a preview (what reaches
 * the canvas, a type without preview, a small original, a broken URL, a
 * canvas that fails).
 *
 * The functions are cut from the files and run as they are; the tap store,
 * its probe and the canvas stand in with each step's data (`world`), and what
 * they were asked is recorded (`calls`). Numbers come out as `String(n)`
 * (`{"num": …}`). Replayed by the core in `core/tests/vectors_tap_preview.rs`;
 * written from HEAD's web files and through the adapters over the core, the
 * same.
 */
import { cut, drive, ts } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const TAP = 'src/app/lib/file-start-tap.ts';
const PREVIEW = 'src/app/lib/media-preview.ts';
const KB = 1024;

type World = { tap?: string | null; fails?: boolean };

/** A module constant's initializer, cut from the file and run (absent: undefined). */
function constant(file: string, name: string, scope: Record<string, unknown>): unknown {
  const c = cut(file, (n: import('typescript').Node) => {
    const p = n.parent;
    return !!p && ts.isVariableDeclaration(p) && p.initializer === n && p.name.getText() === name;
  });
  return c.node ? drive(c.text, scope, { strict: true, name: file }).value : undefined;
}

export async function build() {
  const env = installEnv('tap-preview-4933c');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    let world: World = {};
    const scope: Record<string, unknown> = {
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      Number, String, Math, JSON, Error, Uint8Array, TextEncoder, Blob, atob, decodeURIComponent,
      noteTapNotRedeemed: (why: string) => { calls.push(['notRedeemed', why]); },
      claimNotificationTapFor: (chatId: string) => { calls.push(['claim', chatId]); return world.tap === chatId; },
      makeImagePreview: async (blob: Blob, maxEdge?: number) => {
        calls.push(['image', blob.size, maxEdge === undefined ? null : String(maxEdge)]);
        if (world.fails) throw new Error('canvas');
        return 'data:image/jpeg;base64,AA==';
      },
      makeVideoPreview: async (blob: Blob, maxEdge?: number) => {
        calls.push(['video', blob.size, maxEdge === undefined ? null : String(maxEdge)]);
        if (world.fails) throw new Error('video_error');
        return 'data:image/jpeg;base64,AQ==';
      },
    };
    // HEAD's constants (gone in the adapters).
    for (const [file, name] of [[TAP, 'SCREENS_1TO1'], [TAP, 'SCREENS_GROUP'], [PREVIEW, 'PREVIEW_MAX_EDGE'], [PREVIEW, 'PREVIEW_QUALITY'], [PREVIEW, 'PREVIEW_MIN_ORIGINAL_BYTES']] as const) {
      const v = constant(file, name, scope);
      if (v !== undefined) scope[name] = v;
    }
    const fn = (file: string, name: string, need = true) => {
      const c = cut(file, name);
      if (!c.node) {
        if (need) throw new Error(`tap-preview vectors: ${name} is gone`);
        return undefined;
      }
      return drive(c.text, scope, { strict: true, name: file }).value as (...a: unknown[]) => unknown;
    };
    // The adapters' helpers (absent at HEAD).
    for (const [file, name] of [[TAP, 'ask'], [PREVIEW, 'ask'], [PREVIEW, 'previewNumbers']] as const) {
      const f = fn(file, name, false);
      if (f) scope[name] = f;
    }
    const claim = fn(TAP, 'claimTapOnFileStart');
    const category = fn(TAP, 'fileStartCategory');
    const kind = fn(PREVIEW, 'previewKindForMime');
    scope.previewKindForMime = kind;
    const should = fn(PREVIEW, 'shouldMakePreview');
    scope.shouldMakePreview = should;
    const make = fn(PREVIEW, 'makePreview');
    scope.makePreview = make;
    const toBlob = fn(PREVIEW, 'dataUrlToBlob');
    scope.dataUrlToBlob = toBlob;
    const fromDataUrl = fn(PREVIEW, 'makePreviewFromDataUrl');

    const out = (v: unknown) => (typeof v === 'number' ? { num: String(v) } : v);
    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, f: string, w: World, args: unknown[], run: () => unknown) => {
      world = w;
      calls = [];
      let ret: string | null;
      try {
        ret = J(out(await run()));
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn: f, world: J(w), args: J(args.map(out)), ret, calls: J(calls) });
    };

    // ── the tapped notice at a file's head ───────────────────────────────
    const screens = ['menschen', 'dashboard', 'kreis', 'messages', 'chat', 'settings', '', 'Menschen', 'KREIS', ' kreis', 'menschen ', '__proto__', 'constructor', 'includes'];
    const chats: Array<string | null> = ['chat-1', null, ''];
    for (const isGroup of [false, true]) {
      for (const chatId of chats) {
        for (const hidden of [false, true]) {
          for (const wouldNotify of [true, false]) {
            for (const screen of screens) {
              for (const tap of [chatId, 'other', null]) {
                const input = { chatId, isGroup, hidden, wouldNotify, screen };
                await add(`tap: ${J(input)}, waiting ${J(tap)}`, 'tap', { tap }, [input], () => claim(input));
              }
            }
          }
        }
      }
    }

    // ── the notify switch of a file head ─────────────────────────────────
    const mimes: Array<string | null> = [
      null, '', 'image/jpeg', 'image/png', 'image/', 'image', 'Image/jpeg', 'IMAGE/PNG', ' image/png', 'audio/ogg', 'audio/webm;codecs=opus', 'AUDIO/mp4',
      'video/mp4', 'Video/MP4', 'VIDEO/', 'video', 'application/pdf', 'text/plain', 'application/octet-stream', 'image/svg+xml', 'imagex/png',
      'x-image/png', 'İmage/png', 'İMAGE/png', 'vİdeo/mp4', 'ımage/png', 'video/', '\u0000image/png', 'image\u0000/png', 'audio', 'multipart/mixed',
    ];
    for (const mime of mimes) await add(`category: ${J(mime)}`, 'category', {}, [mime], () => category(mime ?? undefined));
    // ── the preview way and whether one is made ──────────────────────────
    for (const mime of mimes) await add(`kind: ${J(mime)}`, 'kind', {}, [mime], () => kind(mime));
    const sizes = [0, -1, 1, 512 * KB - 1, 512 * KB - 0.5, 512 * KB, 512 * KB + 1, 1024 * KB, 200 * KB * KB, Infinity, -Infinity, NaN];
    for (const mime of ['image/jpeg', 'VIDEO/mp4', 'audio/ogg', 'application/pdf', '', null]) {
      for (const size of sizes) await add(`should: ${J(mime)} at ${String(size)}`, 'should', {}, [mime, size], () => should(mime, size));
    }
    // ── the preview's numbers ────────────────────────────────────────────
    await add('the numbers', 'numbers', {}, [], () => {
      const n = scope.previewNumbers
        ? (scope.previewNumbers as () => { maxEdge: number; quality: number; minOriginalBytes: number })()
        : { maxEdge: scope.PREVIEW_MAX_EDGE as number, quality: scope.PREVIEW_QUALITY as number, minOriginalBytes: scope.PREVIEW_MIN_ORIGINAL_BYTES as number };
      return { maxEdge: String(n.maxEdge), quality: String(n.quality), minOriginalBytes: String(n.minOriginalBytes) };
    });
    // ── which way a blob takes to its preview ────────────────────────────
    for (const mime of ['image/png', 'Video/webm', 'audio/ogg', 'application/pdf', '']) {
      for (const fails of [false, true]) {
        await add(`make: ${J(mime)}${fails ? ', canvas fails' : ''}`, 'make', { fails }, [mime, 3], () => make(new Blob([new Uint8Array(3)], { type: mime }), mime));
        await add(`make: ${J(mime)} at edge 64${fails ? ', canvas fails' : ''}`, 'make', { fails }, [mime, 3, 64], () => make(new Blob([new Uint8Array(3)], { type: mime }), mime, 64));
      }
    }
    // ── from a data URL to a preview ─────────────────────────────────────
    const big = 512 * KB;
    const b64 = (n: number) => Buffer.alloc(n, 7).toString('base64');
    const urls: Array<[string, string]> = [
      ['a large photo', `data:image/jpeg;base64,${b64(big)}`],
      ['a photo one byte too small', `data:image/jpeg;base64,${b64(big - 1)}`],
      ['a large video', `data:video/mp4;base64,${b64(big + 3)}`],
      ['a large voice note', `data:audio/ogg;base64,${b64(big)}`],
      ['a large document', `data:application/pdf;base64,${b64(big)}`],
      ['a large photo, type in capitals', `data:IMAGE/JPEG;base64,${b64(big)}`],
      ['a large photo without type', `data:;base64,${b64(big)}`],
      ['a small photo', 'data:image/png;base64,AAAA'],
      ['a text URL', 'data:image/svg+xml,%3Csvg%3E'],
      ['a large text URL', `data:image/svg+xml,${'%41'.repeat(big)}`],
      ['a broken percent', 'data:image/svg+xml,%E0%A4%A'],
      ['broken base64', 'data:image/png;base64,***'],
      ['no data URL', 'https://example.org/x.png'],
      ['empty', ''],
    ];
    for (const [label, url] of urls) {
      for (const fails of [false, true]) {
        // What the web's own glue reads from the URL (type and bytes) rides along for the replay.
        const parsed = toBlob(url) as { mime: string; sizeBytes: number } | null;
        const shown = url.length > 200 ? `${url.slice(0, 40)}…(${url.length})` : url;
        await add(`from data URL: ${label}${fails ? ', canvas fails' : ''}`, 'fromDataUrl', { fails }, [shown, parsed && { mime: parsed.mime, size: String(parsed.sizeBytes) }], () => fromDataUrl(url));
      }
    }
    return { description: 'The tapped notice at a file head and which media get a preview (4933c, card 0 0.134.8): file-start-tap.ts and media-preview.ts.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ fn: string; ret: string | null; calls: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`tap-preview: no step where ${what}`); };
  any('a file head opened its chat', steps.some((s) => s.fn === 'tap' && s.ret === 'true'));
  any('a file head was refused for its screen', steps.some((s) => s.fn === 'tap' && s.calls.includes('"screen-')));
  any('a preview was made from a data URL', steps.some((s) => s.fn === 'fromDataUrl' && s.ret !== 'null'));
  any('a preview was refused for a small original', steps.some((s) => s.fn === 'should' && s.ret === 'false'));
  if (steps.length < 700) problems.push(`tap-preview: only ${steps.length} steps`);
  return problems;
}
