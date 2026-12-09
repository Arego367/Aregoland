/**
 * The report window — „Melden" an Aregoland (3375bi, card 0.1.104, sheet
 * Melden-3375). Opened from the chat's ⋮ menu („Melden" / „Gruppe melden"),
 * from a message of somebody else („Nachricht melden") and from a contact's
 * profile („<Vorname> melden").
 *
 * NOTHING IS REQUIRED (Aras 3375au): „Meldung senden" works with no reason, no
 * message and no text — there is not always time to look. Everything in the
 * window is a choice: the messages (the 5 before a reported message ticked,
 * each one un-tickable, with its date and time as a date; any other of the
 * whole chat through „Weitere aus dem ganzen Chat wählen", the chat in a
 * selection state, ReportMessagePicker.tsx, 3384), the reasons (several at
 * once; „Drohung oder Gefahr" shows the 110/112 notice), a note, and blocking
 * the person at the same time. The buttons stand in a footer outside the
 * scroll area, never scrolled away. A refusal stands under „Meldung senden"
 * (0.1.56); a sent report gives way to the confirmation (no toast).
 *
 * „Für mich speichern" (on by default) keeps the report on this device with
 * every original (saved-reports.ts, 3375bj); „Meldung speichern" keeps it
 * without sending — to send later from „Weitere Anliegen", or never.
 *
 * QUICK FIRST (3384, Aras 3384w): the window opens with only the buttons —
 * and, for a reported message, its quote. „Meldung senden" there sends with
 * the defaults of „Einstellungen fürs Melden" (report-settings.ts): the
 * message and the 5 before it, a copy kept. The pencil beside it opens the
 * whole window as described above; its gear opens those settings, its
 * „Abbrechen" goes back to the quick view.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Ban, CheckCircle2, Lock, Pencil, Send, Settings, TriangleAlert } from "lucide-react";
import { createPortal } from "react-dom";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "@/app/components/AppHeader";
import { PageBar, PageBarRow } from "@/app/components/PageBar";
import { useTranslation } from "@/i18n/react";
import Button from "@/app/components/Button";
import NoticeBox from "@/app/components/NoticeBox";
import LiveRegion from "@/app/components/LiveRegion";
import InlineError from "@/app/components/InlineError";
import TextField from "@/app/components/TextField";
import ReportCheckRow from "@/app/components/ReportCheckRow";
import ReportSwitchRow from "@/app/components/ReportSwitchRow";
import ReportSettingsPanel from "@/app/components/ReportSettingsPanel";
import ReportMessagePicker from "@/app/components/ReportMessagePicker";
import { messageWhen } from "@/app/lib/message-when";
import { markedIds } from "@/app/lib/message-marks";
import { loadReportSettings, type ReportSettings } from "@/app/lib/report-settings";
import { reportsLoaded, reportsReady } from "@/app/lib/reports-core";
import { isAppLockActive } from "@/app/auth/app-lock";
import { hasReportsPin } from "@/app/auth/reports-pin";
import type { StoredMessage } from "@/app/lib/chats";
import { blockContact } from "@/app/auth/contacts";
import { newSupportRequestId } from "@/app/lib/support-message";
import {
  REPORT_LIMITS, REPORT_REASONS, postReport, reportItems, reportKindOf,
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
  /** To the manual from „Einstellungen fürs Melden" (its „Mehr zum Melden"); without it the link is not shown. */
  onOpenHelp?: () => void;
  /** The chat's room — its marked messages are offered as „Markierte (n)" (message-marks.ts). */
  roomId?: string | null;
  /** The one app header's account menu (0.1.1) — the report is a page of its own (5812bt, 0.1.124). */
  onOpenProfile?: () => void;
  onOpenQRCode?: () => void;
  onOpenSettings?: () => void;
}

/** What the window shows while it is a form: the quick view, the whole window, its settings, or the chat to choose from. */
type View = "quick" | "full" | "settings" | "pick";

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

/** The reported message as a quote — the quick view keeps it (Q279), the whole window too. */
function QuoteBox({ label, who, text }: { label: string; who: string | null; text: string }) {
  return (
    <div className="rounded-lg border-s-4 border-danger bg-surface-2 px-3 py-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">{label}</p>
      <p className="text-sm text-fg mt-0.5 break-words">
        {who && <b>{who}: </b>}
        {text}
      </p>
    </div>
  );
}

