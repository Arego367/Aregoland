/**
 * „Meine Anliegen" (3295m): every request of this device, „Offen" (waiting or
 * answered) above „Erledigt", newest first in each. A tap opens its thread.
 *
 * The empty state names the one reason it can have that is not „none yet"
 * (0.1.58): requests stay on the device they were written on — a second device
 * of the same person shows an empty list although there are requests.
 */
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import SettingsCard from "./SettingsCard";
import SupportRequestRow from "./SupportRequestRow";
import { supportTicketStatus } from "@/app/lib/support-tickets";
import { newestFirst, useSupportTickets } from "@/app/hooks/use-support-tickets";

interface SupportRequestsTabProps {
  onBack: () => void;
  onOpenRequest: (ticket: string) => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function SupportRequestsTab({ onBack, onOpenRequest, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: SupportRequestsTabProps) {
  const { t } = useTranslation();
  const tickets = newestFirst(useSupportTickets());
  const open = tickets.filter((x) => supportTicketStatus(x) !== "done");
  const done = tickets.filter((x) => supportTicketStatus(x) === "done");

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.myRequests")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="max-w-lg mx-auto space-y-4">
          {tickets.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-fg">{t("help.requestsEmpty")}</p>
              <p className="mt-1 text-xs text-fg-muted">{t("help.requestsEmptyWhy")}</p>
            </div>
          ) : (
            <>
              {open.length > 0 && (
                <section>
                  <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{t("help.requestsOpen")}</h3>
                  <SettingsCard padding="none">
                    {open.map((x) => <SupportRequestRow key={x.ticket} ticket={x} onOpen={() => onOpenRequest(x.ticket)} />)}
                  </SettingsCard>
                </section>
              )}
              {done.length > 0 && (
                <section>
                  <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{t("help.requestsDone")}</h3>
                  <SettingsCard padding="none">
                    {done.map((x) => <SupportRequestRow key={x.ticket} ticket={x} onOpen={() => onOpenRequest(x.ticket)} />)}
                  </SettingsCard>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
