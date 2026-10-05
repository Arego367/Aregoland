/**
 * CalendarPrioritiesModal — Drag-Sort-Liste der abonnierten Kalender-Layer.
 * Persistiert Reihenfolge in `aregoland_calendar_priorities` (lokal, kein Sync).
 *
 * Wirkt sich aus auf Konflikt-Highlight im Slot-Picker (1080a) — höher
 * priorisierte Layer zeigen Konflikte stärker hervorgehoben.
 */

import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "@/i18n/react";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import { X, GripVertical } from "lucide-react";
import { SortableList, useSortableItem, moveItem } from "@/app/components/ui/DragDrop";
import Button from "@/app/components/Button";
import { PALETTE_SOLID_CLASS, toPaletteTone } from "@/app/lib/palette-color";
import { loadCalendarPriorities, saveCalendarPriorities } from "@/app/lib/slot-requests";
import type { CalendarLayer } from "@/app/types";
import type { CalendarSubscription } from "@/app/lib/calendar-subscriptions";

interface CalendarPrioritiesModalProps {
  layers: CalendarLayer[];
  subscriptions: CalendarSubscription[];
  onClose: () => void;
}

interface PriorityRow {
  key: string;
  label: string;
  color?: string;
  source: "personal" | "layer" | "subscription";
}

function buildRows(
  layers: CalendarLayer[],
  subscriptions: CalendarSubscription[],
  order: string[],
  personalLabel: string,
): PriorityRow[] {
  const rows: PriorityRow[] = [];
  rows.push({ key: "personal", label: personalLabel, source: "personal" });
  for (const l of layers) rows.push({ key: `sub:${l.spaceId}`, label: l.spaceName, color: l.colorOverride ?? l.color, source: "layer" });
  for (const s of subscriptions) {
    const key = `sub:${s.spaceId}`;
    if (!rows.some((r) => r.key === key)) rows.push({ key, label: s.spaceName, source: "subscription" });
  }
  // Sortiere gemäß gespeicherter Reihenfolge; unbekannte ans Ende
  rows.sort((a, b) => {
    const ia = order.indexOf(a.key);
    const ib = order.indexOf(b.key);
    if (ia < 0 && ib < 0) return 0;
    if (ia < 0) return 1;
    if (ib < 0) return -1;
    return ia - ib;
  });
  return rows;
}

/**
 * Inline-Variante der Drag-Sort-Liste — wird sowohl im Modal als auch in der
 * Alltag-Sub-Seite (1118b) verwendet.
 */
export function CalendarPrioritiesList({ layers, subscriptions }: { layers: CalendarLayer[]; subscriptions: CalendarSubscription[] }) {
  const { t } = useTranslation();
  const personalLabel = t("calendar.priorities.ownCalendar");
  const [order, setOrder] = useState<string[]>(() => loadCalendarPriorities());
  const rows = useMemo(
    () => buildRows(layers, subscriptions, order, personalLabel),
    [layers, subscriptions, order, personalLabel],
  );

  useEffect(() => {
    if (order.length === 0) {
      const seed = rows.map((r) => r.key);
      setOrder(seed);
      saveCalendarPriorities(seed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleReorder = (from: number, to: number) => {
    // Schlüssel ohne Zeile (ein vom Verwalter ausgeblendetes Haus) behalten
    // ihren Platz im Speicher — die Liste zeigt nur, sie vergisst nichts.
    const shown = new Set(rows.map((r) => r.key));
    const moved = [...moveItem(rows, from, to).map((r) => r.key), ...order.filter((k) => !shown.has(k))];
    setOrder(moved);
    saveCalendarPriorities(moved);
  };

  return (
    <SortableList items={rows.map((r) => r.key)} onReorder={handleReorder} activation={{ distance: 5 }}>
      <div className="space-y-2">
        {rows.map((row, i) => (
          <PriorityItem key={row.key} row={row} index={i} />
        ))}
      </div>
    </SortableList>
  );
}

export default function CalendarPrioritiesModal({ layers, subscriptions, onClose }: CalendarPrioritiesModalProps) {
  const { t } = useTranslation();

  return (
    <CenteredDialog open onClose={onClose} padding="none">
      <DialogTitle className="sr-only">{t("calendar.priorities.title")}</DialogTitle>
      <div className="sticky top-0 bg-background backdrop-blur border-b border-line p-4 flex items-center justify-between">
        <h2 className="text-base font-bold text-fg">{t("calendar.priorities.title")}</h2>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
          <X size={18} aria-hidden="true" />
        </Button>
      </div>

      <div className="p-4">
        <p className="text-xs text-fg-muted leading-relaxed mb-4">{t("calendar.priorities.hint")}</p>
        <CalendarPrioritiesList layers={layers} subscriptions={subscriptions} />
      </div>
    </CenteredDialog>
  );
}

function PriorityItem({ row, index }: { row: PriorityRow; index: number }) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition, isDragging } = useSortableItem(row.key);
  const style = {
    transform,
    transition,
    opacity: isDragging ? 0.5 : 1,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-3 bg-surface rounded-xl p-3 border border-line"
    >
      <button
        type="button"
        {...handleProps}
        aria-label={t("dragSort.handle", { name: row.label })}
        className="text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-accent rounded min-h-[44px] min-w-[44px] flex items-center justify-center"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <span className="text-xs font-mono bg-background text-fg-muted rounded px-1.5 py-0.5 w-6 text-center">{index + 1}</span>
      {/* Farbe über den Palette-Ton wie überall im Kalender (0.1.42) — vorher
          nur bei Hex sichtbar, ein Ton-Name ergab einen leeren Punkt. */}
      {row.color && (
        <span
          className={`w-3 h-3 rounded-full shrink-0 ${PALETTE_SOLID_CLASS[toPaletteTone(row.color)]}`}
          aria-hidden="true"
        />
      )}
      <span className="text-sm text-fg font-medium flex-1 truncate">{row.label}</span>
    </div>
  );
}
