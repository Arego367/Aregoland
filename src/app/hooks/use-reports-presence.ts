/**
 * 3375bj — whether this device holds any report (saved, or sent without a
 * copy) and whether an answer to one is unread: the „Weitere Anliegen" row
 * asks this (0.1.104 — absent with no report, the dot for an unread answer,
 * never a count).
 */
import { useEffect, useState } from "react";
import { hasSavedReports, SAVED_REPORTS_EVENT } from "@/app/lib/saved-reports";
import { loadReportTickets, SUPPORT_TICKETS_EVENT } from "@/app/lib/support-tickets";

export function useReportsPresence(): { any: boolean; unread: boolean } {
  const [state, setState] = useState(() => {
    const tickets = loadReportTickets();
    return { any: tickets.length > 0, unread: tickets.some((t) => t.unread) };
  });
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const tickets = loadReportTickets();
      const saved = await hasSavedReports().catch(() => false);
      if (alive) setState({ any: saved || tickets.length > 0, unread: tickets.some((t) => t.unread) });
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
