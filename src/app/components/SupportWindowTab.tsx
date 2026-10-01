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
 * NOTHING IS KEPT. What was sent shows until the window closes; there is no
 * history, no draft and no ticket list on the device.
 */
import { useState } from "react";
import { Check, Info, Send } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import InlineError from "./InlineError";
import NoticeBox from "./NoticeBox";
import SettingsCard from "./SettingsCard";
import TextField from "./TextField";
import { SUPPORT_TEXT_MAX, sendSupportMessage, type SupportSendFailure } from "@/app/lib/support-message";

interface SupportWindowTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

interface SentMessage {
  id: number;
  text: string;
}

const FAILURE_KEY: Record<Exclude<SupportSendFailure, "too-long">, string> = {
  "rate-limited": "help.supportWindowRateLimited",
  "no-session": "help.supportWindowNoSession",
  offline: "help.supportWindowOffline",
  unavailable: "help.supportWindowUnavailable",
};

export default function SupportWindowTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: SupportWindowTabProps) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState("");
  const [sent, setSent] = useState<SentMessage[]>([]);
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
    setSent((prev) => [...prev, { id: prev.length, text: message }]);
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

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-4`}>
        <div className="max-w-lg mx-auto space-y-3" role="log" aria-label={t("help.supportWindow")}>
          <NoticeBox tone="info" icon={<Info size={14} />} className="me-10">
            {t("help.supportWindowIntro")}
          </NoticeBox>
          {sent.map((m) => (
            <div key={m.id} className="space-y-3">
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
