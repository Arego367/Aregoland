import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "@/i18n/react";
import { Trash2, X } from "lucide-react";
import { BottomSheet, ConfirmDialog, DialogTitle, type Layer } from "@/app/components/ui/AppDialog";
import CollapsibleSection from "./CollapsibleSection";
import AddEntryButton from "./AddEntryButton";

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
  /**
   * Stapel-Ebene (0.1.8). `stacked`, wenn der Manager AUS einem anderen Dialog
   * heraus aufgeht und über ihm liegen muss — sonst schöbe er sich auf gleicher
   * Höhe unter den Dialog, der ihn geöffnet hat.
   */
  layer?: Layer;
  /** Open with the add form already showing — the „+ hinzufügen" outside the sheet led here (3300e). */
  initialAddOpen?: boolean;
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
  layer,
  initialAddOpen = false,
  onClose,
}: EntityManagerSheetProps) {
  const { t } = useTranslation();
  const [showAddForm, setShowAddForm] = useState(initialAddOpen && !!renderAddForm);

  const handleAddClick = () => {
    if (renderAddForm) {
      setShowAddForm((v) => !v);
    } else {
      onAddClick?.();
    }
  };

  return (
    <BottomSheet open onClose={onClose} layer={layer} className="max-w-lg mx-auto">
      <div className="px-6 pb-6 pt-2 overflow-y-auto max-h-[88vh]">
        <div className="flex items-center justify-between mb-4">
          <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
          <button
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-2 rounded-full hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={t("common.close")}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2 mb-2">{children}</div>

        {hint && (
          <p className="text-xs text-fg-muted text-center mb-4">{hint}</p>
        )}

        {!showAddForm ? (
          <AddEntryButton className="mb-4" label={addLabel} onClick={handleAddClick} />
        ) : renderAddForm ? (
          <div className="mb-4">{renderAddForm(() => setShowAddForm(false))}</div>
        ) : null}

        {footer}
      </div>
    </BottomSheet>
  );
}

// ── Die offene Lösch-Frage ──────────────────────────────────────────────────
//
// Seit 3276 fragt Löschen zweimal in einem Fenster (0.1.8) statt eines Knopfes,
// der 3 s lang scharf steht. Dass die Frage offen ist, liegt aber weiter NICHT
// im Zustand der Zeile, sondern hier daneben, und das ist der Kern von 1292:
// Ein Merker, der mit der Zeile lebt, ist genau so lange da, wie die LISTE die
// Zeile stehen lässt — und darüber entscheidet nicht der Mensch, sondern der
// laufende Abgleich.
//
// Gemessen in 1292, Mitglieder-Liste eines Hauses, je EIN Ereignis:
//   * Abgleich ohne Änderung, alle 50 ms über 2,5 s → bleibt (ein Neuzeichnen
//     allein verliert nichts)
//   * Liste umsortieren → bleibt (der React-Schlüssel trägt)
//   * Rolle des Mitglieds kommt herein → Zeile wandert aus dem Wartebereich in
//     die Hauptliste, wird dabei ab- und neu aufgebaut → WEG
//   * Mitglied fehlt im Abgleich für 80 ms und ist dann wieder da → WEG
// Die beiden letzten sind im Betrieb der Normalfall, nicht die Ausnahme.
//
// Der Merker hängt darum an der Kennung des EINTRAGS: baut die Liste die Zeile
// neu auf, steht die Frage wieder da. Die Stufe darin beginnt dann wieder bei
// 1 — das ist die sichere Richtung: an der Stelle, an der eben „Abbrechen"
// stand, steht dann „Löschen", und das löscht noch nicht.

/** Kennungen, deren Lösch-Frage gerade offen ist. */
const askingIds = new Set<string>();
/** Kennung → wer neu gezeichnet werden will, wenn sich der Zustand ändert. */
const armedWatchers = new Map<string, Set<() => void>>();

function notifyArmed(entryId: string): void {
  const watchers = armedWatchers.get(entryId);
  if (!watchers) return;
  // Kopie: ein Zuhörer darf sich beim Zeichnen abmelden.
  for (const onChange of [...watchers]) onChange();
}

