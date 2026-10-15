/**
 * The requests of this device as the screens show them (3295m): the stored
 * list, kept current through `SUPPORT_TICKETS_EVENT`, and a fetch of waiting
 * answers whenever a screen showing them opens.
 */
import { useEffect, useState } from "react";
import { SUPPORT_TICKETS_EVENT, fetchSupportAnswers, loadSupportTickets, type SupportTicket } from "@/app/lib/support-tickets";

export function useSupportTickets(): SupportTicket[] {
  const [tickets, setTickets] = useState<SupportTicket[]>(() => loadSupportTickets());
  useEffect(() => {
    const refresh = () => setTickets(loadSupportTickets());
    window.addEventListener(SUPPORT_TICKETS_EVENT, refresh);
    void fetchSupportAnswers();
    return () => window.removeEventListener(SUPPORT_TICKETS_EVENT, refresh);
  }, []);
  return tickets;
}

/** Newest first — the stored list keeps them in the order they were sent. */
export function newestFirst(list: SupportTicket[]): SupportTicket[] {
  return [...list].sort((a, b) => b.sentAt - a.sentAt);
}
