/**
 * One request („Anliegen") as a thread (3295m, design Hilfe-Fenster-3295).
 *
 * At the top where it stands — „Wartet auf Antwort", „Beantwortet",
 * „Erledigt" (a `Badge`, 0.1.39) — and since when. Then the person's message on
 * the right with its attachments and „Diagnose" as chips and „Angekommen ·
 * <time>" under it; later the answer card „Aregoland-KI" with its time, the way
 * into the manual (2729ap) and the video (2729z), as before 3295.
 *
 * Right after the send the thread opens with „Angekommen. Die Antwort kommt
 * hierher." in place — the design drew it as a toast, but a toast is never the
 * answer to one's own action (0.1.20); the sentence stands where the person
 * looks.
 *
 * Answered: „Hat dir das geholfen?" — „Ja, erledigt" closes the request on this
 * device for good, the thread is read-only from then on. Opening the thread
 * reads its answer (the dot in the lists goes). „Aus der Liste entfernen" asks
 * twice (0.1.8) and hides the request; an answer still coming is dropped.
 */
import { useEffect, useState } from "react";
import { Activity, Check, Info, Paperclip, Plus } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Badge from "./Badge";
import Button from "./Button";
import ContentLink from "./ContentLink";
import HelpLink from "./HelpLink";
import NoticeBox from "./NoticeBox";
import SettingsCard from "./SettingsCard";
import { ConfirmDialog } from "./ui/AppDialog";
import { useSupportTickets } from "@/app/hooks/use-support-tickets";
import {
  hideSupportTicket, markSupportTicketDone, markSupportTicketRead, supportTicketStatus, supportTicketTitle, supportWhen,
} from "@/app/lib/support-tickets";

interface SupportThreadTabProps {
  ticket: string;
  /** Opened by its own send: the arrival sentence stands on top. */
  justSent?: boolean;
  onBack: () => void;
  onNewRequest: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

/**
 * The help link's own switch is not needed here: the thread already sits
 * inside the Hilfe screen, which follows the help target's event into the
 * manual (HelpScreen). Calling its `onOpenHelp` after that would undo the jump.
 */
const NICHTS = () => {};

export default function SupportThreadTab({
  ticket: id, justSent, onBack, onNewRequest, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp,
}: SupportThreadTabProps) {
  const { t } = useTranslation();
  const ticket = useSupportTickets().find((x) => x.ticket === id) ?? null;
  const [asking, setAsking] = useState(false);

  // Shown is read — also an answer that arrives while the thread is open.
  useEffect(() => {
    if (ticket?.unread) markSupportTicketRead(id);
  }, [id, ticket?.unread]);

  // Removed (here, or on a reload): nothing left to show.
  useEffect(() => {
    if (!ticket) onBack();
  }, [ticket, onBack]);
  if (!ticket) return null;

  const status = supportTicketStatus(ticket);
  // 3295b's records carried „Diagnose" among the file names; since 3295m it is its own flag.
  const diagWord = t("help.supportWindowDiagnosticsFile");
  const diag = ticket.diag || (ticket.files ?? []).includes(diagWord);
  const fileNames = (ticket.files ?? []).filter((f) => f !== diagWord);

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={supportTicketTitle(ticket) ?? t("help.supportWindowAskedElsewhere")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="max-w-lg mx-auto space-y-3">
          {justSent && (
            <NoticeBox tone="accent" icon={<Check size={14} aria-hidden="true" />}>
              {t("help.requestArrived")}
            </NoticeBox>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            <Badge tone={status === "waiting" ? "warning" : status === "answered" ? "accent" : "neutral"}>
              {t(status === "waiting" ? "help.requestBadgeWaiting" : status === "answered" ? "help.requestBadgeAnswered" : "help.requestBadgeDone")}
            </Badge>
            <span>{t("help.requestStarted", { when: supportWhen(ticket.sentAt) })}</span>
          </div>

          <div>
            <SettingsCard padding="sm" highlighted className="ms-10">
              <p className="text-sm whitespace-pre-wrap break-words">
                {ticket.text ?? t("help.supportWindowAskedElsewhere")}
              </p>
              {(fileNames.length > 0 || diag) && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {fileNames.map((f, i) => (
                    <Badge key={`${i}-${f}`} icon={Paperclip}>{f}</Badge>
                  ))}
                  {diag && <Badge icon={Activity}>{diagWord}</Badge>}
                </div>
              )}
            </SettingsCard>
            {ticket.text !== null && (
              <p className="mt-1 text-xs text-fg-muted text-end">{t("help.requestArrivedAt", { when: supportWhen(ticket.sentAt) })}</p>
            )}
          </div>

          {ticket.filesMissing ? (
            <NoticeBox tone="warning" icon={<Info size={14} aria-hidden="true" />}>
              {t("help.supportWindowFilesMissing", { count: ticket.filesMissing })}
            </NoticeBox>
          ) : null}

          {ticket.answer ? (
            <div>
              <SettingsCard padding="sm" className="me-10">
                <p className="text-xs font-semibold text-fg-muted mb-1">{t("help.supportWindowAgentName")}</p>
                <p className="text-sm whitespace-pre-wrap break-words">{ticket.answer.text}</p>
                {/* 2729ap — Aras: straight to the asked place in the app's manual. The
                    target is the section the answer came from (CC, plain text);
                    a heading the bundled manual lacks opens the file at the top. */}
                {ticket.answer.section && (
                  <HelpLink
                    file={ticket.answer.section.file}
                    section={ticket.answer.section.heading}
                    label={t("help.supportWindowManual")}
                    onOpenHelp={NICHTS}
                    className="mt-2"
                  />
                )}
                {/* 2729z — the how-to video of the answer's section, chosen by CC from
                    the list, never by the model; through the one link block (0.1.43). */}
                {ticket.answer.video && (
                  <ContentLink href={ticket.answer.video} className="mt-2 inline-block text-sm text-accent underline" blockedClassName="mt-2 inline-block text-sm text-fg-muted">
                    {t("help.supportWindowVideo")}
                  </ContentLink>
                )}
              </SettingsCard>
              <p className="mt-1 text-xs text-fg-muted">{supportWhen(ticket.answer.answeredAt)}</p>
            </div>
          ) : (
            <p className="text-sm text-fg-muted text-center">{t("help.requestWaitingLine")}</p>
          )}

          {status === "answered" && (
            <SettingsCard>
              <p className="text-sm font-semibold mb-2">{t("help.requestHelpedQuestion")}</p>
              <Button variant="primary" onClick={() => markSupportTicketDone(id)}>
                <Check size={16} aria-hidden="true" />
                {t("help.requestHelpedYes")}
              </Button>
            </SettingsCard>
          )}

          {status === "done" && (
            <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
              <p>{t("help.requestDoneNotice", { when: supportWhen(ticket.doneAt!) })}</p>
              <Button variant="secondary" size="sm" className="mt-2" onClick={onNewRequest}>
                <Plus size={16} aria-hidden="true" />
                {t("help.newRequest")}
              </Button>
            </NoticeBox>
          )}

          <div className="pt-2 text-center">
            <Button variant="ghost" onClick={() => setAsking(true)}>
              {t("help.requestRemove")}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("help.requestRemoveTitle")}
        description={t("help.requestRemoveBody")}
        confirmLabel={t("help.requestRemoveConfirm")}
        finalDescription={t("help.requestRemoveFinal")}
        variant="delete"
        onConfirm={() => hideSupportTicket(id)}
      />
    </div>
  );
}
