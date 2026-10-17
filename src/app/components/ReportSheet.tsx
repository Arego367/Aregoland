/**
 * The report window — „Melden" an Aregoland (3375bi, card 0.1.104, sheet
 * Melden-3375). Opened from the chat's ⋮ menu („Melden" / „Gruppe melden"),
 * from a message of somebody else („Nachricht melden") and from a contact's
 * profile („<Vorname> melden").
 *
 * NOTHING IS REQUIRED (Aras 3375au): „Meldung senden" works with no reason, no
 * message and no text — there is not always time to look. Everything in the
 * window is a choice: the earlier messages (the 5 before a reported message
 * ticked, older ones on demand, each one un-tickable), the reasons (several at
 * once; „Drohung oder Gefahr" shows the 110/112 notice), a note, and blocking
 * the person at the same time. The buttons stand in a footer outside the
 * scroll area, never scrolled away. A refusal stands under „Meldung senden"
 * (0.1.56); a sent report gives way to the confirmation (no toast).
 *
 * „Für mich speichern" (on by default) keeps the report on this device with
 * every original (saved-reports.ts, 3375bj); „Meldung speichern" keeps it
 * without sending — to send later from „Weitere Anliegen", or never.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Ban, Check, CheckCircle2, Flag, Lock, Send, TriangleAlert, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { AdaptiveSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import Button from "@/app/components/Button";
import NoticeBox from "@/app/components/NoticeBox";
import InlineError from "@/app/components/InlineError";
import TextField from "@/app/components/TextField";
import { ToggleTrack } from "@/app/components/Toggle";
import { cn } from "@/app/components/ui/utils";
import type { StoredMessage } from "@/app/lib/chats";
import { blockContact } from "@/app/auth/contacts";
import { newSupportRequestId } from "@/app/lib/support-message";
import {
  REPORT_NOTE_MAX, REPORT_REASONS, postReport, reportItems, reportKindOf,
  type ReportItem, type ReportMessage, type ReportReason, type ReportSendResult, type ReportTarget,
} from "@/app/lib/report-send";
import { ensureSavedReportProof, markSavedReportSent, saveReport } from "@/app/lib/saved-reports";
import { resolveContactAlId } from "@/app/lib/app-helpers";
import { loadAlId, loadIdentity } from "@/app/auth/identity";
import { getEditionInfo } from "@/app/lib/edition-version";

/** How many messages before a reported one are ticked at the start (0.1.104). */
const EARLIER_TICKED = 5;

export interface ReportSheetProps {
  open: boolean;
  onClose: () => void;
  target: ReportTarget;
  /** The person's first name for the sentences („Jonas erfährt nicht …"); the group's name for a group. */
  firstName: string;
  /** The chat's messages, oldest first. */
  history: ReadonlyArray<StoredMessage>;
  /** The reported message (a message report). */
  reported?: StoredMessage | null;
  /** Whose a message of somebody else is — name and Aregoland-ID as this device knows them. */
  senderOf: (m: StoredMessage) => { name: string; deviceId: string | null };
  /** „<Vorname> auch blockieren" is offered (a person, not yet blocked). */
  canBlock: boolean;
  /** After blocking from here — the chat leaves, as „Blockieren" in the menu does. */
  onBlocked?: () => void;
}

type Phase =
  | { kind: "form" }
  | { kind: "sending" }
  | { kind: "sent"; blocked: boolean; saved: boolean }
  | { kind: "saved"; blocked: boolean };

/** A message as one line of the list: its text, or its kind („Foto", „Sprachnachricht"). */
function useMessageLine() {
  const { t } = useTranslation();
  return (m: StoredMessage): string => {
    const kind = reportKindOf(m);
    if (kind === "text") return m.text;
    const word = t(`chat.report.kind.${kind}`);
    return m.text && kind !== "voice" ? `${word} · ${m.text}` : word;
  };
}

/** A row of the check list (0.1.38 whole-row tap, square check — several at once). */
function CheckRow({ on, onToggle, children }: { on: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onToggle}
      className={cn(
        "w-full flex items-center gap-3 min-h-[44px] px-3 py-2 rounded-lg border text-sm text-start transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
        on ? "bg-accent-soft border-accent/40 text-fg" : "bg-surface border-line text-fg hover:bg-surface-2",
      )}
    >
      <span className="flex-1 min-w-0">{children}</span>
      <span
        aria-hidden="true"
        className={cn(
          "shrink-0 w-5 h-5 rounded-md border flex items-center justify-center",
          on ? "bg-accent border-accent text-accent-fg" : "border-line-strong",
        )}
      >
        {on && <Check size={14} />}
      </span>
    </button>
  );
}

