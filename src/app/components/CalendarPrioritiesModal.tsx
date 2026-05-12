/**
 * CalendarPrioritiesModal — Drag-Sort-Liste der abonnierten Kalender-Layer.
 * Persistiert Reihenfolge in `aregoland_calendar_priorities` (lokal, kein Sync).
 *
 * Wirkt sich aus auf Konflikt-Highlight im Slot-Picker (1080a) — höher
 * priorisierte Layer zeigen Konflikte stärker hervorgehoben.
 */

import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import * as Dialog from "@radix-ui/react-dialog";
import { X, GripVertical } from "lucide-react";
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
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
): PriorityRow[] {
  const rows: PriorityRow[] = [];
  rows.push({ key: "personal", label: "Eigener Kalender", source: "personal" });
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
  const [order, setOrder] = useState<string[]>(() => loadCalendarPriorities());
  const rows = useMemo(() => buildRows(layers, subscriptions, order), [layers, subscriptions, order]);
  const sensors = useSensors(useSensor(PointerSensor));

  useEffect(() => {
    if (order.length === 0) {
      const seed = rows.map((r) => r.key);
      setOrder(seed);
      saveCalendarPriorities(seed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIdx = rows.findIndex((r) => r.key === active.id);
    const newIdx = rows.findIndex((r) => r.key === over.id);
    if (oldIdx < 0 || newIdx < 0) return;
    const moved = arrayMove(rows, oldIdx, newIdx).map((r) => r.key);
    setOrder(moved);
    saveCalendarPriorities(moved);
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={rows.map((r) => r.key)} strategy={verticalListSortingStrategy}>
        <div className="space-y-2">
          {rows.map((row, i) => (
            <PriorityItem key={row.key} row={row} index={i} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

export default function CalendarPrioritiesModal({ layers, subscriptions, onClose }: CalendarPrioritiesModalProps) {
  const { t } = useTranslation();

  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[92vw] max-w-md max-h-[90vh] overflow-y-auto bg-gray-900 border border-gray-700 rounded-2xl shadow-2xl">
          <Dialog.Title className="sr-only">{t("calendar.priorities.title")}</Dialog.Title>
          <div className="sticky top-0 bg-gray-900/95 backdrop-blur border-b border-gray-800 p-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-white">{t("calendar.priorities.title")}</h2>
            <button onClick={onClose} className="p-1.5 rounded-full text-gray-400 hover:text-white hover:bg-white/10">
              <X size={18} />
            </button>
          </div>

          <div className="p-4">
            <p className="text-xs text-gray-400 leading-relaxed mb-4">{t("calendar.priorities.hint")}</p>
            <CalendarPrioritiesList layers={layers} subscriptions={subscriptions} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PriorityItem({ row, index }: { row: PriorityRow; index: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.key });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-3 bg-gray-800 rounded-xl p-3 border border-gray-700"
    >
      <button {...attributes} {...listeners} className="text-gray-500 hover:text-gray-300 cursor-grab active:cursor-grabbing touch-none">
        <GripVertical size={18} />
      </button>
      <span className="text-xs font-mono bg-gray-900/50 text-gray-400 rounded px-1.5 py-0.5 w-6 text-center">{index + 1}</span>
      {row.color && (
        <span
          className="w-3 h-3 rounded-full shrink-0"
          style={row.color.startsWith("#") ? { backgroundColor: row.color } : undefined}
        />
      )}
      <span className="text-sm text-white font-medium flex-1 truncate">{row.label}</span>
    </div>
  );
}
