import { useEffect, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Inbox, Trash2 } from "lucide-react";
import AppHeader from "./AppHeader";
import SettingsCard from "./SettingsCard";
import {
  type SupportTicket,
  loadSupportTickets,
  removeSupportTicket,
  upsertSupportTicket,
  supportTicketSubject,
} from "@/app/lib/supportTickets";

/**
 * 570b — Anliegen-Übersicht. Liste der eigenen Support-Fäden, direkt nach dem
 * Support-Chat im Hilfe-Menü. NICHT OFFENSICHTLICH: Die Liste wird ALLEIN aus den
 * lokal gemerkten Anliegen-Referenzen gebaut (Issue-Nummer + Token, supportTickets.ts) —
 * es gibt KEINE server-seitige „meine Tickets"-Abfrage, weil der Server keine
 * Nutzer-Identität kennt (Anonymität, 565/566). Status/letzte Antwort je Anliegen
 * kommen über den schmalen per-Anliegen-Check GET /support/replies (566b).
 * Antippen öffnet den Faden im Support-Chat (`onOpenTicket(issueNumber)`).
 */

const sortByUpdated = (list: SupportTicket[]): SupportTicket[] =>
  [...list].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));

const lastTeamReply = (ticket: SupportTicket) => {
  const team = ticket.messages.filter((m) => m.from === "team");
  if (!team.length) return null;
  return [...team].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))[team.length - 1];
};

const hasUnread = (ticket: SupportTicket): boolean => {
  const maxTeamId = ticket.messages
    .filter((m) => m.from === "team")
    .reduce((max, m) => Math.max(max, parseInt(m.id, 10) || 0), 0);
  return maxTeamId > ticket.lastTeamId;
};

