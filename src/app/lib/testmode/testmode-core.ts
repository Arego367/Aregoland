/**
 * The test mode's rules in the core (card 0.130, N2 step 3642bl): the third
 * WebAssembly module `aregoland_testmode` (cargo feature `test-module`,
 * `core/src/testmode/`) — the test texts between partner devices, the
 * scenario table and selection, the capabilities and the partner half's
 * decisions, the same rules a native test app runs.
 *
 * Only the test app carries it (Aras 3653a). This file is imported only by
 * test-mode files under `testmode/`, which the app reaches only through
 * `lib/test-app.ts` behind `TEST_APP` and a dynamic import — so a store
 * bundle has neither this loader nor the module (`scripts/check-store-bundle.mjs`
 * counts the .wasm as a test chunk). Its own chunk (`testmode-core`,
 * vite.config.ts).
 *
 * The test mode's start awaits {@link loadTestCore} (test-start.ts) and every
 * scenario's run does too, so the adapters can ask synchronously. Under node
 * (smokes, the vector writer) the module starts synchronously from its file on
 * first use. A page whose load failed throws {@link TestCoreNotReady} and
 * tries the load again.
 */
import init, { initSync, TestCore } from '@/app/lib/core/wasm/aregoland_testmode.js';

let core: TestCore | null = null;
let loading: Promise<void> | null = null;

/** The test module is not there (yet) in this page. */
export class TestCoreNotReady extends Error {
  constructor() {
    super('test mode: its core module (aregoland_testmode) is not loaded');
    this.name = 'TestCoreNotReady';
  }
}

/** Instantiates the test module once per page; a failed fetch does not stick. */
export function loadTestCore(): Promise<void> {
  if (core) return Promise.resolve();
  loading ??= init({ module_or_path: new URL('../core/wasm/aregoland_testmode_bg.wasm', import.meta.url) })
    .then(() => {
      core ??= new TestCore();
    })
    .catch((e: unknown) => {
      loading = null;
      throw e;
    });
  return loading;
}

/**
 * 4442: is the test module there in this page — would a question be answered?
 * chrome-laptop (06.11) lost the module's first fetch right after a reload for
 * new code; the run screen asked anyway, threw, and the app's error page stood
 * over every screen for hours (TestModeHost waits for this now).
 */
export function testCoreLoaded(): boolean {
  return core !== null;
}

/**
 * 4442: the load, asked again a few times — one lost fetch at the page's start
 * is common on a just-reloaded test device and the second try a second later
 * found the module. Resolves `true` once loaded, `false` after the last try.
 */
export async function loadTestCoreRetrying(
  tries = 4,
  gapMs = 500,
  load: () => Promise<void> = loadTestCore,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    try {
      await load();
      return true;
    } catch (err) {
      if (i === tries - 1) {
        console.warn('[testmode] the test module did not load', err);
        return false;
      }
      await wait(gapMs * (i + 1));
    }
  }
  return false;
}

function the(): TestCore {
  if (core) return core;
  // Under node from its file (node's fetch cannot load a `file:` URL).
  const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  const fs = proc?.getBuiltinModule?.('node:fs') as { readFileSync(p: URL): Uint8Array } | undefined;
  if (fs) {
    initSync({ module: fs.readFileSync(new URL('../core/wasm/aregoland_testmode_bg.wasm', import.meta.url)) });
    core = new TestCore();
    return core;
  }
  void loadTestCore().catch(() => {});
  throw new TestCoreNotReady();
}

/**
 * A number as the core reads it — `Number(n)`, what JavaScript's comparisons
 * and arithmetic made of it; `JSON.stringify` writes NaN and ±Infinity as
 * `null`, so those go as their `String()` (core/src/testmode/mod.rs).
 */
export function num(n: unknown): number | string {
  const x = Number(n);
  return Number.isFinite(x) ? x : String(x);
}

/** One question to the test mode's rules (`{q: …}`); the answer's shape is the question's. */
export function askTestCore<T>(question: { q: string } & Record<string, unknown>): T {
  return JSON.parse(the().query(JSON.stringify(question))) as T;
}

/** The core's scenario row (core/src/testmode/table.rs). */
export interface TestCoreRow {
  id: string;
  category: string;
  needs: string[];
  sections: string[];
  steps: string[];
  everyMs?: number;
}

/** The table and the vocabularies the core holds. */
export interface TestCoreRead {
  prefixes: { test: string; receipt: string; trail: string; houseInvite: string };
  categories: string[];
  capabilities: string[];
  waitingTtlMs: number;
  announceFreshMs: number;
  scenarios: TestCoreRow[];
}

let read: TestCoreRead | null = null;

/** The core's table (read once; it never changes in a page). */
export function testCoreTable(): TestCoreRead {
  read ??= JSON.parse(the().read()) as TestCoreRead;
  return read;
}