function isArmed(entryId: string): boolean {
  return askingIds.has(entryId);
}

function armDelete(entryId: string): void {
  askingIds.add(entryId);
  notifyArmed(entryId);
}

function disarmDelete(entryId: string): void {
  if (!askingIds.delete(entryId)) return;
  notifyArmed(entryId);
}

function watchArmed(entryId: string, onChange: () => void): () => void {
  let watchers = armedWatchers.get(entryId);
  if (!watchers) {
    watchers = new Set();
    armedWatchers.set(entryId, watchers);
  }
  watchers.add(onChange);
  const meine = watchers;
  return () => {
    // Nur die eigene Menge abraeumen: waere sie zwischendurch durch eine neue
    // ersetzt worden, loeschte ein spaetes Abmelden sonst deren Zuhoerer mit —
    // und der Knopf hoerte still auf, sich neu zu zeichnen (S12).
    if (armedWatchers.get(entryId) !== meine) return;
    meine.delete(onChange);
    if (meine.size === 0) armedWatchers.delete(entryId);
  };
}

// ── EntityManagerRow ────────────────────────────────────────────────────────
//
// Optionale generische Item-Zeile passend zum Sheet-Pattern. Domänen, die das
// nicht brauchen (z.B. TimeBlockEditor mit seinem eigenen Sortable-Item),
// können ihre eigene Row direkt im `children`-Slot rendern.
//
// Layout: optionales Drag-Handle links · `preview`-Slot (truncating) · Chevron
// (klappt `expandedContent` inline auf) · Trash. Trash öffnet die zweistufige
// Lösch-Frage (ConfirmDialog `variant="delete"`, 0.1.8, 3276); ihre Texte gibt
// der Aufrufer mit `deleteTitle`/`deleteFinal`.

export type EntityManagerRowProps = {
  preview: ReactNode;
  /**
   * Stabile Kennung DIESES Eintrags, mit dem Bereich davor
   * (`haus-mitglied:<id>`, `kochbuch:<id>`, …) — app-weit eindeutig, damit zwei
   * Bereiche mit gleicher Roh-Kennung sich nicht in die Quere kommen.
   *
   * Daran hängt der scharfe Zustand des Löschen-Knopfes. Sie muss darum über
   * einen Neuaufbau der Liste hinweg DIESELBE bleiben — üblicherweise genau der
   * Wert, den der Aufrufer ohnehin schon als React-`key` mitgibt.
   *
   * Pflicht auch ohne `onDelete`: Wer eine Zeile baut, soll sich einmal
   * festlegen, was ihr Eintrag ist — sonst fällt die nächste neue Liste
   * stillschweigend in den alten, verlierenden Zustand zurück (S12).
   */
  entryId: string;
  /**
   * Aufgeklappter Inhalt. Als Funktion erhält er ein `close`, das die Zeile
   * wieder zuklappt — so kann ein eingebetteter Editor seinen
   * Abbrechen/Schließen-Knopf verdrahten.
   */
  expandedContent: ReactNode | ((close: () => void) => ReactNode);
  /** Wenn nicht gesetzt, wird kein Trash-Button gerendert (read-only Row). */
  onDelete?: () => void;
  /** Titel der Lösch-Frage, mit dem Namen des Eintrags („„Spaghetti“ löschen?"). */
  deleteTitle?: string;
  /** Stufe 2: EIN Satz, was danach weg ist. */
  deleteFinal?: string;
  /**
   * Text des Lösch-Knopfs in Stufe 1; Stufe 2 macht daraus „Ja, …".
   * Pflicht, ohne Default (6039): Die Zeile weiß nicht, ob sie etwas zerstört
   * („Löschen", Regel 179) oder nur jemanden herausnimmt („Entfernen" — ein
   * Haus-Mitglied lässt sich wieder einladen). Der alte stille Rückfall auf
   * „Löschen" stand im Widerspruch zum Kommentar hier und ließ die
   * Mitglieder-Zeile „Löschen" sagen. Jeder Aufrufer legt sich also fest.
   */
  deleteLabel: string;
  dragHandle?: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  style?: CSSProperties;
};

