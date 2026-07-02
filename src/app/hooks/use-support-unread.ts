import { useState, useEffect } from "react";
import { countUnreadSupportTickets, SUPPORT_UNREAD_EVENT } from "@/app/lib/supportTickets";

/**
 * 642g — Ungelesene Support-Antwort app-weit als Boolean. Der rote Punkt zieht
 * sich als durchgehende Spur vom Avatar über das Konto-Menü („Hilfe") bis in die
 * Hilfe („Meine Anliegen") und die Anliegen-Zeile durch, damit der Nutzer der
 * Spur bis zur Quelle folgen kann (Ticket #34). Reagiert same-tab auf
 * SUPPORT_UNREAD_EVENT (Hintergrund-Poll/Chat) und cross-tab auf `storage`.
 */
export function useSupportUnread(): boolean {
  const [unread, setUnread] = useState<boolean>(() => countUnreadSupportTickets() > 0);
  useEffect(() => {
    const refresh = () => setUnread(countUnreadSupportTickets() > 0);
    window.addEventListener(SUPPORT_UNREAD_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(SUPPORT_UNREAD_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return unread;
}
