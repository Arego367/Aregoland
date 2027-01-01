/**
 * The report window for a house's public page, in the app (3400, card 0.1.104
 * ④). It is the chat's report window (ReportSheet.tsx) with three changes:
 * in place of the message list stands what is reported from the page — the
 * Bereich, the house, the node that served it and its words —; the person
 * chooses who gets it („Der Gründer von <Haus>", ticked; „Aregoland",
 * unticked, Q255 A); „auch blockieren" falls away.
 *
 * It opens three ways: from a public page („Als Beweis speichern" › „In der
 * App öffnen", the report travels in the address fragment, PageReportHandover),
 * from „Häuser entdecken" („Melden", the house's page fetched from its node),
 * and from a kept page report („Jetzt senden …").
 *
 * „Für mich speichern" keeps it signed with the person's AL-ID
 * (saved-reports.ts `savePageReport`, the proof over the page report);
 * „Meldung speichern" keeps it without sending. To the founder it goes through
 * the house's node (`POST /report` there) and never names who reports; to us
 * through `POST /support/report` with the target `space`.
 */
import { pageSectionName } from "@/app/lib/page-section-name";
import { usePageCore } from "@/app/hooks/use-page-core";
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Flag, Lock, Send, TriangleAlert, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import Button from "@/app/components/Button";
import NoticeBox from "@/app/components/NoticeBox";
import LiveRegion from "@/app/components/LiveRegion";
import InlineError from "@/app/components/InlineError";
import TextField from "@/app/components/TextField";
import { ToggleTrack } from "@/app/components/Toggle";
import ReportCheckRow from "@/app/components/ReportCheckRow";
import { newSupportRequestId } from "@/app/lib/support-message";
import { REPORT_LIMITS, REPORT_REASONS, postReport, type ReportReason, type ReportSendResult } from "@/app/lib/report-send";
import { ensureSavedReportProof, getSavedReport, markSavedReportSent, savePageReport } from "@/app/lib/saved-reports";
import { loadAlId, loadIdentity } from "@/app/auth/identity";
import { getEditionInfo } from "@/app/lib/edition-version";
import { sendReportToNode } from "@/app/lib/page-report-net";
import {
  PAGE_REPORT_LIMITS, PAGE_REPORT_REASONS, nodeReportBody, pageQuote, platformPagePart, verifyNodeProof,
  type PageReport, type PageReportReason, type PageReportTarget, type PageSnapshot,
} from "@/app/lib/page-report";

/** Where the window starts: the house, what of it is reported, and what was already said. */
export interface PageReportStart {
  house: { name: string; alHId: string | null; spaceId: string | null };
  /** The page as its node served it — null when the house has no page in hand (search without a node page). */
  snapshot: PageSnapshot | null;
  target: PageReportTarget;
  fields?: Partial<Pick<PageReport, "reasons" | "note" | "name" | "goodFaith" | "contact">>;
  /** A kept report sent from „Meine Meldungen": it is not kept twice. */
  savedId?: string | null;
}

export interface PageReportSheetProps {
  open: boolean;
  onClose: () => void;
  start: PageReportStart | null;
}

type Phase =
  | { kind: "form" }
  | { kind: "sending" }
  | { kind: "sent"; founder: boolean; us: boolean; saved: boolean }
  | { kind: "saved" };

/** The quote shortened for the window; the copy keeps it whole. */
function short(text: string, max = 280): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** 4457ab: shows once the page module (its rules) stands — loaded when a report starts. */
export default function PageReportSheet(props: PageReportSheetProps) {
  const ready = usePageCore(!!props.start);
  return ready ? <PageReportSheetBody {...props} /> : null;
}

