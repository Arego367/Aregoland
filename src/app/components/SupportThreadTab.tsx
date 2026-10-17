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
 * device for good, the thread is read-only from then on. „Nein, nachfragen"
 * (3295n, Aras 3295k: in the SAME request) opens the field „Nachfrage" under
 * the answer; it goes onto the request's issue under its ticket
 * (support-message.ts), stands as „Nachgefragt · <time>", and the request
 * waits again — the next answer lands under it. Opening the thread
 * reads its answer (the dot in the lists goes). „Aus der Liste entfernen" asks
 * twice (0.1.8) and hides the request; an answer still coming is dropped.
 *
 * 3303o (Aras 3303n): a waiting request has „Anliegen schließen" — one
 * confirm, then its issue is closed on the server (`closeSupportRequest`; CC
 * stops the agent and the draft) and it stands as „Erledigt", readable. „Ja,
 * erledigt" closes the issue the same way. A request from before 3295n knows
 * no issue: it is closed on this device only. A refusal keeps it open and
 * says why.
 */
import { useEffect, useRef, useState } from "react";
import { Activity, Check, CircleCheck, Info, Paperclip, Plus, Send } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Badge from "./Badge";
import Button from "./Button";
import ContentLink from "./ContentLink";
import HelpLink from "./HelpLink";
import InlineError from "./InlineError";
import NoticeBox from "./NoticeBox";
import SettingsCard from "./SettingsCard";
import TextField from "./TextField";
import { ConfirmDialog } from "./ui/AppDialog";
import { useSupportTickets } from "@/app/hooks/use-support-tickets";
import {
  hideSupportTicket, markSupportTicketDone, markSupportTicketRead, recordSupportFollowup, supportTicketStatus,
  supportTicketTitle, supportWhen, type SupportAnswer,
} from "@/app/lib/support-tickets";
import {
  SUPPORT_FAILURE_KEY, SUPPORT_TEXT_MAX, closeSupportRequest, newSupportRequestId, sendSupportFollowup, type SupportSendFailure,
} from "@/app/lib/support-message";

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

/** One answer „Aregoland-KI" with its time, the way into the manual and the video. */
function AnswerCard({ answer }: { answer: SupportAnswer }) {
  const { t } = useTranslation();
  return (
    <div>
      <SettingsCard padding="sm" className="me-10">
        <p className="text-xs font-semibold text-fg-muted mb-1">{t("help.supportWindowAgentName")}</p>
        <p className="text-sm whitespace-pre-wrap break-words">{answer.text}</p>
        {/* 2729ap — Aras: straight to the asked place in the app's manual. The
            target is the section the answer came from (CC, plain text);
            a heading the bundled manual lacks opens the file at the top. */}
        {answer.section && (
          <HelpLink
            file={answer.section.file}
            section={answer.section.heading}
            label={t("help.supportWindowManual")}
            onOpenHelp={NICHTS}
            className="mt-2"
          />
        )}
        {/* 2729z — the how-to video of the answer's section, chosen by CC from
            the list, never by the model; through the one link block (0.1.43). */}
        {answer.video && (
          <ContentLink href={answer.video} className="mt-2 inline-block text-sm text-accent underline" blockedClassName="mt-2 inline-block text-sm text-fg-muted">
            {t("help.supportWindowVideo")}
          </ContentLink>
        )}
      </SettingsCard>
      <p className="mt-1 text-xs text-fg-muted">{supportWhen(answer.answeredAt)}</p>
    </div>
  );
}

