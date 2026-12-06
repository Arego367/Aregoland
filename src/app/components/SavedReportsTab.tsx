/**
 * „Weitere Anliegen" — the reports of this device (3375bj, card 0.1.104),
 * behind the lock (ReportsGate). Every report stands here: the ones kept
 * („Für mich speichern" / „Meldung speichern", saved-reports.ts) and the ones
 * sent without a copy (only their ticket, support-tickets.ts). A row names the
 * reported, the date and what it holds, and a badge „Noch nicht gesendet" or
 * „Gesendet"; a new answer of ours puts the unread dot on it.
 *
 * A kept report opens in full: who was reported and their AL-ID, from whom,
 * the device and app state, when it was saved (to the second), the reasons,
 * the note, and the messages in their original look — each with sender,
 * sender's AL-ID and time to the second. „Jetzt an Aregoland senden" while it
 * is not sent; „Löschen" with the two-stage delete (0.1.8).
 *
 * 3384: under the list „Einstellungen fürs Melden" (ReportSettingsPanel), and
 * on a kept report „Ergänzen" → „Meldung ergänzen": the messages that stay,
 * the reasons, the note and blocking; a sent report sends the change to us on
 * its ticket (`postReportAmend`). The report then carries a row „Ergänzt".
 */
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Ban, Flag, Pencil, Send, Settings, Trash2, FileText, ShieldCheck, Share2, CheckCircle2, TriangleAlert } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import SettingsCard from "./SettingsCard";
import ListRow from "./ListRow";
import Badge from "./Badge";
import Button from "./Button";
import InlineError from "./InlineError";
import StatusDot from "./StatusDot";
import { ConfirmDialog } from "./ui/AppDialog";
import { appLocale } from "@/app/lib/clock-format";
import TextField from "./TextField";
import ReportCheckRow from "./ReportCheckRow";
import ReportSwitchRow from "./ReportSwitchRow";
import ReportSettingsPanel from "./ReportSettingsPanel";
import { blockContact, isBlocked } from "@/app/auth/contacts";
import {
  amendSavedReport, markSavedReportAmendSent, checkSavedReport, deleteSavedReport, ensureSavedReportProof, listSavedReports, markSavedReportSent, savedReportItems, savedReportMedia,
  SAVED_REPORTS_EVENT, type SavedReport, type SavedReportCheck, type SavedReportMessage,
} from "@/app/lib/saved-reports";
import {
  hideSupportTicket, loadReportTickets, markSupportTicketRead, supportWhen, SUPPORT_TICKETS_EVENT, type SupportTicket,
} from "@/app/lib/support-tickets";
import { postReport, postReportAmend, reportItems, reportKindOf, reportTimeOf, REPORT_LIMITS, REPORT_REASONS, type ReportReason } from "@/app/lib/report-send";
import ReportMessagePicker from "./ReportMessagePicker";
import { messageWhen } from "@/app/lib/message-when";
import { markedIds } from "@/app/lib/message-marks";
import { loadHistory, type StoredMessage } from "@/app/lib/chats";
import { deriveRoomId } from "@/app/auth/share";
import { loadIdentity } from "@/app/auth/identity";
import { resolveContactAlId } from "@/app/lib/app-helpers";
import { newSupportRequestId } from "@/app/lib/support-message";
import { buildReportFiles, shareReportFiles } from "@/app/lib/report-share";
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
import PageReportSheet from "./PageReportSheet";
import { pageQuote } from "@/app/lib/page-report";
import { usePageCore } from "@/app/hooks/use-page-core";

type Entry =
  | { kind: "saved"; id: string; at: number; rep: SavedReport; ticket: SupportTicket | null }
  | { kind: "sent"; id: string; at: number; ticket: SupportTicket };

