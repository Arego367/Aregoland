/**
 * 6381: the one fetch of a core module's .wasm (core, cards, page, MLS).
 *
 * A fetch that gets no HTTP answer at all (WebKit „TypeError: Load failed",
 * Chromium „Failed to fetch") is a short network gap, not a missing module:
 * kind2's WebKitGTK lost the MLS module's first fetch once (167 ms, every
 * other device green on the same build, the file in the asset pool). It is
 * asked again after the pauses below, as the scenario POSTs already are
 * (4485). Any HTTP answer — also an error status — goes straight to the
 * loader, which names it; only a missing answer is asked again.
 *
 * Callers keep `new URL('./wasm/…_bg.wasm', import.meta.url)` in their own
 * file, so Vite still emits the asset under its hashed name.
 */

/** The pauses before the .wasm is asked for again after a bare network error. */
export const WASM_FETCH_PAUSES_MS = [1_000, 3_000] as const;

/** Fetches a core module's .wasm; a fetch without any HTTP answer is asked again. */
export async function fetchCoreWasm(url: URL): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(url);
    } catch (e) {
      const pause = WASM_FETCH_PAUSES_MS[attempt];
      if (pause === undefined) throw e;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}
