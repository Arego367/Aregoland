/**
 * The core's page module (4457ab; ceo 4457j, card 0.134.5): the report rules
 * of a house's public page (`core/src/page_report.rs`), built from the same
 * crate with the cargo feature `page-module`. Its own chunk and its own small
 * .wasm, fetched only when „Melden" opens — on the public page bundle, which
 * loads no card (0.134.4), and in the app. `page-report.ts` is its adapter.
 *
 * A window that reports awaits {@link loadPageCore} before it shows, so the
 * adapter can ask synchronously. Under node (smokes, the vector writer) the
 * module starts synchronously from its file on first use. Asked before it
 * stands in a browser, it throws {@link PageCoreNotReady}.
 */
import init, { initSync, page_query } from './wasm/aregoland_page.js';
import { fetchCoreWasm } from './wasm-fetch';

let ready = false;
let loading: Promise<void> | null = null;

/** The page module is not there (yet) in this page. */
export class PageCoreNotReady extends Error {
  constructor() {
    super('page report: its core module (aregoland_page) is not loaded');
    this.name = 'PageCoreNotReady';
  }
}

function nodeFs(): { readFileSync(p: URL): Uint8Array } | undefined {
  const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  return proc?.getBuiltinModule?.('node:fs') as { readFileSync(p: URL): Uint8Array } | undefined;
}

/** Instantiates the page module once per page; a failed fetch does not stick. */
export function loadPageCore(): Promise<void> {
  if (ready) return Promise.resolve();
  loading ??= (async () => {
    const fs = nodeFs();
    if (fs) initSync({ module: fs.readFileSync(new URL('./wasm/aregoland_page_bg.wasm', import.meta.url)) });
    else await init({ module_or_path: fetchCoreWasm(new URL('./wasm/aregoland_page_bg.wasm', import.meta.url)) });
    ready = true;
  })().catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}

/** Whether the module stands in this page. */
export function pageCoreReady(): boolean {
  return ready;
}

/**
 * One question: `q` and its input; the answer parsed. An error JavaScript
 * would throw comes back as that error (`TypeError`, `RangeError`).
 */
export function pageAsk<T>(q: string, input: unknown): T {
  if (!ready) {
    const fs = nodeFs();
    if (!fs) throw new PageCoreNotReady();
    initSync({ module: fs.readFileSync(new URL('./wasm/aregoland_page_bg.wasm', import.meta.url)) });
    ready = true;
  }
  let text: string;
  try {
    text = page_query(q, JSON.stringify(input));
  } catch (e) {
    const m = String((e as Error)?.message ?? e);
    if (m.includes('TypeError')) throw new TypeError(m);
    if (m.includes('RangeError')) throw new RangeError(m);
    throw e;
  }
  return JSON.parse(text) as T;
}
