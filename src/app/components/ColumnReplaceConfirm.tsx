/**
 * 4873aj (0.1.120): ask before a column with unsaved input is replaced.
 *
 * The frame marks a level „unsaved" once someone typed or changed something in
 * its column (`ColumnFrame` prop `unsaved`). Before a module replaces such a
 * level by something newly opened, it asks here — the same question shape as
 * Tagebuch's „Offenen Eintrag verwerfen?" (ConfirmDialog 0.1.8, destructive):
 * „Verwerfen und öffnen" replaces, „Abbrechen" keeps the column as it is. An
 * untouched column is replaced without a question.
 */
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "@/i18n/react";
import { ConfirmDialog } from "./ui/AppDialog";

export interface ReplaceConfirm {
  /** Hand this to the frame (`<ColumnFrame unsaved={…}>`). */
  unsaved: { current: Set<string> };
  /** Is one of these levels marked unsaved? */
  isUnsaved: (...ids: string[]) => boolean;
  /**
   * Replace levels `ids`: at once when none of them is unsaved, else after the
   * question — `proceed` on „Verwerfen und öffnen", `cancel` on „Abbrechen".
   */
  guard: (ids: readonly string[], proceed: () => void, cancel?: () => void) => void;
  /** The question; render it once in the module. */
  dialog: ReactNode;
}

export function useReplaceConfirm(): ReplaceConfirm {
  const { t } = useTranslation();
  const unsaved = useRef(new Set<string>());
  const [pending, setPending] = useState<{ ids: readonly string[]; proceed: () => void; cancel?: () => void } | null>(null);
  // The answer is taken once: a confirm also closes the dialog, and that close
  // must not count as „Abbrechen".
  const pendingRef = useRef<typeof pending>(null);
  pendingRef.current = pending;

  const isUnsaved = useCallback((...ids: string[]) => ids.some((id) => unsaved.current.has(id)), []);
  const guard = useCallback((ids: readonly string[], proceed: () => void, cancel?: () => void) => {
    if (!ids.some((id) => unsaved.current.has(id))) { proceed(); return; }
    setPending({ ids, proceed, cancel });
  }, []);

  const dialog = (
    // delete-confirm-ok: replacing discards only unsaved input in an open page; one stage, like Tagebuch's switch (CEO 3276d)
    <ConfirmDialog
      open={pending !== null}
      onOpenChange={(open) => {
        const p = pendingRef.current;
        if (open || !p) return;
        pendingRef.current = null;
        setPending(null);
        p.cancel?.();
      }}
      title={t("columnFrame.discardTitle")}
      description={t("columnFrame.discardBody")}
      confirmLabel={t("columnFrame.discardConfirm")}
      cancelLabel={t("common.cancel")}
      variant="destructive"
      onConfirm={() => {
        const p = pendingRef.current;
        if (!p) return;
        pendingRef.current = null;
        for (const id of p.ids) unsaved.current.delete(id);
        setPending(null);
        p.proceed();
      }}
    />
  );

  return { unsaved, isUnsaved, guard, dialog };
}
