/**
 * The support window (2729) — it looks like a chat and is a form.
 *
 * Aras (2696b/2696f): a window that looks like a chat, behind it only a
 * Forgejo issue that lands with us. Nothing is generated live and nobody
 * answers here: the person writes, sends, and gets the same fixed sentence
 * every time. The intro says so before the first word is typed — a chat look
 * that let someone wait for an answer would be a promise we do not keep.
 *
 * BUILT FROM BUILDING BLOCKS, no bubble of its own (0.1): the own message is a
 * `SettingsCard` (0.1.6) on the right, the intro and the confirmation are
 * `NoticeBox`es (0.1.12) on the left — the confirmation in the accent tone with
 * a tick, which 0.1.56 names for „something has gone out". The field is the
 * multi-line `TextField` (0.1.37), its refusal the `InlineError` under the
 * button (0.1.56).
 *
 * SINCE 2729x IT GETS ANSWERS. Each message has a ticket; the answer — from the
 * support agent, out of the manual, released by Aras — arrives later (never at
 * once) and stands under the message as a card „Aregoland-KI". The tickets and
 * answers live on this device (support-tickets.ts); opening the window fetches
 * what is waiting. Still no draft is kept.
 */
import { useEffect, useRef, useState } from "react";
import { Check, Info, Send } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import ContentLink from "./ContentLink";
import HelpLink from "./HelpLink";
import InlineError from "./InlineError";
import NoticeBox from "./NoticeBox";
import SettingsCard from "./SettingsCard";
import TextField from "./TextField";
import { SUPPORT_TEXT_MAX, sendSupportMessage, type SupportSendFailure } from "@/app/lib/support-message";
import {
  SUPPORT_TICKETS_EVENT, fetchSupportAnswers, loadSupportTickets, recordSupportTicket, type SupportTicket,
} from "@/app/lib/support-tickets";

interface SupportWindowTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

/** A message sent in this opening that the server gave no ticket for (an older server). */
interface SentMessage {
  id: number;
  text: string;
}

/**
 * The help link's own switch is not needed here: the window already sits inside
 * the Hilfe screen, which follows the help target's event into the manual
 * (HelpScreen). Calling its `onOpenHelp` (back to the Hilfe list) after that
 * would undo the jump.
 */
const NICHTS = () => {};

const FAILURE_KEY: Record<Exclude<SupportSendFailure, "too-long">, string> = {
  "rate-limited": "help.supportWindowRateLimited",
  "daily-limit": "help.supportWindowDailyLimit",
  "open-limit": "help.supportWindowOpenLimit",
  "no-session": "help.supportWindowNoSession",
  offline: "help.supportWindowOffline",
  unavailable: "help.supportWindowUnavailable",
};

export default function SupportWindowTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: SupportWindowTabProps) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState("");
  const [sent, setSent] = useState<SentMessage[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>(() => loadSupportTickets());
  // 2729ax — the newest entry is what the person came for: the thread opens at
  // its end and follows a new message or answer (the tester saw the newest card
  // cut off below the first screen).
  const verlauf = useRef<HTMLDivElement | null>(null);
  const antworten = tickets.filter((x) => x.answer).length;

  useEffect(() => {
    const refresh = () => setTickets(loadSupportTickets());
    window.addEventListener(SUPPORT_TICKETS_EVENT, refresh);
    void fetchSupportAnswers();
    return () => window.removeEventListener(SUPPORT_TICKETS_EVENT, refresh);
  }, []);

  useEffect(() => {
    const el = verlauf.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tickets.length, antworten, sent.length]);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<SupportSendFailure | null>(null);

  const tooLong = text.trim().length > SUPPORT_TEXT_MAX;
  const fieldError = tooLong || failure === "too-long" ? t("help.supportWindowTooLong", { max: SUPPORT_TEXT_MAX }) : undefined;
  const buttonError = failure && failure !== "too-long" ? t(FAILURE_KEY[failure]) : null;

  const submit = async () => {
    const message = text.trim();
    if (!message || tooLong || sending) return;
    setFailure(null);
    setSending(true);
    const result = await sendSupportMessage(message, i18n.language || "de");
    setSending(false);
    if (!result.ok) {
      // The text stays in the field — nothing typed is lost on a refusal.
      setFailure(result.reason);
      return;
    }
    if (result.ticket) recordSupportTicket(result.ticket, message);
    else setSent((prev) => [...prev, { id: prev.length, text: message }]);
    setText("");
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.supportWindow")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div ref={verlauf} className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-4`}>
        <div className="max-w-lg mx-auto space-y-3" role="log" aria-label={t("help.supportWindow")}>
          <NoticeBox tone="info" icon={<Info size={14} />} className="me-10">
            {t("help.supportWindowIntro")}
          </NoticeBox>
          {tickets.map((ticket) => (
            <div key={ticket.ticket} className="space-y-3">
              <SettingsCard padding="sm" highlighted className="ms-10">
                <p className="text-sm whitespace-pre-wrap break-words">
                  {ticket.text ?? t("help.supportWindowAskedElsewhere")}
                </p>
              </SettingsCard>
              <NoticeBox tone="accent" icon={<Check size={14} />} className="me-10">
                {t("help.supportWindowConfirmation")}
              </NoticeBox>
              {ticket.answer && (
                <SettingsCard padding="sm" className="me-10">
                  <p className="text-xs font-semibold text-fg-muted mb-1">{t("help.supportWindowAgentName")}</p>
                  <p className="text-sm whitespace-pre-wrap break-words">{ticket.answer.text}</p>
                  {/* 2729z — the how-to video of the answer's section, chosen by CC from
                      the list, never by the model; through the one link block (0.1.43). */}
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
                  {ticket.answer.video && (
                    <ContentLink href={ticket.answer.video} className="mt-2 inline-block text-sm text-accent underline" blockedClassName="mt-2 inline-block text-sm text-fg-muted">
                      {t("help.supportWindowVideo")}
                    </ContentLink>
                  )}
                </SettingsCard>
              )}
            </div>
          ))}
          {sent.map((m) => (
            <div key={`sent-${m.id}`} className="space-y-3">
              <SettingsCard padding="sm" highlighted className="ms-10">
                <p className="text-sm whitespace-pre-wrap break-words">{m.text}</p>
              </SettingsCard>
              <NoticeBox tone="accent" icon={<Check size={14} />} className="me-10">
                {t("help.supportWindowConfirmation")}
              </NoticeBox>
            </div>
          ))}
        </div>
      </div>

      <div className={`border-t border-line ${SCREEN_EDGE} py-3`}>
        <div className="max-w-lg mx-auto space-y-2">
          <TextField
            form="multiline"
            label={t("help.supportWindowFieldLabel")}
            placeholder={t("help.supportWindowPlaceholder")}
            value={text}
            onChange={(v) => {
              setText(v);
              if (failure === "too-long") setFailure(null);
            }}
            rows={2}
            maxRows={6}
            error={fieldError}
            disabled={sending}
          />
          <Button
            variant="primary"
            block
            onClick={() => void submit()}
            disabled={sending || !text.trim() || tooLong}
            aria-describedby="support-window-refusal"
          >
            <Send size={16} aria-hidden="true" />
            {sending ? t("help.supportWindowSending") : t("help.supportWindowSend")}
          </Button>
          <InlineError id="support-window-refusal">{buttonError}</InlineError>
        </div>
      </div>
    </div>
  );
}