function useEntries(): Entry[] | null {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const saved = await listSavedReports().catch(() => []);
      const tickets = loadReportTickets();
      const byTicket = new Map(tickets.map((x) => [x.ticket, x]));
      const out: Entry[] = saved.map((rep) => ({ kind: "saved", id: rep.id, at: rep.savedAt, rep, ticket: rep.ticket ? byTicket.get(rep.ticket) ?? null : null }));
      const kept = new Set(saved.map((r) => r.ticket).filter(Boolean));
      for (const tk of tickets) if (!kept.has(tk.ticket)) out.push({ kind: "sent", id: tk.ticket, at: tk.sentAt, ticket: tk });
      out.sort((a, b) => b.at - a.at);
      if (alive) setEntries(out);
    };
    void read();
    window.addEventListener(SAVED_REPORTS_EVENT, read);
    window.addEventListener(SUPPORT_TICKETS_EVENT, read);
    return () => {
      alive = false;
      window.removeEventListener(SAVED_REPORTS_EVENT, read);
      window.removeEventListener(SUPPORT_TICKETS_EVENT, read);
    };
  }, []);
  return entries;
}

/** Date and time to the second, in the app language (0.1.84). */
function fullTime(ms: number): string {
  return new Date(ms).toLocaleString(appLocale(), { dateStyle: "medium", timeStyle: "medium" });
}

function useContentLine() {
  const { t } = useTranslation();
  return (rep: SavedReport): string => {
    // 3400 — a page report holds no messages: the line names what was reported.
    if (rep.page) {
      const tg = rep.page.report.target;
      return tg.kind === "house" ? t("pageReport.wholeHouse") : t("pageReport.bereich", { name: tg.title ?? tg.id ?? "" });
    }
    const n = (k: SavedReportMessage["kind"]) => rep.messages.filter((m) => m.kind === k).length;
    const parts = [t("help.reportCountMessages", { count: rep.messages.length })];
    for (const [k, key] of [["photo", "reportCountPhotos"], ["voice", "reportCountVoice"], ["video", "reportCountVideos"], ["file", "reportCountFiles"]] as const) {
      if (n(k) > 0) parts.push(t(`help.${key}`, { count: n(k) }));
    }
    return parts.join(", ");
  };
}

export interface SavedReportsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
}