export default function ReportSheet(props: ReportSheetProps) {
  const { open, onClose, target, firstName, history, reported, senderOf, canBlock, onBlocked, onOpenHelp, roomId, onOpenProfile, onOpenQRCode, onOpenSettings } = props;
  const { t, i18n } = useTranslation();
  const line = useMessageLine();

  // 3384: every message of the chat can go along — older or newer than the
  // reported one, years back (no call rows). `earlier` are the ones before it.
  const all = useMemo(() => history.filter((m) => m.type !== "call" && m.type !== "task_discussion_marker"), [history]);
  const earlier = useMemo(() => {
    const i = reported ? all.findIndex((m) => m.id === reported.id) : all.length;
    return all.slice(0, i < 0 ? all.length : i);
  }, [all, reported]);

  const [ticked, setTicked] = useState<Set<string>>(new Set());
  // The rows of „Nachrichten mitschicken": what was ever chosen in this report — an un-ticked row stays until the window closes.
  const [listed, setListed] = useState<Set<string>>(new Set());
  const [reasons, setReasons] = useState<Set<ReportReason>>(new Set());
  const [note, setNote] = useState("");
  const [block, setBlock] = useState(false);
  const [keep, setKeep] = useState(true);
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [view, setView] = useState<View>("quick");
  // The settings as they stood when the gear was tapped — what changed there is taken over on the way back.
  const settingsBefore = useRef<ReportSettings | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  // The same report retried keeps its id: a retry after a timeout gets the ticket that stands.
  const requestId = useRef(newSupportRequestId());
  // A report kept before a refused send is not kept twice on a retry.
  const savedId = useRef<string | null>(null);
  // 3375bk — the kept copy's fingerprint goes with the report, so we can say it is unchanged.
  const savedProof = useRef<string | null>(null);

  /** The 5 before a reported message, when the settings send them along. */
  const defaultTicks = (s: ReportSettings) => new Set(reported && s.sendEarlier ? earlier.slice(-EARLIER_TICKED).map((m) => m.id) : []);

  // Every opening starts fresh from the settings, in the quick view.
  useEffect(() => {
    if (!open) return;
    const s = loadReportSettings();
    setTicked(defaultTicks(s));
    setListed(defaultTicks(s));
    setReasons(new Set());
    setNote("");
    setBlock(false);
    setKeep(s.keepCopy);
    setPhase({ kind: "form" });
    setView("quick");
    setRefusal(null);
    requestId.current = newSupportRequestId();
    savedId.current = null;
    savedProof.current = null;
    // The settings live in the core's cards module (card 0.134.5): opened
    // before it stood, the sheet started from „nothing along" and takes the
    // person's settings once they are known.
    if (reportsLoaded()) return;
    let gone = false;
    void reportsReady().then(() => {
      if (gone) return;
      const now = loadReportSettings();
      setTicked(defaultTicks(now));
      setListed((l) => new Set([...l, ...defaultTicks(now)]));
      setKeep(now.keepCopy);
    });
    return () => { gone = true; };
    // Only on opening — later changes of the chat do not reset a half-filled report.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const shown = all.filter((m) => m.id !== reported?.id && (listed.has(m.id) || ticked.has(m.id)));
  const pickable = all.some((m) => m.id !== reported?.id);
  const tickedCount = all.filter((m) => m.id !== reported?.id && ticked.has(m.id)).length;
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
    if (r === "rate-limited") return t("help.supportWindowRateLimited");
    if (r === "no-session") return t("help.supportWindowNoSession");
    return t("chat.report.refusalOffline");
  };

  /** The ticked messages and the reported one, as the report carries them. */
  const chosen = (): ReportMessage[] => {
    // In the chat's order — a newer message chosen from the whole chat stands after the reported one.
    const out: ReportMessage[] = [];
    let reportedIn = false;
    for (const m of all) {
      const isReported = m.id === reported?.id;
      if (!isReported && !ticked.has(m.id)) continue;
      const who = m.sender === "me" ? { name: "", deviceId: null } : senderOf(m);
      out.push({ msg: m, senderName: who.name, senderDeviceId: who.deviceId, ...(isReported ? { reported: true } : {}) });
      if (isReported) reportedIn = true;
    }
    if (reported && !reportedIn) {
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

  const openSettings = () => {
    settingsBefore.current = loadReportSettings();
    setView("settings");
  };
  /** Back from the settings: what was changed there now holds for this report too. */
  const closeSettings = () => {
    const before = settingsBefore.current;
    const now = loadReportSettings();
    if (before && before.keepCopy !== now.keepCopy) setKeep(now.keepCopy);
    if (before && before.sendEarlier !== now.sendEarlier) {
      setTicked(defaultTicks(now));
      setListed((l) => new Set([...l, ...defaultTicks(now)]));
    }
    setView("full");
  };

  const finish = () => {
    const blocked = (phase.kind === "sent" || phase.kind === "saved") && phase.blocked;
    onClose();
    if (blocked) onBlocked?.();
  };

  if (open && view === "pick") {
    return (
      <ReportMessagePicker
        messages={all}
        reportedId={reported?.id ?? null}
        chosen={new Set([...ticked].filter((id) => id !== reported?.id))}
        marked={markedIds(roomId ?? "")}
        who={(m) => senderOf(m).name}
        line={line}
        onCancel={() => setView("full")}
        onDone={(sel) => {
          setTicked(sel);
          setListed((l) => new Set([...l, ...sel]));
          setView("full");
        }}
      />
    );
  }

  // 5812bt (0.1.124 „The page pattern"): the report is a page of its own —
  // the one app header (back, the title, the account menu), its content in the
  // card „Meldung", the actions fixed in the bar: „Meldung speichern" ·
  // „Bearbeiten" (the quick view's pencil, now with its word) above the main
  // action „Meldung senden". „Abbrechen" went: back does it — from the whole
  // form back to the quick view, from the quick view out (as the button did);
  // while sending, back waits. The settings are a page of their own too.
  const busy = phase.kind === "sending";
  const done = phase.kind === "sent" || phase.kind === "saved";
  const back = done ? finish : view === "settings" ? closeSettings : view === "full" ? () => setView("quick") : onClose;
  const head = done
    ? (phase.kind === "sent" ? t("chat.report.sentTitle") : t("chat.report.savedTitle"))
    : view === "settings" ? t("chat.report.settings") : title;
  const card = (heading: string, children: React.ReactNode) => (
    <section className="mb-6">
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{heading}</h3>
      <div className="bg-surface rounded-2xl border border-line p-4">{children}</div>
    </section>
  );
  const intro = view === "quick"
    ? target.kind === "group" ? t("chat.report.introQuickGroup") : t("chat.report.introQuick", { name: firstName })
    : target.kind === "group" ? t("chat.report.introGroup") : t("chat.report.intro", { name: firstName });

  if (!open) return null;
  const page = (
    <div className="inset-visible z-[41] flex flex-col bg-background text-fg font-sans safe-edges" data-report-page="" aria-busy={busy || undefined}>
      <AppHeader
        title={head}
        onBack={busy ? () => {} : back}
        onOpenProfile={onOpenProfile ?? (() => {})}
        onOpenQRCode={onOpenQRCode ?? (() => {})}
        onOpenSettings={onOpenSettings ?? (() => {})}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto">
          {phase.kind === "sent" ? card(t("chat.report.cardTitle"), (
            <div className="flex flex-col items-center text-center gap-3">
              <span className="w-14 h-14 rounded-full bg-safe-soft text-safe flex items-center justify-center" aria-hidden="true">
                <CheckCircle2 size={30} />
              </span>
              <p className="text-sm text-fg-muted">
                {target.kind === "group" ? t("chat.report.sentBodyGroup") : t("chat.report.sentBody", { name: firstName })}
              </p>
              <p className="text-sm text-fg-muted">{t("chat.report.sentWhere")}</p>
              {phase.saved && <p className="text-sm text-fg-muted">{t("chat.report.sentCopy")}</p>}
              {phase.saved && <p className="text-sm text-fg-muted">{t("chat.report.sentAmendable")}</p>}
              {phase.blocked && <p className="text-sm text-fg">{t("chat.report.sentBlocked", { name: target.name })}</p>}
            </div>
          )) : phase.kind === "saved" ? card(t("chat.report.cardTitle"), (
            <div className="flex flex-col items-center text-center gap-3">
              <span className="w-14 h-14 rounded-full bg-warning-soft text-warning flex items-center justify-center" aria-hidden="true">
                <Lock size={28} />
              </span>
              <p className="text-sm text-fg-muted">{t("chat.report.savedWhereAmend")}</p>
              {(isAppLockActive() || hasReportsPin()) && <p className="text-sm text-fg-muted">{t("chat.report.savedLock")}</p>}
              {phase.blocked && <p className="text-sm text-fg">{t("chat.report.sentBlocked", { name: target.name })}</p>}
            </div>
          )) : view === "settings" ? card(t("chat.report.settings"), (
            <ReportSettingsPanel onOpenHelp={onOpenHelp ? () => { onClose(); onOpenHelp(); } : undefined} />
          )) : card(t("chat.report.cardTitle"), (
            <div className="flex flex-col gap-5">
              <p className="text-sm text-fg-muted">{intro}</p>
              {view === "quick" ? (
                reported && (
                  <QuoteBox label={t("chat.report.reportedLabel")} who={reported.sender !== "me" ? senderOf(reported).name : null} text={line(reported)} />
                )
              ) : (
                <>
            {reported && (
              <QuoteBox label={t("chat.report.reportedLabel")} who={reported.sender !== "me" ? senderOf(reported).name : null} text={line(reported)} />
            )}

            {pickable && (
              <section>
                <p className="text-sm font-semibold text-fg mb-2">{t("chat.report.messagesLabel")}</p>
                {shown.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    {shown.map((m) => (
                      <ReportCheckRow key={m.id} on={ticked.has(m.id)} onToggle={() => setTicked((s) => toggle(s, m.id))}>
                        <span className="break-words">
                          <b>{m.sender === "me" ? t("chat.report.you") : senderOf(m).name}:</b> {line(m)}
                        </span>
                        <span className="block text-xs text-fg-muted">{messageWhen(m)}</span>
                      </ReportCheckRow>
                    ))}
                  </div>
                )}
                <Button variant="ghost" size="sm" className="mt-2 text-accent" onClick={() => setView("pick")}>
                  {t("chat.report.pickMore")}
                </Button>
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
                  <ReportCheckRow key={r} on={reasons.has(r)} onToggle={() => setReasons((s) => toggle(s, r))}>
                    {t(`chat.report.reason.${r}`)}
                  </ReportCheckRow>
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

            <TextField
              form="multiline"
              rows={3}
              label={t("chat.report.noteLabel")}
              value={note}
              onChange={setNote}
              maxLength={REPORT_LIMITS.note}
            />

            <ReportSwitchRow on={keep} onToggle={() => setKeep((k) => !k)} icon={<Lock size={18} />} tone="warning" label={t("chat.report.keep")} />

            {blockOffered && (
              <ReportSwitchRow on={block} onToggle={() => setBlock((b) => !b)} icon={<Ban size={18} />} tone="danger" label={t("chat.report.alsoBlock", { name: firstName })} />
            )}
                  <Button variant="ghost" size="sm" className="self-start text-accent" onClick={openSettings} disabled={busy}>
                    <Settings size={16} aria-hidden="true" />
                    {t("chat.report.settings")}
                  </Button>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
      {done ? (
        <PageBar>
          <Button block onClick={finish}>{t("chat.report.done")}</Button>
        </PageBar>
      ) : view === "settings" ? null : (
        <PageBar>
          <InlineError>{refusal}</InlineError>
          <PageBarRow>
            <Button variant="soft" tone="warning" className="px-2" onClick={() => void saveOnly()} disabled={busy}>
              <Lock size={16} aria-hidden="true" />
              {t("chat.report.save")}
            </Button>
            {view === "quick" && (
              <Button variant="secondary" className="px-2" onClick={() => setView("full")} aria-label={t("chat.report.edit")} disabled={busy}>
                <Pencil size={16} aria-hidden="true" />
                {t("chat.report.editShort")}
              </Button>
            )}
          </PageBarRow>
          <Button block onClick={() => void send()} disabled={busy}>
            <Send size={18} aria-hidden="true" />
            {busy ? t("chat.report.sending") : t("chat.report.send")}
          </Button>
        </PageBar>
      )}
    </div>
  );
  return createPortal(page, document.body);
}