/**
 * The two words a row's trash may carry (6039): „Entfernen" takes someone out
 * (a house member can be invited again), „Löschen" destroys the entry
 * (Regel 179). Callers pass `t(ROW_DELETE_KEY.remove)` or
 * `t(ROW_DELETE_KEY.delete)`; the test scenario `house.member-remove-label`
 * reads the same keys.
 */
export const ROW_DELETE_KEY = {
  remove: "groupProfile.removeMember",
  delete: "common.delete",
} as const;

export function EntityManagerRow({
  preview,
  entryId,
  expandedContent,
  onDelete,
  deleteTitle,
  deleteFinal,
  deleteLabel,
  dragHandle,
  defaultOpen = false,
  className,
  style,
}: EntityManagerRowProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(defaultOpen);

  // Der scharfe Zustand kommt aus der Ablage oben — er haengt an `entryId` und
  // nicht am Leben dieser Zeile. `useSyncExternalStore` zeichnet neu, sobald
  // sich dort etwas aendert; der dritte Wert ist die Antwort fuers Zeichnen auf
  // dem Server, wo es keinen scharfen Knopf geben kann.
  const subscribe = useCallback(
    (onChange: () => void) => watchArmed(entryId, onChange),
    [entryId],
  );
  const confirmingDelete = useSyncExternalStore(
    subscribe,
    () => isArmed(entryId),
    () => false,
  );

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onDelete) armDelete(entryId);
  };

  // 0.1.36: Die Zeile lief bis 911 als zweiter Eigenbau des Aufklappers, weil
  // ihre Kopfzeile Ziehgriff UND Löschen trägt und ein Knopf im Knopf ungültig
  // ist. Der Baustein hat dafür jetzt die beiden Kopfzeilen-Ränder
  // (`headerStart`/`headerEnd`) und einen frei gebauten Titel — damit läuft sie
  // über den Baustein und die Auf-/Zu-Geste, `aria-expanded` und die Verbindung
  // zum Inhalt kommen von dort.
  const row = (
    <CollapsibleSection
      variant="card"
      className={`rounded-xl border overflow-hidden ${className ?? "border-line bg-surface"}`}
      title={<div className="min-w-0">{preview}</div>}
      ariaLabel={t("common.expandCollapse")}
      isOpen={isOpen}
      onToggle={() => setIsOpen((v) => !v)}
      headerStart={dragHandle}
      headerEnd={
        onDelete ? (
          <button
            type="button"
            onClick={handleDeleteClick}
            aria-label={deleteLabel}
            title={deleteLabel}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent text-fg-muted hover:text-danger"
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        ) : undefined
      }
    >
      <div className="p-4 space-y-3">
        {typeof expandedContent === "function"
          ? expandedContent(() => setIsOpen(false))
          : expandedContent}
      </div>
    </CollapsibleSection>
  );

  // `style` traegt beim Umsortieren die Verschiebung der gezogenen Zeile. Das
  // ist Sache des Aufrufers, nicht des Aufklappers — darum ein Rahmen darum,
  // und nur wenn es wirklich eine gibt (sonst bleibt der DOM wie zuvor).
  // Die Frage steht NEBEN der Zeile, nicht in ihr: React reicht Klicks auch
  // aus einem Portal an die Eltern weiter, und im Kopf der Zeile klappte jeder
  // Klick im Fenster sie auf oder zu. `stacked`, weil die Zeile im Blatt steht.
  const ask = onDelete ? (
    <ConfirmDialog
      open={confirmingDelete}
      onOpenChange={(o) => { if (!o) disarmDelete(entryId); }}
      layer="stacked"
      title={deleteTitle ?? t("common.delete")}
      confirmLabel={deleteLabel}
      cancelLabel={t("common.cancel")}
      variant="delete"
      finalDescription={deleteFinal}
      onConfirm={() => { disarmDelete(entryId); onDelete(); }}
    />
  ) : null;

  return (
    <>
      {style ? <div style={style}>{row}</div> : row}
      {ask}
    </>
  );
}