export default function SavedReportsTab({ onBack, ...slots }: SavedReportsTabProps) {
  const { t } = useTranslation();
  const entries = useEntries();
  const [openId, setOpenId] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const contentLine = useContentLine();
  const open = useMemo(() => entries?.find((e) => e.id === openId) ?? null, [entries, openId]);

  if (open) return <ReportView entry={open} onBack={() => setOpenId(null)} {...slots} />;
  if (settings) {
    return (
      <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
        <AppHeader title={t("chat.report.settings")} onBack={() => setSettings(false)} {...slots} />
        <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
          <div className="max-w-lg mx-auto">
            <ReportSettingsPanel onOpenHelp={slots.onOpenHelp} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={t("help.moreRequests")} onBack={onBack} {...slots} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="max-w-lg mx-auto space-y-4">
          {entries && entries.length === 0 && (
            <p className="py-8 text-center text-sm text-fg">{t("help.moreRequestsEmpty")}</p>
          )}
          {entries && entries.length > 0 && (
            <SettingsCard padding="none">
              {entries.map((e) => {
                const ticket = e.kind === "saved" ? e.ticket : e.ticket;
                const sent = e.kind === "sent" || e.rep.sentAt !== null;
                const name = e.kind === "saved" ? e.rep.target.name : e.ticket.report?.name ?? "";
                return (
                  <ListRow
                    key={e.id}
                    onClick={() => setOpenId(e.id)}
                    icon={
                      <span className="relative shrink-0 w-9 h-9 rounded-lg bg-danger-soft text-danger flex items-center justify-center">
                        <Flag size={18} aria-hidden="true" />
                        {ticket?.unread && (
                          <span className="absolute -top-0.5 -end-0.5 block w-3 h-3">
                            <StatusDot size="sm" tone="bg-accent" ariaLabel={t("help.requestUnread")} />
                          </span>
                        )}
                      </span>
                    }
                    label={t("help.reportRowTitle", { name })}
                    sublabel={[supportWhen(e.at), e.kind === "saved" ? contentLine(e.rep) : null].filter(Boolean).join(" · ")}
                    right={
                      <Badge tone={sent ? "green" : "warning"}>{sent ? t("help.reportSent") : t("help.reportNotSent")}</Badge>
                    }
                  />
                );
              })}
            </SettingsCard>
          )}
          {entries && (
            <SettingsCard padding="none">
              <ListRow
                onClick={() => setSettings(true)}
                icon={
                  <span className="shrink-0 w-9 h-9 rounded-lg bg-surface-2 text-fg-muted flex items-center justify-center">
                    <Settings size={18} aria-hidden="true" />
                  </span>
                }
                label={t("chat.report.settings")}
                sublabel={t("help.reportSettingsRowSub")}
              />
            </SettingsCard>
          )}
        </div>
      </div>
    </div>
  );
}

function MediaOf({ rep, m }: { rep: SavedReport; m: SavedReportMessage }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!m.media) return;
    let made: string | null = null;
    let alive = true;
    void savedReportMedia(rep.id, m.media.n).then((b) => {
      if (!alive || !b) return;
      made = URL.createObjectURL(b);
      setUrl(made);
    });
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [rep.id, m.media]);
  if (m.missing || !m.media) return <p className="text-xs text-fg-muted italic">{t("help.reportMediaMissing", { kind: t(`chat.report.kind.${m.kind}`) })}</p>;
  if (!url) return <p className="text-xs text-fg-muted">{t("common.loading")}</p>;
  if (m.kind === "photo") return <img src={url} alt={t("chat.report.kind.photo")} className="rounded-lg max-h-64 w-auto" />;
  if (m.kind === "video") return <video src={url} controls className="rounded-lg max-h-64 w-full" aria-label={t("chat.report.kind.video")} />;
  if (m.kind === "voice") return <audio src={url} controls className="w-full" aria-label={t("chat.report.kind.voice")} />;
  return (
    <a href={url} download={m.media.fileName ?? undefined} className="flex items-center gap-2 text-sm text-accent underline">
      <FileText size={16} aria-hidden="true" />{m.media.fileName ?? t("chat.report.kind.file")}
    </a>
  );
}

