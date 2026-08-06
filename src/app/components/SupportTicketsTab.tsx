import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Inbox, Trash2 } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import SettingsCard from "./SettingsCard";
import {
  type SupportTicket,
  loadSupportTickets,
  dueSupportTickets,
  removeSupportTicket,
  refreshSupportTicket,
  hasUnreadReply,
  supportTicketSubject,
  supportTicketDetached,
} from "@/app/lib/supportTickets";
import Badge, { type BadgeTone } from "./Badge";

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

  // 570b: beim Öffnen frisch prüfen — Status (offen/abgeschlossen) und neue Team-
  // Antworten über den schmalen per-Anliegen-Check abrufen. Geteilte Mechanik mit dem
  // Hintergrund-Poll (App): `refreshSupportTicket` schreibt das Ergebnis in die
  // gemeinsame Liste zurück und lässt `lastTeamId` UNANGETASTET, damit der „neue
  // Antwort"-Punkt stehen bleibt, bis das Anliegen im Chat geöffnet wurde.
  //
  // 924: NUR die fälligen Anliegen (`dueSupportTickets`), höchstens fünf, und die
  // NACHEINANDER. Vorher gingen beim Öffnen ALLE gemerkten Anliegen gleichzeitig
  // raus — auf einem Gerät mit vielen Anliegen ein Anfragen-Sturm, der sich selbst
  // staute. Was gerade erst geprüft wurde, steht schon frisch in der Liste; den Rest
  // holt der Hintergrund-Abruf reihum nach.
  useEffect(() => {
    let cancelled = false;
    const due = dueSupportTickets(Date.now(), 5);
    if (!due.length) return;
    void (async () => {
      for (const tk of due) {
        await refreshSupportTicket(tk);
        if (cancelled) return;
        setTickets(sortByUpdated(loadSupportTickets()));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRemove = (issueNumber: number) => {
    const next = removeSupportTicket(issueNumber);
    setTickets(sortByUpdated(next));
  };

  // 1018l: „Faden gerissen" steht VOR allem anderen. Der Antwort-Schlüssel hat seit
  // 1018d eine 30-Tage-Frist; ist sie um, kann auf diesem Anliegen nie wieder eine
  // Antwort ankommen. Bis hierher zeigte die Liste in genau dem Fall weiter „Wartet
  // auf Antwort" — der Nutzer wartete auf etwas, das nicht mehr kommen konnte. Ein
  // stiller Faden, der wie ein lebender aussieht, ist irreführender als einer, der
  // ehrlich sagt, was mit ihm ist.
  const statusLabel = (ticket: SupportTicket): string => {
    if (supportTicketDetached(ticket)) return t("help.ticketsStatusDetached");
    if (ticket.state === "closed") return t("help.ticketsStatusClosed");
    return ticket.messages.some((m) => m.from === "team")
      ? t("help.ticketsStatusReplied")
      : t("help.ticketsStatusWaiting");
  };
  // Der Ton kommt jetzt als Baustein-Ton statt als selbst gebautes Klassen-Paar
  // (0.1.39) — dieselben drei Rollen, nur nicht mehr von Hand zusammengesetzt.
  // 1018l: „Faden gerissen" ist `neutral`, nicht `warning` — es ist nichts kaputt
  // und nichts verloren, der Verlauf steht vollständig und Schreiben führt den Faden
  // fort. Ein Warn-Ton würde einen Schaden behaupten, den es nicht gibt, und stünde
  // dazu lauter da als das „Wartet auf Antwort", das wirklich auf etwas wartet.
  const statusTone = (ticket: SupportTicket): BadgeTone => {
    if (supportTicketDetached(ticket)) return "neutral";
    if (ticket.state === "closed") return "neutral";
    return ticket.messages.some((m) => m.from === "team") ? "accent" : "warning";
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.myTickets")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">
          <p className="text-xs text-fg-muted leading-relaxed px-1">{t("help.ticketsHint")}</p>

          {tickets.length === 0 ? (
            <div className="text-center py-12">
              <div className="w-14 h-14 rounded-full bg-surface flex items-center justify-center mx-auto mb-3">
                <Inbox size={24} className="text-fg-muted" aria-hidden="true" />
              </div>
              <h3 className="text-sm font-bold mb-1">{t("help.ticketsEmptyHeading")}</h3>
              <p className="text-xs text-fg-muted leading-relaxed max-w-xs mx-auto">{t("help.ticketsEmptyDesc")}</p>
            </div>
          ) : (
            <SettingsCard padding="none">
              <ul>
                {tickets.map((ticket) => {
                  const subject = supportTicketSubject(ticket);
                  const reply = lastTeamReply(ticket);
                  const preview = reply ? reply.text : subject;
                  const unread = hasUnreadReply(ticket);
                  return (
                    <li
                      key={ticket.issueNumber}
                      className="flex items-stretch border-b border-line last:border-0"
                    >
                      <button
                        onClick={() => onOpenTicket(ticket.issueNumber)}
                        className="flex-1 min-w-0 flex items-center gap-3 p-4 text-start hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                        aria-label={t("help.ticketsOpenAria", { number: ticket.issueNumber })}
                      >
                        {unread && (
                          <span
                            className="w-2.5 h-2.5 rounded-full bg-accent shrink-0"
                            role="img"
                            aria-label={t("help.ticketsUnread")}
                          />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium text-sm">
                              {t("spaces.officialSupportTicketLabel", { number: ticket.issueNumber })}
                            </span>
                            <Badge tone={statusTone(ticket)}>{statusLabel(ticket)}</Badge>
                          </div>
                          {(reply || subject) && (
                            <p className="text-xs text-fg-muted mt-0.5 truncate">
                              {reply ? `${t("help.ticketsLastReplyPrefix")} ${preview}` : preview}
                            </p>
                          )}
                        </div>
                        <ChevronRight size={20} className="text-fg-muted rtl-mirror shrink-0" aria-hidden="true" />
                      </button>
                      <button
                        onClick={() => handleRemove(ticket.issueNumber)}
                        className="w-12 shrink-0 flex items-center justify-center text-fg-muted hover:text-danger hover:bg-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-danger"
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
