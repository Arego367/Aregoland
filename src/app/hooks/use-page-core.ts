/**
 * Whether the page module (`core/page-core.ts`, 4457ab, card 0.134.5) stands
 * — loading it when `wanted` turns true, so a report window shows only once
 * its rules are there. Never loaded before something is reported (the public
 * page loads no card and this small module only on „Melden").
 */
import { useEffect, useState } from "react";
import { loadPageCore, pageCoreReady } from "@/app/lib/core/page-core";

export function usePageCore(wanted = true): boolean {
  const [ready, setReady] = useState(pageCoreReady);
  useEffect(() => {
    if (!wanted || ready) return;
    let live = true;
    loadPageCore().then(
      () => { if (live) setReady(true); },
      (e: unknown) => console.warn("[page-report] the page module did not load", e),
    );
    return () => { live = false; };
  }, [wanted, ready]);
  return ready;
}
