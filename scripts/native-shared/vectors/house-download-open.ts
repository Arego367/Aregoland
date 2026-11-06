/**
 * House cloud, slice f (N2, 4015f; card 6 part 8f): what opening a bound entry
 * decides before any byte moves, written by the web app's own functions in
 * `space-download-open.ts` (1081b, 1215c/n) — how a content is shown in the app
 * (`viewerShapeFor`: SVG as text, PDF and anything unknown not at all, never
 * handed to another app) and what this device can still show on the blob way
 * (`blobViewLimitBytes`: half the device memory the browser reports, less the
 * measured 300 MiB peak, 1 GiB when it reports none, never above the 2 GiB wall).
 *
 * The open flow's order (locked → entitlement → stream → too large → bytes →
 * locked again) runs over IndexedDB, the network and the AES and is proven end
 * to end by `tests/space-download-vault.smoke.mjs` over the adapter; its
 * decisions are the core's (`core/src/cards/house/download_open.rs`,
 * `core/tests/attack_house_download_open.rs`).
 *
 * Since 4015f these functions are adapters over the core, so writing this file
 * runs the core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_download_open.rs`).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-download-open-4015f');
  const g = globalThis as Record<string, unknown>;
  const had = Object.getOwnPropertyDescriptor(g, 'navigator');
  const setNavigator = (value: unknown) => Object.defineProperty(g, 'navigator', { value, configurable: true, writable: true });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const open = await import('../../../src/app/lib/space-download-open');
    const cases: Array<Record<string, unknown>> = [];
    const answer = (run: () => unknown): string | null => {
      try {
        return J(run());
      } catch (e) {
        // A TypeError's wording is the engine's, not a format: only its kind is kept.
        if (e instanceof TypeError) return 'throws TypeError';
        return `throws ${(e as Error).name}: ${(e as Error).message}`;
      }
    };
    const add = (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => {
      const argText = Object.fromEntries(Object.entries(args).filter(([, x]) => x !== undefined).map(([k, x]) => [k, JSON.stringify(x)]));
      cases.push({ name, fn, args: argText, ret: answer(run) });
    };

    // ── how a content is shown ──
    const mimes: unknown[] = [
      'image/png', 'IMAGE/JPEG', 'image/svg+xml', 'Image/SVG+XML; charset=utf-8', ' image/svg+xml ', 'image/', 'image',
      'video/mp4', 'video/webm;codecs=vp9', 'audio/ogg', 'AUDIO/MPEG ;x', 'text/plain', 'text/html', 'text/markdown; charset=utf-8',
      'application/json', 'application/json; charset=utf-8', 'APPLICATION/XML', 'application/xhtml+xml', 'application/pdf',
      'application/octet-stream', 'application/zip', '', '  ', ';image/png', 'imagex/png', ' video/mp4', '\tvideo/mp4\n',
      ' text/plain', '﻿text/plain', 'text/plain ', 'İmage/png', 'ımage/png', 'TEXT/PLAIN', 'ＴＥＸＴ/plain',
      null, undefined, 0, 'x;y;z', 'image/svg+xml;', 'application/json ',
    ];
    for (const m of mimes) {
      add(`shape ${JSON.stringify(m) ?? 'undefined'}`, 'viewerShapeFor', { mimeType: m }, () => open.viewerShapeFor(m as string));
    }
    for (const m of [5, true, {}, []]) {
      add(`shape of a ${typeof m} ${JSON.stringify(m)}`, 'viewerShapeFor', { mimeType: m }, () => open.viewerShapeFor(m as unknown as string));
    }

    // ── what this device can show on the blob way ──
    const GiB = 1024 ** 3;
    const memories: Array<[string, unknown]> = [
      ['no navigator', 'none'], ['no deviceMemory', 'absent'], ['0.25', 0.25], ['0.5', 0.5], ['0.75', 0.75], ['1', 1], ['2', 2], ['3', 3], ['4', 4],
      ['4.2', 4.2], ['5', 5], ['6', 6], ['8', 8], ['16', 16], ['0', 0], ['-4', -4], ['NaN', NaN], ['Infinity', Infinity],
      ['a text', '8'], ['null', null], ['tiny', 1e-9], ['0.6', 0.6], ['0.59', 0.59], ['huge', 1e300],
    ];
    for (const [label, mem] of memories) {
      if (mem === 'none') setNavigator(undefined);
      else if (mem === 'absent') setNavigator({ userAgent: 'node' });
      else setNavigator({ userAgent: 'node', deviceMemory: mem });
      const arg = mem === 'none' || mem === 'absent' || (typeof mem === 'number' && !Number.isFinite(mem)) ? { deviceMemoryLabel: label } : { deviceMemory: mem };
      add(`limit ${label}`, 'blobViewLimitBytes', { ...arg, deviceMemoryLabel: label }, () => open.blobViewLimitBytes());
    }
    add('constant BLOB_VIEW_MAX_BYTES', 'constant', { name: 'BLOB_VIEW_MAX_BYTES' }, () => open.BLOB_VIEW_MAX_BYTES);
    add('constant DOWNLOAD_STORE_ISSUE_EVENT', 'constant', { name: 'DOWNLOAD_STORE_ISSUE_EVENT' }, () => open.DOWNLOAD_STORE_ISSUE_EVENT);
    for (const [label, err] of [
      ['locked', new open.AppLockedError()], ['no entitlement', new open.NoEntitlementError()],
      ['unreachable', new open.BoundContentUnreachableError()], ['unreachable, evicted', new open.BoundContentUnreachableError(true)],
      ['too large', new open.ContentTooLargeError(3 * GiB, 2 * GiB)],
    ] as Array<[string, Error & Record<string, unknown>]>) {
      add(`error ${label}`, 'error', { label }, () => ({ name: err.name, message: err.message, wasEvicted: err.wasEvicted, sizeBytes: err.sizeBytes, limitBytes: err.limitBytes }));
    }
    void GiB;

    return {
      note: 'Card 6 house cloud, slice f (4015f): every case is one web function of space-download-open.ts with its arguments (args, each JSON text; a device memory the JSON cannot carry — no navigator, none reported, NaN, Infinity — named in deviceMemoryLabel) and its answer (ret, JSON text or "throws <name>: <message>"); the errors the flow throws with their names and members.',
      cases,
    };
  } finally {
    if (had) Object.defineProperty(g, 'navigator', had); else delete g.navigator;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  for (const shape of ['image', 'video', 'audio', 'text', 'none']) {
    if (!cases.some((c) => c.fn === 'viewerShapeFor' && c.ret === JSON.stringify(shape))) problems.push(`house-download-open: no content shown as ${shape}`);
  }
  if (!cases.some((c) => c.fn === 'blobViewLimitBytes')) problems.push('house-download-open: no blob limit');
  if (cases.length < 60) problems.push(`house-download-open: only ${cases.length} cases`);
  return problems;
}