export default function SupportThreadTab({
  ticket: id, justSent, onBack, onNewRequest, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp,
}: SupportThreadTabProps) {
  const { t } = useTranslation();
  const ticket = useSupportTickets().find((x) => x.ticket === id) ?? null;
  const [asking, setAsking] = useState(false);
  // 3295n — „Nein, nachfragen": the field under the answer (null = closed).
  const [followup, setFollowup] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<SupportSendFailure | null>(null);
  // 2786d — the same follow-up retried keeps its id: the server writes one comment.
  const attempt = useRef<{ what: string; id: string } | null>(null);
  // 3303o — „Anliegen schließen" (the confirm) and closing on the server.
  const [askClose, setAskClose] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeFailure, setCloseFailure] = useState<SupportSendFailure | null>(null);

  /** Closes the request: its issue first, then here. `true` when it is closed. */
  const close = async (): Promise<boolean> => {
    if (closing || !ticket) return false;
    setClosing(true);
    setCloseFailure(null);
    const r = ticket.issue ? await closeSupportRequest(id, ticket.issue) : { ok: true as const };
    setClosing(false);
    if (!r.ok) {
      setCloseFailure(r.reason);
      return false;
    }
    markSupportTicketDone(id);
    return true;
  };

  const sendFollowup = async () => {
    const text = (followup ?? "").trim();
    if (!text || sending || !ticket?.issue) return;
    setSending(true);
    setFailure(null);
    if (attempt.current?.what !== text) attempt.current = { what: text, id: newSupportRequestId() };
    const r = await sendSupportFollowup(id, ticket.issue, text, attempt.current.id);
    setSending(false);
    if (!r.ok) {
      // The text stays in the field — nothing typed is lost on a refusal.
      setFailure(r.reason);
      return;
    }
    attempt.current = null;
    recordSupportFollowup(id, text);
    setFollowup(null);
  };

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

          {ticket.answer ? <AnswerCard answer={ticket.answer} /> : (
            <p className="text-sm text-fg-muted text-center">{t("help.requestWaitingLine")}</p>
          )}

          {/* 3295n — the follow-ups in the same request, each with its answer. */}
          {ticket.followups?.map((f, i) => (
            <div key={`${i}-${f.sentAt}`} className="space-y-3">
              <div>
                <SettingsCard padding="sm" highlighted className="ms-10">
                  <p className="text-sm whitespace-pre-wrap break-words">{f.text}</p>
                </SettingsCard>
                <p className="mt-1 text-xs text-fg-muted text-end">{t("help.followupSentAt", { when: supportWhen(f.sentAt) })}</p>
              </div>
              {f.answer ? <AnswerCard answer={f.answer} /> : (
                <p className="text-sm text-fg-muted text-center">{t("help.requestWaitingLine")}</p>
              )}
            </div>
          ))}

          {status === "answered" && (
            followup === null ? (
              <SettingsCard>
                <p className="text-sm font-semibold mb-2">{t("help.requestHelpedQuestion")}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" onClick={() => void close()} disabled={closing} aria-describedby="support-close-refusal">
                    <Check size={16} aria-hidden="true" />
                    {t("help.requestHelpedYes")}
                  </Button>
                  {/* A request from before 3295n (or an older server) knows no issue: its follow-up is a new request. */}
                  <Button variant="secondary" onClick={() => (ticket.issue ? setFollowup("") : onNewRequest())}>
                    {t("help.requestHelpedNo")}
                  </Button>
                </div>
                <InlineError id="support-close-refusal">{closeFailure && !askClose ? t(SUPPORT_FAILURE_KEY[closeFailure === "too-long" ? "unavailable" : closeFailure]) : null}</InlineError>
              </SettingsCard>
            ) : (
              <div className="space-y-2">
                <TextField
                  form="multiline"
                  label={t("help.followupField")}
                  value={followup}
                  onChange={(v) => {
                    setFollowup(v);
                    setFailure(null);
                  }}
                  rows={3}
                  maxRows={8}
                  error={followup.trim().length > SUPPORT_TEXT_MAX ? t("help.supportWindowTooLong", { max: SUPPORT_TEXT_MAX }) : undefined}
                  disabled={sending}
                  autoFocus
                />
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    onClick={() => void sendFollowup()}
                    disabled={sending || !followup.trim() || followup.trim().length > SUPPORT_TEXT_MAX}
                    aria-describedby="support-followup-refusal"
                  >
                    <Send size={16} aria-hidden="true" />
                    {sending ? t("help.supportWindowSending") : t("help.supportWindowSend")}
                  </Button>
                  <Button variant="secondary" onClick={() => { setFollowup(null); setFailure(null); }} disabled={sending}>
                    {t("common.cancel")}
                  </Button>
                </div>
                <InlineError id="support-followup-refusal">{failure ? t(SUPPORT_FAILURE_KEY[failure === "too-long" ? "unavailable" : failure]) : null}</InlineError>
              </div>
            )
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

          {status === "waiting" && (
            <div className="pt-2 text-center">
              <Button variant="secondary" onClick={() => { setCloseFailure(null); setAskClose(true); }}>
                <CircleCheck size={16} aria-hidden="true" />
                {t("help.requestClose")}
              </Button>
            </div>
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

      <ConfirmDialog
        open={askClose}
        onOpenChange={(o) => { setAskClose(o); if (!o) setCloseFailure(null); }}
        title={t("help.requestCloseTitle")}
        description={t("help.requestCloseBody")}
        confirmLabel={t("help.requestCloseConfirm")}
        busy={closing}
        closeOnConfirm={false}
        error={closeFailure ? t(SUPPORT_FAILURE_KEY[closeFailure === "too-long" ? "unavailable" : closeFailure]) : null}
        onConfirm={() => { void close().then((ok) => { if (ok) setAskClose(false); }); }}
      />
    </div>
  );
}
