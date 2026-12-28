/**
 * 7185 (card 0.134.5): the start module's bytes, asked for by the first script
 * of the page. The core stands before the app's own code (`main.tsx`), and its
 * module is the largest file of the start: fetched only when `core/index.ts`
 * had run, it waited for the foundation chunk and the vault first. Here the
 * browser fetches and compiles it beside them, off the main thread; starting
 * the core on the store stays where it was, after the restore and the vault.
 *
 * A file of its own in the chunk `main` stands on (vite.config.ts): it imports
 * nothing but the fetch, so nothing of the app runs before the vault.
 */
import { fetchCoreWasm } from './wasm-fetch';

type Compiled = WebAssembly.Module | Response;

let compiling: Promise<Compiled> | null = null;

async function compile(): Promise<Compiled> {
  // `new URL(…, import.meta.url)`: Vite emits the .wasm as an asset and puts
  // its hashed name here.
  const answer = await fetchCoreWasm(new URL('./wasm/aregoland_core_bg.wasm', import.meta.url));
  // Anything out of the ordinary goes to the glue as it came: it names a
  // missing file and knows the slower way for a wrong content type.
  const type = answer.headers.get('Content-Type')?.split(';')[0].trim();
  if (!answer.ok || type !== 'application/wasm' || typeof WebAssembly.compileStreaming !== 'function') return answer;
  return WebAssembly.compileStreaming(answer);
}

/** Starts the fetch without waiting; a failure is answered to whoever takes it. */
export function prepareCoreModule(): void {
  compiling ??= compile();
  compiling.catch(() => {});
}

/** The module for the glue's `init`; after a failure the next caller fetches anew. */
export function takeCoreModule(): Promise<Compiled> {
  const taken = compiling ?? compile();
  compiling = null;
  return taken;
}