function PageReportSheetBody({ open, onClose, start }: PageReportSheetProps) {
  const { t, i18n } = useTranslation();
  const snapshot = start?.snapshot ?? null;
  const fromNode = !!snapshot?.data.node_proof;

  const [reasons, setReasons] = useState<Set<PageReportReason>>(new Set());
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const [goodFaith, setGoodFaith] = useState(false);
  const [toFounder, setToFounder] = useState(true);
  const [toUs, setToUs] = useState(false);
  const [keep, setKeep] = useState(true);
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [refusal, setRefusal] = useState<string | null>(null);
  const requestId = useRef(newSupportRequestId());
  const savedId = useRef<string | null>(null);
  const savedProof = useRef<string | null>(null);

  useEffect(() => {
    if (!open || !start) return;
    setReasons(new Set(start.fields?.reasons ?? []));
    setNote(start.fields?.note ?? "");
    setName(start.fields?.name ?? "");
    setGoodFaith(start.fields?.goodFaith ?? false);
    setToFounder(!!start.snapshot?.data.node_proof);
    setToUs(!start.snapshot?.data.node_proof);
    setKeep(!start.savedId);
    setPhase({ kind: "form" });
    setRefusal(null);
    requestId.current = newSupportRequestId();
    savedId.current = start.savedId ?? null;
    savedProof.current = null;
    // Only on opening — a half-filled report is not reset.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const quote = useMemo(() => (snapshot && start ? pageQuote(snapshot.data, start.target) : ""), [snapshot, start]);
  if (!start) return null;
  const house = start.house.name;
  const targetWord = start.target.kind === "house"
    ? t("pageReport.wholeHouse")
    : t("pageReport.bereich", { name: pageSectionName(start.target, t) });

  const toggle = (r: PageReportReason) => setReasons((s) => {
    const next = new Set(s);
    if (next.has(r)) next.delete(r); else next.add(r);
    return next;
  });
  const noRecipient = !(fromNode && toFounder) && !toUs;

  /** The report as the copy holds it. Without a page in hand it has an empty one. */
  const report = (): PageReport => ({
    snapshot: snapshot ?? { url: "", host: "", slug: "", house, seenAt: Date.now(), data: { space: { name: house, id: start.house.spaceId ?? undefined, al_h_id: start.house.alHId } } },
    target: start.target,
    reasons: PAGE_REPORT_REASONS.filter((r) => reasons.has(r)),
    note, name, goodFaith, contact: start.fields?.contact ?? "",
  });

  const refusalText = (r: Extract<ReportSendResult, { ok: false }>["reason"] | "page-limit"): string => {
    if (r === "page-limit") return t("pageReport.refusalPageLimit");
    if (r === "rate-limited") return t("help.supportWindowRateLimited");
    if (r === "no-session") return t("help.supportWindowNoSession");
    return t("chat.report.refusalOffline");
  };

  const keepOnDevice = async (): Promise<string> => {
    if (savedId.current) {
      const kept = await getSavedReport(savedId.current);
      savedProof.current = kept?.proof?.fingerprint ?? null;
      return savedId.current;
    }
    const edition = await getEditionInfo().catch(() => null);
    const r = report();
    const saved = await savePageReport({
      report: r,
      nodeOk: snapshot ? await verifyNodeProof(snapshot.data) : null,
      reporter: { alId: loadAlId(), deviceId: loadIdentity()?.deviceId ?? null },
      device: [edition?.system ?? "Web", edition?.version].filter(Boolean).join(" · "),
    });
    savedId.current = saved.id;
    // Signed and confirmed best-effort: a copy that cannot reach us now is kept anyway.
    const proven = await ensureSavedReportProof(saved).catch(() => saved);
    savedProof.current = proven.proof?.fingerprint ?? null;
    return saved.id;
  };

  const send = async () => {
    if (phase.kind === "sending" || noRecipient) return;
    setRefusal(null);
    setPhase({ kind: "sending" });
    let id: string | null = null;
    if (keep || start.savedId) {
      try { id = await keepOnDevice(); } catch { id = null; }
    }
    const r = report();
    let ticket: string | null = null;
    if (fromNode && toFounder && snapshot) {
      const status = await sendReportToNode(`https://${snapshot.host}`, nodeReportBody(r));
      if (status !== 202) {
        setRefusal(refusalText(status === 429 ? "page-limit" : "offline"));
        setPhase({ kind: "form" });
        return;
      }
    }
    if (toUs) {
      const sent = await postReport({
        target: { kind: "space", name: house },
        reasons: REPORT_REASONS.filter((x) => reasons.has(x as ReportReason)),
        note,
        items: [],
        locale: i18n.language,
        requestId: requestId.current,
        proof: savedProof.current,
        page: {
          part: snapshot ? platformPagePart(r) : null,
          extraReasons: reasons.has("copyright") ? ["copyright"] : [],
          name, goodFaith,
          // 3400at: the house, so Aras' „yes" in CC raises THIS house's age rating.
          house: { space_id: start.house.spaceId, al_h_id: start.house.alHId },
        },
      });
      if (!sent.ok) {
        setRefusal(refusalText(sent.reason));
        setPhase({ kind: "form" });
        return;
      }
      ticket = sent.ticket;
    }
    if (id) await markSavedReportSent(id, ticket).catch(() => undefined);
    setPhase({ kind: "sent", founder: fromNode && toFounder, us: toUs, saved: !!id });
  };

  /** „Meldung speichern": kept on this device, nothing goes anywhere. */
  const saveOnly = async () => {
    if (phase.kind === "sending") return;
    setRefusal(null);
    setPhase({ kind: "sending" });
    try {
      await keepOnDevice();
    } catch {
      setRefusal(t("chat.report.refusalSave"));
      setPhase({ kind: "form" });
      return;
    }
    setPhase({ kind: "saved" });
  };

  const who = (founder: boolean, us: boolean) =>
    founder && us ? t("pageReport.whoBoth") : founder ? t("pageReport.whoFounder") : t("pageReport.whoUs");
  const title = t("pageReport.title");

  return (
    <AdaptiveSheet
      open={open}
      onClose={onClose}
      dismissable={phase.kind !== "sending"}
      size="md"
      padding="none"
      className="flex flex-col overflow-hidden"
      ariaLabel={title}
    >
      {phase.kind === "sent" ? (
        <div className="flex flex-col items-center text-center gap-3 px-6 py-8">
          <span className="w-14 h-14 rounded-full bg-safe-soft text-safe flex items-center justify-center" aria-hidden="true">
            <CheckCircle2 size={30} />
          </span>
          <DialogTitle className="text-lg font-bold text-fg">{t("chat.report.sentTitle")}</DialogTitle>
          <p className="text-sm text-fg-muted">{t("pageReport.sentTo", { who: who(phase.founder, phase.us) })}</p>
          {phase.saved && <p className="text-sm text-fg-muted">{t("chat.report.sentCopy")}</p>}
          <Button block className="mt-2" onClick={onClose}>{t("chat.report.done")}</Button>
        </div>
      ) : phase.kind === "saved" ? (
        <div className="flex flex-col items-center text-center gap-3 px-6 py-8">
          <span className="w-14 h-14 rounded-full bg-warning-soft text-warning flex items-center justify-center" aria-hidden="true">
            <Lock size={28} />
          </span>
          <DialogTitle className="text-lg font-bold text-fg">{t("chat.report.savedTitle")}</DialogTitle>
          <p className="text-sm text-fg-muted">{t("chat.report.savedWhere")}</p>
          <p className="text-sm text-fg-muted">{t("chat.report.savedLock")}</p>
          <Button block className="mt-2" onClick={onClose}>{t("chat.report.done")}</Button>
        </div>
      ) : (
        <>
          <header className="shrink-0 px-5 pt-4 pb-3 border-b border-line flex items-start gap-3">
            <span className="shrink-0 w-9 h-9 rounded-lg bg-danger-soft text-danger flex items-center justify-center" aria-hidden="true">
              <Flag size={18} />
            </span>
            <div className="flex-1 min-w-0">
              <DialogTitle className="text-base font-bold text-fg">{title}</DialogTitle>
              <p className="text-xs text-fg-muted mt-0.5">
                {snapshot ? t("pageReport.introFrom", { host: snapshot.host }) : t("pageReport.introNoPage")}
              </p>
            </div>
            <Button variant="ghost" size="icon" onClick={onClose} className="text-fg-muted -me-2" aria-label={t("common.cancel")}
              disabled={phase.kind === "sending"}>
              <X size={20} aria-hidden="true" />
            </Button>
          </header>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-5">
            <section className="rounded-lg border-s-4 border-danger bg-surface-2 px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">{t("pageReport.whatLabel")}</p>
              <p className="text-sm font-semibold text-fg mt-0.5 break-words">{targetWord}</p>
              <p className="text-xs text-fg-muted break-words">
                {snapshot ? t("pageReport.servedBy", { house, host: snapshot.host }) : [house, start.house.alHId].filter(Boolean).join(" · ")}
              </p>
              {quote && <p className="text-sm text-fg mt-1 break-words">„{short(quote)}“</p>}
            </section>

            <p className="flex items-start gap-2 text-xs text-fg-muted">
              <TriangleAlert size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>{t("pageReport.seenHint")}</span>
            </p>

            <section>
              <p className="text-sm font-semibold text-fg mb-2">
                {t("chat.report.reasonsLabel")} <span className="font-normal text-fg-muted">{t("chat.report.reasonsHint")}</span>
              </p>
              <div className="flex flex-col gap-1.5" role="group" aria-label={t("chat.report.reasonsLabel")}>
                {PAGE_REPORT_REASONS.map((r) => (
                  <ReportCheckRow key={r} on={reasons.has(r)} onToggle={() => toggle(r)}>
                    {r === "copyright" ? t("pageReport.reasonCopyright") : t(`chat.report.reason.${r}`)}
                  </ReportCheckRow>
                ))}
              </div>
              <LiveRegion tone="polite">
                {reasons.has("threat") && (
                  <NoticeBox tone="danger" className="mt-2">
                    <span className="text-sm"><b>{t("chat.report.dangerTitle")}</b> {t("chat.report.dangerBody")}</span>
                  </NoticeBox>
                )}
              </LiveRegion>
              {reasons.has("copyright") && (
                <div className="mt-3 space-y-2">
                  <p className="text-xs text-fg-muted">{t("pageReport.copyrightHint")}</p>
                  <TextField label={t("pageReport.nameLabel")} value={name} onChange={setName} maxLength={PAGE_REPORT_LIMITS.name} autoComplete="name" />
                  <ReportCheckRow on={goodFaith} onToggle={() => setGoodFaith((g) => !g)}>{t("pageReport.goodFaith")}</ReportCheckRow>
                </div>
              )}
            </section>

            <section>
              <p className="text-sm font-semibold text-fg mb-2">{t("pageReport.recipientsLabel")}</p>
              <div className="flex flex-col gap-1.5" role="group" aria-label={t("pageReport.recipientsLabel")}>
                {fromNode && (
                  <ReportCheckRow on={toFounder} onToggle={() => setToFounder((v) => !v)}>
                    <span className="block">{t("pageReport.toFounder", { house })}</span>
                    <span className="block text-xs text-fg-muted">{t("pageReport.toFounderHint")}</span>
                  </ReportCheckRow>
                )}
                <ReportCheckRow on={toUs} onToggle={() => setToUs((v) => !v)}>
                  <span className="block">{t("pageReport.toUs")}</span>
                  <span className="block text-xs text-fg-muted">{t("pageReport.toUsHint")}</span>
                </ReportCheckRow>
              </div>
            </section>

            <TextField
              form="multiline"
              rows={3}
              label={t("chat.report.noteLabel")}
              value={note}
              onChange={setNote}
              maxLength={REPORT_LIMITS.note}
            />

            {!start.savedId && (
              <button
                type="button"
                role="switch"
                aria-checked={keep}
                onClick={() => setKeep((k) => !k)}
                className="w-full flex items-center gap-3 min-h-[56px] px-3 py-2 rounded-xl border border-line bg-surface text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="shrink-0 w-9 h-9 rounded-lg bg-warning-soft text-warning flex items-center justify-center" aria-hidden="true">
                  <Lock size={18} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-fg">{t("chat.report.keep")}</span>
                  <span className="block text-xs text-fg-muted">{t("pageReport.keepHint")}</span>
                </span>
                <ToggleTrack checked={keep} />
              </button>
            )}
          </div>

          <footer className="shrink-0 border-t border-line px-5 pt-3 pb-[calc(0.75rem_+_env(safe-area-inset-bottom))] flex flex-col gap-2">
            <Button block onClick={() => void send()} disabled={phase.kind === "sending" || noRecipient}>
              <Send size={18} aria-hidden="true" />
              {phase.kind === "sending" ? t("chat.report.sending") : t("chat.report.send")}
            </Button>
            {noRecipient && <p className="text-xs text-fg-muted">{t("pageReport.noRecipient")}</p>}
            <InlineError>{refusal}</InlineError>
            <div className="grid grid-cols-2 gap-2">
              {!start.savedId && (
                <Button variant="soft" tone="warning" onClick={() => void saveOnly()} disabled={phase.kind === "sending"}>
                  <Lock size={18} aria-hidden="true" />
                  {t("chat.report.save")}
                </Button>
              )}
              <Button variant="secondary" onClick={onClose} disabled={phase.kind === "sending"} className={start.savedId ? "col-span-2" : undefined}>
                {t("common.cancel")}
              </Button>
            </div>
          </footer>
        </>
      )}
    </AdaptiveSheet>
  );
}