function ReportView({ entry, onBack, ...slots }: { entry: Entry; onBack: () => void } & Omit<SavedReportsTabProps, "onBack">) {
  const { t, i18n } = useTranslation();
  const pageReady = usePageCore(!!entry);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [requestId] = useState(() => newSupportRequestId());
  const [sharing, setSharing] = useState(false);
  const [shareRefusal, setShareRefusal] = useState<string | null>(null);
  // 3400 (card 0.1.104 ⑤): „Jetzt prüfen" and, for a page report, „Jetzt senden …".
  const [check, setCheck] = useState<SavedReportCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [sendPage, setSendPage] = useState(false);
  const [amending, setAmending] = useState(false);
  const ticket = entry.ticket;
  const rep = entry.kind === "saved" ? entry.rep : null;
  const sentAt = rep ? rep.sentAt : entry.at;

  useEffect(() => { if (ticket?.unread) markSupportTicketRead(ticket.ticket); }, [ticket]);
  // 3375bk — a proof not signed or not confirmed yet is completed when the report is opened.
  useEffect(() => {
    if (rep && (!rep.proof || rep.proof.confirmedAt === null)) void ensureSavedReportProof(rep).catch(() => undefined);
  }, [rep]);

  const sendNow = async () => {
    if (!rep || busy) return;
    setBusy(true);
    setRefusal(null);
    const r = await postReport({
      target: rep.target, reasons: rep.reasons.filter((x) => REPORT_REASONS.includes(x)), note: rep.note,
      items: await savedReportItems(rep), locale: i18n.language, requestId, proof: rep.proof?.fingerprint ?? null,
    });
    if (r.ok) await markSavedReportSent(rep.id, r.ticket).catch(() => undefined);
    else setRefusal(r.reason === "too-large" ? t("chat.report.refusalTooLarge") : t("chat.report.refusalOffline"));
    setBusy(false);
  };

  /** 3375bl — „Als Datei teilen": a PDF and a ZIP of the originals (report-share.ts). */
  const share = async () => {
    if (!rep || sharing) return;
    setSharing(true);
    setShareRefusal(null);
    try {
      const files = await buildReportFiles(rep, t as never, appLocale());
      await shareReportFiles(files, t("help.reportRowTitle", { name: rep.target.name }));
    } catch {
      setShareRefusal(t("help.reportShareFailed"));
    } finally {
      setSharing(false);
    }
  };

  const checkNow = async () => {
    if (!rep || checking) return;
    setChecking(true);
    setCheck(await checkSavedReport(rep).catch(() => ({ state: "offline" as const })));
    setChecking(false);
  };
  /** Date and time to the second in UTC — what „Jetzt prüfen" names. */
  const utcTime = (ms: number) => new Date(ms).toLocaleString(appLocale(), { timeZone: "UTC", dateStyle: "medium", timeStyle: "medium" });

  const remove = async () => {
    if (rep) await deleteSavedReport(rep.id);
    if (ticket) hideSupportTicket(ticket.ticket);
    onBack();
  };

  if (amending && rep) return <AmendView rep={rep} onBack={() => setAmending(false)} {...slots} />;

  const kv = (k: string, v: string | null | undefined, mono = false) => (
    <div className="grid grid-cols-[7rem_1fr] gap-2 py-1 text-sm">
      <span className="text-fg-muted">{k}</span>
      <span className={mono ? "font-mono break-all" : "break-words"}>{v || "—"}</span>
    </div>
  );

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={t("help.reportViewTitle")} onBack={onBack} {...slots} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="max-w-lg mx-auto space-y-4">
          <div>
            <Badge tone={sentAt !== null ? "green" : "warning"}>
              {sentAt !== null ? t("help.reportSentAt", { when: fullTime(sentAt) }) : t("help.reportNotSent")}
            </Badge>
          </div>

          {rep?.page ? (
            <SettingsCard>
              {kv(t("help.reportReported"), rep.page.report.target.kind === "house"
                ? t("help.reportPageHouse", { house: rep.page.report.snapshot.house })
                : t("help.reportPageBereich", { name: rep.page.report.target.title ?? rep.page.report.target.id ?? "", house: rep.page.report.snapshot.house }))}
              {kv(t("help.reportHouse"), rep.target.alId, true)}
              {rep.page.report.snapshot.url && kv(t("help.reportAddress"), rep.page.report.snapshot.url + (rep.page.report.target.id ? `#${rep.page.report.target.id}` : ""), true)}
              {rep.page.report.snapshot.host && kv(t("help.reportServedBy"), rep.page.nodeOk === null
                ? t("help.reportServedByNone", { host: rep.page.report.snapshot.host })
                : rep.page.nodeOk
                ? t("help.reportServedByOk", { host: rep.page.report.snapshot.host })
                : t("help.reportServedByBad", { host: rep.page.report.snapshot.host }))}
              {rep.page.report.snapshot.host && kv(t("help.reportLooked"), `„${pageReady ? pageQuote(rep.page.report.snapshot.data, rep.page.report.target) : ""}“`)}
              {kv(t("help.reportOwnAlId"), rep.reporter.alId, true)}
              {kv(t("help.reportDevice"), rep.device)}
              {kv(t("help.reportSavedAt"), fullTime(rep.savedAt))}
              {kv(t("help.reportReasons"), rep.page.report.reasons.map((r) => (r === "copyright" ? t("pageReport.reasonCopyright") : t(`chat.report.reason.${r}`))).join(", "))}
              {kv(t("help.reportNote"), rep.note)}
            </SettingsCard>
          ) : rep ? (
            <SettingsCard>
              {kv(t("help.reportReported"), rep.target.name)}
              {kv(t("help.reportTheirAlId"), rep.target.alId, true)}
              {kv(t("help.reportFrom"), t("chat.report.you"))}
              {kv(t("help.reportOwnAlId"), rep.reporter.alId, true)}
              {kv(t("help.reportDevice"), rep.device)}
              {kv(t("help.reportSavedAt"), fullTime(rep.savedAt))}
              {kv(t("help.reportReasons"), rep.reasons.map((r) => t(`chat.report.reason.${r}`)).join(", "))}
              {kv(t("help.reportNote"), rep.note)}
              {rep.amendedAt ? kv(t("help.reportAmended"), rep.amendSentAt
                ? t("help.reportAmendedSent", { when: fullTime(rep.amendedAt) })
                : fullTime(rep.amendedAt)) : null}
            </SettingsCard>
          ) : (
            <SettingsCard>
              {kv(t("help.reportReported"), ticket?.report?.name)}
              <p className="text-sm text-fg-muted mt-2">{t("help.reportNoCopy")}</p>
            </SettingsCard>
          )}

          {ticket?.answer && (
            <SettingsCard>
              <p className="text-sm font-semibold text-fg mb-1">{t("help.reportAnswer")}</p>
              <p className="text-sm text-fg whitespace-pre-line">{ticket.answer.text}</p>
            </SettingsCard>
          )}

          {rep && rep.messages.length > 0 && (
            <section className="flex flex-col gap-2" aria-label={t("help.reportMessages")}>
              {rep.messages.map((m, i) => (
                <div key={i} className={`max-w-[85%] rounded-2xl px-3 py-2 ${m.mine ? "self-end bg-accent-soft" : "self-start bg-surface border border-line"} ${m.reported ? "ring-2 ring-danger" : ""}`}>
                  <p className="text-[11px] text-fg-muted">
                    {m.mine ? t("chat.report.you") : m.name}
                    {m.alId ? ` · ${m.alId}` : ""} · {fullTime(m.at)}
                  </p>
                  {m.kind !== "text" && <div className="mt-1"><MediaOf rep={rep} m={m} /></div>}
                  {m.text && <p className="text-sm text-fg whitespace-pre-line break-words mt-0.5">{m.text}</p>}
                </div>
              ))}
            </section>
          )}

          {rep && (
            <SettingsCard>
              <p className="text-sm font-semibold text-fg mb-2 flex items-center gap-2">
                <ShieldCheck size={16} className="text-safe" aria-hidden="true" />{t("help.reportProofTitle")}
              </p>
              {rep.proof ? (
                <>
                  <p className="text-sm text-fg">{t("help.reportProofSigned", { alId: rep.reporter.alId ?? "—" })}</p>
                  <p className="text-sm text-fg mt-1">
                    {rep.proof.confirmedAt !== null
                      ? t("help.reportProofConfirmed", { when: fullTime(rep.proof.confirmedAt) })
                      : t("help.reportProofPending")}
                  </p>
                  <p className="text-xs font-mono text-fg-muted break-all mt-2">{rep.proof.fingerprint}</p>
                  <p className="text-xs text-fg-muted mt-2">{t("help.reportProofWhat")}</p>
                  <p className="text-xs text-fg-muted mt-2">{t("help.reportCheckFileHint")}</p>
                  <Button variant="secondary" block className="mt-3" onClick={() => void checkNow()} disabled={checking}>
                    {checking ? t("help.reportChecking") : t("help.reportCheckNow")}
                  </Button>
                  <LiveRegion tone="polite">
                    {check?.state === "ok" && (
                      <NoticeBox tone="accent" className="mt-2" icon={<CheckCircle2 size={16} aria-hidden="true" />}>
                        <span className="text-sm"><b>{t("help.reportCheckOkTitle")}</b> {t("help.reportCheckOkBody", { when: utcTime(check.since) })}</span>
                      </NoticeBox>
                    )}
                    {check?.state === "changed" && (
                      <NoticeBox tone="danger" className="mt-2" icon={<TriangleAlert size={16} aria-hidden="true" />}>
                        <span className="text-sm"><b>{t("help.reportCheckChangedTitle")}</b> {t("help.reportCheckChangedBody")}</span>
                      </NoticeBox>
                    )}
                    {check?.state === "unknown" && (
                      <NoticeBox tone="warning" className="mt-2" icon={<TriangleAlert size={16} aria-hidden="true" />}>
                        <span className="text-sm"><b>{t("help.reportCheckUnknownTitle")}</b> {t("help.reportCheckUnknownBody")}</span>
                      </NoticeBox>
                    )}
                  </LiveRegion>
                  <InlineError>{check?.state === "offline" ? t("chat.report.refusalOffline") : null}</InlineError>
                </>
              ) : (
                <p className="text-sm text-fg-muted">{t("help.reportProofNone")}</p>
              )}
            </SettingsCard>
          )}

          <div className="flex flex-col gap-2 pt-2">
            {rep && rep.sentAt === null && rep.page && (
              <Button block onClick={() => setSendPage(true)}>
                <Send size={18} aria-hidden="true" />
                {t("help.reportSendLater")}
              </Button>
            )}
            {rep && !rep.page && (
              <Button variant="secondary" block onClick={() => setAmending(true)}>
                <Pencil size={18} aria-hidden="true" />
                {t("help.reportAmend")}
              </Button>
            )}
            {rep && rep.sentAt === null && !rep.page && (
              <>
                <Button block onClick={() => void sendNow()} disabled={busy}>
                  <Send size={18} aria-hidden="true" />
                  {busy ? t("chat.report.sending") : t("help.reportSendNow")}
                </Button>
                <InlineError>{refusal}</InlineError>
              </>
            )}
            {rep && (
              <>
                <Button variant="secondary" block onClick={() => void share()} disabled={sharing}>
                  <Share2 size={18} aria-hidden="true" />
                  {sharing ? t("help.reportSharing") : t("help.reportShare")}
                </Button>
                <InlineError>{shareRefusal}</InlineError>
              </>
            )}
            <Button variant="soft" tone="danger" block onClick={() => setConfirmDelete(true)}>
              <Trash2 size={18} aria-hidden="true" />
              {t("help.reportDelete")}
            </Button>
            <Button data-device-back variant="ghost" block onClick={onBack}>
              <ArrowLeft size={18} aria-hidden="true" />
              {t("common.back")}
            </Button>
          </div>
        </div>
      </div>
      {rep?.page && (
        <PageReportSheet
          open={sendPage}
          onClose={() => setSendPage(false)}
          start={{
            house: { name: rep.page.report.snapshot.house, alHId: rep.target.alId, spaceId: rep.page.report.snapshot.data.space?.id ?? null },
            snapshot: rep.page.report.snapshot.host ? rep.page.report.snapshot : null,
            target: rep.page.report.target,
            fields: rep.page.report,
            savedId: rep.id,
          }}
        />
      )}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("help.reportDeleteTitle")}
        description={t("help.reportDeleteDesc")}
        confirmLabel={t("help.reportDelete")}
        cancelLabel={t("common.cancel")}
        variant="delete"
        finalDescription={t("help.reportDeleteFinal")}
        onConfirm={() => void remove()}
      />
    </div>
  );
}

