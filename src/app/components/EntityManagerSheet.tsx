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

export type EntityManagerSheetProps = {
  title: string;
  children: ReactNode;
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
  const [showAddForm, setShowAddForm] = useState(false);

  const handleAddClick = () => {
    if (renderAddForm) {
      setShowAddForm((v) => !v);
    } else {
      onAddClick?.();
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <motion.div
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 30, stiffness: 350 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-gray-900 rounded-t-3xl border-t border-gray-700 p-6 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-gray-800"
            aria-label="close"
          >
            <X size={20} />
          </button>
        </div>

        <div className="space-y-2 mb-2">{children}</div>

        {hint && (
          <p className="text-xs text-gray-500 text-center mb-4">{hint}</p>
        )}

        {!showAddForm ? (
          <button
            onClick={handleAddClick}
            className="w-full py-3 rounded-2xl border border-dashed border-gray-600 text-gray-400 hover:text-white hover:border-gray-400 text-sm font-bold transition-colors mb-4"
          >
            + {addLabel}
          </button>
        ) : renderAddForm ? (
          <div className="mb-4">{renderAddForm(() => setShowAddForm(false))}</div>
        ) : null}

        {footer}
      </motion.div>
    </motion.div>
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
  expandedContent: ReactNode;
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
        className="flex items-center gap-2 p-3 cursor-pointer"
        onClick={() => setIsOpen((v) => !v)}
      >
        {dragHandle}
        <div className="flex-1 min-w-0">{preview}</div>
        <div className="flex items-center gap-1">
          {isOpen ? (
            <ChevronUp size={14} className="text-gray-500" />
          ) : (
            <ChevronDown size={14} className="text-gray-500" />
          )}
          {onDelete && (
            <button
              onClick={handleDeleteClick}
              className={`p-1 rounded transition-colors ${
                confirmingDelete
                  ? "bg-red-600 text-white animate-pulse"
                  : "text-gray-500 hover:text-red-400"
              }`}
              title={confirmingDelete ? t("calendar.confirmDelete") : t("common.delete")}
            >
              <Trash2 size={14} />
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
            <div className="p-4 space-y-3">{expandedContent}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