export default function SupportTicketsTab({
  onBack,
  onOpenTicket,
  onOpenProfile,
  onOpenQRCode,
  onOpenSettings,
  onOpenHelp,
}: {
  onBack: () => void;
  onOpenTicket: (issueNumber: number) => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}) {
  const { t } = useTranslation();
  const [tickets, setTickets] = useState<SupportTicket[]>(() => sortByUpdated(loadSupportTickets()));

  // 570b: beim Öffnen jedes Anliegen einmal frisch prüfen — Status (offen/abgeschlossen)
  // und neue Team-Antworten über den schmalen per-Anliegen-Check abrufen. Schreibt das
  // Ergebnis in die gemeinsame Liste zurück (der Chat findet die Antworten dann schon vor).
  // `lastTeamId` wird hier NICHT angefasst, damit der „neue Antwort"-Punkt stehen bleibt,
  // bis das Anliegen im Chat geöffnet wurde.
  const refreshTicket = useCallback(async (ticket: SupportTicket): Promise<SupportTicket> => {
    if (!ticket.token) return ticket;
    try {
      const res = await fetch(
        `/support/replies?issue_number=${ticket.issueNumber}&token=${encodeURIComponent(ticket.token)}`,
      );
      if (!res.ok) return ticket;
      const data = await res.json();
      if (!data?.ok) return ticket;
      const replies: Array<{ id: number; body: string; created_at: string }> = Array.isArray(data.replies)
        ? data.replies
        : [];
      const nextState: "open" | "closed" = data.state === "closed" ? "closed" : "open";
      const knownTeamIds = new Set(ticket.messages.filter((m) => m.from === "team").map((m) => m.id));
      const newTeam = replies
        .filter((r) => !knownTeamIds.has(String(r.id)))
        .map((r) => ({
          id: String(r.id),
          from: "team" as const,
          text: String(r.body || ""),
          ts: r.created_at || new Date().toISOString(),
        }));
      if (newTeam.length === 0 && nextState === ticket.state) return ticket;
      const newestTs = newTeam.reduce((ts, m) => (m.ts > ts ? m.ts : ts), ticket.updatedAt);
      const merged: SupportTicket = {
        ...ticket,
        state: nextState,
        messages: [...ticket.messages, ...newTeam],
        updatedAt: newTeam.length ? newestTs : ticket.updatedAt,
      };
      upsertSupportTicket(merged);
      return merged;
    } catch {
      return ticket;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const current = loadSupportTickets();
    if (!current.length) return;
    Promise.all(current.map(refreshTicket)).then((refreshed) => {
      if (!cancelled) setTickets(sortByUpdated(refreshed));
    });
    return () => {
      cancelled = true;
    };
  }, [refreshTicket]);

  const handleRemove = (issueNumber: number) => {
    const next = removeSupportTicket(issueNumber);
    setTickets(sortByUpdated(next));
  };

  const statusLabel = (ticket: SupportTicket): string => {
    if (ticket.state === "closed") return t("help.ticketsStatusClosed");
    return ticket.messages.some((m) => m.from === "team")
      ? t("help.ticketsStatusReplied")
      : t("help.ticketsStatusWaiting");
  };
  const statusTone = (ticket: SupportTicket): string => {
    if (ticket.state === "closed") return "bg-gray-700/60 text-gray-300";
    return ticket.messages.some((m) => m.from === "team")
      ? "bg-blue-500/20 text-blue-300"
      : "bg-amber-500/20 text-amber-300";
  };

  return (
    <div className="flex flex-col h-full w-full bg-gray-900 text-white font-sans">
      <AppHeader
        title={t("help.myTickets")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-xs text-gray-500 leading-relaxed px-1">{t("help.ticketsHint")}</p>

          {tickets.length === 0 ? (
            <div className="text-center py-12">
              <div className="w-14 h-14 rounded-full bg-gray-800 flex items-center justify-center mx-auto mb-3">
                <Inbox size={24} className="text-gray-500" aria-hidden="true" />
              </div>
              <h3 className="text-sm font-bold mb-1">{t("help.ticketsEmptyHeading")}</h3>
              <p className="text-xs text-gray-500 leading-relaxed max-w-xs mx-auto">{t("help.ticketsEmptyDesc")}</p>
            </div>
          ) : (
            <SettingsCard padding="none">
              <ul>
                {tickets.map((ticket) => {
                  const subject = supportTicketSubject(ticket);
                  const reply = lastTeamReply(ticket);
                  const preview = reply ? reply.text : subject;
                  const unread = hasUnread(ticket);
                  return (
                    <li
                      key={ticket.issueNumber}
                      className="flex items-stretch border-b border-gray-700/50 last:border-0"
                    >
                      <button
                        onClick={() => onOpenTicket(ticket.issueNumber)}
                        className="flex-1 min-w-0 flex items-center gap-3 p-4 text-start hover:bg-gray-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                        aria-label={t("help.ticketsOpenAria", { number: ticket.issueNumber })}
                      >
                        {unread && (
                          <span
                            className="w-2.5 h-2.5 rounded-full bg-blue-400 shrink-0"
                            role="img"
                            aria-label={t("help.ticketsUnread")}
                          />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium text-sm">
                              {t("spaces.officialSupportTicketLabel", { number: ticket.issueNumber })}
                            </span>
                            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${statusTone(ticket)}`}>
                              {statusLabel(ticket)}
                            </span>
                          </div>
                          {(reply || subject) && (
                            <p className="text-xs text-gray-400 mt-0.5 truncate">
                              {reply ? `${t("help.ticketsLastReplyPrefix")} ${preview}` : preview}
                            </p>
                          )}
                        </div>
                        <ChevronRight size={20} className="text-gray-500 rtl-mirror shrink-0" aria-hidden="true" />
                      </button>
                      <button
                        onClick={() => handleRemove(ticket.issueNumber)}
                        className="w-12 shrink-0 flex items-center justify-center text-gray-500 hover:text-red-400 hover:bg-gray-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-red-500"
                        aria-label={t("help.ticketsRemoveAria", { number: ticket.issueNumber })}
                      >
                        <Trash2 size={18} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </SettingsCard>
          )}
        </div>
      </div>
    </div>
  );
}