/**
 * „Meldung ergänzen" (3384): the window's list (the kept messages, each
 * un-tickable), the reasons, the note and „… auch blockieren" — title only.
 * One button: „Änderung speichern", for a sent report „Änderung an uns
 * senden" (the change goes on the same ticket). A refusal stays under it; the
 * change itself is kept on the device already.
 */
function AmendView({ rep, onBack, ...slots }: { rep: SavedReport; onBack: () => void } & Omit<SavedReportsTabProps, "onBack">) {
  const { t, i18n } = useTranslation();
  const [keep, setKeep] = useState<boolean[]>(() => rep.messages.map(() => true));
  const [reasons, setReasons] = useState<Set<ReportReason>>(() => new Set(rep.reasons));
  const [note, setNote] = useState(rep.note);
  const blockOffered = rep.target.kind !== "group" && !!rep.target.deviceId && !isBlocked(rep.target.deviceId);
  const [block, setBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [requestId] = useState(() => newSupportRequestId());
  const sent = rep.sentAt !== null && !!rep.ticket;
  const firstName = rep.target.name.split(" ")[0];
  // 3384 — „Weitere aus dem ganzen Chat wählen": the chat with the reported person, when this device still holds it.
  const roomId = useMemo(() => {
    const me = loadIdentity()?.deviceId;
    return me && rep.target.kind !== "group" && rep.target.deviceId ? deriveRoomId(me, rep.target.deviceId) : null;
  }, [rep.target]);
  const chat = useMemo(() => (roomId ? loadHistory(roomId).filter((m) => m.type !== "call" && m.type !== "task_discussion_marker") : []), [roomId]);
  /** The chat message a kept one came from — same moment, same side. */
  const sourceOf = useMemo(() => {
    const map = new Map<number, string>();
    rep.messages.forEach((km, i) => {
      const m = chat.find((c) => reportTimeOf(c) === km.at && (c.sender === "me") === km.mine);
      if (m) map.set(i, m.id);
    });
    return map;
  }, [rep.messages, chat]);
  const reportedChatId = useMemo(() => {
    const i = rep.messages.findIndex((m) => m.reported);
    return i >= 0 ? sourceOf.get(i) ?? null : null;
  }, [rep.messages, sourceOf]);
  const [picking, setPicking] = useState(false);
  // Messages added from the chat, by chat id.
  const [added, setAdded] = useState<Set<string>>(new Set());

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const toAdd = chat.filter((m) => added.has(m.id));
    const addItems = toAdd.length
      ? await reportItems(toAdd.map((m) => ({ msg: m, senderName: m.sender === "me" ? "" : rep.target.name, senderDeviceId: m.sender === "me" ? null : rep.target.deviceId ?? null })))
      : [];
    const next = await amendSavedReport(rep.id, {
      reasons: REPORT_REASONS.filter((r) => reasons.has(r)), note, keep, add: addItems,
      alIdOf: (d) => (d ? resolveContactAlId(d) : null),
    }).catch(() => null);
    if (!next) {
      setRefusal(t("chat.report.refusalSave"));
      setBusy(false);
      return;
    }
    if (block && blockOffered) blockContact(rep.target.deviceId!);
    if (sent) {
      const r = await postReportAmend({
        ticket: rep.ticket!, target: rep.target, reasons: next.reasons, note: next.note,
        messages: next.messages, locale: i18n.language, requestId, proof: next.proof?.fingerprint ?? null,
      });
      if (!r.ok) {
        setRefusal(r.reason === "too-long" ? t("chat.report.refusalTooLong") : r.reason === "rate-limited" ? t("help.supportWindowRateLimited") : t("chat.report.refusalOffline"));
        setBusy(false);
        return;
      }
      await markSavedReportAmendSent(rep.id).catch(() => undefined);
    }
    setBusy(false);
    onBack();
  };

  /** A chat message as one line: its text, or what it is. */
  const chatLine = (m: StoredMessage): string => {
    const kind = reportKindOf(m);
    if (kind === "text") return m.text;
    const word = t(`chat.report.kind.${kind}`);
    return m.text && kind !== "voice" ? `${word} · ${m.text}` : word;
  };

  if (picking) {
    // In the chat: the kept ones that came from it, and the ones added here.
    const chosen = new Set<string>(added);
    sourceOf.forEach((cid, i) => { if (keep[i] && cid !== reportedChatId) chosen.add(cid); });
    return (
      <ReportMessagePicker
        messages={chat}
        reportedId={reportedChatId}
        chosen={chosen}
        marked={markedIds(roomId ?? "")}
        who={() => rep.target.name}
        line={chatLine}
        onCancel={() => setPicking(false)}
        onDone={(sel) => {
          // A kept message found in the chat follows its check there; every other chosen one is added.
          const fromKept = new Set(sourceOf.values());
          setKeep(keep.map((v, i) => {
            const cid = sourceOf.get(i);
            return !cid || cid === reportedChatId ? v : sel.has(cid);
          }));
          setAdded(new Set([...sel].filter((id) => !fromKept.has(id))));
          setPicking(false);
        }}
      />
    );
  }

  const toggleReason = (r: ReportReason) => setReasons((s) => {
    const n = new Set(s);
    if (n.has(r)) n.delete(r); else n.add(r);
    return n;
  });

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader title={t("help.reportAmendTitle")} onBack={onBack} {...slots} />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} ${SCREEN_BODY_TOP} pb-20`}>
        <div className="max-w-lg mx-auto flex flex-col gap-5">
          {(rep.messages.length > 0 || chat.length > 0) && (
            <section>
              <p className="text-sm font-semibold text-fg mb-2">{t("chat.report.messagesLabel")}</p>
              <div className="flex flex-col gap-1.5">
                {[
                  ...rep.messages.map((m, i) => ({ key: `k${i}`, at: m.at, row: (
                    <ReportCheckRow key={`k${i}`} on={keep[i]} onToggle={() => setKeep((k) => k.map((v, j) => (j === i ? !v : v)))}>
                      <span className="break-words">
                        <b>{m.mine ? t("chat.report.you") : m.name}:</b> {m.kind === "text" ? m.text : [t(`chat.report.kind.${m.kind}`), m.kind !== "voice" ? m.text : ""].filter(Boolean).join(" · ")}
                      </span>
                      <span className="block text-xs text-fg-muted">{messageWhen({ at: m.at, timestamp: "" })}</span>
                    </ReportCheckRow>
                  ) })),
                  ...chat.filter((m) => added.has(m.id)).map((m) => ({ key: m.id, at: reportTimeOf(m), row: (
                    <ReportCheckRow key={m.id} on onToggle={() => setAdded((a) => { const n = new Set(a); n.delete(m.id); return n; })}>
                      <span className="break-words">
                        <b>{m.sender === "me" ? t("chat.report.you") : rep.target.name}:</b> {chatLine(m)}
                      </span>
                      <span className="block text-xs text-fg-muted">{messageWhen(m)}</span>
                    </ReportCheckRow>
                  ) })),
                ].sort((a, b) => a.at - b.at).map((x) => x.row)}
              </div>
              {chat.length > 0 && (
                <Button variant="ghost" size="sm" className="mt-2 text-accent" onClick={() => setPicking(true)}>
                  {t("chat.report.pickMore")}
                </Button>
              )}
            </section>
          )}
          <section>
            <p className="text-sm font-semibold text-fg mb-2">
              {t("chat.report.reasonsLabel")} <span className="font-normal text-fg-muted">{t("chat.report.reasonsHint")}</span>
            </p>
            <div className="flex flex-col gap-1.5" role="group" aria-label={t("chat.report.reasonsLabel")}>
              {REPORT_REASONS.map((r) => (
                <ReportCheckRow key={r} on={reasons.has(r)} onToggle={() => toggleReason(r)}>{t(`chat.report.reason.${r}`)}</ReportCheckRow>
              ))}
            </div>
            <LiveRegion tone="polite">
              {reasons.has("threat") && (
                <NoticeBox tone="warning" className="mt-2" icon={<TriangleAlert size={16} />}>
                  <span className="text-sm"><b>{t("chat.report.dangerTitle")}</b> {t("chat.report.dangerBody")}</span>
                </NoticeBox>
              )}
            </LiveRegion>
          </section>
          <TextField form="multiline" rows={3} label={t("chat.report.noteLabel")} value={note} onChange={setNote} maxLength={REPORT_LIMITS.note} />
          {blockOffered && (
            <ReportSwitchRow on={block} onToggle={() => setBlock((b) => !b)} icon={<Ban size={18} />} tone="danger" label={t("chat.report.alsoBlock", { name: firstName })} />
          )}
          <div className="flex flex-col gap-2 pt-2">
            <Button block onClick={() => void save()} disabled={busy}>
              {sent ? <Send size={18} aria-hidden="true" /> : null}
              {sent ? t("help.reportAmendSend") : t("help.reportAmendSave")}
            </Button>
            <InlineError>{refusal}</InlineError>
            <Button data-device-back variant="ghost" block onClick={onBack} disabled={busy}>
              <ArrowLeft size={18} aria-hidden="true" />
              {t("common.back")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
