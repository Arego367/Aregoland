/**
 * „Neues Anliegen" (3295m, design Hilfe-Fenster-3295 variant C, Aras 3295i).
 *
 * Until 3295 the support window was one long thread with the field at its
 * foot, and a person who came back saw the old message and no way to start a
 * new one (Aras 3295d). Now writing is its own screen: it is ALWAYS empty when
 * it opens, and after a send the new request's thread opens — the field is
 * gone with the screen. No draft is kept.
 *
 * What goes (support-message.ts, card 2.3.9): the text — its first line is the
 * request's title on this device —, images and PDFs (2729bc), and with the
 * switch „Diagnose mitsenden" the device's recordings (3295b). Always with it:
 * app version, platform and language; the line under the switch says so.
 *
 * „Vielleicht hilft das schon": while the text grows, up to two chapters of
 * the Bedienung that speak of its words (use-bedienung.ts) — a link, never a
 * hold: „Senden" stays where it is.
 *
 * BUILT FROM BUILDING BLOCKS: field 0.1.37, the hints a `NoticeBox` (0.1.12)
 * with links, the switch a `SettingRow` (0.1.17) in a `SettingsCard` (0.1.6),
 * the refusal an `InlineError` under „Senden" (0.1.56).
 */
import { useMemo, useRef, useState } from "react";
import { BookOpen, Lightbulb, Paperclip, Send, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import Button from "./Button";
import InlineError from "./InlineError";
import NoticeBox from "./NoticeBox";
import SettingRow from "./SettingRow";
import SettingsCard from "./SettingsCard";
import TextField from "./TextField";
import {
  SUPPORT_FILE_TYPES, SUPPORT_TEXT_MAX, checkSupportFiles, newSupportRequestId, sendSupportMessage, type SupportSendFailure,
} from "@/app/lib/support-message";
import { recordSupportTicket } from "@/app/lib/support-tickets";
import { buildSupportDiagnostics, supportDiagnosticsCount } from "@/app/lib/support-diagnostics";
import { bedienungVorschlaege, useBedienungBodies, useBedienungIndex } from "@/app/hooks/use-bedienung";

interface SupportNewRequestTabProps {
  onBack: () => void;
  /** After a send: the request's ticket — the caller opens its thread. */
  onSent: (ticket: string) => void;
  /** A hint was tapped: open this chapter of the Bedienung. */
  onOpenChapter: (file: string) => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

const SUPPORT_FAILURE_KEY: Record<Exclude<SupportSendFailure, "too-long">, string> = {
  "rate-limited": "help.supportWindowRateLimited",
  "daily-limit": "help.supportWindowDailyLimit",
  "open-limit": "help.supportWindowOpenLimit",
  "no-session": "help.supportWindowNoSession",
  offline: "help.supportWindowOffline",
  unavailable: "help.supportWindowUnavailable",
  "file-type": "help.supportWindowFileType",
  "file-too-large": "help.supportWindowFileTooLarge",
  "files-too-large": "help.supportWindowFilesTooLarge",
  "file-broken": "help.supportWindowFileBroken",
};

export default function SupportNewRequestTab({
  onBack, onSent, onOpenChapter, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp,
}: SupportNewRequestTabProps) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<SupportSendFailure | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  // 3295b — read when the screen opens: what the recordings hold now. Off by default.
  const [diagCount] = useState(() => supportDiagnosticsCount());
  const [withDiag, setWithDiag] = useState(false);
  const filePicker = useRef<HTMLInputElement | null>(null);
  // 2786d — the id of the message being sent: the same message retried keeps
  // it (the server then answers with the ticket that already stands), a changed
  // text, file list or diagnostics switch gets a new one.
  const attempt = useRef<{ what: string; id: string } | null>(null);

  // „Vielleicht hilft das schon" — the chapters' texts are fetched once the
  // text is long enough to ask them anything.
  const index = useBedienungIndex();
  const asking = text.trim().length >= 7;
  const wanted = useMemo(() => (asking ? index.map((e) => e.file) : []), [asking, index]);
  const { bodies } = useBedienungBodies(index, wanted);
  const hints = useMemo(() => bedienungVorschlaege(index, bodies, text), [index, bodies, text]);

  const tooLong = text.trim().length > SUPPORT_TEXT_MAX;
  const fieldError = tooLong || failure === "too-long" ? t("help.supportWindowTooLong", { max: SUPPORT_TEXT_MAX }) : undefined;
  const buttonError = failure && failure !== "too-long" ? t(SUPPORT_FAILURE_KEY[failure]) : null;

  const addFiles = (chosen: FileList | null) => {
    if (!chosen?.length) return;
    const next = [...files, ...Array.from(chosen)];
    const refused = checkSupportFiles(next);
    if (refused) {
      setFailure(refused);
      return;
    }
    setFailure(null);
    setFiles(next);
  };
  const removeFile = (i: number) => {
    setFiles((prev) => prev.filter((_, n) => n !== i));
    if (failure?.startsWith("file")) setFailure(null);
  };

  const submit = async () => {
    const message = text.trim();
    if (!message || tooLong || sending) return;
    setFailure(null);
    setSending(true);
    const what = JSON.stringify([message, files.map((f) => [f.name, f.size, f.lastModified]), withDiag]);
    if (attempt.current?.what !== what) attempt.current = { what, id: newSupportRequestId() };
    const diagnostics = withDiag ? buildSupportDiagnostics((id) => t(`settings.diagnostics.${id}.title`)) : "";
    const result = await sendSupportMessage(message, i18n.language || "de", files, attempt.current.id, diagnostics);
    setSending(false);
    if (!result.ok) {
      // The text stays in the field — nothing typed is lost on a refusal.
      setFailure(result.reason);
      return;
    }
    // An older server gives no ticket: the request still stands on this device,
    // under an id of its own — no answer can reach it.
    const ticket = result.ticket ?? `local-${attempt.current.id}`;
    attempt.current = null;
    recordSupportTicket(ticket, message, {
      files: files.map((f) => f.name), diag: !!diagnostics, filesMissing: result.filesMissing,
    });
    onSent(ticket);
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("help.newRequest")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="max-w-lg mx-auto space-y-3">
          <p className="text-sm text-fg-muted">{t("help.newRequestIntro")}</p>

          <TextField
            form="multiline"
            label={t("help.newRequestField")}
            placeholder={t("help.newRequestPlaceholder")}
            hint={t("help.newRequestHint", { count: text.trim().length, max: SUPPORT_TEXT_MAX })}
            value={text}
            onChange={(v) => {
              setText(v);
              if (failure === "too-long") setFailure(null);
            }}
            rows={4}
            maxRows={10}
            error={fieldError}
            disabled={sending}
          />

          {hints.length > 0 && (
            <NoticeBox tone="info" icon={<Lightbulb size={14} aria-hidden="true" />}>
              <p className="font-semibold">{t("help.newRequestHints")}</p>
              <ul className="mt-1 space-y-1">
                {hints.map((e) => (
                  <li key={e.file}>
                    <button
                      type="button"
                      onClick={() => onOpenChapter(e.file)}
                      className="inline-flex items-center gap-1.5 min-h-[44px] text-accent underline text-start"
                    >
                      <BookOpen size={14} aria-hidden="true" className="shrink-0" />
                      {e.title}
                    </button>
                  </li>
                ))}
              </ul>
            </NoticeBox>
          )}

          {files.length > 0 && (
            <ul className="space-y-1" aria-label={t("help.supportWindowAttach")}>
              {files.map((f, i) => (
                <li key={`${i}-${f.name}`} className="flex items-center gap-2 text-sm min-w-0">
                  <Paperclip size={14} aria-hidden="true" className="shrink-0 text-fg-muted" />
                  <span className="truncate flex-1">{f.name}</span>
                  <span className="text-xs text-fg-muted shrink-0">{(f.size / (1024 * 1024)).toLocaleString(i18n.language || "de", { maximumFractionDigits: 1 })} MB</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => removeFile(i)}
                    disabled={sending}
                    aria-label={t("help.supportWindowRemoveFile", { name: f.name })}
                  >
                    <X size={16} aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <input
            ref={filePicker}
            type="file"
            multiple
            accept={SUPPORT_FILE_TYPES.join(",")}
            className="hidden"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button variant="secondary" block onClick={() => filePicker.current?.click()} disabled={sending} aria-describedby="support-new-attach-hint">
            <Paperclip size={16} aria-hidden="true" />
            {t("help.supportWindowAttach")}
          </Button>
          <p id="support-new-attach-hint" className="text-xs text-fg-muted">{t("help.supportWindowAttachHint")}</p>

          <SettingsCard>
            <SettingRow
              title={t("help.supportWindowDiagnostics")}
              description={
                diagCount === 0
                  ? t("help.supportWindowDiagnosticsNone")
                  : withDiag
                    ? t("help.supportWindowDiagnosticsOn", { count: diagCount })
                    : t("help.supportWindowDiagnosticsOff")
              }
              checked={withDiag && diagCount > 0}
              onChange={setWithDiag}
              disabled={sending || diagCount === 0}
            />
            <p className="mt-2 text-xs text-fg-muted">{t("help.newRequestAlwaysIncluded")}</p>
          </SettingsCard>

          <Button
            variant="primary"
            block
            onClick={() => void submit()}
            disabled={sending || !text.trim() || tooLong}
            aria-describedby="support-new-refusal"
          >
            <Send size={16} aria-hidden="true" />
            {sending ? t("help.supportWindowSending") : t("help.supportWindowSend")}
          </Button>
          {!text.trim() && <p className="text-xs text-fg-muted text-center">{t("help.newRequestWriteFirst")}</p>}
          <InlineError id="support-new-refusal">{buttonError}</InlineError>
        </div>
      </div>
    </div>
  );
}
