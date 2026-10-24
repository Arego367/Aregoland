/**
 * The reports about a house's public page that reached this founder device
 * (3400, page-reports.ts) — read when the house is shown and again whenever
 * one arrives.
 */
import { useEffect, useState } from "react";
import { loadPageReports, PAGE_REPORTS_EVENT, type FounderPageReport } from "@/app/lib/page-reports";
import { CARDS_CORE_READY_EVENT } from "@/app/lib/core/app-core";

export function usePageReports(spaceId: string | null | undefined, enabled: boolean): FounderPageReport[] {
  const [list, setList] = useState<FounderPageReport[]>(() => (spaceId && enabled ? loadPageReports(spaceId) : []));
  useEffect(() => {
    if (!spaceId || !enabled) { setList([]); return; }
    const read = () => setList(loadPageReports(spaceId));
    read();
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ spaceId?: string }>).detail;
      if (!d?.spaceId || d.spaceId === spaceId) read();
    };
    window.addEventListener(PAGE_REPORTS_EVENT, on);
    // The list is in the core's cards module (card 0.134.5): read once it stands.
    window.addEventListener(CARDS_CORE_READY_EVENT, read);
    return () => {
      window.removeEventListener(PAGE_REPORTS_EVENT, on);
      window.removeEventListener(CARDS_CORE_READY_EVENT, read);
    };
  }, [spaceId, enabled]);
  return list;
}