export default function ReportSheet(props: ReportSheetProps) {
  const { open, onClose, target, firstName, history, reported, senderOf, canBlock, onBlocked } = props;
  const { t, i18n } = useTranslation();
  const line = useMessageLine();

  // The messages a person can add: everything before the reported one (or the
  // whole chat for a person or group) that is a message — no call rows.
  const earlier = useMemo(() => {
    const list = history.filter((m) => m.type !== "call" && m.type !== "task_discussion_marker");
    const i = reported ? list.findIndex((m) => m.id === reported.id) : list.length;
    return list.slice(0, i < 0 ? list.length : i);
  }, [history, reported]);

  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [reasons, setReasons] = useState<Set<ReportReason>>(new Set());
  const [note, setNote] = useState("");
  const [block, setBlock] = useState(false);
  const [keep, setKeep] = useState(true);
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [refusal, setRefusal] = useState<string | null>(null);
  // The same report retried keeps its id: a retry after a timeout gets the ticket that stands.
  const requestId = useRef(newSupportRequestId());
  // A report kept before a refused send is not kept twice on a retry.
  const savedId = useRef<string | null>(null);
  // 3375bk — the kept copy's fingerprint goes with the report, so we can say it is unchanged.
  const savedProof = useRef<string | null>(null);

  // Every opening starts fresh: the 5 before a reported message ticked, nothing else.
  useEffect(() => {
    if (!open) return;
    setTicked(new Set(reported ? earlier.slice(-EARLIER_TICKED).map((m) => m.id) : []));
    setShowAll(false);
    setReasons(new Set());
    setNote("");
    setBlock(false);
    setKeep(true);
    setPhase({ kind: "form" });
    setRefusal(null);
    requestId.current = newSupportRequestId();
    savedId.current = null;
    savedProof.current = null;
    // Only on opening — later changes of the chat do not reset a half-filled report.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const shown = showAll ? earlier : earlier.slice(-EARLIER_TICKED);
  const hiddenCount = earlier.length - shown.length;
  const tickedCount = earlier.filter((m) => ticked.has(m.id)).length;
  const blockOffered = canBlock && target.kind !== "group";

  const title = target.kind === "message"
    ? t("chat.report.titleMessage")
    : target.kind === "group" ? t("chat.report.titleGroup") : t("chat.report.titlePerson", { name: target.name });

  const toggle = <T,>(set: Set<T>, v: T): Set<T> => {
    const next = new Set(set);
    if (next.has(v)) next.delete(v); else next.add(v);
    return next;
  };

  const refusalText = (r: Extract<ReportSendResult, { ok: false }>["reason"]): string => {
    if (r === "too-large") return t("chat.report.refusalTooLarge");
    if (r === "too-long") return t("chat.report.refusalTooLong");
    if (r === "rate-limited" || r === "daily-limit" || r === "open-limit") return t("chat.report.refusalLimit");
    if (r === "no-session") return t("help.supportWindowNoSession");
    return t("chat.report.refusalOffline");
  };

  /** The ticked messages and the reported one, as the report carries them. */
  const chosen = (): ReportMessage[] => {
    const out: ReportMessage[] = [];
    for (const m of earlier) {
      if (!ticked.has(m.id)) continue;
      const who = m.sender === "me" ? { name: "", deviceId: null } : senderOf(m);
      out.push({ msg: m, senderName: who.name, senderDeviceId: who.deviceId });
    }
    if (reported) {
      const who = senderOf(reported);
      out.push({ msg: reported, senderName: who.name, senderDeviceId: who.deviceId, reported: true });
    }
    return out;
  };

  const keepOnDevice = async (items: ReportItem[]): Promise<string> => {
    if (savedId.current) return savedId.current;
    const edition = await getEditionInfo().catch(() => null);
    const saved = await saveReport({
      target,
      targetAlId: target.deviceId ? resolveContactAlId(target.deviceId) : null,
      reasons: REPORT_REASONS.filter((x) => reasons.has(x)),
      note,
      items,
      alIdOf: (id) => (id ? resolveContactAlId(id) : null),
      reporter: { alId: loadAlId(), deviceId: loadIdentity()?.deviceId ?? null },
      device: [edition?.system ?? "Web", edition?.version].filter(Boolean).join(" · "),
    });
    savedId.current = saved.id;
    // Signed and confirmed best-effort: a report that cannot reach us now is kept anyway.
    const proven = await ensureSavedReportProof(saved, items).catch(() => saved);
    savedProof.current = proven.proof?.fingerprint ?? null;
    return saved.id;
  };

  const blockNow = (): boolean => {
    const blocked = blockOffered && block && !!target.deviceId;
    if (blocked) blockContact(target.deviceId!);
    return blocked;
  };

  const send = async () => {
    if (phase.kind === "sending") return;
    setRefusal(null);
    setPhase({ kind: "sending" });
    const items = await reportItems(chosen());
    let id: string | null = null;
    if (keep) {
      try { id = await keepOnDevice(items); } catch { id = null; }
    }
    const r = await postReport({
      target,
      reasons: REPORT_REASONS.filter((x) => reasons.has(x)),
      note,
      items,
      locale: i18n.language,
      requestId: requestId.current,
      proof: savedProof.current,
    });
    if (!r.ok) {
      setRefusal(refusalText(r.reason));
      setPhase({ kind: "form" });
      return;
    }
    if (id) await markSavedReportSent(id, r.ticket).catch(() => undefined);
    // Blocked only once the report stands — a failed send blocks nobody.
    setPhase({ kind: "sent", blocked: blockNow(), saved: !!id });
  };

  /** „Meldung speichern": kept on this device, nothing goes to us. */
  const saveOnly = async () => {
    if (phase.kind === "sending") return;
    setRefusal(null);
    setPhase({ kind: "sending" });
    try {
      await keepOnDevice(await reportItems(chosen()));
    } catch {
      setRefusal(t("chat.report.refusalSave"));
      setPhase({ kind: "form" });
      return;
    }
    setPhase({ kind: "saved", blocked: blockNow() });
  };

  const finish = () => {
    const blocked = (phase.kind === "sent" || phase.kind === "saved") && phase.blocked;
    onClose();
    if (blocked) onBlocked?.();
  };

  return (
    <AdaptiveSheet
      open={open}
      onClose={phase.kind === "sent" || phase.kind === "saved" ? finish : onClose}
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
          <p className="text-sm text-fg-muted">
            {target.kind === "group" ? t("chat.report.sentBodyGroup") : t("chat.report.sentBody", { name: firstName })}
          </p>
          <p className="text-sm text-fg-muted">{t("chat.report.sentWhere")}</p>
          {phase.saved && <p className="text-sm text-fg-muted">{t("chat.report.sentCopy")}</p>}
          {phase.blocked && <p className="text-sm text-fg">{t("chat.report.sentBlocked", { name: target.name })}</p>}
          <Button block className="mt-2" onClick={finish}>{t("chat.report.done")}</Button>
        </div>
      ) : phase.kind === "saved" ? (
        <div className="flex flex-col items-center text-center gap-3 px-6 py-8">
          <span className="w-14 h-14 rounded-full bg-warning-soft text-warning flex items-center justify-center" aria-hidden="true">
            <Lock size={28} />
          </span>
          <DialogTitle className="text-lg font-bold text-fg">{t("chat.report.savedTitle")}</DialogTitle>
          <p className="text-sm text-fg-muted">{t("chat.report.savedWhere")}</p>
          <p className="text-sm text-fg-muted">{t("chat.report.savedLock")}</p>
          {phase.blocked && <p className="text-sm text-fg">{t("chat.report.sentBlocked", { name: target.name })}</p>}
          <Button block className="mt-2" onClick={finish}>{t("chat.report.done")}</Button>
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
                {target.kind === "group" ? t("chat.report.introGroup") : t("chat.report.intro", { name: firstName })}
              </p>
            </div>
            <Button variant="ghost" size="icon" onClick={onClose} className="text-fg-muted -me-2" aria-label={t("common.cancel")}
              disabled={phase.kind === "sending"}>
              <X size={20} aria-hidden="true" />
            </Button>
          </header>

          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-5">
            {reported && (
              <div className="rounded-lg border-s-4 border-danger bg-surface-2 px-3 py-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">{t("chat.report.reportedLabel")}</p>
                <p className="text-sm text-fg mt-0.5 break-words">
                  {reported.sender !== "me" && <b>{senderOf(reported).name}: </b>}
                  {line(reported)}
                </p>
              </div>
            )}

            {earlier.length > 0 && (
              <section>
                <p className="text-sm font-semibold text-fg mb-2">
                  {reported ? t("chat.report.earlierLabel") : t("chat.report.messagesLabel")}
                </p>
                <div className="flex flex-col gap-1.5">
                  {shown.map((m) => (
                    <CheckRow key={m.id} on={ticked.has(m.id)} onToggle={() => setTicked((s) => toggle(s, m.id))}>
                      <span className="break-words">
                        <b>{m.sender === "me" ? t("chat.report.you") : senderOf(m).name}:</b> {line(m)}
                      </span>
                      <span className="text-xs text-fg-muted ms-1">{m.timestamp}</span>
                    </CheckRow>
                  ))}
                </div>
                {hiddenCount > 0 && (
                  <Button variant="ghost" size="sm" className="mt-2 text-accent" onClick={() => setShowAll(true)}>
                    {t("chat.report.showOlder", { count: hiddenCount })}
                  </Button>
                )}
              </section>
            )}

            <p className="flex items-start gap-2 text-xs text-fg-muted">
              <TriangleAlert size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {reported
                  ? t("chat.report.readableMessage", { count: tickedCount })
                  : tickedCount > 0
                    ? t("chat.report.readableMessages", { count: tickedCount })
                    : target.kind === "group" ? t("chat.report.readableNoneGroup") : t("chat.report.readableNone")}
              </span>
            </p>

            <section>
              <p className="text-sm font-semibold text-fg mb-2">
                {t("chat.report.reasonsLabel")} <span className="font-normal text-fg-muted">{t("chat.report.reasonsHint")}</span>
              </p>
              <div className="flex flex-col gap-1.5" role="group" aria-label={t("chat.report.reasonsLabel")}>
                {REPORT_REASONS.map((r) => (
                  <CheckRow key={r} on={reasons.has(r)} onToggle={() => setReasons((s) => toggle(s, r))}>
                    {t(`chat.report.reason.${r}`)}
                  </CheckRow>
                ))}
              </div>
              {reasons.has("threat") && (
                <NoticeBox tone="warning" className="mt-2" icon={<TriangleAlert size={16} />}>
                  <span className="text-sm"><b>{t("chat.report.dangerTitle")}</b> {t("chat.report.dangerBody")}</span>
                </NoticeBox>
              )}
            </section>

            <TextField
              form="multiline"
              rows={3}
              label={t("chat.report.noteLabel")}
              value={note}
              onChange={setNote}
              maxLength={REPORT_NOTE_MAX}
            />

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
                <span className="block text-xs text-fg-muted">
                  {target.kind === "group" ? t("chat.report.keepHintGroup") : t("chat.report.keepHint", { name: firstName })}
                </span>
              </span>
              <ToggleTrack checked={keep} />
            </button>

            {blockOffered && (
              <button
                type="button"
                role="switch"
                aria-checked={block}
                onClick={() => setBlock((b) => !b)}
                className="w-full flex items-center gap-3 min-h-[56px] px-3 py-2 rounded-xl border border-line bg-surface text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="shrink-0 w-9 h-9 rounded-lg bg-danger-soft text-danger flex items-center justify-center" aria-hidden="true">
                  <Ban size={18} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-fg">{t("chat.report.alsoBlock", { name: firstName })}</span>
                  <span className="block text-xs text-fg-muted">{t("chat.report.alsoBlockHint")}</span>
                </span>
                <ToggleTrack checked={block} />
              </button>
            )}
          </div>

          <footer className="shrink-0 border-t border-line px-5 pt-3 pb-[calc(0.75rem_+_env(safe-area-inset-bottom))] flex flex-col gap-2">
            <Button block onClick={() => void send()} disabled={phase.kind === "sending"}>
              <Send size={18} aria-hidden="true" />
              {phase.kind === "sending" ? t("chat.report.sending") : t("chat.report.send")}
            </Button>
            <InlineError>{refusal}</InlineError>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="soft" tone="warning" onClick={() => void saveOnly()} disabled={phase.kind === "sending"}>
                <Lock size={18} aria-hidden="true" />
                {t("chat.report.save")}
              </Button>
              <Button variant="secondary" onClick={onClose} disabled={phase.kind === "sending"}>
                {t("common.cancel")}
              </Button>
            </div>
          </footer>
        </>
      )}
    </AdaptiveSheet>
  );
}
