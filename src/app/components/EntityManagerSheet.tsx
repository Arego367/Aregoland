import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, ChevronUp, Trash2, X } from "lucide-react";
import { BottomSheet, DialogTitle } from "@/app/components/ui/AppDialog";

// ── EntityManagerSheet ──────────────────────────────────────────────────────
//
// Wiederverwendbare Bottom-Sheet-Hülle für „Verwaltungs-Modale" im Alltag
// (Termine, Aufgaben, Listen, Zeitblöcke, Geburtstage, Termin-Anfragen).
// Referenz-Layout: TimeBlockEditor (5.10). Pattern dokumentiert in 5 Alltag.md.
//
// Aufbau: Header mit Titel + X · scrollbarer Liste-Slot (children) · optionaler
// Hinweistext · gestrichelter „+ hinzufügen"-Button (toggelt entweder eine
// inline Add-Form via `renderAddForm` oder ruft `onAddClick`) · optionaler
// Footer (z.B. Speichern-Button).
//
// Drag-Sortierung und Items rendern die Verwender selbst — typischerweise per
// `<EntityManagerRow>` (siehe unten), das Drag-Handle, Chevron-Aufklapp und
// zweistufigen Trash mitbringt.
//
// Container über AppDialog/BottomSheet (Welle 4b, 1358). Vorher eigenes
// Motion-Overlay mit `bg-black/60` und `rounded-t-3xl`; jetzt zentrale Tokens
// (`bg-black/70`, `rounded-t-2xl`).

export type EntityManagerSheetProps = {
  title: string;
  /** Liste-Slot. Optional — Add-only-Manager (z.B. Termine, 5.44) haben keine Liste. */
  children?: ReactNode;
  addLabel: string;
  renderAddForm?: (close: () => void) => ReactNode;
  onAddClick?: () => void;
  hint?: string;
  footer?: ReactNode;
  onClose: () => void;
};

export function EntityManagerSheet({
  title,
  children,
  addLabel,
  renderAddForm,
  onAddClick,
  hint,
  footer,
  onClose,
}: EntityManagerSheetProps) {
  const { t } = useTranslation();
  const [showAddForm, setShowAddForm] = useState(false);

  const handleAddClick = () => {
    if (renderAddForm) {
      setShowAddForm((v) => !v);
    } else {
      onAddClick?.();
    }
  };

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="px-6 pb-6 pt-2 overflow-y-auto max-h-[88vh]">
        <div className="flex items-center justify-between mb-4">
          <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
          <button
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-2 rounded-full hover:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            aria-label={t("common.close")}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2 mb-2">{children}</div>

        {hint && (
          <p className="text-xs text-gray-500 text-center mb-4">{hint}</p>
        )}

        {!showAddForm ? (
          <button
            onClick={handleAddClick}
            className="w-full min-h-[44px] py-3 rounded-2xl border border-dashed border-gray-600 text-gray-400 hover:text-white hover:border-gray-400 text-sm font-bold transition-colors mb-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            + {addLabel}
          </button>
        ) : renderAddForm ? (
          <div className="mb-4">{renderAddForm(() => setShowAddForm(false))}</div>
        ) : null}

        {footer}
      </div>
    </BottomSheet>
  );
}

// ── EntityManagerRow ────────────────────────────────────────────────────────
//
// Optionale generische Item-Zeile passend zum Sheet-Pattern. Domänen, die das
// nicht brauchen (z.B. TimeBlockEditor mit seinem eigenen Sortable-Item),
// können ihre eigene Row direkt im `children`-Slot rendern.
//
// Layout: optionales Drag-Handle links · `preview`-Slot (truncating) · Chevron
// (klappt `expandedContent` inline auf) · Trash. Trash ist zweistufig wie in
// EventDetailModal: erster Klick markiert die Bestätigung (rot pulsierend),
// zweiter Klick löst `onDelete` aus; nach 3 s Inaktivität fällt der Zustand
// zurück.

export type EntityManagerRowProps = {
  preview: ReactNode;
  /**
   * Aufgeklappter Inhalt. Als Funktion erhält er ein `close`, das die Zeile
   * wieder zuklappt — so kann ein eingebetteter Editor seinen
   * Abbrechen/Schließen-Knopf verdrahten.
   */
  expandedContent: ReactNode | ((close: () => void) => ReactNode);
  /** Wenn nicht gesetzt, wird kein Trash-Button gerendert (read-only Row). */
  onDelete?: () => void;
  dragHandle?: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  style?: CSSProperties;
};

export function EntityManagerRow({
  preview,
  expandedContent,
  onDelete,
  dragHandle,
  defaultOpen = false,
  className,
  style,
}: EntityManagerRowProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const confirmTimeoutRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (confirmTimeoutRef.current) window.clearTimeout(confirmTimeoutRef.current);
  }, []);

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onDelete) return;
    if (confirmingDelete) {
      if (confirmTimeoutRef.current) window.clearTimeout(confirmTimeoutRef.current);
      confirmTimeoutRef.current = null;
      setConfirmingDelete(false);
      onDelete();
    } else {
      setConfirmingDelete(true);
      if (confirmTimeoutRef.current) window.clearTimeout(confirmTimeoutRef.current);
      confirmTimeoutRef.current = window.setTimeout(() => {
        setConfirmingDelete(false);
        confirmTimeoutRef.current = null;
      }, 3000);
    }
  };

  return (
    <div
      className={`rounded-xl border overflow-hidden ${className ?? "border-gray-700 bg-gray-800/50"}`}
      style={style}
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={isOpen}
        aria-label={t("common.expandCollapse")}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setIsOpen((v) => !v); } }}
        className="flex items-center gap-2 p-3 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 rounded-t-xl"
        onClick={() => setIsOpen((v) => !v)}
      >
        {dragHandle}
        <div className="flex-1 min-w-0">{preview}</div>
        <div className="flex items-center gap-1">
          {isOpen ? (
            <ChevronUp size={14} className="text-gray-500" aria-hidden="true" />
          ) : (
            <ChevronDown size={14} className="text-gray-500" aria-hidden="true" />
          )}
          {onDelete && (
            <button
              onClick={handleDeleteClick}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") e.stopPropagation();
              }}
              className={`p-1 rounded transition-colors ${
                confirmingDelete
                  ? "bg-red-600 text-white animate-pulse"
                  : "text-gray-500 hover:text-red-400"
              }`}
              title={confirmingDelete ? t("calendar.confirmDelete") : t("common.delete")}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden border-t border-gray-700/50"
          >
            <div className="p-4 space-y-3">
              {typeof expandedContent === "function"
                ? expandedContent(() => setIsOpen(false))
                : expandedContent}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
