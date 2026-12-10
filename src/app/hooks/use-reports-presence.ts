/**
 * 3375bj — whether this device holds any report and whether an answer to one
 * is unread: the „Meine Meldungen" row asks this (0.1.104 — absent with no
 * report, the dot for an unread answer, never a count).
 *
 * 6137 (Vision 1B.2B.3G): a report is a kept copy; only a house's report can
 * reach us and bring an answer, so only its ticket can put the dot.
 */
import { useEffect, useState } from "react";
import { listSavedReports, SAVED_REPORTS_EVENT } from "@/app/lib/saved-reports";
import { loadReportTickets, SUPPORT_TICKETS_EVENT } from "@/app/lib/support-tickets";

export function useReportsPresence(): { any: boolean; unread: boolean } {
  const [state, setState] = useState({ any: false, unread: false });
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const saved = await listSavedReports().catch(() => []);
      const pageTickets = new Set(saved.filter((r) => r.page && r.ticket).map((r) => r.ticket));
      const unread = loadReportTickets().some((t) => t.unread && pageTickets.has(t.ticket));
      if (alive) setState({ any: saved.length > 0, unread });
    };
    void read();
    window.addEventListener(SAVED_REPORTS_EVENT, read);
    window.addEventListener(SUPPORT_TICKETS_EVENT, read);
    return () => {
      alive = false;
      window.removeEventListener(SAVED_REPORTS_EVENT, read);
      window.removeEventListener(SUPPORT_TICKETS_EVENT, read);
    };
  }, []);
  return state;
}
