/**
 * The page pattern's bottom bar (0 App Module 0.1.124, 5812).
 *
 * `PageBar` is the frame: fixed at the bottom of a page, outside its scrolling
 * area (`border-t border-line bg-background`, as 0.1.113), the column of the
 * page (512 px). Its children stack: the other actions side by side in one
 * row above, the main action `primary`, full width, last. A page with no
 * action has no bar.
 *
 * `PageDeleteQuestion` is what that bar turns into when „Löschen" is tapped:
 * deleting asks on the same page, no window opens over it. Stage 1 — the
 * question line („Termin „…“ löschen?"), for a series its choices
 * (`children`), „Abbrechen" and „Löschen". Stage 2 — „Bist du sicher?", one
 * sentence what is gone after, „Ja, löschen" above „Abbrechen" on the pixels
 * where „Löschen" stood, in the role `safe` with the back glyph: the two-stage
 * rule of 0.1.8 unchanged, with the dialog's own buttons (`CONFIRM_BUTTON`).
 * The change of stage is announced (0.1.64) and the focus moves to
 * „Abbrechen", so a second Enter cancels. „Abbrechen" carries the device-back
 * mark: while the question stands, the device's back cancels it first.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Trash2, Undo2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { SCREEN_EDGE } from "./AppHeader";
import LiveRegion from "./LiveRegion";
import { CONFIRM_BUTTON } from "./ui/AppDialog";
import { cn } from "./ui/utils";
import { DEVICE_BACK_ATTR } from "@/app/lib/device-back";

export function PageBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("shrink-0 border-t border-line bg-background py-3", SCREEN_EDGE, className)} data-page-bar="">
      <div className="max-w-lg mx-auto flex flex-col gap-2">{children}</div>
    </div>
  );
}

/**
 * The row above the main action: the other actions side by side, filling the
 * row. Each starts from its own words on ONE line (`flex-auto`, not equal
 * halves `flex-1`, 6001) and the room left is shared. A button whose words no
 * longer fit beside the others moves to the next line and fills it, the order
 * stays (`flex-wrap`, 7050): at large text the bar grows, no word is split and
 * the text keeps the person's size. A label wider than the whole line wraps
 * between its words; `wrap-anywhere` of the button only cuts a single word
 * wider than that. The native twin is `ActionRow` (ui/ActionRow.kt).
 */
export function PageBarRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 [&>*]:flex-auto">{children}</div>;
}

export function PageDeleteQuestion({
  title, children, finalDescription, confirmLabel, onConfirm, onCancel,
}: {
  /** Stage 1's line, e.g. „Termin „Klavierstunde“ löschen?". */
  title: ReactNode;
  /** Stage 1 only: the series choices or another choice to make first. */
  children?: ReactNode;
  /** Stage 2: one sentence what is gone after. Default „Das lässt sich nicht rückgängig machen." */
  finalDescription?: ReactNode;
  /** The red button of stage 1. Default „Löschen"; stage 2 says „Ja, löschen". */
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [stage, setStage] = useState<1 | 2>(1);
  const safeRef = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (stage === 2) safeRef.current?.focus();
  }, [stage]);
  const label = confirmLabel ?? t("common.delete");
  const back = { [DEVICE_BACK_ATTR]: "" };
  return (
    <PageBar>
      <div data-page-delete-stage={stage} className="flex flex-col gap-2">
        {stage === 1 ? (
          <>
            <p className="text-sm font-bold text-fg">{title}</p>
            {children}
            <button type="button" onClick={onCancel} className={cn(CONFIRM_BUTTON.base, CONFIRM_BUTTON.cancel)} {...back}>
              {t("common.cancel")}
            </button>
            <button type="button" onClick={() => setStage(2)} className={cn(CONFIRM_BUTTON.base, CONFIRM_BUTTON.danger)}>
              <Trash2 className={CONFIRM_BUTTON.glyph} aria-hidden="true" />
              {label}
            </button>
          </>
        ) : (
          <>
            <p className="text-sm font-bold text-fg">{t("common.confirmSureTitle")}</p>
            <p className="text-sm text-fg-muted">{finalDescription ?? t("common.confirmSureBody")}</p>
            <button type="button" onClick={onConfirm} className={cn(CONFIRM_BUTTON.base, CONFIRM_BUTTON.danger)}>
              <Trash2 className={CONFIRM_BUTTON.glyph} aria-hidden="true" />
              {t("common.confirmYesDelete")}
            </button>
            <button ref={safeRef} type="button" onClick={onCancel} className={cn(CONFIRM_BUTTON.base, CONFIRM_BUTTON.safe)} {...back}>
              <Undo2 className={CONFIRM_BUTTON.glyph} aria-hidden="true" />
              {t("common.cancel")}
            </button>
          </>
        )}
      </div>
      <LiveRegion tone="polite" className="sr-only">
        {stage === 2 && <span>{t("common.confirmSureTitle")} {finalDescription ?? t("common.confirmSureBody")}</span>}
      </LiveRegion>
    </PageBar>
  );
}
