/**
 * The questions sheet of the house call (556, `Live-Fragen-556.html`,
 * `6 Spaces Module.md` 6.25).
 *
 * Opened from the „Fragen" button in the call bar. Questions sorted by votes,
 * a pinned one („Jetzt dran") on top for everyone; the vote is the news like
 * button (6.39). The field „Deine Frage …" with the switch „Anonym fragen"
 * underneath (default off = with name). A call moderator takes the questions
 * in turn, hides one, and — behind the gear in the header (0.1.8) — turns
 * „Fragen erst freigeben" on for this session.
 *
 * The sheet only shows and asks; what a question is and who may do what is
 * `call-questions.ts` and the server (`signaling-server/call-questions.js`).
 */
import { useState } from "react";
import { Check, ChevronDown, EyeOff, Send, Settings, ThumbsUp, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import AppMenu from "./AppMenu";
import Button from "./Button";
import InlineError from "./InlineError";
import TextField from "./TextField";
import Toggle, { ToggleTrack } from "./Toggle";
import {
  CALL_QUESTION_MAX_CHARS,
  sortCallQuestions,
  type CallQuestion,
  type CallQuestionAction,
  type CallQuestionsView,
} from "@/app/lib/call-questions";

const SECTION_LABEL = "text-xs font-semibold text-fg-muted uppercase tracking-wider";

interface CallQuestionsSheetProps {
  open: boolean;
  onClose: () => void;
  view: CallQuestionsView;
  isModerator: boolean;
  /**
   * The guardian turned „Fragen im Anruf hochstimmen" off for this child
   * (`areChildCallVotesBlocked`): no vote button and no counts — hidden, not
   * disabled, like the house likes (552h).
   */
  votesBlocked: boolean;
  /** The name of a participant as the call shows it (`namen` of the overlay). */
  nameOf: (deviceId: string) => string;
  /** False when the question could not go out — the text then stays in the field. */
  onAsk: (text: string, anon: boolean) => Promise<boolean>;
  onVote: (id: string, on: boolean) => void;
  onModerate: (id: string, action: CallQuestionAction) => void;
  onSetApproval: (on: boolean) => void;
}

type CardKind = "open" | "pending" | "mine-pending" | "answered" | "hidden";

export default function CallQuestionsSheet({
  open, onClose, view, isModerator, votesBlocked, nameOf,
  onAsk, onVote, onModerate, onSetApproval,
}: CallQuestionsSheetProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [anon, setAnon] = useState(false);
  const [showAnswered, setShowAnswered] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const { pending, open: openList, answered, hidden } = sortCallQuestions(view.questions);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    if (await onAsk(text, anon)) setDraft("");
  };

  const author = (q: CallQuestion) => {
    if (q.mine) return q.anon ? t("spaceCall.questions.byMeAnon") : t("spaceCall.questions.byMe");
    if (q.anon || !q.by) return t("spaceCall.questions.byAnon");
    return nameOf(q.by);
  };

  const card = (q: CallQuestion, kind: CardKind) => {
    const pinned = kind === "open" && q.now;
    return (
      <div
        key={q.id}
        className={`rounded-xl border bg-surface-2 p-3 ${pinned ? "border-accent ring-1 ring-accent" : "border-line"}`}
      >
        {pinned && <p className="text-xs font-semibold text-accent mb-1">{t("spaceCall.questions.nowLabel")}</p>}
        <p className="text-sm text-fg leading-snug break-words">
          {q.text ?? <span className="text-fg-muted">…</span>}
        </p>
        <div className="mt-2 flex items-center gap-2">
          <span className="flex-1 min-w-0 truncate text-xs text-fg-muted">{author(q)}</span>
          {kind === "open" && !votesBlocked && (
            <Button
              onClick={() => onVote(q.id, !q.voted)}
              aria-pressed={q.voted}
              variant={q.voted ? "soft" : "ghost"}
              tone="accent"
              size="sm"
              className="text-xs font-medium"
            >
              <span className="sr-only">{t("spaces.likeAria")}</span>
              <ThumbsUp size={14} aria-hidden="true" /> <span aria-hidden="true">{q.votes || ""}</span>
            </Button>
          )}
          {kind === "mine-pending" && (
            <span className="text-xs text-fg-muted">{t("spaceCall.questions.waitingOwn")}</span>
          )}
        </div>
        {isModerator && kind !== "mine-pending" && kind !== "answered" && (
          <div className="mt-1 flex flex-wrap gap-1">
            {kind === "pending" && (
              <>
                <Button variant="soft" size="sm" className="text-xs font-medium" onClick={() => onModerate(q.id, "approve")}>
                  <Check size={14} aria-hidden="true" /> {t("spaceCall.questions.approve")}
                </Button>
                <Button variant="ghost" size="sm" className="text-xs font-medium" onClick={() => onModerate(q.id, "reject")}>
                  <X size={14} aria-hidden="true" /> {t("spaceCall.questions.reject")}
                </Button>
              </>
            )}
            {kind === "open" && (
              <>
                {q.now ? (
                  <Button variant="ghost" size="sm" className="text-xs font-medium" onClick={() => onModerate(q.id, "answered")}>
                    <Check size={14} aria-hidden="true" /> {t("spaceCall.questions.answered")}
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" className="text-xs font-medium" onClick={() => onModerate(q.id, "now")}>
                    {t("spaceCall.questions.now")}
                  </Button>
                )}
                <Button variant="ghost" size="sm" className="text-xs font-medium" onClick={() => onModerate(q.id, "hide")}>
                  <EyeOff size={14} aria-hidden="true" /> {t("spaceCall.questions.hide")}
                </Button>
              </>
            )}
            {kind === "hidden" && (
              <Button variant="ghost" size="sm" className="text-xs font-medium" onClick={() => onModerate(q.id, "unhide")}>
                {t("spaceCall.questions.unhide")}
              </Button>
            )}
          </div>
        )}
      </div>
    );
  };

  const fold = (label: string, list: CallQuestion[], isOpen: boolean, toggle: () => void, kind: CardKind) => {
    if (list.length === 0) return null;
    return (
      <div>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          className="w-full flex items-center gap-2 min-h-[44px] text-start rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className={`flex-1 ${SECTION_LABEL}`}>{t("spaceCall.questions.section", { label, count: list.length })}</span>
          <ChevronDown size={16} aria-hidden="true" className={`text-fg-muted transition-transform ${isOpen ? "rotate-180" : ""}`} />
        </button>
        {isOpen && <div className="space-y-2">{list.map((q) => card(q, kind))}</div>}
      </div>
    );
  };

  const minePending = pending.filter((q) => q.mine);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      layer="stacked"
      // Over the call overlay (z-[100]); the call stays visible above the sheet.
      className="z-[110] max-h-[max(6rem,calc(60vh_-_var(--kb-inset,0px)))] overflow-hidden"
    >
      <div className="flex items-center gap-2 px-4 pb-2">
        <DialogTitle className="flex-1 text-lg font-bold">{t("spaceCall.questions.title")}</DialogTitle>
        {isModerator && (
          <AppMenu
            // The menu surface is z-[71] by default — under the sheet here.
            contentClassName="z-[111]"
            trigger={(
              <Button variant="ghost" size="icon">
                <span className="sr-only">{t("common.settings")}</span>
                <Settings size={18} aria-hidden="true" />
              </Button>
            )}
            actions={[{
              id: "approval",
              label: t("spaceCall.questions.approvalSetting"),
              onClick: () => onSetApproval(!view.approval),
              trailing: <ToggleTrack checked={view.approval} />,
            }]}
          />
        )}
        <Button variant="ghost" size="icon" aria-label={t("common.close")} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </Button>
      </div>
      {view.approval && (
        <p className="px-4 pb-2 text-xs text-fg-muted">
          {isModerator ? t("spaceCall.questions.approvalOnModerator") : t("spaceCall.questions.approvalOnOthers")}
        </p>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-3 space-y-2">
        {isModerator && pending.length > 0 && (
          <>
            <p className={`${SECTION_LABEL} pt-1`}>
              {t("spaceCall.questions.section", { label: t("spaceCall.questions.waitingSection"), count: pending.length })}
            </p>
            {pending.map((q) => card(q, "pending"))}
            <p className={`${SECTION_LABEL} pt-2`}>{t("spaceCall.questions.visibleSection")}</p>
          </>
        )}
        {!isModerator && minePending.map((q) => card(q, "mine-pending"))}
        {openList.map((q) => card(q, "open"))}
        {openList.length === 0 && (
          <p className="text-sm text-fg-muted text-center py-4">{t("spaceCall.questions.empty")}</p>
        )}
        {fold(t("spaceCall.questions.answeredSection"), answered, showAnswered, () => setShowAnswered((v) => !v), "answered")}
        {isModerator && fold(t("spaceCall.questions.hiddenSection"), hidden, showHidden, () => setShowHidden((v) => !v), "hidden")}
      </div>

      <div className="shrink-0 border-t border-line px-4 pt-3 pb-4 space-y-2">
        <TextField
          value={draft}
          onChange={setDraft}
          placeholder={t("spaceCall.questions.fieldPlaceholder")}
          ariaLabel={t("spaceCall.questions.fieldLabel")}
          maxLength={CALL_QUESTION_MAX_CHARS}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void send(); } }}
          buttons={[{ icon: Send, label: t("spaceCall.questions.send"), onClick: () => void send(), disabled: !draft.trim() }]}
        />
        <InlineError className="mt-0">
          {view.refused === "too_many" ? t("spaceCall.questions.refusedTooMany")
            : view.refused === "no_line" ? t("spaceCall.questions.refusedNoLine") : null}
        </InlineError>
        <div>
          <label className="w-full flex items-center gap-3 min-h-[44px]">
            <span className="flex-1 text-sm text-fg">{t("spaceCall.questions.anon")}</span>
            <Toggle checked={anon} onChange={setAnon} aria-label={t("spaceCall.questions.anon")} />
          </label>
          {anon && <p className="text-xs text-fg-muted">{t("spaceCall.questions.anonLine")}</p>}
        </div>
      </div>
    </BottomSheet>
  );
}
